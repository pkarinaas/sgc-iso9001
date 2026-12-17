-- Migration: Allow Deleting DRAFT/REVIEWED Documents While Preserving Immutable audit_logs
-- Fixes ISO 9001 deletion of DRAFT and REVIEWED documents (both PDF and DOCX):
--   1. Drops any FK constraint on public.audit_logs referencing public.documents(id)
--      so PostgreSQL does not attempt an ON DELETE SET NULL update against immutable
--      audit_logs rows (preserving tr_prevent_audit_logs_mutation 100% intact).
--   2. Adds a PostgREST computed relationship public.documents(public.audit_logs)
--      so audit log queries embedding documents(code, title, version) continue working.
--   3. Preserves full audit logging for DOCUMENT_DELETED with OLD.id stored as an
--      immutable historical reference integer in public.audit_logs.document_id.
--   4. Enforces strict DELETE protection on public.documents via RLS and a BEFORE DELETE
--      trigger allowing deletion ONLY when status IN ('DRAFT', 'REVIEWED').

-- 1. Remove FK constraint(s) from public.audit_logs -> public.documents without touching immutability
DO $$
DECLARE
    v_constraint RECORD;
BEGIN
    FOR v_constraint IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class tbl ON tbl.oid = c.conrelid
        JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
        JOIN pg_class ref_tbl ON ref_tbl.oid = c.confrelid
        JOIN pg_namespace ref_ns ON ref_ns.oid = ref_tbl.relnamespace
        WHERE c.contype = 'f'
          AND ns.nspname = 'public'
          AND tbl.relname = 'audit_logs'
          AND ref_ns.nspname = 'public'
          AND ref_tbl.relname = 'documents'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS %I',
            v_constraint.conname
        );
    END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_document_created
    ON public.audit_logs (document_id, created_at DESC);

COMMENT ON COLUMN public.audit_logs.document_id IS
    'Immutable historical integer reference to public.documents(id). Stored without a cascading FK so deleting a DRAFT or REVIEWED document never updates or deletes existing audit_logs records.';

-- 2. PostgREST Computed Relationship: public.audit_logs -> public.documents
CREATE OR REPLACE FUNCTION public.documents(audit_row public.audit_logs)
RETURNS SETOF public.documents
ROWS 1
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT d.*
    FROM public.documents d
    WHERE d.id = audit_row.document_id;
$$;

GRANT EXECUTE ON FUNCTION public.documents(public.audit_logs) TO authenticated, service_role;

COMMENT ON FUNCTION public.documents(public.audit_logs) IS
    'PostgREST computed many-to-one relationship preserving documents(...) embedding on public.audit_logs after removing the FK constraint, while enforcing RLS on public.documents.';

-- 3. Preserve tr_documents_audit_log logging with OLD.id retained on DOCUMENT_DELETED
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
            OLD.id,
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

-- 4. Harden DELETE protection on public.documents (RLS + BEFORE DELETE trigger)
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    v_policy RECORD;
BEGIN
    FOR v_policy IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'documents'
          AND cmd = 'DELETE'
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS %I ON public.documents',
            v_policy.policyname
        );
    END LOOP;
END $$;

CREATE POLICY "documents_delete_policy"
ON public.documents
FOR DELETE
TO authenticated
USING (
    public.has_any_role(ARRAY['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'])
    AND status IN ('DRAFT', 'REVIEWED')
);

CREATE OR REPLACE FUNCTION public.prevent_controlled_document_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.status NOT IN ('DRAFT', 'REVIEWED') THEN
        RAISE EXCEPTION
            'ISO 9001 Control Violation: Documents in status % cannot be deleted. Only DRAFT or REVIEWED documents may be deleted.',
            OLD.status
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN OLD;
END;
$$;

COMMENT ON FUNCTION public.prevent_controlled_document_delete() IS
    'Enforces ISO 9001 document control by blocking DELETE operations on APPROVED, OBSOLETE, or DISCONTINUED documents even when triggered outside RLS.';

DROP TRIGGER IF EXISTS tr_documents_prevent_controlled_delete ON public.documents;
CREATE TRIGGER tr_documents_prevent_controlled_delete
BEFORE DELETE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.prevent_controlled_document_delete();

-- 5. Refresh PostgREST schema cache so the computed relationship is immediately recognized
NOTIFY pgrst, 'reload schema';
