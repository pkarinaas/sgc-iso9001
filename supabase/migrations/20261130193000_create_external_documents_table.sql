-- Migration: Create External Documents Repository Table, RLS Policies, and Storage Rules

-- 1. Create public.external_documents table
CREATE TABLE IF NOT EXISTS public.external_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CONSTRAINT check_external_documents_title_not_empty CHECK (BTRIM(title) <> ''),
    provider TEXT NOT NULL CONSTRAINT check_external_documents_provider_not_empty CHECK (BTRIM(provider) <> ''),
    process_area TEXT NOT NULL CONSTRAINT check_external_documents_process_area_not_empty CHECK (BTRIM(process_area) <> ''),
    file_path TEXT NOT NULL CONSTRAINT check_external_documents_file_path_not_empty CHECK (BTRIM(file_path) <> ''),
    file_name TEXT,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CONSTRAINT check_external_documents_status CHECK (status IN ('ACTIVE', 'DISCONTINUED')),
    uploaded_by UUID NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.external_documents IS
    'Controlled repository of external documents (manuals, reagent inserts, third-party lab instructions) without internal approval workflows or reading acknowledgements.';
COMMENT ON COLUMN public.external_documents.id IS
    'Unique UUID identifier for the external document (matching modern SGC tables such as processes, notifications, and audit_logs).';
COMMENT ON COLUMN public.external_documents.title IS
    'Document title displayed in the external documents repository.';
COMMENT ON COLUMN public.external_documents.provider IS
    'Originating supplier, manufacturer, or external organization.';
COMMENT ON COLUMN public.external_documents.process_area IS
    'Laboratory process code or identifier associated with the external document.';
COMMENT ON COLUMN public.external_documents.file_path IS
    'Relative object path inside Supabase Storage bucket sgc-files (prefixed with external/).';
COMMENT ON COLUMN public.external_documents.file_name IS
    'Original PDF filename for UI display and download.';
COMMENT ON COLUMN public.external_documents.status IS
    'Lifecycle status for external documents (ACTIVE or DISCONTINUED).';
COMMENT ON COLUMN public.external_documents.uploaded_by IS
    'UUID of the ADMIN or APPROVER user who uploaded the external document.';
COMMENT ON COLUMN public.external_documents.created_at IS
    'Timestamp when the external document was created.';
COMMENT ON COLUMN public.external_documents.updated_at IS
    'Timestamp when the external document was last updated.';

-- 2. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_external_documents_status
    ON public.external_documents (status);

CREATE INDEX IF NOT EXISTS idx_external_documents_process_area
    ON public.external_documents (process_area);

CREATE INDEX IF NOT EXISTS idx_external_documents_provider
    ON public.external_documents (provider);

CREATE INDEX IF NOT EXISTS idx_external_documents_uploaded_by
    ON public.external_documents (uploaded_by);

CREATE INDEX IF NOT EXISTS idx_external_documents_created_at
    ON public.external_documents (created_at DESC);

-- 3. Automatic updated_at Trigger Function (SECURITY DEFINER, safe empty search_path)
CREATE OR REPLACE FUNCTION public.handle_external_documents_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_external_documents_updated_at() IS
    'Automatically updates updated_at before any row modification on public.external_documents.';

GRANT EXECUTE ON FUNCTION public.handle_external_documents_updated_at() TO authenticated, service_role;

DROP TRIGGER IF EXISTS tr_external_documents_updated_at ON public.external_documents;
CREATE TRIGGER tr_external_documents_updated_at
BEFORE UPDATE ON public.external_documents
FOR EACH ROW
EXECUTE FUNCTION public.handle_external_documents_updated_at();

-- 4. Role Grants & Row Level Security Policies on public.external_documents
REVOKE ALL ON public.external_documents FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_documents TO authenticated;
GRANT ALL ON public.external_documents TO service_role;

ALTER TABLE public.external_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "external_documents_select_policy" ON public.external_documents;
CREATE POLICY "external_documents_select_policy"
ON public.external_documents
FOR SELECT
TO authenticated
USING (
    public.is_active_user()
);

DROP POLICY IF EXISTS "external_documents_insert_policy" ON public.external_documents;
CREATE POLICY "external_documents_insert_policy"
ON public.external_documents
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    AND uploaded_by = auth.uid()
);

DROP POLICY IF EXISTS "external_documents_update_policy" ON public.external_documents;
CREATE POLICY "external_documents_update_policy"
ON public.external_documents
FOR UPDATE
TO authenticated
USING (
    public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
)
WITH CHECK (
    public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
);

DROP POLICY IF EXISTS "external_documents_delete_policy" ON public.external_documents;
CREATE POLICY "external_documents_delete_policy"
ON public.external_documents
FOR DELETE
TO authenticated
USING (
    public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
);

-- 5. Storage Policies on storage.objects (bucket 'sgc-files', prefix 'external/')
-- Preserves all existing storage_sgc_files_* policies for internal documents while strictly
-- restricting writes/updates/deletes under external/% to active ADMIN and APPROVER users.
DROP POLICY IF EXISTS "storage_external_documents_select_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_select_policy"
ON storage.objects
FOR SELECT
TO authenticated
USING (
    bucket_id = 'sgc-files'
    AND name LIKE 'external/%'
    AND public.is_active_user()
);

DROP POLICY IF EXISTS "storage_external_documents_insert_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_insert_policy"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'sgc-files'
    AND name LIKE 'external/%'
    AND public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
);

DROP POLICY IF EXISTS "storage_external_documents_update_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_update_policy"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
    bucket_id = 'sgc-files'
    AND name LIKE 'external/%'
    AND public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
)
WITH CHECK (
    bucket_id = 'sgc-files'
    AND name LIKE 'external/%'
    AND public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
);

DROP POLICY IF EXISTS "storage_external_documents_delete_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_delete_policy"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'sgc-files'
    AND name LIKE 'external/%'
    AND public.is_active_user()
    AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
);

-- Restrictive policies ensure existing permissive storage_sgc_files_* policies (which permit EDITOR/REVIEWER
-- writes on internal files) cannot grant write/modify/delete access inside sgc-files/external/.
DROP POLICY IF EXISTS "storage_external_documents_restrict_insert_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_restrict_insert_policy"
ON storage.objects
AS RESTRICTIVE
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id <> 'sgc-files'
    OR COALESCE(name, '') NOT LIKE 'external/%'
    OR (
        public.is_active_user()
        AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    )
);

DROP POLICY IF EXISTS "storage_external_documents_restrict_update_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_restrict_update_policy"
ON storage.objects
AS RESTRICTIVE
FOR UPDATE
TO authenticated
USING (
    bucket_id <> 'sgc-files'
    OR COALESCE(name, '') NOT LIKE 'external/%'
    OR (
        public.is_active_user()
        AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    )
)
WITH CHECK (
    bucket_id <> 'sgc-files'
    OR COALESCE(name, '') NOT LIKE 'external/%'
    OR (
        public.is_active_user()
        AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    )
);

DROP POLICY IF EXISTS "storage_external_documents_restrict_delete_policy" ON storage.objects;
CREATE POLICY "storage_external_documents_restrict_delete_policy"
ON storage.objects
AS RESTRICTIVE
FOR DELETE
TO authenticated
USING (
    bucket_id <> 'sgc-files'
    OR COALESCE(name, '') NOT LIKE 'external/%'
    OR (
        public.is_active_user()
        AND public.has_any_role(ARRAY['ADMIN', 'APPROVER'])
    )
);
