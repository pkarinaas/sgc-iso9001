/**
 * Supabase Edge Function: approve-google-doc
 *
 * Atomically approves a controlled `DOCX` document in `'REVIEWED'` status:
 *   1. Exports the live Google Docs draft to official PDF.
 *   2. Uploads the official PDF into Supabase Storage (`sgc-files`) for internal viewing & watermarking.
 *   3. Uploads the official `.pdf` backup to `GOOGLE_DRIVE_FOLDER_ID` and locks it to read-only.
 *   4. Locks the original Google Docs draft in Borradores to read-only (`contentRestrictions` + permission downgrade).
 *   5. Executes an authenticated atomic `UPDATE` to `status = 'APPROVED'` preserving `auth.uid()` attribution.
 *
 * Required environment variables:
 *   - SUPABASE_URL               : Supabase project URL (auto-injected)
 *   - SUPABASE_SERVICE_ROLE_KEY  : Service-role key for Auth/RBAC/Storage/error logging (auto-injected)
 *   - SUPABASE_ANON_KEY          : Optional public anon key for caller-scoped RLS updates
 *   - GOOGLE_CLIENT_ID           : Google OAuth 2.0 Client ID
 *   - GOOGLE_CLIENT_SECRET       : Google OAuth 2.0 Client Secret
 *   - GOOGLE_REFRESH_TOKEN       : Google OAuth 2.0 Refresh Token
 *   - GOOGLE_DRIVE_FOLDER_ID     : Target Google Drive folder ID for approved backups
 */

import { createClient } from "@supabase/supabase-js";
import {
  buildMultipartRelatedBody,
  buildStoragePdfPath,
  canApproveDocumentForProcess,
  CORS_HEADERS,
  type DocumentApprovalRecord,
  type DrivePermissionEntry,
  errorResponse,
  extractUserRoleNames,
  formatApprovedDriveFileName,
  hasPdfMagicBytes,
  isDowngradeablePermission,
  jsonResponse,
  parsePositiveDocumentId,
  PDF_MIME_TYPE,
  READ_ONLY_REASON,
  sanitizeErrorSummary,
  STORAGE_BUCKET,
  type UserAccessRecord,
} from "./helpers.ts";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_DRIVE_UPLOAD_URL =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name";
const USER_ACCESS_SELECT =
  "id, email, is_active, assigned_processes, process_area, roles:roles!users_role_id_fkey(name), user_roles(roles(name))";
const DOCUMENT_APPROVAL_SELECT =
  "id, code, title, version, status, process_area, source_format, file_url, google_doc_id, google_doc_url, drive_file_id, docx_drive_file_id";

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface DriveFileResponse {
  id?: string;
  name?: string;
  error?: {
    message?: string;
  };
}

interface DrivePermissionListResponse {
  permissions?: DrivePermissionEntry[];
  error?: {
    message?: string;
  };
}

export interface DocumentApproveUpdatePayload {
  status: "APPROVED";
  file_url: string;
  drive_file_id: string;
  docx_drive_file_id: null;
  drive_sync_status: "SYNCED";
  drive_sync_error: null;
  drive_synced_at: string;
  updater_id: string;
}

export interface ApproveAdminClient {
  auth: {
    getUser(jwt: string): Promise<{
      data: { user: { id: string } | null };
      error: { message: string } | null;
    }>;
  };
  getCallerProfile(userId: string): Promise<{
    data: UserAccessRecord | null;
    error: { message: string } | null;
  }>;
  getDocumentById(documentId: number): Promise<{
    data: DocumentApprovalRecord | null;
    error: { message: string } | null;
  }>;
  uploadPdfToStorage(
    path: string,
    pdfBytes: Uint8Array,
  ): Promise<{ publicUrl: string | null; error: string | null }>;
  removeStorageFile(path: string): Promise<void>;
  recordSyncError(documentId: number, message: string): Promise<void>;
}

export interface ApproveCallerClient {
  approveDocument(
    documentId: number,
    payload: DocumentApproveUpdatePayload,
  ): Promise<{
    updated: boolean;
    conflict: boolean;
    error: { message: string; code?: string } | null;
  }>;
}

