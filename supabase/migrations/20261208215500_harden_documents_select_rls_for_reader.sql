-- Migration: Harden public.documents SELECT RLS Against Residual Permissive Policies for READER
-- Purpose:
--   1. Dynamically drop every existing FOR SELECT policy on public.documents (including any
--      legacy/manual permissive policy such as "Permitir lectura de documentos a usuarios autenticados"
--      using USING (true)) so PostgreSQL OR-combination cannot expose DRAFT/REVIEWED rows to READER.
--   2. Normalize public.get_current_user_roles() using UPPER(BTRIM(r.name::TEXT)) while preserving
--      the active user check (u.is_active = TRUE).
--   3. Recreate "documents_select_policy" as the sole FOR SELECT policy on public.documents:
--      - Active ADMIN: all documents.
--      - Active EDITOR / REVIEWER / APPROVER with user_has_process(process_area): assigned processes.
--      - Active READER: strictly status = 'APPROVED'.

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_relations ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.get_current_user_roles()
RETURNS TEXT[]
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(
        ARRAY_AGG(UPPER(BTRIM(r.name::TEXT)) ORDER BY r.id),
        ARRAY[]::TEXT[]
    )
    FROM public.user_roles ur
    JOIN public.users u ON u.id = ur.user_id
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid()
      AND u.is_active = TRUE;
$$;

COMMENT ON FUNCTION public.get_current_user_roles() IS
    'Returns the normalized uppercase active role names assigned to auth.uid() as a TEXT array.';

GRANT EXECUTE ON FUNCTION public.get_current_user_roles() TO authenticated, service_role;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'documents'
          AND cmd = 'SELECT'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.documents', pol.policyname);
    END LOOP;
END;
$$;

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
        )
    )
);
