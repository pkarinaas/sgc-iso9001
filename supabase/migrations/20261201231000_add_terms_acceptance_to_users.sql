-- Migration: Add immutable Terms & Conditions acceptance tracking to public.users

-- 1. Add consent columns to public.users
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS terms_version TEXT NULL;

COMMENT ON COLUMN public.users.terms_accepted_at IS
    'Server-side UTC timestamp recording when the user accepted the Terms & Conditions and Privacy Policy.';

COMMENT ON COLUMN public.users.terms_version IS
    'Version identifier of the Terms & Conditions and Privacy Policy accepted by the user (e.g., 1.0).';

-- 2. Lightweight indexes for compliance auditing and pending-consent queries
CREATE INDEX IF NOT EXISTS idx_users_terms_version
    ON public.users (terms_version);

CREATE INDEX IF NOT EXISTS idx_users_pending_terms_acceptance
    ON public.users (id)
    WHERE terms_accepted_at IS NULL;

-- 3. Trigger function enforcing immutability and paired integrity of consent fields
CREATE OR REPLACE FUNCTION public.enforce_users_terms_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.terms_version IS NOT NULL THEN
        NEW.terms_version := BTRIM(NEW.terms_version);
    END IF;

    -- Once recorded, acceptance timestamp cannot be cleared back to NULL
    IF OLD.terms_accepted_at IS NOT NULL AND NEW.terms_accepted_at IS NULL THEN
        RAISE EXCEPTION 'terms_accepted_at cannot be cleared once recorded';
    END IF;

    -- Once recorded, accepted version cannot be cleared back to NULL or blank
    IF OLD.terms_version IS NOT NULL AND (NEW.terms_version IS NULL OR NEW.terms_version = '') THEN
        RAISE EXCEPTION 'terms_version cannot be cleared once recorded';
    END IF;

    -- Both fields must either remain unset together or be populated together
    IF (NEW.terms_accepted_at IS NULL) <> (NEW.terms_version IS NULL OR NEW.terms_version = '') THEN
        RAISE EXCEPTION 'terms_accepted_at and non-empty terms_version must be recorded together';
    END IF;

    -- Existing acceptance timestamp for the same version is strictly immutable
    IF OLD.terms_accepted_at IS NOT NULL
       AND NEW.terms_version IS NOT DISTINCT FROM OLD.terms_version
       AND NEW.terms_accepted_at IS DISTINCT FROM OLD.terms_accepted_at THEN
        RAISE EXCEPTION 'terms_accepted_at is immutable for already accepted version %', OLD.terms_version;
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_users_terms_immutability() IS
    'BEFORE UPDATE trigger preventing clearing or altering recorded Terms & Conditions acceptance timestamps on public.users.';

DROP TRIGGER IF EXISTS tr_users_terms_immutability ON public.users;
CREATE TRIGGER tr_users_terms_immutability
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.enforce_users_terms_immutability();

-- 4. Hardened SECURITY DEFINER RPC for least-privilege self-service consent persistence
CREATE OR REPLACE FUNCTION public.accept_terms_and_conditions(p_version TEXT)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id          UUID := auth.uid();
    v_clean_version    TEXT := NULLIF(BTRIM(COALESCE(p_version, '')), '');
    v_is_active        BOOLEAN;
    v_accepted_at      TIMESTAMPTZ;
    v_accepted_version TEXT;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required to accept terms and conditions';
    END IF;

    IF v_clean_version IS NULL THEN
        RAISE EXCEPTION 'Terms version must be a non-empty string';
    END IF;

    SELECT u.is_active, u.terms_accepted_at, u.terms_version
    INTO v_is_active, v_accepted_at, v_accepted_version
    FROM public.users u
    WHERE u.id = v_user_id
    FOR UPDATE;

    IF NOT FOUND OR v_is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Active user account required to accept terms and conditions';
    END IF;

    -- Preserve the original timestamp if this exact version was already accepted
    IF v_accepted_at IS NOT NULL AND v_accepted_version = v_clean_version THEN
        RETURN json_build_object(
            'terms_accepted_at', v_accepted_at,
            'terms_version', v_accepted_version
        );
    END IF;

    UPDATE public.users
    SET terms_accepted_at = NOW(),
        terms_version = v_clean_version
    WHERE id = v_user_id
    RETURNING terms_accepted_at, terms_version
    INTO v_accepted_at, v_accepted_version;

    RETURN json_build_object(
        'terms_accepted_at', v_accepted_at,
        'terms_version', v_accepted_version
    );
END;
$$;

COMMENT ON FUNCTION public.accept_terms_and_conditions(TEXT) IS
    'Records server-side UTC acceptance timestamp and version on public.users for the calling active user, keeping prior consent for the same version immutable.';

REVOKE ALL ON FUNCTION public.accept_terms_and_conditions(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_terms_and_conditions(TEXT) TO authenticated;