export interface ApproveGoogleDocDependencies {
  fetchFn: typeof fetch;
  getEnv: (key: string) => string | undefined;
  createAdminClient: (
    supabaseUrl: string,
    serviceRoleKey: string,
  ) => ApproveAdminClient;
  createCallerClient: (
    supabaseUrl: string,
    apiKey: string,
    jwt: string,
  ) => ApproveCallerClient;
  now: () => Date;
}

function defaultCreateAdminClient(
  supabaseUrl: string,
  serviceRoleKey: string,
): ApproveAdminClient {
  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    auth: {
      getUser: (jwt: string) => client.auth.getUser(jwt),
    },
    getCallerProfile: async (userId: string) => {
      const { data, error } = await client
        .from("users")
        .select(USER_ACCESS_SELECT)
        .eq("id", userId)
        .single();
      return {
        data: (data as unknown as UserAccessRecord | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    getDocumentById: async (documentId: number) => {
      const { data, error } = await client
        .from("documents")
        .select(DOCUMENT_APPROVAL_SELECT)
        .eq("id", documentId)
        .maybeSingle();
      return {
        data: (data as unknown as DocumentApprovalRecord | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
    uploadPdfToStorage: async (path: string, pdfBytes: Uint8Array) => {
      const { error: uploadError } = await client.storage
        .from(STORAGE_BUCKET)
        .upload(path, pdfBytes.buffer as ArrayBuffer, {
          contentType: PDF_MIME_TYPE,
          upsert: true,
        });

      if (uploadError) {
        return { publicUrl: null, error: uploadError.message };
      }

      const { data: urlData } = client.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(path);
      return { publicUrl: urlData.publicUrl, error: null };
    },
    removeStorageFile: async (path: string) => {
      try {
        await client.storage.from(STORAGE_BUCKET).remove([path]);
      } catch (cleanupErr) {
        console.error(
          `[approve-google-doc] Failed to clean up Storage object '${path}':`,
          cleanupErr instanceof Error ? cleanupErr.message : "Unknown error",
        );
      }
    },
    recordSyncError: async (documentId: number, message: string) => {
      const { error } = await client
        .from("documents")
        .update({
          drive_sync_status: "ERROR",
          drive_sync_error: sanitizeErrorSummary(message),
        })
        .eq("id", documentId);

      if (error) {
        console.error(
          `[approve-google-doc] Failed to persist ERROR state for document ${documentId}:`,
          error.message,
        );
      }
    },
  };
}

function defaultCreateCallerClient(
  supabaseUrl: string,
  apiKey: string,
  jwt: string,
): ApproveCallerClient {
  const client = createClient(supabaseUrl, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
  });

  return {
    approveDocument: async (
      documentId: number,
      payload: DocumentApproveUpdatePayload,
    ) => {
      const { data, error } = await client
        .from("documents")
        .update(payload)
        .eq("id", documentId)
        .eq("status", "REVIEWED")
        .select("id")
        .maybeSingle();

      if (error) {
        return {
          updated: false,
          conflict: false,
          error: { message: error.message, code: error.code },
        };
      }

      if (!data) {
        return {
          updated: false,
          conflict: true,
          error: null,
        };
      }

      return { updated: true, conflict: false, error: null };
    },
  };
}

function createDefaultDependencies(): ApproveGoogleDocDependencies {
  return {
    fetchFn: fetch,
    getEnv: (key: string) => Deno.env.get(key),
    createAdminClient: defaultCreateAdminClient,
    createCallerClient: defaultCreateCallerClient,
    now: () => new Date(),
  };
}

async function exchangeGoogleAccessToken(
  fetchFn: typeof fetch,
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<string> {
  const response = await fetchFn(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });

  let body: GoogleTokenResponse = {};
  try {
    body = (await response.json()) as GoogleTokenResponse;
  } catch {
    // Fallback handled by response status check below
  }

  if (!response.ok || !body.access_token) {
    throw new Error(`HTTP_${response.status}_${body.error ?? "TOKEN_ERROR"}`);
  }

  return body.access_token;
}

async function exportGoogleDocBytes(
  fetchFn: typeof fetch,
  accessToken: string,
  googleDocId: string,
  mimeType: string,
): Promise<Uint8Array> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleDocId)}/export?mimeType=${encodeURIComponent(mimeType)}`;
  const response = await fetchFn(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // Non-JSON response body
    }
    throw new Error(`Drive export (${mimeType}) failed (${response.status}): ${detail}`);
  }

  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
}

async function uploadFileToDriveFolder(
  fetchFn: typeof fetch,
  accessToken: string,
  fileName: string,
  folderId: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<{ id: string; name: string }> {
  const boundary = `sgc_approve_${crypto.randomUUID().replace(/-/g, "")}`;
  const metadata = {
    name: fileName,
    mimeType,
    parents: [folderId],
  };

  const multipartBody = buildMultipartRelatedBody(
    metadata,
    bytes,
    mimeType,
    boundary,
  );

  const response = await fetchFn(GOOGLE_DRIVE_UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody.buffer as ArrayBuffer,
  });

  let body: DriveFileResponse = {};
  try {
    body = (await response.json()) as DriveFileResponse;
  } catch {
    // Non-JSON response body
  }

  if (!response.ok || !body.id) {
    const detail = body.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Drive backup upload (${fileName}) failed (${response.status}): ${detail}`);
  }

  return {
    id: body.id,
    name: body.name?.trim() || fileName,
  };
}

