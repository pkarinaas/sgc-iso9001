-- Migration: Fix Documents SELECT & UPDATE RLS Policies and Harden Auto-Obsolete Trigger

-- 1. Normalize public.user_has_process(TEXT) with trimmed case-insensitive matching
CREATE OR REPLACE FUNCTION public.user_has_process(target_process TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = auth.uid()
          AND u.is_active = TRUE
          AND target_process IS NOT NULL
          AND BTRIM(target_process) <> ''
          AND (
              EXISTS (
                  SELECT 1
                  FROM unnest(COALESCE(u.assigned_processes, ARRAY[]::TEXT[])) AS ap
                  WHERE LOWER(BTRIM(ap)) = LOWER(BTRIM(target_process))
              )
              OR LOWER(BTRIM(COALESCE(u.process_area, ''))) = LOWER(BTRIM(target_process))
          )
    );
$$;

COMMENT ON FUNCTION public.user_has_process(TEXT) IS
    'Returns TRUE if the active authenticated user is assigned to the given document process_area (trimmed, case-insensitive).';

GRANT EXECUTE ON FUNCTION public.user_has_process(TEXT) TO authenticated, service_role;

-- 2. Update public.documents SELECT RLS Policy (Role + Process Visibility Matrix)
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "documents_select_policy" ON public.documents;
CREATE POLICY "documents_select_policy"
ON public.documents
FOR SELECT
TO authenticated
USING (
    public.is_active_user()
    AND (
        public.has_role('ADMIN')
        OR (
            public.has_any_role(ARRAY['EDITOR', 'REVIEWER', 'APPROVER'])
            AND public.user_has_process(process_area)
        )
        OR (
            status = 'APPROVED'
            AND public.has_role('READER')
            AND public.user_has_process(process_area)
        )
    )
);

-- 3. Update public.documents UPDATE RLS Policy (Workflow Transitions & Process Isolation)
DROP POLICY IF EXISTS "documents_update_policy" ON public.documents;
CREATE POLICY "documents_update_policy"
ON public.documents
FOR UPDATE
TO authenticated
USING (
    public.is_active_user()
    AND status <> 'DISCONTINUED'
    AND (
        public.has_role('ADMIN')
        OR (
            public.has_role('EDITOR')
            AND status = 'DRAFT'
            AND public.user_has_process(process_area)
        )
        OR (
            public.has_role('REVIEWER')
            AND status IN ('DRAFT', 'REVIEWED')
            AND public.user_has_process(process_area)
        )
        OR (
            public.has_role('APPROVER')
            AND status IN ('REVIEWED', 'APPROVED')
            AND public.user_has_process(process_area)
        )
    )
)
WITH CHECK (
    public.is_active_user()
    AND (
        public.has_role('ADMIN')
        OR (
            public.has_role('EDITOR')
            AND status = 'DRAFT'
            AND public.user_has_process(process_area)
        )
        OR (
            public.has_role('REVIEWER')
            AND status IN ('DRAFT', 'REVIEWED')
            AND public.user_has_process(process_area)
        )
        OR (
            public.has_role('APPROVER')
            AND status IN ('DRAFT', 'REVIEWED', 'APPROVED', 'OBSOLETE', 'DISCONTINUED')
            AND public.user_has_process(process_area)
        )
    )
);

-- 4. Harden handle_auto_obsolete_documents() trigger function with empty search_path
CREATE OR REPLACE FUNCTION public.handle_auto_obsolete_documents()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'APPROVED' AND (OLD.status IS NULL OR OLD.status <> 'APPROVED') THEN
        IF NEW.code IS NOT NULL AND BTRIM(NEW.code) <> '' THEN
            UPDATE public.documents
            SET status = 'OBSOLETE',
                updated_at = pg_catalog.now()
            WHERE code = NEW.code
              AND status = 'APPROVED'
              AND id <> NEW.id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

GRANT EXECUTE ON FUNCTION public.handle_auto_obsolete_documents() TO authenticated, service_role;

DROP TRIGGER IF EXISTS tr_documents_auto_obsolete ON public.documents;
CREATE TRIGGER tr_documents_auto_obsolete
BEFORE UPDATE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.handle_auto_obsolete_documents();
