import { Injectable, signal } from '@angular/core';
import { supabase } from '../supabase/supabase.client';
import type {
  CreateDocumentOptions,
  Document,
  DocumentAcknowledgement,
  DocumentRelation,
  DocumentRelationType,
  DocumentSourceFormat,
  DocumentStatus,
  DriveSyncSnapshot,
  DriveSyncStatus,
  ImportDocxParams,
  ImportDocxResponse,
  RelatedDocumentSummary,
} from '../models/document.model';
import type { DashboardMetrics } from '../models/dashboard.model';
import { PDFDocument, rgb, degrees, StandardFonts } from 'pdf-lib';

const DOCUMENT_WITH_RELATIONS_SELECT = `
  *,
  outgoing_relations:document_relations!document_relations_parent_document_id_fkey(
    relation_type,
    child_document:documents!document_relations_child_document_id_fkey(
      id,
      code,
      title,
      version,
      status,
      file_url,
      process_area
    )
  ),
  incoming_relations:document_relations!document_relations_child_document_id_fkey(
    parent_document_id
  )
`;

interface RawOutgoingRelationRow {
  relation_type?: DocumentRelationType | null;
  child_document?: {
    id?: number | string | null;
    code?: string | null;
    title?: string | null;
    version?: number | null;
    status?: DocumentStatus | null;
    file_url?: string | null;
    process_area?: string | null;
  } | null;
}

interface RawIncomingRelationRow {
  parent_document_id?: number | string | null;
}

type RawDocumentWithRelations = Document & {
  outgoing_relations?: RawOutgoingRelationRow[] | null;
  incoming_relations?: RawIncomingRelationRow[] | null;
};

interface RawVersionedOutgoingRow {
  child_document_id?: number | string | null;
  relation_type?: DocumentRelationType | null;
}

interface RawVersionedIncomingRow {
  parent_document_id?: number | string | null;
  relation_type?: DocumentRelationType | null;
  parent_document?: { status?: DocumentStatus | string | null } | { status?: DocumentStatus | string | null }[] | null;
}

interface PostgrestErrorLike {
  code?: string;
  message?: string;
}

interface EdgeFunctionResponseLike {
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
  clone?: () => EdgeFunctionResponseLike;
}

interface EdgeFunctionErrorLike {
  name?: string;
  message?: string;
  context?: unknown;
}

/** Structured JSON payload returned by the `approve-google-doc` Edge Function. */
export interface ApproveGoogleDocResult {
  document_id: number;
  status: DocumentStatus;
  file_url: string;
  drive_file_id: string;
  docx_drive_file_id?: string | null;
  pdf_drive_name: string;
  docx_drive_name?: string | null;
  pdf_read_only_applied?: boolean;
  read_only_applied: boolean;
  permissions_downgraded: number;
  warnings: string[];
}

const PDF_MIME_TYPE = 'application/pdf';
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const GENERIC_BINARY_MIME_TYPE = 'application/octet-stream';

/**
 * Detects whether an uploaded file is a supported PDF or Word (`.docx`) document
 * by checking both its file extension (case-insensitive) and MIME type (allowing
 * empty or `application/octet-stream` MIME types only when the extension matches).
 *
 * @param file - File metadata containing `name` and `type`.
 * @returns `'PDF'`, `'DOCX'`, or `null` if the format is unsupported.
 */
export function detectDocumentSourceFormat(
  file: Pick<File, 'name' | 'type'>,
): DocumentSourceFormat | null {
  const lowerName = (file.name ?? '').trim().toLowerCase();
  const mimeType = (file.type ?? '').trim().toLowerCase();
  const isGenericMime = mimeType === '' || mimeType === GENERIC_BINARY_MIME_TYPE;

  if (lowerName.endsWith('.pdf') && (mimeType === PDF_MIME_TYPE || isGenericMime)) {
    return 'PDF';
  }

  if (lowerName.endsWith('.docx') && (mimeType === DOCX_MIME_TYPE || isGenericMime)) {
    return 'DOCX';
  }

  return null;
}

const WATERMARK_TIMEZONE = 'America/Argentina/Cordoba';
const WATERMARK_ANGLE_DEGREES = 35;
const WATERMARK_MAX_FONT_SIZE = 26;
const WATERMARK_MIN_FONT_SIZE = 10;
const WATERMARK_SAFE_MARGIN_RATIO = 0.84;
const WATERMARK_LINE_HEIGHT_MULTIPLIER = 1.45;

/**
 * Formats a date as zero-padded `DD/MM/YYYY` in the Argentina timezone (`America/Argentina/Cordoba`,
 * UTC-3 without DST) so downloaded PDF watermarks never shift day due to UTC offsets.
 *
 * @param date - Date instance to format (defaults to current timestamp).
 * @returns Zero-padded date string formatted as `DD/MM/YYYY`.
 */