async function applyContentRestrictionReadOnly(
  fetchFn: typeof fetch,
  accessToken: string,
  fileId: string,
  failureContextLabel: string,
): Promise<{ applied: boolean; warning: string | null }> {
  try {
    const patchUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`;
    const patchResp = await fetchFn(patchUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contentRestrictions: [{ readOnly: true, reason: READ_ONLY_REASON }],
      }),
    });

    if (patchResp.ok) {
      return { applied: true, warning: null };
    }

    let detail = `HTTP ${patchResp.status}`;
    try {
      const errBody = (await patchResp.json()) as { error?: { message?: string } };
      if (errBody.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // Non-JSON response
    }

    return {
      applied: false,
      warning: `No se pudo aplicar el bloqueo por restricción de contenido ${failureContextLabel} (${detail}).`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "error de red";
    return {
      applied: false,
      warning: `No se pudo aplicar el bloqueo por restricción de contenido ${failureContextLabel} (${reason}).`,
    };
  }
}

async function applyGoogleDocReadOnlyLock(
  fetchFn: typeof fetch,
  accessToken: string,
  googleDocId: string,
): Promise<{
  readOnlyApplied: boolean;
  permissionsDowngraded: number;
  warnings: string[];
}> {
  const warnings: string[] = [];
  let permissionsDowngraded = 0;
  let downgradeAttemptedCount = 0;

  // 4a. Apply Drive contentRestrictions readOnly lock
  const restrictionOutcome = await applyContentRestrictionReadOnly(
    fetchFn,
    accessToken,
    googleDocId,
    "en Google Drive",
  );
  const contentRestrictionApplied = restrictionOutcome.applied;
  if (restrictionOutcome.warning) {
    warnings.push(restrictionOutcome.warning);
  }

  // 4b. List permissions and downgrade non-owner writer/commenter permissions to reader
  try {
    const listUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleDocId)}/permissions?fields=permissions(id,type,role,emailAddress)&supportsAllDrives=true`;
    const listResp = await fetchFn(listUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!listResp.ok) {
      let detail = `HTTP ${listResp.status}`;
      try {
        const errBody = (await listResp.json()) as DrivePermissionListResponse;
        if (errBody.error?.message) {
          detail = errBody.error.message;
        }
      } catch {
        // Non-JSON response
      }
      warnings.push(
        `No se pudieron consultar los permisos actuales en Google Docs para pasarlos a solo lectura (${detail}).`,
      );
    } else {
      const listBody = (await listResp.json()) as DrivePermissionListResponse;
      const permissions = Array.isArray(listBody.permissions) ? listBody.permissions : [];
      const targets = permissions.filter((perm) => isDowngradeablePermission(perm));
      downgradeAttemptedCount = targets.length;

      for (const perm of targets) {
        const permId = perm.id!.trim();
        const permLabel = perm.emailAddress?.trim() || perm.type?.trim() || permId;
        const updateUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleDocId)}/permissions/${encodeURIComponent(permId)}?supportsAllDrives=true`;

        try {
          const updateResp = await fetchFn(updateUrl, {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ role: "reader" }),
          });

          if (updateResp.ok) {
            permissionsDowngraded += 1;
          } else {
            let detail = `HTTP ${updateResp.status}`;
            try {
              const errBody = (await updateResp.json()) as { error?: { message?: string } };
              if (errBody.error?.message) {
                detail = errBody.error.message;
              }
            } catch {
              // Non-JSON response
            }
            warnings.push(
              `No se pudo degradar a solo lectura el permiso '${permLabel}' en Google Docs (${detail}).`,
            );
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : "error de red";
          warnings.push(
            `No se pudo degradar a solo lectura el permiso '${permLabel}' en Google Docs (${reason}).`,
          );
        }
      }
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "error de red";
    warnings.push(
      `No se pudieron actualizar los permisos de solo lectura en Google Docs (${reason}).`,
    );
  }

  const permissionLockApplied =
    downgradeAttemptedCount > 0 && permissionsDowngraded === downgradeAttemptedCount;
  const readOnlyApplied = contentRestrictionApplied || permissionLockApplied;

  if (!readOnlyApplied) {
    warnings.push(
      "El borrador original en Google Docs no pudo bloquearse completamente como solo lectura; verificá sus permisos manualmente en Google Drive.",
    );
  }

  return {
    readOnlyApplied,
    permissionsDowngraded,
    warnings,
  };
}

/**
 * Handles HTTP requests for `approve-google-doc` with injectable dependencies
 * for deterministic Deno unit testing (`SCRUM-160`).
 */
export async function handleApproveGoogleDocRequest(
  req: Request,
  partialDeps?: Partial<ApproveGoogleDocDependencies>,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return errorResponse(
      "Método HTTP no permitido. Utilice POST.",
      "METHOD_NOT_ALLOWED",
      405,
    );
  }

  const deps: ApproveGoogleDocDependencies = {
    ...createDefaultDependencies(),
    ...partialDeps,
  };

  // 1. Validate required environment configuration
  const supabaseUrl = deps.getEnv("SUPABASE_URL")?.trim() ?? "";
  const serviceRoleKey = deps.getEnv("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  const callerApiKey = deps.getEnv("SUPABASE_ANON_KEY")?.trim() || serviceRoleKey;
  const googleClientId = deps.getEnv("GOOGLE_CLIENT_ID")?.trim() ?? "";
  const googleClientSecret = deps.getEnv("GOOGLE_CLIENT_SECRET")?.trim() ?? "";
  const googleRefreshToken = deps.getEnv("GOOGLE_REFRESH_TOKEN")?.trim() ?? "";
  const driveFolderId = deps.getEnv("GOOGLE_DRIVE_FOLDER_ID")?.trim() ?? "";

  if (
    !supabaseUrl ||
    !serviceRoleKey ||
    !googleClientId ||
    !googleClientSecret ||
    !googleRefreshToken ||
    !driveFolderId
  ) {
    console.error(
      "[approve-google-doc] Missing required Supabase or Google Drive environment secrets.",
    );
    return errorResponse(
      "La configuración del servidor para aprobar documentos de Google Docs está incompleta.",
      "SERVER_MISCONFIGURED",
      500,
    );
  }

  const configuredSecrets = [googleClientSecret, googleRefreshToken, serviceRoleKey];

  // 2. Authenticate caller JWT
  const authHeader = req.headers.get("authorization") ?? "";
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const jwt = bearerMatch?.[1]?.trim() ?? "";
  if (!jwt) {
    return errorResponse(
      "Sesión no autenticada o token ausente.",
      "UNAUTHORIZED",
      401,
    );
  }

  const adminClient = deps.createAdminClient(supabaseUrl, serviceRoleKey);
  const { data: authData, error: authError } = await adminClient.auth.getUser(jwt);
  const callerId = authData.user?.id ?? "";
  if (authError || !callerId) {
    return errorResponse(
      "La sesión es inválida o ha expirado. Iniciá sesión nuevamente.",
      "UNAUTHORIZED",
      401,
    );
  }

  // 3. Parse JSON request body { document_id }
  let body: { document_id?: unknown };
  try {
    body = (await req.json()) as { document_id?: unknown };
  } catch {
    return errorResponse(
      "El cuerpo de la solicitud debe ser un JSON válido.",
      "INVALID_JSON",
      400,
    );
  }

  const documentId = parsePositiveDocumentId(body?.document_id);
  if (documentId === null) {
    return errorResponse(
      "El identificador del documento (`document_id`) debe ser un número entero positivo.",
      "INVALID_DOCUMENT_ID",
      400,
    );
  }

  // 4. Load document and validate existence, RBAC, format, and workflow status
  const { data: doc, error: docError } = await adminClient.getDocumentById(documentId);
  if (docError) {
    console.error(
      `[approve-google-doc] Error fetching document ${documentId}:`,
      docError.message,
    );
    return errorResponse(
      "No se pudo consultar el documento en la base de datos.",
      "DOCUMENT_LOOKUP_FAILED",
      500,
    );
  }

  if (!doc) {
    return errorResponse(
      "No se encontró el documento especificado.",
      "DOCUMENT_NOT_FOUND",
      404,
    );
  }

  const { data: callerProfile, error: callerError } =
    await adminClient.getCallerProfile(callerId);

  if (callerError || !callerProfile || callerProfile.is_active !== true) {
    return errorResponse(
      "Tu cuenta está inactiva o no tiene permisos para aprobar documentos.",
      "FORBIDDEN",
      403,
    );
  }

  const callerRoles = extractUserRoleNames(callerProfile);
  if (!canApproveDocumentForProcess(callerProfile, callerRoles, doc.process_area ?? "")) {
    return errorResponse(
      "No tienes permisos autorizados para aprobar este documento.",
      "FORBIDDEN",
      403,
    );
  }

  const googleDocId = doc.google_doc_id?.trim() ?? "";
  if (doc.source_format !== "DOCX" || !googleDocId) {
    return errorResponse(
      "El documento seleccionado no corresponde a un borrador editable en Google Docs.",
      "NOT_GOOGLE_DOC",
      400,
    );
  }

  if (doc.status === "APPROVED") {
    return errorResponse(
      "Este documento ya se encuentra aprobado y no puede volver a aprobarse.",
      "ALREADY_APPROVED",
      409,
    );
  }

  if (doc.status !== "REVIEWED") {
    return errorResponse(
      "Solo se pueden aprobar documentos que se encuentren en estado Revisado.",
      "INVALID_DOCUMENT_STATUS",
      409,
    );
  }

  // 5. Exchange Google OAuth 2.0 refresh token
  let accessToken: string;
  try {
    accessToken = await exchangeGoogleAccessToken(
      deps.fetchFn,
      googleClientId,
      googleClientSecret,
      googleRefreshToken,
    );
  } catch (err) {
    const rawReason = err instanceof Error ? err.message : "OAuth error";
    console.error(
      `[approve-google-doc] Google OAuth token exchange failed for document ${documentId}: ${sanitizeErrorSummary(rawReason, configuredSecrets)}`,
    );
    const spanishError =
      "No se pudo autenticar con Google Drive para exportar el borrador.";
    await adminClient.recordSyncError(documentId, spanishError);
    return errorResponse(spanishError, "GOOGLE_AUTH_FAILED", 502);
  }

  const allSecrets = [...configuredSecrets, accessToken];

  // 6. Step 1 — Export official PDF from Google Drive API v3
  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await exportGoogleDocBytes(
      deps.fetchFn,
      accessToken,
      googleDocId,
      PDF_MIME_TYPE,
    );
    if (!hasPdfMagicBytes(pdfBytes)) {
      throw new Error("El archivo PDF exportado no contiene una firma %PDF- válida.");
    }
  } catch (err) {
    const rawReason = err instanceof Error ? err.message : "Export error";
    console.error(
      `[approve-google-doc] Google Docs export failed for document ${documentId}: ${sanitizeErrorSummary(rawReason, allSecrets)}`,
    );
    const spanishError =
      "No se pudo exportar el documento a PDF desde Google Docs. El documento permanece en estado Revisado.";
    await adminClient.recordSyncError(documentId, spanishError);
    return errorResponse(spanishError, "GOOGLE_EXPORT_FAILED", 502);
  }

  // 7. Step 2 — Upload official PDF to Supabase Storage ('sgc-files')
  const storagePdfPath = buildStoragePdfPath(doc);
  const { publicUrl: fileUrl, error: storageError } =
    await adminClient.uploadPdfToStorage(storagePdfPath, pdfBytes);

  if (storageError || !fileUrl) {
    console.error(
      `[approve-google-doc] Storage upload failed for document ${documentId}: ${sanitizeErrorSummary(storageError ?? "Missing publicUrl", allSecrets)}`,
    );
    const spanishError =
      "No se pudo guardar el PDF oficial en el almacenamiento interno. El documento permanece en estado Revisado.";
    await adminClient.recordSyncError(documentId, spanishError);
    return errorResponse(spanishError, "STORAGE_UPLOAD_FAILED", 500);
  }

  // 8. Step 3 — Official PDF Backup in Google Drive (GOOGLE_DRIVE_FOLDER_ID) + Read-Only Lock
  const pdfDriveName = formatApprovedDriveFileName(doc, "pdf");
  let pdfBackup: { id: string; name: string };

  try {
    pdfBackup = await uploadFileToDriveFolder(
      deps.fetchFn,
      accessToken,
      pdfDriveName,
      driveFolderId,
      PDF_MIME_TYPE,
      pdfBytes,
    );
  } catch (err) {
    const rawReason = err instanceof Error ? err.message : "Drive backup error";
    console.error(
      `[approve-google-doc] Google Drive PDF backup failed for document ${documentId}: ${sanitizeErrorSummary(rawReason, allSecrets)}`,
    );
    await adminClient.removeStorageFile(storagePdfPath);
    const spanishError =
      "No se pudo completar el respaldo del PDF oficial en Google Drive. El documento permanece en estado Revisado.";
    await adminClient.recordSyncError(documentId, spanishError);
    return errorResponse(spanishError, "GOOGLE_DRIVE_BACKUP_FAILED", 502);
  }

  const pdfLock = await applyContentRestrictionReadOnly(
    deps.fetchFn,
    accessToken,
    pdfBackup.id,
    "al PDF respaldado en Google Drive",
  );

  // 9. Step 4 — Lock Original Google Doc in Borradores to Read-Only
  const lockOutcome = await applyGoogleDocReadOnlyLock(
    deps.fetchFn,
    accessToken,
    googleDocId,
  );
  const warnings = [
    ...(pdfLock.warning ? [pdfLock.warning] : []),
    ...lockOutcome.warnings,
  ].map((w) => sanitizeErrorSummary(w, allSecrets));

  // 10. Step 5 — Atomic DB Approval Update using caller's JWT for auth.uid() audit attribution
  const callerClient = deps.createCallerClient(supabaseUrl, callerApiKey, jwt);
  const syncedAt = deps.now().toISOString();
  const updateResult = await callerClient.approveDocument(documentId, {
    status: "APPROVED",
    file_url: fileUrl,
    drive_file_id: pdfBackup.id,
    docx_drive_file_id: null,
    drive_sync_status: "SYNCED",
    drive_sync_error: null,
    drive_synced_at: syncedAt,
    updater_id: callerId,
  });

  if (updateResult.conflict) {
    await adminClient.removeStorageFile(storagePdfPath);
    return errorResponse(
      "El estado del documento cambió mientras se procesaba la aprobación. Actualizá el listado e intentá nuevamente.",
      "INVALID_DOCUMENT_STATUS",
      409,
    );
  }

  if (!updateResult.updated || updateResult.error) {
    const errMessage = updateResult.error?.message ?? "Unknown DB update error";
    console.error(
      `[approve-google-doc] DB approval update failed for document ${documentId}: ${sanitizeErrorSummary(errMessage, allSecrets)}`,
    );
    await adminClient.removeStorageFile(storagePdfPath);
    const spanishError =
      "No se pudo registrar la aprobación del documento en la base de datos. El documento permanece en estado Revisado.";
    await adminClient.recordSyncError(documentId, spanishError);
    return errorResponse(spanishError, "DOCUMENT_APPROVAL_FAILED", 500);
  }

  return jsonResponse(
    {
      document_id: documentId,
      status: "APPROVED",
      file_url: fileUrl,
      drive_file_id: pdfBackup.id,
      docx_drive_file_id: null,
      pdf_drive_name: pdfDriveName,
      pdf_read_only_applied: pdfLock.applied,
      read_only_applied: lockOutcome.readOnlyApplied,
      permissions_downgraded: lockOutcome.permissionsDowngraded,
      warnings,
    },
    200,
  );
}

if (import.meta.main) {
  Deno.serve((req: Request) => handleApproveGoogleDocRequest(req));
}
