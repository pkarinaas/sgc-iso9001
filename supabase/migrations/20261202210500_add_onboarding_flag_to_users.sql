-- Migration: Add interactive onboarding completion tracking to public.users

-- 1. Add onboarding flag column to public.users
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS has_completed_onboarding BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.users.has_completed_onboarding IS
    'Indicates whether the user has completed or dismissed the interactive onboarding tour so it only auto-triggers on first login.';

-- 2. Hardened SECURITY DEFINER RPC for least-privilege self-service onboarding completion
CREATE OR REPLACE FUNCTION public.complete_onboarding()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id     UUID := auth.uid();
    v_is_active   BOOLEAN;
    v_is_complete BOOLEAN;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required to complete onboarding';
    END IF;

    SELECT u.is_active, u.has_completed_onboarding
    INTO v_is_active, v_is_complete
    FROM public.users u
    WHERE u.id = v_user_id
    FOR UPDATE;

    IF NOT FOUND OR v_is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Active user account required to complete onboarding';
    END IF;

    -- Idempotent short-circuit if already marked completed
    IF v_is_complete IS TRUE THEN
        RETURN json_build_object('has_completed_onboarding', TRUE);
    END IF;

    UPDATE public.users
    SET has_completed_onboarding = TRUE
    WHERE id = v_user_id;

    RETURN json_build_object('has_completed_onboarding', TRUE);
END;
$$;

COMMENT ON FUNCTION public.complete_onboarding() IS
    'Marks has_completed_onboarding = TRUE on public.users for the calling active user and returns the updated status as JSON.';

REVOKE ALL ON FUNCTION public.complete_onboarding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_onboarding() TO authenticated;
