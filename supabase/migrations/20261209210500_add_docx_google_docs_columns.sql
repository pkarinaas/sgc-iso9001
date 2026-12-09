-- Migration: Add DOCX Source Format and Google Docs Integration Columns to public.documents

-- 1. Add source_format and Google Docs metadata columns idempotently
ALTER TABLE public.documents
    ADD COLUMN IF NOT EXISTS source_format TEXT NOT NULL DEFAULT 'PDF',
    ADD COLUMN IF NOT EXISTS google_doc_id TEXT NULL,
    ADD COLUMN IF NOT EXISTS google_doc_url TEXT NULL,
    ADD COLUMN IF NOT EXISTS docx_drive_file_id TEXT NULL;

-- 2. Allow file_url to be NULL for DOCX drafts authored in Google Docs before PDF snapshot generation
ALTER TABLE public.documents
    ALTER COLUMN file_url DROP NOT NULL;

-- 3. Enforce data integrity constraints idempotently
ALTER TABLE public.documents
    DROP CONSTRAINT IF EXISTS chk_documents_source_format;

ALTER TABLE public.documents
    ADD CONSTRAINT chk_documents_source_format
    CHECK (source_format IN ('PDF', 'DOCX'));

ALTER TABLE public.documents
    DROP CONSTRAINT IF EXISTS chk_documents_source_artifact;

ALTER TABLE public.documents
    ADD CONSTRAINT chk_documents_source_artifact
    CHECK (
        (source_format = 'PDF' AND file_url IS NOT NULL)
        OR (source_format = 'DOCX' AND (google_doc_id IS NOT NULL OR file_url IS NOT NULL))
    );

ALTER TABLE public.documents
    DROP CONSTRAINT IF EXISTS chk_documents_google_doc_url;

ALTER TABLE public.documents
    ADD CONSTRAINT chk_documents_google_doc_url
    CHECK (google_doc_url IS NULL OR google_doc_url ~ '^https://docs\.google\.com/');

-- 4. Support and partial indexes for Google Docs lookup and source format filtering
CREATE INDEX IF NOT EXISTS idx_documents_google_doc_id
    ON public.documents (google_doc_id)
    WHERE google_doc_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_documents_source_format
    ON public.documents (source_format);

-- 5. Column documentation comments (ISO 9001 DOCX -> Google Docs -> PDF workflow)
COMMENT ON COLUMN public.documents.source_format IS
    'Authoring source format of the controlled document (''PDF'' for direct PDF uploads, ''DOCX'' for Word drafts edited via Google Docs). Defaults to ''PDF''.';

COMMENT ON COLUMN public.documents.google_doc_id IS
    'Google Docs file ID generated when importing a DOCX draft for collaborative editing and review.';

COMMENT ON COLUMN public.documents.google_doc_url IS
    'Canonical Google Docs editor/viewer URL (https://docs.google.com/...) for the living DOCX draft prior to official PDF freeze.';

COMMENT ON COLUMN public.documents.docx_drive_file_id IS
    'Google Drive file ID for the archived editable .docx backup exported alongside the official PDF upon approval.';
