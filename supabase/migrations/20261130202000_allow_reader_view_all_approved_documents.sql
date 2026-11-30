-- Migration: Allow Active READER Users to SELECT All APPROVED Internal Documents Across All Processes
-- Purpose:
--   1. Update documents_select_policy on public.documents so active READER users can view and download
--      all APPROVED internal documents across all laboratory processes (for Master List consultation).
--   2. Preserve strict process isolation for EDITOR, REVIEWER, and APPROVER, full visibility for ADMIN,
--      and terminal/workflow status boundaries (READER cannot view DRAFT, REVIEWED, OBSOLETE, or DISCONTINUED).
--   3. Keep document_acknowledgements, get_dashboard_metrics(), notifications, and reminders strictly
--      scoped to each reader's assigned processes.
--
-- Note on Storage (storage.objects):
--   Existing policy "storage_sgc_files_select_policy" (bucket_id = 'sgc-files' AND public.is_active_user())
--   already permits active READER users to view and download PDFs for all APPROVED documents in bucket sgc-files.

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
        )
    )
);