export function formatWatermarkDate(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('es-AR', {
    timeZone: WATERMARK_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);

  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  const month = parts.find((part) => part.type === 'month')?.value ?? '';
  const year = parts.find((part) => part.type === 'year')?.value ?? '';
  return `${day}/${month}/${year}`;
}

/**
 * Builds the Spanish PDF watermark legend containing the Argentina download date.
 *
 * @param date - Date instance stamped into the legend (defaults to current timestamp).
 * @returns Full ISO 9001 non-controlled copy legend in Spanish.
 */
export function buildWatermarkText(date: Date = new Date()): string {
  return `Copia no controlada, válida sólo para el día ${formatWatermarkDate(date)}, destruir pasada esa fecha.`;
}

/**
 * Splits the watermark legend into balanced lines for clean diagonal fitting across
 * WinAnsi-encoded PDF pages without clipping margins on portrait or landscape layouts.
 *
 * @param watermarkText - Full watermark legend returned by `buildWatermarkText`.
 * @returns Ordered lines preserving trailing commas on intermediate segments.
 */
export function buildWatermarkLines(watermarkText: string): readonly string[] {
  const segments = watermarkText.split(', ');
  if (segments.length <= 1) {
    return [watermarkText];
  }

  return segments.map((segment, index) =>
    index < segments.length - 1 ? `${segment.trim()},` : segment.trim(),
  );
}

/**
 * DocumentService manages the reactive state for the Document Repository feature.
 *
 * All state is exposed as read-only Angular Signals so that components can
 * bind directly without manual subscriptions.
 */
@Injectable({ providedIn: 'root' })
export class DocumentService {
  // State signals (writable internally, read-only externally)

  private readonly _documents = signal<Document[]>([]);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  /** Direct Supabase client instance reference. */
  readonly supabase = supabase;

  /** List of documents returned by the last successful `loadDocuments()` call. */
  readonly documents = this._documents.asReadonly();

  /** True while the Supabase request is in-flight. */
  readonly loading = this._loading.asReadonly();

  /** Contains the error message of the last failed request, or null. */
  readonly error = this._error.asReadonly();

  // Data-writing methods

  /**
   * Deletes a `DRAFT` or `REVIEWED` document from `public.documents` by its ID and
   * removes its backing PDF object from Storage when `file_url` is present (skipping
   * Storage cleanup safely for `.docx` drafts whose `file_url` is `null`).
   *
   * @param id - The ID of the document to delete.
   * @throws Error with a localized Spanish message if deletion fails or is blocked by RLS/triggers.
   */
  async deleteDocument(id: number | string): Promise<void> {
    const existingDoc = this._documents().find((doc) => String(doc.id) === String(id));
    const fileUrlToRemove = existingDoc?.file_url ?? null;

    const { error } = await supabase.from('documents').delete().eq('id', id);

    if (error) {
      throw new Error(this.translateDeleteError(error));
    }

    if (fileUrlToRemove) {
      const storagePath = this.extractFilePath(fileUrlToRemove);
      if (storagePath) {
        try {
          await supabase.storage.from('sgc-files').remove([storagePath]);
        } catch (storageError) {
          console.error('Error removing deleted document PDF from storage:', storageError);
        }
      }
    }
  }

  /**
   * Updates the lifecycle status of a document in `public.documents`.
   *
   * Side effects:
   * - When transitioning to `'APPROVED'`, sets `drive_sync_status: 'PENDING'` and clears
   *   `drive_sync_error` so the `sync-document-to-drive` webhook backs up the approved PDF.
   * - Database trigger `on_document_workflow_update` automatically inserts deduplicated
   *   in-app/email notifications for active process assignees (except terminal states).
   *
   * @param id - The ID of the document to update.
   * @param status - The new lifecycle status.
   * @throws Error with localized Spanish message if DB update or RLS check fails.
   */
  async updateDocumentStatus(id: number | string, status: DocumentStatus): Promise<void> {
    const updatePayload: {
      status: DocumentStatus;
      drive_sync_status?: DriveSyncStatus;
      drive_sync_error?: null;
    } =
      status === 'APPROVED'
        ? { status, drive_sync_status: 'PENDING', drive_sync_error: null }
        : { status };

    const { error } = await supabase.from('documents').update(updatePayload).eq('id', id);

    if (error) {
      throw new Error(
        `Error al actualizar el estado del documento: ${this.translateDatabaseError(error.message)}`,
      );
    }
  }

  /**
   * Updates an existing document's metadata (title, code, process_area) in `public.documents`.
   *
   * @param id - The ID of the document to update.
   * @param metadata - Partial document metadata containing fields to update.
   * @throws Error with a user-friendly message if DB update fails.
   */
  async updateDocument(id: number | string, metadata: Partial<Document>): Promise<void> {
    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (metadata.title !== undefined) {
      updatePayload['title'] = metadata.title.trim();
    }
    if (metadata.code !== undefined) {
      updatePayload['code'] = metadata.code?.trim() || null;
    }
    if (metadata.process_area !== undefined) {
      updatePayload['process_area'] = metadata.process_area || null;
    }

    const { error } = await supabase.from('documents').update(updatePayload).eq('id', id);

    if (error) {
      throw new Error(
        `Error al actualizar el documento: ${this.translateDatabaseError(error.message)}`,
      );
    }
  }

  /**
   * Resets a document's Google Drive synchronization status to `'PENDING'` in `public.documents`
   * so the database webhook re-triggers a backup upload, while optimistically updating local state.
   *
   * @param documentId - The ID of the document to retry syncing.
   * @throws Error with translated details if the Supabase update fails.
   */
  async retryDriveSync(documentId: number | string): Promise<void> {
    const previousDocuments = this._documents();
    const targetId = String(documentId);
    const targetDoc = previousDocuments.find((doc) => String(doc.id) === targetId);

    if (targetDoc && !targetDoc.file_url) {
      throw new Error(
        'El documento aún no tiene un archivo PDF disponible para respaldar en Google Drive.',
      );
    }

    this._documents.update((docs) =>
      docs.map((doc) =>
        String(doc.id) === targetId
          ? { ...doc, drive_sync_status: 'PENDING', drive_sync_error: null }
          : doc,
      ),
    );

    const { error } = await supabase
      .from('documents')
      .update({
        drive_sync_status: 'PENDING',
        drive_sync_error: null,
      })
      .eq('id', documentId);

    if (error) {
      this._documents.set(previousDocuments);
      throw new Error(
        `No se pudo iniciar el reintento de respaldo: ${this.translateDatabaseError(error.message)}`,
      );
    }
  }

  /**
   * Fetches the latest Google Drive backup status columns for a single document.
   * Returns `null` if the query fails so callers can safely continue or stop polling.
   *
   * @param documentId - The ID of the document to query.
   * @returns Latest Drive sync tracking snapshot, or `null` on error.
   */
  async getDriveSyncStatus(documentId: number | string): Promise<DriveSyncSnapshot | null> {
    const { data, error } = await supabase
      .from('documents')
      .select('drive_sync_status, drive_file_id, drive_sync_error, drive_synced_at')
      .eq('id', documentId)
      .single();

    if (error || !data) {
      if (error) {
        console.error('Error polling Google Drive sync status:', error.message);
      }
      return null;
    }

    const row = data as Partial<DriveSyncSnapshot>;
    return {
      drive_sync_status: (row.drive_sync_status ?? null) as DriveSyncStatus | null,
      drive_file_id: row.drive_file_id ?? null,
      drive_sync_error: row.drive_sync_error ?? null,
      drive_synced_at: row.drive_synced_at ?? null,
    };
  }

  /**
   * Patches a single document row inside the local `documents` signal with fresh
   * Google Drive synchronization fields without reloading the full table.
   *
   * @param documentId - The ID of the document to patch.
   * @param snapshot - Latest Drive sync fields retrieved from Supabase.
   */
  updateLocalDriveSyncState(documentId: number | string, snapshot: DriveSyncSnapshot): void {
    const targetId = String(documentId);
    this._documents.update((docs) =>
      docs.map((doc) =>
        String(doc.id) === targetId
          ? {
              ...doc,
              drive_sync_status: snapshot.drive_sync_status,
              drive_file_id: snapshot.drive_file_id,
              drive_sync_error:
                snapshot.drive_sync_status === 'SYNCED' ? null : snapshot.drive_sync_error,
              drive_synced_at: snapshot.drive_synced_at,
            }
          : doc,
      ),
    );
  }

  /**
   * Fetches approved documents belonging to the specified user's assigned process areas
   * that have not yet been acknowledged by the user.
   *
   * @param userId - UUID of the authenticated user.
   * @param userAreas - Array of process areas assigned to the user.
   * @returns Array of pending unacknowledged Document objects.
   */
  async getPendingDocuments(
    userId: string,
    userAreas: string[],
    userRoles?: readonly string[],
  ): Promise<Document[]> {
    const normalizedAreas = Array.from(
      new Set(userAreas.map((area) => area.trim()).filter((area) => area.length > 0)),
    );
    if (!userId || normalizedAreas.length === 0) {
      return [];
    }

    if (userRoles !== undefined) {
      const isReader = userRoles.some((role) => role.trim().toUpperCase() === 'READER');
      if (!isReader) {
        return [];
      }
    }

    // Query approved documents in user's assigned processes
    const { data: approvedDocs, error: docError } = await supabase
      .from('documents')
      .select('*')
      .eq('status', 'APPROVED')
      .in('process_area', normalizedAreas)
      .order('updated_at', { ascending: false });

    if (docError || !approvedDocs || approvedDocs.length === 0) {
      return [];
    }

    // Query acknowledgements for this user
    const { data: acks, error: ackError } = await supabase
      .from('document_acknowledgements')
      .select('document_id')
      .eq('user_id', userId);

    if (ackError) {
      return approvedDocs as Document[];
    }

    // Filter documents keeping only those not in acknowledgements
    const ackDocIds = new Set(
      (acks ?? []).map((ack: { document_id: number | string }) => String(ack.document_id)),
    );

    return (approvedDocs as Document[]).filter(
      (doc) => doc.status === 'APPROVED' && !ackDocIds.has(String(doc.id)),
    );
  }

  /**
   * Records a user's mandatory reading acknowledgement for a document in
   * `public.document_acknowledgements`.
   *
   * @param documentId - The ID of the acknowledged document.
   * @param userId - The ID of the acknowledging user.
   * @returns Supabase response or inserted acknowledgement record.
   * @throws Error if documentId or userId is missing or if DB insertion fails.
   */
  async acknowledgeDocument(
    documentId: string | number,
    userId: string,
  ): Promise<DocumentAcknowledgement[] | null> {
    if (!documentId || !userId) {
      throw new Error('Faltan datos obligatorios para confirmar la lectura.');
    }

    const { data, error } = await this.supabase
      .from('document_acknowledgements')
      .insert({ document_id: documentId, user_id: userId })
      .select();

    if (error) {
      throw new Error(
        `Error al registrar confirmación de lectura: ${this.translateDatabaseError(error.message)}`,
      );
    }

    return data as DocumentAcknowledgement[] | null;
  }

  /**
   * Fetches aggregated metrics for the dashboard via the get_dashboard_metrics RPC.
   *
   * @returns Aggregated metrics payload containing documentsByStatus and totalAcknowledgements.
   * @throws Error if the RPC execution fails.
   */
  async getDashboardMetrics(): Promise<DashboardMetrics> {
    const { data, error } = await this.supabase.rpc('get_dashboard_metrics');

    if (error) {
      throw new Error(
        `Error al obtener métricas del dashboard: ${this.translateDatabaseError(error.message)}`,
      );
    }

    return data as DashboardMetrics;
  }

  /**
   * Uploads a PDF file to Supabase Storage (`sgc-files` bucket) and inserts a
   * new row in `public.documents` with the provided metadata.
   *
   * File naming convention:
   *  - With code:    `[code]_[title_no_spaces]_v[version].pdf`
   *  - Without code: `[title_no_spaces]_v[version].pdf`
   *
   * @param file     - The PDF File object selected by the user.
   * @param metadata - Partial document metadata (title, code, version).
   * @throws Error with a descriptive message when Storage upload or DB insert fails.
   */
  /**
   * Retrieves the next version number for a given document code.
   *  - If documents with the code exist: returns max(version) + 1.
   *  - If no documents exist with the code: returns 0.
   *
   * @param code - The document code to look up.
   * @returns Next integer version number (0, 1, 2, ...).
   */
  async getNextVersionForCode(code: string): Promise<number> {
    const cleanCode = code?.trim();
    if (!cleanCode) {
      return 0;
    }

    const { data, error } = await supabase
      .from('documents')
      .select('version')
      .eq('code', cleanCode)
      .order('version', { ascending: false })
      .limit(1);

    if (
      error ||
      !data ||
      data.length === 0 ||
      data[0].version === null ||
      data[0].version === undefined
    ) {
      return 0;
    }

    return Number(data[0].version) + 1;
  }

  /**
   * Imports a `.docx` draft file into Google Docs by invoking the `import-docx-to-google-docs`
   * Supabase Edge Function with the caller's active session JWT.
   *
   * @param params - Multipart payload fields (`file`, `title`, `process_area`, optional `code`/`version`).
   * @returns Structured response containing the created Google Docs ID, URL, and permission warnings.
   * @throws Error with a localized Spanish message on authentication, validation, network, or server failures.
   */
  async importDocxToGoogleDocs(params: ImportDocxParams): Promise<ImportDocxResponse> {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;

    if (sessionError || !accessToken) {
      throw new Error(
        'Tu sesión expiró. Iniciá sesión nuevamente para importar borradores .docx.',
      );
    }

    const formData = new FormData();
    formData.append('file', params.file, params.file.name);
    formData.append('title', params.title.trim());
    formData.append('process_area', params.process_area.trim());

    const cleanCode = params.code?.trim();
    if (cleanCode) {
      formData.append('code', cleanCode);
    }

    if (params.version !== undefined && params.version !== null) {
      formData.append('version', String(params.version));
    }

    const { data, error } = await supabase.functions.invoke<ImportDocxResponse>(
      'import-docx-to-google-docs',
      {
        body: formData,
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    if (error) {
      throw new Error(await this.extractEdgeFunctionError(error));
    }

    if (!data?.google_doc_id || !data?.google_doc_url) {
      throw new Error(
        'La respuesta del servidor de Google Docs es incompleta. Intentá nuevamente.',
      );
    }

    return {
      ...data,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    };
  }

  /**
   * Approves a `REVIEWED` Google Docs (`DOCX`) draft by invoking the `approve-google-doc`
   * Supabase Edge Function, which exports the official PDF, uploads it to Storage,
   * archives a read-only PDF backup in Google Drive, locks the original Google Doc to
   * read-only, and atomically updates the document record to `'APPROVED'`.
   *
   * @param documentId - Positive integer ID of the document to approve.
   * @returns Structured approval and backup outcome from `approve-google-doc`.
   * @throws Error with localized Spanish message on validation, auth, network, or backend failure.
   */
  async approveGoogleDoc(documentId: number | string): Promise<ApproveGoogleDocResult> {
    const numericId = this.toPositiveInt(documentId);
    if (numericId === null) {
      throw new Error('El identificador del documento no es válido.');
    }

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;

    if (sessionError || !accessToken) {
      throw new Error('Tu sesión expiró. Iniciá sesión nuevamente para aprobar documentos.');
    }

    const { data, error } = await supabase.functions.invoke<ApproveGoogleDocResult>(
      'approve-google-doc',
      {
        body: { document_id: numericId },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    if (error) {
      throw new Error(
        await this.extractEdgeFunctionError(
          error,
          'No se pudo aprobar el borrador de Google Docs. El documento permanece en estado Revisado.',
        ),
      );
    }

    if (!data?.file_url || !data?.drive_file_id) {
      throw new Error(
        'La respuesta del servidor de aprobación es incompleta. Verificá el estado del documento e intentá nuevamente.',
      );
    }

    return {
      ...data,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    };
  }

  /**
   * Inserts a new controlled document in `public.documents` from either a `.pdf` file
   * (uploaded to Supabase Storage) or a `.docx` draft (converted to Google Docs prior
   * to database insertion so Drive failures never leave orphaned document rows).
   * When creating a subsequent version for an existing `code`, automatically inherits outgoing
   * child links and active incoming parent links from the latest prior version row.
   *
   * @param file - The PDF or `.docx` File object selected by the user.
   * @param metadata - Partial document metadata (title, code, process_area, optional version).
   * @param options - Optional progress-step and import-warning callbacks.
   * @returns The newly inserted document's positive integer ID, or `null` if unavailable.
   * @throws Error with localized Spanish details when validation, conversion, Storage upload, or DB insert fails.
   */
  async createDocument(
    file: File,
    metadata: Partial<Document>,
    options?: CreateDocumentOptions,
  ): Promise<number | null> {
    const sourceFormat = detectDocumentSourceFormat(file);
    if (!sourceFormat) {
      throw new Error(
        'Formato de archivo no permitido. Solo se aceptan archivos PDF (.pdf) o Word (.docx).',
      );
    }

    const cleanCode = metadata.code?.trim() || null;
    let nextVersion = 0;
    let previousDocumentId: number | null = null;

    if (cleanCode) {
      const { data: versionData } = await supabase
        .from('documents')
        .select('id, version')
        .eq('code', cleanCode)
        .order('version', { ascending: false })
        .limit(1);

      if (
        versionData &&
        versionData.length > 0 &&
        versionData[0].version !== null &&
        versionData[0].version !== undefined
      ) {
        nextVersion = Number(versionData[0].version) + 1;
        previousDocumentId = this.toPositiveInt(versionData[0].id);
      }
    } else if (metadata.version !== undefined && metadata.version !== null) {
      nextVersion = Number(metadata.version);
    }

    let insertedDoc: unknown;

    if (sourceFormat === 'PDF') {
      options?.onProgressStep?.('Subiendo documento PDF...');

      const titleSlug = (metadata.title ?? '').trim().replace(/\s+/g, '_');
      const versionStr = String(nextVersion).padStart(2, '0');
      const fileName = cleanCode
        ? `${cleanCode}_${titleSlug}_v${versionStr}.pdf`
        : `${titleSlug}_v${versionStr}.pdf`;

      // Upload file to Storage (with upsert: true in case a retry happens)
      const { error: storageError } = await supabase.storage
        .from('sgc-files')
        .upload(fileName, file, { upsert: true });

      if (storageError) {
        throw new Error(
          `Error al subir el archivo: ${this.translateStorageError(storageError.message)}`,
        );
      }

      // Retrieve public URL
      const { data: urlData } = supabase.storage.from('sgc-files').getPublicUrl(fileName);
      const fileUrl = urlData.publicUrl;

      options?.onProgressStep?.('Guardando registro del documento...');

      // Insert metadata into public.documents (creator_id is injected by DB default)
      const { data, error: dbError } = await supabase
        .from('documents')
        .insert({
          title: metadata.title,
          code: cleanCode,
          version: nextVersion,
          process_area: metadata.process_area ?? null,
          file_url: fileUrl,
          source_format: 'PDF',
          google_doc_id: null,
          google_doc_url: null,
        })
        .select('id')
        .single();

      if (dbError) {
        // Remove uploaded file to avoid orphaned storage objects
        await supabase.storage.from('sgc-files').remove([fileName]);
        throw new Error(
          `Error al registrar el documento: ${this.translateDatabaseError(dbError.message)}`,
        );
      }

      insertedDoc = data;
    } else {
      const processArea = (metadata.process_area ?? '').trim();
      if (!processArea) {
        throw new Error('El proceso es obligatorio para importar un borrador .docx.');
      }

      options?.onProgressStep?.('Convirtiendo borrador .docx a Google Docs...');

      const importResult = await this.importDocxToGoogleDocs({
        file,
        title: (metadata.title ?? '').trim(),
        code: cleanCode ?? undefined,
        process_area: processArea,
        version: nextVersion,
      });

      options?.onProgressStep?.('Guardando registro del documento...');

      const { data, error: dbError } = await supabase
        .from('documents')
        .insert({
          title: metadata.title,
          code: cleanCode,
          version: nextVersion,
          process_area: processArea,
          file_url: null,
          source_format: 'DOCX',
          google_doc_id: importResult.google_doc_id,
          google_doc_url: importResult.google_doc_url,
        })
        .select('id')
        .single();

      if (dbError) {
        throw new Error(
          `Error al registrar el documento: ${this.translateDatabaseError(dbError.message)}`,
        );
      }

      insertedDoc = data;
      if (importResult.warnings.length > 0) {
        options?.onImportWarnings?.(importResult.warnings);
      }
    }

    const newDocumentId = this.toPositiveInt((insertedDoc as { id?: unknown } | null)?.id);
    if (
      previousDocumentId !== null &&
      newDocumentId !== null &&
      previousDocumentId !== newDocumentId
    ) {
      try {
        await this.inheritDocumentRelations(previousDocumentId, newDocumentId);
      } catch (inheritError) {
        console.error('Error inheriting document relations on new version:', inheritError);
      }
    }

    return newDocumentId;
  }

  // Hierarchical relation management & cycle validation methods

  /**
   * Associates a parent controlled document with a child document in `public.document_relations`.
   *
   * @param parentId - Positive integer ID of the parent document.
   * @param childId - Positive integer ID of the child document.
   * @param relationType - Link classification (`'CHILD_DOCUMENT'` or `'RECORD'`).
   * @returns The persisted `DocumentRelation` record.
   * @throws Error with localized Spanish copy on invalid IDs, self-reference, duplicate pair, cycle, or RLS failure.
   */
  async addDocumentRelation(
    parentId: number,
    childId: number,
    relationType: DocumentRelationType = 'CHILD_DOCUMENT',
  ): Promise<DocumentRelation> {
    const validParentId = this.requirePositiveInt(parentId, 'El documento padre no es válido.');
    const validChildId = this.requirePositiveInt(childId, 'El documento hijo no es válido.');

    if (validParentId === validChildId) {
      throw new Error('Un documento no puede asociarse consigo mismo.');
    }

    const { data, error } = await supabase
      .from('document_relations')
      .insert({
        parent_document_id: validParentId,
        child_document_id: validChildId,
        relation_type: relationType,
      })
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(
        error
          ? this.translateRelationError(error)
          : 'No se pudo registrar la asociación documental.',
      );
    }

    return data as DocumentRelation;
  }

  /**
   * Removes an existing directed link between `parentId` and `childId` from `public.document_relations`.
   *
   * @param parentId - Positive integer ID of the parent document.
   * @param childId - Positive integer ID of the child document.
   * @throws Error with localized Spanish details if validation or deletion fails.
   */
  async removeDocumentRelation(parentId: number, childId: number): Promise<void> {
    const validParentId = this.requirePositiveInt(parentId, 'El documento padre no es válido.');
    const validChildId = this.requirePositiveInt(childId, 'El documento hijo no es válido.');

    const { error } = await supabase
      .from('document_relations')
      .delete()
      .eq('parent_document_id', validParentId)
      .eq('child_document_id', validChildId);

    if (error) {
      throw new Error(this.translateRelationError(error));
    }
  }

  /**
   * Synchronizes all outgoing relations of `parentId` for a given `relationType` to match
   * `desiredChildIds`, computing the exact add/remove delta and executing batched writes.
   *
   * @param parentId - Positive integer ID of the parent document.
   * @param desiredChildIds - Target list of child document IDs.
   * @param relationType - Link classification to synchronize (defaults to `'CHILD_DOCUMENT'`).
   * @returns Lists of added and removed child document IDs.
   * @throws Error with localized Spanish details on self-reference, invalid IDs, cycle violation, or RLS failure.
   */
  async syncDocumentRelations(
    parentId: number,
    desiredChildIds: number[],
    relationType: DocumentRelationType = 'CHILD_DOCUMENT',
  ): Promise<{ added: number[]; removed: number[] }> {
    const validParentId = this.requirePositiveInt(parentId, 'El documento padre no es válido.');

    const desiredSet = new Set<number>();
    for (const rawId of desiredChildIds) {
      const validChildId = this.requirePositiveInt(rawId, 'Uno de los documentos hijos no es válido.');
      if (validChildId === validParentId) {
        throw new Error('Un documento no puede asociarse consigo mismo.');
      }
      desiredSet.add(validChildId);
    }

    const { data: existingRows, error: fetchError } = await supabase
      .from('document_relations')
      .select('child_document_id')
      .eq('parent_document_id', validParentId)
      .eq('relation_type', relationType);

    if (fetchError) {
      throw new Error(this.translateRelationError(fetchError));
    }

    const currentSet = new Set<number>();
    for (const row of (existingRows ?? []) as { child_document_id?: unknown }[]) {
      const existingChildId = this.toPositiveInt(row.child_document_id);
      if (existingChildId !== null) {
        currentSet.add(existingChildId);
      }
    }

    const toRemove = Array.from(currentSet).filter((id) => !desiredSet.has(id));
    const toAdd = Array.from(desiredSet).filter((id) => !currentSet.has(id));

    if (toRemove.length > 0) {
      const { error: deleteError } = await supabase
        .from('document_relations')
        .delete()
        .eq('parent_document_id', validParentId)
        .eq('relation_type', relationType)
        .in('child_document_id', toRemove);

      if (deleteError) {
        throw new Error(this.translateRelationError(deleteError));
      }
    }

    if (toAdd.length > 0) {
      const insertPayload = toAdd.map((childId) => ({
        parent_document_id: validParentId,
        child_document_id: childId,
        relation_type: relationType,
      }));

      const { error: insertError } = await supabase
        .from('document_relations')
        .insert(insertPayload);

      if (insertError) {
        throw new Error(this.translateRelationError(insertError));
      }
    }

    return { added: toAdd, removed: toRemove };
  }

  /**
   * Pure client-side cycle detector walking the ancestor graph of `parentId` over hydrated
   * `allDocuments` to prevent circular selections (`A -> B -> C -> A`) before submission.
   * The PostgreSQL `tr_document_relations_prevent_cycles` trigger remains the authoritative guard.
   *
   * @param parentId - Candidate parent document ID.
   * @param candidateChildId - Candidate child document ID.
   * @param allDocuments - Hydrated document collection containing `parent_document_ids` and `child_documents`.
   * @returns `true` if linking `parentId -> candidateChildId` would create a self-reference or cycle.
   */
  wouldCreateCycle(parentId: number, candidateChildId: number, allDocuments: Document[]): boolean {
    const validParentId = this.toPositiveInt(parentId);
    const validCandidateId = this.toPositiveInt(candidateChildId);
    if (validParentId === null || validCandidateId === null) {
      return true;
    }

    if (validParentId === validCandidateId) {
      return true;
    }

    const parentsByChild = new Map<number, Set<number>>();
    const registerEdge = (edgeParentId: number, edgeChildId: number): void => {
      if (edgeParentId === edgeChildId) {
        return;
      }
      let parentSet = parentsByChild.get(edgeChildId);
      if (!parentSet) {
        parentSet = new Set<number>();
        parentsByChild.set(edgeChildId, parentSet);
      }
      parentSet.add(edgeParentId);
    };

    for (const doc of allDocuments) {
      const docId = this.toPositiveInt(doc.id);
      if (docId === null) {
        continue;
      }

      for (const rawParentId of doc.parent_document_ids ?? []) {
        const edgeParentId = this.toPositiveInt(rawParentId);
        if (edgeParentId !== null) {
          registerEdge(edgeParentId, docId);
        }
      }

      for (const child of doc.child_documents ?? []) {
        const edgeChildId = this.toPositiveInt(child.id);
        if (edgeChildId !== null) {
          registerEdge(docId, edgeChildId);
        }
      }
    }

    const visited = new Set<number>([validParentId]);
    const queue: number[] = [validParentId];

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (currentId === undefined) {
        continue;
      }

      const directParents = parentsByChild.get(currentId);
      if (!directParents) {
        continue;
      }

      for (const ancestorId of directParents) {
        if (ancestorId === validCandidateId) {
          return true;
        }
        if (!visited.has(ancestorId)) {
          visited.add(ancestorId);
          queue.push(ancestorId);
        }
      }
    }

    return false;
  }

  /**
   * Automatically inherits outgoing and active incoming hierarchical relations when creating
   * a new document version (`previousDocumentId` -> `newDocumentId`):
   * - Outgoing (`parent = previousDocumentId`): clones all child links to `newDocumentId`.
   * - Incoming (`child = previousDocumentId`): clones parent links only when the parent document
   *   is neither `'OBSOLETE'` nor `'DISCONTINUED'`, preserving historical obsolete parent snapshots.
   *
   * @param previousDocumentId - Row ID of the previous document version.
   * @param newDocumentId - Row ID of the newly inserted document version.
   * @returns Number of inherited relation rows inserted.
   */
  async inheritDocumentRelations(
    previousDocumentId: number,
    newDocumentId: number,
  ): Promise<number> {
    const validPreviousId = this.toPositiveInt(previousDocumentId);
    const validNewId = this.toPositiveInt(newDocumentId);
    if (validPreviousId === null || validNewId === null || validPreviousId === validNewId) {
      return 0;
    }

    const [outgoingRes, incomingRes] = await Promise.all([
      supabase
        .from('document_relations')
        .select('child_document_id, relation_type')
        .eq('parent_document_id', validPreviousId),
      supabase
        .from('document_relations')
        .select(
          'parent_document_id, relation_type, parent_document:documents!document_relations_parent_document_id_fkey(status)',
        )
        .eq('child_document_id', validPreviousId),
    ]);

    if (outgoingRes.error) {
      throw new Error(this.translateRelationError(outgoingRes.error));
    }
    if (incomingRes.error) {
      throw new Error(this.translateRelationError(incomingRes.error));
    }

    const deduplicatedPairs = new Map<
      string,
      { parent_document_id: number; child_document_id: number; relation_type: DocumentRelationType }
    >();

    for (const row of (outgoingRes.data ?? []) as RawVersionedOutgoingRow[]) {
      const childId = this.toPositiveInt(row.child_document_id);
      if (childId === null || childId === validNewId) {
        continue;
      }
      const relationType: DocumentRelationType =
        row.relation_type === 'RECORD' ? 'RECORD' : 'CHILD_DOCUMENT';
      const pairKey = `${validNewId}:${childId}`;
      if (!deduplicatedPairs.has(pairKey)) {
        deduplicatedPairs.set(pairKey, {
          parent_document_id: validNewId,
          child_document_id: childId,
          relation_type: relationType,
        });
      }
    }

    for (const row of (incomingRes.data ?? []) as RawVersionedIncomingRow[]) {
      const parentId = this.toPositiveInt(row.parent_document_id);
      if (parentId === null || parentId === validNewId) {
        continue;
      }

      const parentRecord = Array.isArray(row.parent_document)
        ? row.parent_document[0]
        : row.parent_document;
      const parentStatus = parentRecord?.status?.toString().trim().toUpperCase() ?? '';
      if (parentStatus === 'OBSOLETE' || parentStatus === 'DISCONTINUED') {
        continue;
      }

      const relationType: DocumentRelationType =
        row.relation_type === 'RECORD' ? 'RECORD' : 'CHILD_DOCUMENT';
      const pairKey = `${parentId}:${validNewId}`;
      if (!deduplicatedPairs.has(pairKey)) {
        deduplicatedPairs.set(pairKey, {
          parent_document_id: parentId,
          child_document_id: validNewId,
          relation_type: relationType,
        });
      }
    }

    const rowsToInsert = Array.from(deduplicatedPairs.values());
    if (rowsToInsert.length === 0) {
      return 0;
    }

    const { error: insertError } = await supabase
      .from('document_relations')
      .insert(rowsToInsert);

    if (insertError) {
      throw new Error(this.translateRelationError(insertError));
    }

    return rowsToInsert.length;
  }

  // Data-loading methods

  /**
   * Fetches all documents from `public.documents` along with their outgoing `child_documents`
   * and incoming `parent_document_ids` in a single embedded PostgREST query (zero N+1 queries),
   * ordered by `updated_at` descending.
   */
  async loadDocuments(): Promise<void> {
    this._loading.set(true);
    this._error.set(null);

    const { data, error } = await supabase
      .from('documents')
      .select(DOCUMENT_WITH_RELATIONS_SELECT)
      .order('updated_at', { ascending: false });

    if (error) {
      this._error.set(
        `Error al cargar los documentos: ${this.translateDatabaseError(error.message)}`,
      );
    } else {
      const rawDocs = (data as unknown as RawDocumentWithRelations[]) ?? [];
      this._documents.set(rawDocs.map((row) => this.mapDocumentWithRelations(row)));
    }

    this._loading.set(false);
  }

  private mapDocumentWithRelations(row: RawDocumentWithRelations): Document {
    const {
      outgoing_relations: rawOutgoing,
      incoming_relations: rawIncoming,
      ...baseDocument
    } = row;

    const childMap = new Map<number, RelatedDocumentSummary>();
    for (const rel of rawOutgoing ?? []) {
      const child = rel?.child_document;
      const childId = this.toPositiveInt(child?.id);
      if (child === null || child === undefined || childId === null || childMap.has(childId)) {
        continue;
      }

      const relationType: DocumentRelationType =
        rel.relation_type === 'RECORD' ? 'RECORD' : 'CHILD_DOCUMENT';

      childMap.set(childId, {
        id: childId,
        code: child.code ?? '',
        title: child.title ?? '',
        version: Number(child.version ?? 0),
        status: (child.status ?? 'DRAFT') as DocumentStatus,
        file_url: child.file_url ?? null,
        process_area: child.process_area ?? null,
        relation_type: relationType,
      });
    }

    const childDocuments = Array.from(childMap.values()).sort((a, b) => {
      const codeComparison = (a.code ?? '').localeCompare(b.code ?? '', 'es', {
        numeric: true,
        sensitivity: 'base',
      });
      if (codeComparison !== 0) {
        return codeComparison;
      }
      const versionComparison = b.version - a.version;
      if (versionComparison !== 0) {
        return versionComparison;
      }
      return a.id - b.id;
    });

    const parentIdSet = new Set<number>();
    for (const rel of rawIncoming ?? []) {
      const parentId = this.toPositiveInt(rel?.parent_document_id);
      if (parentId !== null) {
        parentIdSet.add(parentId);
      }
    }

    return {
      ...baseDocument,
      child_documents: childDocuments,
      parent_document_ids: Array.from(parentIdSet).sort((a, b) => a - b),
    };
  }

  private toPositiveInt(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return null;
    }
    return parsed;
  }

  private requirePositiveInt(value: unknown, errorMessage: string): number {
    const parsed = this.toPositiveInt(value);
    if (parsed === null) {
      throw new Error(errorMessage);
    }
    return parsed;
  }

  // Storage & file access methods

  /**
   * Extracts the relative file path inside the 'sgc-files' storage bucket from a given
   * full Supabase storage URL or relative path string.
   *
   * @param fileUrlOrPath - The complete URL or relative path to the stored document.
   * @returns The relative storage path suitable for Supabase Storage API calls.
   */
  extractFilePath(fileUrlOrPath: string): string {
    if (!fileUrlOrPath) {
      return '';
    }
    if (!fileUrlOrPath.startsWith('http://') && !fileUrlOrPath.startsWith('https://')) {
      return fileUrlOrPath;
    }
    const bucketMarker = '/sgc-files/';
    const index = fileUrlOrPath.indexOf(bucketMarker);
    if (index !== -1) {
      const extracted = fileUrlOrPath.substring(index + bucketMarker.length);
      return decodeURIComponent(extracted.split('?')[0]);
    }
    const segments = fileUrlOrPath.split('?')[0].split('/');
    return decodeURIComponent(segments[segments.length - 1] || '');
  }

  /**
   * Generates a temporary signed URL (valid for 60 seconds) for securely viewing
   * a PDF document stored in the 'sgc-files' Supabase storage bucket.
   *
   * @param filePath - The full URL or relative file path of the document.
   * @returns The signed URL string, or null if the generation fails.
   */
  async getSignedDocumentUrl(filePath: string): Promise<string | null> {
    if (!filePath) {
      return null;
    }

    const relativePath = this.extractFilePath(filePath);
    if (!relativePath) {
      return null;
    }

    try {
      const { data, error } = await supabase.storage
        .from('sgc-files')
        .createSignedUrl(relativePath, 60);

      if (error || !data?.signedUrl) {
        console.error('Error creating signed URL for document:', error?.message);
        return null;
      }

      return data.signedUrl;
    } catch (err) {
      console.error('Unexpected error generating signed URL:', err);
      return null;
    }
  }

  /**
   * Downloads a document from Supabase Storage, applies an indelible watermark
   * ("Copia no controlada, válida sólo para el día DD/MM/YYYY, destruir pasada esa fecha.")
   * across all pages using pdf-lib, and triggers a client-side browser download without
   * modifying the original stored file.
   *
   * @param filePath - The full URL or relative file path of the document in storage.
   * @param documentCode - The document code (e.g. 'PE-03') used to name the downloaded file.
   * @param documentTitle - The document title (e.g. 'Control Calidad') used to name the downloaded file.
   */
  async downloadWatermarkedDocument(
    filePath: string,
    documentCode?: string,
    documentTitle?: string,
  ): Promise<void> {
    if (!filePath) {
      throw new Error('No se proporcionó una ruta de archivo válida.');
    }

    const relativePath = this.extractFilePath(filePath);
    if (!relativePath) {
      throw new Error('No se pudo determinar la ubicación del archivo en el repositorio.');
    }

    // Fetch the file from Supabase Storage
    const { data: blobData, error: downloadError } = await supabase.storage
      .from('sgc-files')
      .download(relativePath);

    if (downloadError || !blobData) {
      throw new Error(
        `Error al descargar el archivo: ${this.translateStorageError(downloadError?.message ?? '')}`,
      );
    }

    // Convert the downloaded Blob to an ArrayBuffer
    const arrayBuffer = await blobData.arrayBuffer();

    // Load the PDF with pdf-lib
    const pdfDoc = await PDFDocument.load(arrayBuffer);

    // Iterate through all pages and apply a balanced diagonal watermark
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();
    const watermarkText = buildWatermarkText();
    const watermarkLines = buildWatermarkLines(watermarkText);
    const angleRadians = (WATERMARK_ANGLE_DEGREES * Math.PI) / 180;
    const cos = Math.cos(angleRadians);
    const sin = Math.sin(angleRadians);
    const maxLineUnitWidth = Math.max(...watermarkLines.map((line) => font.widthOfTextAtSize(line, 1)));
    const blockUnitHeight = 1 + (watermarkLines.length - 1) * WATERMARK_LINE_HEIGHT_MULTIPLIER;

    for (const page of pages) {
      const { width, height } = page.getSize();
      const widthFitSize =
        (width * WATERMARK_SAFE_MARGIN_RATIO) / (maxLineUnitWidth * cos + blockUnitHeight * sin);
      const heightFitSize =
        (height * WATERMARK_SAFE_MARGIN_RATIO) / (maxLineUnitWidth * sin + blockUnitHeight * cos);
      const fontSize = Math.max(
        WATERMARK_MIN_FONT_SIZE,
        Math.min(WATERMARK_MAX_FONT_SIZE, widthFitSize, heightFitSize),
      );
      const lineGap = fontSize * WATERMARK_LINE_HEIGHT_MULTIPLIER;
      const textHeight = font.heightAtSize(fontSize);

      watermarkLines.forEach((line, index) => {
        const offsetFromCenter = ((watermarkLines.length - 1) / 2 - index) * lineGap;
        const centerX = width / 2 - offsetFromCenter * sin;
        const centerY = height / 2 + offsetFromCenter * cos;
        const lineWidth = font.widthOfTextAtSize(line, fontSize);
        const x = centerX - (lineWidth / 2) * cos + (textHeight / 2) * sin;
        const y = centerY - (lineWidth / 2) * sin - (textHeight / 2) * cos;

        page.drawText(line, {
          font,
          x,
          y,
          size: fontSize,
          color: rgb(0.85, 0.25, 0.25),
          opacity: 0.18,
          rotate: degrees(WATERMARK_ANGLE_DEGREES),
        });
      });
    }

    // Save the modified document
    const pdfBytes = await pdfDoc.save();

    // Trigger browser download using a temporary <a> tag
    const watermarkedBlob = new Blob([pdfBytes as unknown as BlobPart], {
      type: 'application/pdf',
    });
    const blobUrl = URL.createObjectURL(watermarkedBlob);
    const link = document.createElement('a');
    link.href = blobUrl;

    const baseCode = (documentCode || 'DOCUMENTO').trim().replace(/[/\\]/g, '_');
    const safeTitle = (documentTitle || 'UNTITLED').trim().replace(/[^a-zA-Z0-9]/g, '_');

    link.download = `${baseCode}_${safeTitle}_COPIA_NO_CONTROLADA.pdf`;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  // Error translation helpers

  /**
   * Translates Supabase Storage error messages into user-friendly Spanish.
   */
  private translateStorageError(message: string): string {
    const lower = message.toLowerCase();
    if (lower.includes('row-level security') || lower.includes('policy')) {
      return 'No tienes permisos para subir archivos al repositorio.';
    }
    if (lower.includes('already exists') || lower.includes('duplicate')) {
      return 'Ya existe un archivo con este nombre en el almacenamiento.';
    }
    if (lower.includes('bucket not found')) {
      return 'El repositorio de almacenamiento no está configurado.';
    }
    if (
      lower.includes('payload too large') ||
      lower.includes('entity too large') ||
      lower.includes('size')
    ) {
      return 'El archivo supera el tamaño máximo permitido.';
    }
    if (lower.includes('jwt') || lower.includes('token') || lower.includes('expired')) {
      return 'Tu sesión ha expirado. Por favor, inicia sesión nuevamente.';
    }
    return message;
  }

  /**
   * Translates hierarchical relation PostgreSQL / PostgREST errors into Spanish UI messages.
   */
  private translateRelationError(error: PostgrestErrorLike): string {
    const code = error.code?.trim() ?? '';
    const message = error.message ?? '';
    const lower = message.toLowerCase();

    if (
      code === '23505' ||
      lower.includes('uq_document_relations_pair') ||
      lower.includes('duplicate key')
    ) {
      return 'Esta asociación entre los documentos ya existe.';
    }

    if (
      code === '23514' ||
      lower.includes('chk_document_relations_no_self_ref') ||
      lower.includes('reference itself')
    ) {
      if (lower.includes('circular') || lower.includes('cycle') || lower.includes('ancestor')) {
        return 'No se puede crear la asociación porque generaría una referencia circular en la jerarquía documental.';
      }
      if (
        lower.includes('chk_document_relations_no_self_ref') ||
        lower.includes('reference itself')
      ) {
        return 'Un documento no puede asociarse consigo mismo.';
      }
      return 'La asociación documental solicitada viola una restricción de integridad.';
    }

    if (
      code === '42501' ||
      lower.includes('row-level security') ||
      lower.includes('permission denied') ||
      lower.includes('policy')
    ) {
      return 'No tienes permisos suficientes para administrar las relaciones de este documento.';
    }

    if (code === '23503' || lower.includes('foreign key')) {
      return 'Alguno de los documentos seleccionados ya no existe en el repositorio.';
    }

    return this.translateDatabaseError(message);
  }

  /**
   * Extracts a localized Spanish error message from a Supabase Edge Function failure.
   */
  private async extractEdgeFunctionError(
    error: unknown,
    fallbackMessage = 'No se pudo convertir el borrador .docx a Google Docs. Intentá nuevamente.',
  ): Promise<string> {
    if (!error || typeof error !== 'object') {
      return typeof error === 'string' && error.trim() ? error : fallbackMessage;
    }

    const err = error as EdgeFunctionErrorLike;
    const context = err.context;

    if (context && typeof context === 'object') {
      const responseLike = context as EdgeFunctionResponseLike;

      try {
        let parsedBody: unknown = null;
        if (typeof responseLike.clone === 'function') {
          const cloned = responseLike.clone();
          if (typeof cloned.json === 'function') {
            parsedBody = await cloned.json();
          }
        } else if (typeof responseLike.json === 'function') {
          parsedBody = await responseLike.json();
        } else if (typeof responseLike.text === 'function') {
          const rawText = await responseLike.text();
          parsedBody = rawText ? (JSON.parse(rawText) as unknown) : null;
        }

        if (parsedBody && typeof parsedBody === 'object') {
          const serverError = (parsedBody as { error?: unknown }).error;
          if (typeof serverError === 'string' && serverError.trim().length > 0) {
            return serverError.trim();
          }
        }
      } catch {
        // Ignore body parse errors and fall back to typed error classification below.
      }
    }

    const errName = (err.name ?? '').trim();
    const errMessage = (err.message ?? '').trim();
    const lowerMessage = errMessage.toLowerCase();

    if (
      errName === 'FunctionsFetchError' ||
      errName === 'AbortError' ||
      lowerMessage.includes('failed to fetch') ||
      lowerMessage.includes('network') ||
      lowerMessage.includes('timeout')
    ) {
      return 'No se pudo conectar con el servicio de Google Docs. Verificá tu conexión e intentá nuevamente.';
    }

    if (errName === 'FunctionsRelayError') {
      return 'El servicio de conversión de Google Docs no está disponible temporalmente. Intentá nuevamente.';
    }

    if (
      errMessage &&
      !lowerMessage.includes('edge function returned a non-2xx status code')
    ) {
      return errMessage;
    }

    return fallbackMessage;
  }

  /**
   * Translates PostgreSQL / PostgREST deletion errors into localized Spanish messages,
   * guaranteeing that raw English database exceptions never leak to the UI toast.
   */
  private translateDeleteError(error: PostgrestErrorLike): string {
    const code = error.code?.trim() ?? '';
    const message = error.message ?? '';
    const lower = message.toLowerCase();

    if (
      code === '42501' ||
      lower.includes('row-level security') ||
      lower.includes('permission denied') ||
      lower.includes('policy')
    ) {
      return 'No tienes permisos para eliminar este documento.';
    }

    if (
      code === '23514' ||
      lower.includes('only draft or reviewed') ||
      lower.includes('cannot be deleted') ||
      lower.includes('control violation') ||
      lower.includes('terminal state') ||
      lower.includes('discontinued') ||
      lower.includes('approved') ||
      lower.includes('obsolete')
    ) {
      return 'Solo se pueden eliminar documentos en estado Borrador o Revisado.';
    }

    if (
      code === 'P0001' ||
      code === '23503' ||
      lower.includes('audit_logs') ||
      lower.includes('immutable') ||
      lower.includes('audit violation') ||
      lower.includes('foreign key')
    ) {
      return 'No se puede eliminar este documento porque tiene registros de auditoría o referencias protegidas.';
    }

    if (lower.includes('jwt') || lower.includes('token') || lower.includes('expired')) {
      return 'Tu sesión ha expirado. Por favor, inicia sesión nuevamente.';
    }

    if (
      lower.includes('failed to fetch') ||
      lower.includes('network') ||
      lower.includes('timeout')
    ) {
      return 'Error de conexión con el servidor. Verifica tu conexión a internet e intenta nuevamente.';
    }

    return 'No se pudo eliminar el documento. Intenta nuevamente.';
  }

  /**
   * Translates Supabase Database / PostgREST error messages into user-friendly Spanish.
   */
  private translateDatabaseError(message: string): string {
    const lower = message.toLowerCase();
    if (lower.includes('terminal state') || lower.includes('discontinued')) {
      return 'No se puede modificar el estado de un documento obsoleto o dado de baja.';
    }
    if (lower.includes('permission denied')) {
      return 'No tienes permisos para realizar esta acción.';
    }
    if (lower.includes('row-level security') || lower.includes('policy')) {
      return 'No tienes permisos para realizar esta operación en la base de datos.';
    }
    if (lower.includes('duplicate key') || lower.includes('unique constraint')) {
      return 'Ya existe un documento con ese código.';
    }
    if (lower.includes('foreign key')) {
      return 'El usuario creador u otra referencia asociada no es válida.';
    }
    if (lower.includes('not-null')) {
      return 'Faltan campos obligatorios para guardar el documento.';
    }
    if (lower.includes('jwt') || lower.includes('token') || lower.includes('expired')) {
      return 'Tu sesión ha expirado. Por favor, inicia sesión nuevamente.';
    }
    return message;
  }
}
