/**
 * Domain models for the Document Repository.
 * These interfaces mirror the public.documents table in Supabase.
 */

/** Allowed lifecycle states for a controlled document. */
export type DocumentStatus = 'DRAFT' | 'REVIEWED' | 'APPROVED' | 'OBSOLETE' | 'DISCONTINUED';

/** Supported source upload formats for controlled documents. */
export type DocumentSourceFormat = 'PDF' | 'DOCX';

/** Allowed Google Drive synchronization states for an approved document. */
export type DriveSyncStatus = 'PENDING' | 'SYNCED' | 'ERROR';

/** Allowed hierarchical link classifications in `public.document_relations`. */
export type DocumentRelationType = 'CHILD_DOCUMENT' | 'RECORD';

/** Represents a row in the `public.document_relations` table. */
export interface DocumentRelation {
  id: string;
  parent_document_id: number;
  child_document_id: number;
  relation_type: DocumentRelationType;
  created_at: string;
  created_by: string | null;
}

/** Lightweight child document projection hydrated inside `Document.child_documents`. */
export interface RelatedDocumentSummary {
  id: number;
  code: string;
  title: string;
  version: number;
  status: DocumentStatus;
  file_url: string | null;
  process_area: string | null;
  relation_type: DocumentRelationType;
}

/** Subset of Google Drive backup tracking fields returned when polling sync status. */
export interface DriveSyncSnapshot {
  drive_sync_status: DriveSyncStatus | null;
  drive_file_id: string | null;
  drive_sync_error: string | null;
  drive_synced_at: string | null;
}

/** Parameters required to import a `.docx` draft into Google Docs via Edge Function. */
export interface ImportDocxParams {
  file: File;
  title: string;
  code?: string;
  process_area: string;
  version?: number | string;
}

/** Structured JSON payload returned by the `import-docx-to-google-docs` Edge Function. */
export interface ImportDocxResponse {
  google_doc_id: string;
  google_doc_url: string;
  drive_file_name: string;
  permission_mode: string;
  permissions_applied: number;
  warnings: string[];
}

/** Optional lifecycle callbacks for `DocumentService.createDocument`. */
export interface CreateDocumentOptions {
  onProgressStep?: (stepMessage: string) => void;
  onImportWarnings?: (warnings: string[]) => void;
}

/** Represents a row in the public.documents table. */
export interface Document {
  id: string;
  /** Code assigned to the document (e.g. "SGC-PR-001"). */
  code: string;
  title: string;
  /** Document version number. */
  version: number;
  /** Current state in the approval lifecycle. */
  status: DocumentStatus;
  /** Process or operational area to which this document belongs. */
  process_area?: string | null;
  /** Supabase Storage URL for the uploaded file, or null if not yet uploaded. */
  file_url: string | null;
  /** Original authoring format of the document (`'PDF'` or `'DOCX'`). */
  source_format?: DocumentSourceFormat;
  /** Google Docs file ID when the draft was imported from a `.docx` file. */
  google_doc_id?: string | null;
  /** Direct Google Docs editor URL for collaborative `.docx` drafts. */
  google_doc_url?: string | null;
  /** Google Drive file ID of the archived `.docx` backup created upon approval. */
  docx_drive_file_id?: string | null;
  /** UUID of the user who created this document. */
  creator_id: string;
  /** UUID of the user who last updated this document. */
  updater_id?: string | null;
  /** Google Drive backup synchronization state for approved documents. */
  drive_sync_status?: DriveSyncStatus | null;
  /** Google Drive file ID returned upon successful backup upload. */
  drive_file_id?: string | null;
  /** Concise error message captured if the last Google Drive sync failed. */
  drive_sync_error?: string | null;
  /** ISO timestamp when the document PDF was last successfully backed up to Drive. */
  drive_synced_at?: string | null;
  /** Child documents associated to this parent document via `public.document_relations`. */
  child_documents?: RelatedDocumentSummary[];
  /** Direct parent document IDs referencing this document as a child. */
  parent_document_ids?: number[];
  created_at: string;
  updated_at: string;
}

/** Represents a row in the public.document_acknowledgements table. */
export interface DocumentAcknowledgement {
  id: string;
  document_id: string | number;
  user_id: string;
  acknowledged_at?: string;
  signature_hash?: string | null;
}
