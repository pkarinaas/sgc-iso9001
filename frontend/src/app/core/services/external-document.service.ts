import { Injectable, signal } from '@angular/core';
import { saveAs } from 'file-saver';
import { supabase } from '../supabase/supabase.client';
import {
  MAX_EXTERNAL_PDF_SIZE_BYTES,
  type CreateExternalDocumentPayload,
  type ExternalDocument,
  type ExternalDocumentStatus,
  type ExternalDocumentUploader,
  type UpdateExternalDocumentPayload,
} from '../models/external-document.model';

interface RawExternalDocumentRow {
  id: string;
  title: string;
  provider: string;
  process_area: string;
  file_path: string;
  file_name: string | null;
  status: string;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  uploader?: ExternalDocumentUploader | ExternalDocumentUploader[] | null;
}

const STORAGE_BUCKET = 'sgc-files';
const EXTERNAL_STORAGE_PREFIX = 'external';
const SIGNED_URL_TTL_SECONDS = 300;
const FALLBACK_UPLOADER_NAME = 'Usuario del sistema';

/**
 * ExternalDocumentService manages consultation and CRUD lifecycle operations for
 * `public.external_documents` and PDF files under `sgc-files/external/`.
 */
@Injectable({ providedIn: 'root' })
export class ExternalDocumentService {
  static readonly MAX_FILE_SIZE_BYTES = MAX_EXTERNAL_PDF_SIZE_BYTES;

  private readonly _documents = signal<ExternalDocument[]>([]);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  /** Direct Supabase client reference exposed for testability consistency. */
  readonly supabase = supabase;

  /** External documents returned by the last successful `getExternalDocuments()` call. */
  readonly documents = this._documents.asReadonly();

  /** True while an external documents fetch is in-flight. */
  readonly loading = this._loading.asReadonly();

  /** Localized error message from the last failed load, or null. */
  readonly error = this._error.asReadonly();

  /**
   * Fetches all accessible records from `public.external_documents` ordered by `created_at`
   * descending, including uploader `full_name` and `email`.
   */
  async getExternalDocuments(): Promise<ExternalDocument[]> {
    this._loading.set(true);
    this._error.set(null);

    try {
      const { data, error } = await this.supabase
        .from('external_documents')
        .select(
          'id, title, provider, process_area, file_path, file_name, status, uploaded_by, created_at, updated_at, uploader:users!uploaded_by(full_name, email)',
        )
        .order('created_at', { ascending: false });

      if (error) {
        const message = `Error al cargar los documentos externos: ${this.translateDatabaseError(error.message)}`;
        this._error.set(message);
        throw new Error(message);
      }

      const mapped = ((data ?? []) as unknown as RawExternalDocumentRow[]).map((row) =>
        this.mapRow(row),
      );
      this._documents.set(mapped);
      return mapped;
    } finally {
      this._loading.set(false);
    }
  }

  /**
   * Extracts a clean relative object path inside `sgc-files` from a stored relative path
   * or full Supabase Storage URL.
   */
  extractStoragePath(filePath: string): string {
    const trimmed = filePath.trim();
    if (!trimmed) {
      return '';
    }

    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return trimmed.replace(/^\/+/, '');
    }

    const cleanUrl = trimmed.split('?')[0];
    const marker = `/${STORAGE_BUCKET}/`;
    const markerIndex = cleanUrl.indexOf(marker);
    if (markerIndex !== -1) {
      return decodeURIComponent(cleanUrl.slice(markerIndex + marker.length)).replace(/^\/+/, '');
    }

