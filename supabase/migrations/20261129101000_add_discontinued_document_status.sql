-- Migration: Add DISCONTINUED Status to Documents Lifecycle, Transitions, RLS, and Audit Logs

-- 1. Update public.documents status CHECK constraint
ALTER TABLE public.documents
    DROP CONSTRAINT IF EXISTS check_document_status;

ALTER TABLE public.documents
    ADD CONSTRAINT check_document_status
    CHECK (status IN ('DRAFT', 'REVIEWED', 'APPROVED', 'OBSOLETE', 'DISCONTINUED'));

-- 2. Enforce valid document lifecycle status transitions and terminal states
CREATE OR REPLACE FUNCTION public.validate_document_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Allow metadata and backup-sync updates when status itself does not change
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NEW;
    END IF;

    -- Terminal states cannot transition to any other lifecycle status
    IF OLD.status = 'DISCONTINUED' THEN
        RAISE EXCEPTION 'Invalid status transition: DISCONTINUED is a terminal state and cannot transition to %.', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'OBSOLETE' THEN
        RAISE EXCEPTION 'Invalid status transition: OBSOLETE is a terminal state and cannot transition to %.', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    -- Transitioning to DISCONTINUED is permitted only from APPROVED by an active ADMIN or APPROVER
    IF NEW.status = 'DISCONTINUED' THEN
        IF OLD.status IS DISTINCT FROM 'APPROVED' THEN
            RAISE EXCEPTION 'Invalid status transition: only APPROVED documents can transition to DISCONTINUED (attempted from %).', OLD.status
                USING ERRCODE = 'check_violation';
        END IF;

        IF auth.uid() IS NOT NULL AND NOT public.has_any_role(ARRAY['ADMIN', 'APPROVER']) THEN
            RAISE EXCEPTION 'Permission denied: only active ADMIN or APPROVER users can discontinue an APPROVED document.'
                USING ERRCODE = 'insufficient_privilege';
        END IF;

        RETURN NEW;
    END IF;

    -- Preserve valid ISO 9001 lifecycle transitions
    IF OLD.status = 'DRAFT' AND NEW.status IN ('REVIEWED') THEN
        RETURN NEW;
    ELSIF OLD.status = 'REVIEWED' AND NEW.status IN ('DRAFT', 'APPROVED') THEN
        RETURN NEW;
    ELSIF OLD.status = 'APPROVED' AND NEW.status IN ('OBSOLETE', 'DISCONTINUED') THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Invalid status transition from % to %.', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
END;
$$;

COMMENT ON FUNCTION public.validate_document_status_transition() IS
    'Validates document lifecycle status transitions on public.documents, restricting DISCONTINUED to APPROVED -> DISCONTINUED by active ADMIN or APPROVER users and enforcing terminal immutability.';

GRANT EXECUTE ON FUNCTION public.validate_document_status_transition() TO authenticated, service_role;

DROP TRIGGER IF EXISTS tr_documents_validate_status_transition ON public.documents;
CREATE TRIGGER tr_documents_validate_status_transition
BEFORE UPDATE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.validate_document_status_transition();

-- 3. Update public.documents UPDATE and DELETE RLS policies (preserve SELECT visibility from SCRUM-126)
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "documents_update_policy" ON public.documents;
CREATE POLICY "documents_update_policy"
ON public.documents
FOR UPDATE
TO authenticated
USING (
    status <> 'DISCONTINUED'
    AND (
        public.has_role('ADMIN')
        OR (public.has_role('EDITOR') AND status = 'DRAFT')
        OR (public.has_role('REVIEWER') AND status IN ('DRAFT', 'REVIEWED'))
        OR (public.has_role('APPROVER') AND status IN ('REVIEWED', 'APPROVED'))
    )
)
WITH CHECK (
    (
        status IN ('OBSOLETE', 'DISCONTINUED')
        AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    )
    OR (
        status NOT IN ('OBSOLETE', 'DISCONTINUED')
        AND public.has_any_role(ARRAY['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'])
    )
);

DROP POLICY IF EXISTS "documents_delete_policy" ON public.documents;
CREATE POLICY "documents_delete_policy"
ON public.documents
FOR DELETE
TO authenticated
USING (
    public.has_any_role(ARRAY['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'])
    AND status IN ('DRAFT', 'REVIEWED')
);

-- 4. Extend public.audit_logs action CHECK constraint and document audit trigger
ALTER TABLE public.audit_logs
    DROP CONSTRAINT IF EXISTS check_audit_logs_action;

ALTER TABLE public.audit_logs
    ADD CONSTRAINT check_audit_logs_action CHECK (
        action IN (
            'DOCUMENT_CREATED',
            'VERSION_UPLOADED',
            'DOCUMENT_UPDATED',
            'STATUS_CHANGED',
            'DOCUMENT_APPROVED',
            'DOCUMENT_DISCONTINUED',
            'DOCUMENT_DELETED',
            'READ_ACKNOWLEDGED',
            'DRIVE_SYNC_SUCCESS',
            'DRIVE_SYNC_ERROR'
        )
    );

