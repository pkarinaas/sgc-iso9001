/** Allowed lifecycle statuses for controlled external documents. */
export type ExternalDocumentStatus = 'ACTIVE' | 'DISCONTINUED';

/** Embedded uploader user details joined from `public.users!uploaded_by`. */
export interface ExternalDocumentUploader {
  full_name: string | null;
  email: string | null;
}

/** Represents a row from `public.external_documents` enriched with uploader metadata. */
export interface ExternalDocument {
  id: string;
  title: string;
  provider: string;
  process_area: string;
  file_path: string;
  file_name: string | null;
  status: ExternalDocumentStatus;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  uploader_name: string;
  uploader_email?: string | null;
}

/** Filter state applied to the External Documents table. */
export interface ExternalDocumentFilters {
  search: string;
  provider: string | null;
  processArea: string | null;
  status: ExternalDocumentStatus | null;
}