    return decodeURIComponent(cleanUrl).replace(/^\/+/, '');
  }

  /**
   * Generates a temporary signed URL for viewing an external PDF stored in `sgc-files`.
   *
   * @param filePath - Relative object path (e.g., `external/manual.pdf`) or full Storage URL.
   * @returns Signed URL string, or `null` if generation fails.
   */
  async getPdfUrl(filePath: string): Promise<string | null> {
    const relativePath = this.extractStoragePath(filePath);
    if (!relativePath) {
      return null;
    }

    try {
      const { data, error } = await this.supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(relativePath, SIGNED_URL_TTL_SECONDS);

      if (error || !data?.signedUrl) {
        console.error('Error creating signed URL for external document:', error?.message);
        return null;
      }

      return data.signedUrl;
    } catch (err) {
      console.error('Unexpected error creating signed URL for external document:', err);
      return null;
    }
  }

  /**
   * Builds a safe PDF download filename prioritizing the original `file_name` and falling
   * back to a sanitized version of the document title.
   */
  buildDownloadFileName(doc: ExternalDocument): string {
    const rawFileName = doc.file_name?.trim();
    if (rawFileName) {
      return rawFileName.toLowerCase().endsWith('.pdf') ? rawFileName : `${rawFileName}.pdf`;
    }

    const sanitizedTitle = doc.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase();

    return `${sanitizedTitle || 'documento-externo'}.pdf`;
  }

  /**
   * Downloads an external document PDF directly from Supabase Storage (`sgc-files`)
   * without adding an internal watermark.
   */
  async downloadPdf(doc: ExternalDocument): Promise<void> {
    const relativePath = this.extractStoragePath(doc.file_path);
    if (!relativePath) {
      throw new Error('No se pudo determinar la ubicación del archivo en el repositorio.');
    }

    const { data: blobData, error: downloadError } = await this.supabase.storage
      .from(STORAGE_BUCKET)
      .download(relativePath);

    if (downloadError || !blobData) {
      throw new Error(
        `Error al descargar el documento externo: ${this.translateStorageError(downloadError?.message ?? '')}`,
      );
    }

    saveAs(blobData, this.buildDownloadFileName(doc));
  }

  /** Validates that a selected file is a non-empty PDF within the 10 MB size limit. */
  validatePdfFile(file: File): void {
    const isPdfMime = file.type.trim().toLowerCase() === 'application/pdf';
    const isPdfExtension = file.name.trim().toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !isPdfExtension) {
      throw new Error('Solo se permiten archivos en formato PDF (.pdf).');
    }
    if (file.size <= 0) {
      throw new Error('El archivo PDF seleccionado está vacío.');
    }
    if (file.size > ExternalDocumentService.MAX_FILE_SIZE_BYTES) {
      throw new Error('El archivo PDF supera el límite máximo permitido de 10 MB.');
    }
  }

  /** Normalizes a PDF filename into an ASCII-safe object key ending in `.pdf`. */
  sanitizeStorageFileName(fileName: string): string {
    const withoutExtension = fileName.trim().replace(/\.pdf$/i, '');
    const normalized = withoutExtension
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase();

    return `${normalized || 'documento_externo'}.pdf`;
  }

  /**
   * Uploads a PDF file to `sgc-files/external/` and inserts a new ACTIVE record
   * into `public.external_documents`. Cleans up the uploaded file if DB insertion fails.
   */
  async createExternalDocument(
    input: CreateExternalDocumentPayload,
    file: File,
  ): Promise<void> {
    const metadata = this.normalizeMetadataPayload(input);
    const uploadedBy = await this.resolveAuthenticatedUserId();
    const uploadedPath = await this.uploadPdfToExternalStorage(file);

    const { error: insertError } = await this.supabase.from('external_documents').insert({
      title: metadata.title,
      provider: metadata.provider,
      process_area: metadata.process_area,
      file_path: uploadedPath,
      file_name: file.name.trim(),
      status: 'ACTIVE',
      uploaded_by: uploadedBy,
    });

    if (insertError) {
      await this.removeStorageObjectBestEffort(uploadedPath);
      throw new Error(
        `Error al registrar el documento externo: ${this.translateDatabaseError(insertError.message)}`,
      );
    }
  }

  /**
   * Updates an external document's metadata and optionally replaces its PDF file in Storage.
   * Rolls back the newly uploaded PDF if the DB update fails, or cleans up the previous file after success.
   */
  async updateExternalDocument(
    id: string,
    input: UpdateExternalDocumentPayload,
    newFile?: File | null,
    previousFilePath?: string,
  ): Promise<void> {
    const metadata = this.normalizeMetadataPayload(input);

    if (!newFile) {
      const { error: updateError } = await this.supabase
        .from('external_documents')
        .update({
          title: metadata.title,
          provider: metadata.provider,
          process_area: metadata.process_area,
        })
        .eq('id', id);

      if (updateError) {
        throw new Error(
          `Error al actualizar el documento externo: ${this.translateDatabaseError(updateError.message)}`,
        );
      }
      return;
    }

    const newStoragePath = await this.uploadPdfToExternalStorage(newFile);

    const { error: updateError } = await this.supabase
      .from('external_documents')
      .update({
        title: metadata.title,
        provider: metadata.provider,
        process_area: metadata.process_area,
        file_path: newStoragePath,
        file_name: newFile.name.trim(),
      })
      .eq('id', id);

    if (updateError) {
      await this.removeStorageObjectBestEffort(newStoragePath);
      throw new Error(
        `Error al actualizar el documento externo: ${this.translateDatabaseError(updateError.message)}`,
      );
    }

    if (previousFilePath && previousFilePath !== newStoragePath) {
      await this.removeStorageObjectBestEffort(previousFilePath);
    }
  }

  /** Transitions an active external document to `DISCONTINUED` (Dado de baja). */
  async discontinueExternalDocument(id: string): Promise<void> {
    const { error } = await this.supabase
      .from('external_documents')
      .update({ status: 'DISCONTINUED' })
      .eq('id', id);

    if (error) {
      throw new Error(
        `Error al dar de baja el documento externo: ${this.translateDatabaseError(error.message)}`,
      );
    }
  }

  /** Permanently deletes an external document record and cleans up its PDF in Storage. */
  async deleteExternalDocument(doc: ExternalDocument): Promise<void> {
    const { error } = await this.supabase.from('external_documents').delete().eq('id', doc.id);

    if (error) {
      throw new Error(
        `Error al eliminar el documento externo: ${this.translateDatabaseError(error.message)}`,
      );
    }

    await this.removeStorageObjectBestEffort(doc.file_path);
  }

  private normalizeMetadataPayload(
    input: CreateExternalDocumentPayload | UpdateExternalDocumentPayload,
  ): CreateExternalDocumentPayload {
    const title = input.title.trim();
    const provider = input.provider.trim();
    const processArea = input.process_area.trim();

    if (!title || !provider || !processArea) {
      throw new Error('Complete todos los campos obligatorios del documento externo.');
    }

    return {
      title,
      provider,
      process_area: processArea,
    };
  }

  private async resolveAuthenticatedUserId(): Promise<string> {
    if (typeof this.supabase.auth.getUser === 'function') {
      const { data: userData } = await this.supabase.auth.getUser();
      if (userData?.user?.id) {
        return userData.user.id;
      }
    }

    if (typeof this.supabase.auth.getSession === 'function') {
      const { data: sessionData } = await this.supabase.auth.getSession();
      if (sessionData?.session?.user?.id) {
        return sessionData.session.user.id;
      }
    }

    throw new Error('No se pudo identificar al usuario autenticado para registrar la carga.');
  }

  private async uploadPdfToExternalStorage(file: File): Promise<string> {
    this.validatePdfFile(file);
    const sanitizedName = this.sanitizeStorageFileName(file.name);
    const storagePath = `${EXTERNAL_STORAGE_PREFIX}/${Date.now()}_${sanitizedName}`;

    const { error: uploadError } = await this.supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, file, {
        contentType: 'application/pdf',
        upsert: false,
      });

    if (uploadError) {
      throw new Error(
        `Error al subir el archivo PDF: ${this.translateStorageError(uploadError.message)}`,
      );
    }

    return storagePath;
  }

  private async removeStorageObjectBestEffort(filePath: string): Promise<void> {
    const relativePath = this.extractStoragePath(filePath);
    if (!relativePath) {
      return;
    }

    try {
      const { error } = await this.supabase.storage.from(STORAGE_BUCKET).remove([relativePath]);
      if (error) {
        console.error('Error removing external document file from storage:', error.message);
      }
    } catch (err) {
      console.error('Unexpected error removing external document file from storage:', err);
    }
  }

  private mapRow(row: RawExternalDocumentRow): ExternalDocument {
    const uploaderRelation = Array.isArray(row.uploader) ? row.uploader[0] : row.uploader;
    const uploaderName =
      uploaderRelation?.full_name?.trim() ||
      uploaderRelation?.email?.trim() ||
      FALLBACK_UPLOADER_NAME;

    const status: ExternalDocumentStatus =
      row.status === 'DISCONTINUED' ? 'DISCONTINUED' : 'ACTIVE';

    return {
      id: row.id,
      title: row.title,
      provider: row.provider,
      process_area: row.process_area,
      file_path: row.file_path,
      file_name: row.file_name ?? null,
      status,
      uploaded_by: row.uploaded_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
      uploader_name: uploaderName,
      uploader_email: uploaderRelation?.email ?? null,
    };
  }

  private translateDatabaseError(rawError: string): string {
    const normalized = rawError.toLowerCase();
    if (
      normalized.includes('row-level security') ||
      normalized.includes('permission denied') ||
      normalized.includes('42501')
    ) {
      return 'No tienes permisos para realizar esta operación en la base de datos.';
    }
    return rawError || 'Ocurrió un error inesperado.';
  }

  private translateStorageError(rawError: string): string {
    const normalized = rawError.toLowerCase();
    if (normalized.includes('not found') || normalized.includes('object not found')) {
      return 'El archivo PDF no se encontró en el almacenamiento.';
    }
    if (
      normalized.includes('row-level security') ||
      normalized.includes('permission') ||
      normalized.includes('unauthorized')
    ) {
      return 'No tienes permisos para descargar este archivo.';
    }
    return rawError || 'Ocurrió un error inesperado.';
  }
}