COMMENT ON COLUMN public.audit_logs.action IS
    'Categorized event identifier (DOCUMENT_CREATED, VERSION_UPLOADED, DOCUMENT_UPDATED, STATUS_CHANGED, DOCUMENT_APPROVED, DOCUMENT_DISCONTINUED, DOCUMENT_DELETED, READ_ACKNOWLEDGED, DRIVE_SYNC_SUCCESS, DRIVE_SYNC_ERROR).';

CREATE OR REPLACE FUNCTION public.log_document_audit_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_id UUID;
    v_action TEXT;
    v_changed_fields TEXT[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_actor_id := COALESCE(auth.uid(), NEW.creator_id);
        v_action := CASE
            WHEN COALESCE(NEW.version, 0) > 0 THEN 'VERSION_UPLOADED'
            ELSE 'DOCUMENT_CREATED'
        END;

        INSERT INTO public.audit_logs (user_id, document_id, action, details)
        VALUES (
            v_actor_id,
            NEW.id,
            v_action,
            jsonb_build_object(
                'document_code', NEW.code,
                'document_title', NEW.title,
                'document_version', NEW.version,
                'process_area', NEW.process_area,
                'new_status', NEW.status
            )
        );
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        v_actor_id := COALESCE(auth.uid(), NEW.updater_id, NEW.creator_id);

        -- Status transition event (including approvals, discontinuation, and auto-obsolescence)
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            v_action := CASE
                WHEN NEW.status = 'APPROVED' THEN 'DOCUMENT_APPROVED'
                WHEN NEW.status = 'DISCONTINUED' THEN 'DOCUMENT_DISCONTINUED'
                ELSE 'STATUS_CHANGED'
            END;

            INSERT INTO public.audit_logs (user_id, document_id, action, details)
            VALUES (
                v_actor_id,
                NEW.id,
                v_action,
                jsonb_build_object(
                    'document_code', NEW.code,
                    'document_title', NEW.title,
                    'document_version', NEW.version,
                    'process_area', NEW.process_area,
                    'old_status', OLD.status,
                    'new_status', NEW.status
                )
            );
        END IF;

        -- Document metadata update event
        IF NEW.title IS DISTINCT FROM OLD.title
           OR NEW.code IS DISTINCT FROM OLD.code
           OR NEW.process_area IS DISTINCT FROM OLD.process_area THEN
            v_changed_fields := ARRAY[]::TEXT[];
            IF NEW.title IS DISTINCT FROM OLD.title THEN
                v_changed_fields := array_append(v_changed_fields, 'title');
            END IF;
            IF NEW.code IS DISTINCT FROM OLD.code THEN
                v_changed_fields := array_append(v_changed_fields, 'code');
            END IF;
            IF NEW.process_area IS DISTINCT FROM OLD.process_area THEN
                v_changed_fields := array_append(v_changed_fields, 'process_area');
            END IF;

            INSERT INTO public.audit_logs (user_id, document_id, action, details)
            VALUES (
                v_actor_id,
                NEW.id,
                'DOCUMENT_UPDATED',
                jsonb_build_object(
                    'document_code', NEW.code,
                    'document_title', NEW.title,
                    'document_version', NEW.version,
                    'process_area', NEW.process_area,
                    'old_code', OLD.code,
                    'old_title', OLD.title,
                    'old_process_area', OLD.process_area,
                    'changed_fields', to_jsonb(v_changed_fields)
                )
            );
        END IF;

        -- Google Drive backup completion or failure event
        IF NEW.drive_sync_status IS DISTINCT FROM OLD.drive_sync_status THEN
            IF NEW.drive_sync_status = 'SYNCED' THEN
                INSERT INTO public.audit_logs (user_id, document_id, action, details)
                VALUES (
                    auth.uid(),
                    NEW.id,
                    'DRIVE_SYNC_SUCCESS',
                    jsonb_build_object(
                        'document_code', NEW.code,
                        'document_title', NEW.title,
                        'document_version', NEW.version,
                        'drive_file_id', NEW.drive_file_id,
                        'drive_synced_at', NEW.drive_synced_at
                    )
                );
            ELSIF NEW.drive_sync_status = 'ERROR' THEN
                INSERT INTO public.audit_logs (user_id, document_id, action, details)
                VALUES (
                    auth.uid(),
                    NEW.id,
                    'DRIVE_SYNC_ERROR',
                    jsonb_build_object(
                        'document_code', NEW.code,
                        'document_title', NEW.title,
                        'document_version', NEW.version,
                        'drive_sync_error', NEW.drive_sync_error
                    )
                );
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        v_actor_id := COALESCE(auth.uid(), OLD.updater_id, OLD.creator_id);

        INSERT INTO public.audit_logs (user_id, document_id, action, details)
        VALUES (
            v_actor_id,
            NULL,
            'DOCUMENT_DELETED',
            jsonb_build_object(
                'deleted_document_id', OLD.id,
                'document_code', OLD.code,
                'document_title', OLD.title,
                'document_version', OLD.version,
                'process_area', OLD.process_area,
                'old_status', OLD.status
            )
        );
        RETURN OLD;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS tr_documents_audit_log ON public.documents;
CREATE TRIGGER tr_documents_audit_log
AFTER INSERT OR UPDATE OR DELETE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.log_document_audit_event();
