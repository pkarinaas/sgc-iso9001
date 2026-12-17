/**
 * Supabase Edge Function: import-docx-to-google-docs
 *
 * Authenticates an authorized active SGC user, validates an uploaded `.docx` draft,
 * imports & converts it natively into a Google Docs document inside Google Drive API v3,
 * and configures permissions based on `GOOGLE_DRIVE_DRAFT_PERMISSION_MODE` (`'link'` or `'user'`).
 *
 * Required environment variables:
 *   - SUPABASE_URL               : Supabase project URL (auto-injected)
 *   - SUPABASE_SERVICE_ROLE_KEY  : Service-role key for Auth & RBAC DB lookups (auto-injected)
 *   - GOOGLE_CLIENT_ID           : Google OAuth 2.0 Client ID
 *   - GOOGLE_CLIENT_SECRET       : Google OAuth 2.0 Client Secret
 *   - GOOGLE_REFRESH_TOKEN       : Google OAuth 2.0 Refresh Token
 *   - GOOGLE_DRIVE_DRAFTS_FOLDER_ID (optional fallback to GOOGLE_DRIVE_FOLDER_ID)
 *   - GOOGLE_DRIVE_DRAFT_PERMISSION_MODE (optional: 'link' | 'user', default 'link')
 */

import { serve } from "std/server";
import { createClient } from "@supabase/supabase-js";
import {
  buildCanonicalGoogleDocUrl,
  buildMultipartRelatedBody,
  canImportDocxForProcess,
  CORS_HEADERS,
  DOCX_MIME_TYPE,
  errorResponse,
  extractUserRoleNames,
  formatDraftDriveFileName,
  GOOGLE_DOC_MIME_TYPE,
  jsonResponse,
  resolvePermissionMode,
  resolveUserDrivePermissions,
  type UserAccessRecord,
  validateDocxFile,
} from "./helpers.ts";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_DRIVE_UPLOAD_URL =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,mimeType";
const USER_ACCESS_SELECT =
  "id, email, is_active, assigned_processes, process_area, roles:roles!users_role_id_fkey(name), user_roles(roles(name))";

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface DriveUploadResponse {
  id?: string;
  name?: string;
  webViewLink?: string;
  mimeType?: string;
  error?: {
    message?: string;
  };
}

interface DrivePermissionErrorResponse {
  error?: {
    message?: string;
  };
}

export interface AuthLookupClient {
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
  listActiveUsers(): Promise<{
    data: UserAccessRecord[] | null;
    error: { message: string } | null;
  }>;
}

export interface ImportDocxDependencies {
  fetchFn: typeof fetch;
  getEnv: (key: string) => string | undefined;
  createAdminClient: (
    supabaseUrl: string,
    serviceRoleKey: string,
  ) => AuthLookupClient;
}

function defaultCreateAdminClient(
  supabaseUrl: string,
  serviceRoleKey: string,
): AuthLookupClient {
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
    listActiveUsers: async () => {
      const { data, error } = await client
        .from("users")
        .select(USER_ACCESS_SELECT)
        .eq("is_active", true);
      return {
        data: (data as unknown as UserAccessRecord[] | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    },
  };
}

function createDefaultDependencies(): ImportDocxDependencies {
  return {
    fetchFn: fetch,
    getEnv: (key: string) => Deno.env.get(key),
    createAdminClient: defaultCreateAdminClient,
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
    // Handled by status check below
  }

  if (!response.ok || !body.access_token) {
    throw new Error(`HTTP_${response.status}_${body.error ?? "TOKEN_ERROR"}`);
  }

  return body.access_token;
}

async function uploadAndConvertDocxToGoogleDoc(
  fetchFn: typeof fetch,
  accessToken: string,
  driveFileName: string,
  folderId: string,
  docxBytes: Uint8Array,
): Promise<{ id: string; name: string }> {
  const boundary = `sgc_docx_${crypto.randomUUID().replace(/-/g, "")}`;
  const metadata = {
    name: driveFileName,
    mimeType: GOOGLE_DOC_MIME_TYPE,
    parents: [folderId],
  };

  const multipartBody = buildMultipartRelatedBody(
    metadata,
    docxBytes,
    DOCX_MIME_TYPE,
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

  let body: DriveUploadResponse = {};
  try {
    body = (await response.json()) as DriveUploadResponse;
  } catch {
    // Handled by status check below
  }

  if (!response.ok || !body.id) {
    const detail = body.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Drive upload failed (${response.status}): ${detail}`);
  }

  return {
    id: body.id,
    name: body.name?.trim() || driveFileName,
  };
}

async function createDrivePermission(
  fetchFn: typeof fetch,
  accessToken: string,
  fileId: string,
  payload: Record<string, unknown>,
  sendNotificationEmail: boolean,
): Promise<{ ok: boolean; status: number; message?: string }> {
  const query = sendNotificationEmail
    ? "supportsAllDrives=true"
    : "supportsAllDrives=true&sendNotificationEmail=false";
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?${query}`;

  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (response.ok) {
    return { ok: true, status: response.status };
  }

  let errorBody: DrivePermissionErrorResponse = {};
  try {
    errorBody = (await response.json()) as DrivePermissionErrorResponse;
  } catch {
    // Non-JSON response
  }

  return {
    ok: false,
    status: response.status,
    message: errorBody.error?.message ?? `HTTP ${response.status}`,
  };
}

/**
 * Handles HTTP requests for `import-docx-to-google-docs` with injectable dependencies
 * for deterministic unit testing (`SCRUM-156`).
 */
export async function handleImportDocxRequest(
  req: Request,
  partialDeps?: Partial<ImportDocxDependencies>,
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

  const deps: ImportDocxDependencies = {
    ...createDefaultDependencies(),
    ...partialDeps,
  };

  // 1. Validate required environment configuration
  const supabaseUrl = deps.getEnv("SUPABASE_URL")?.trim() ?? "";
  const serviceRoleKey = deps.getEnv("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  const googleClientId = deps.getEnv("GOOGLE_CLIENT_ID")?.trim() ?? "";
  const googleClientSecret = deps.getEnv("GOOGLE_CLIENT_SECRET")?.trim() ?? "";
  const googleRefreshToken = deps.getEnv("GOOGLE_REFRESH_TOKEN")?.trim() ?? "";
  const draftsFolderId =
    deps.getEnv("GOOGLE_DRIVE_DRAFTS_FOLDER_ID")?.trim() ||
    deps.getEnv("GOOGLE_DRIVE_FOLDER_ID")?.trim() ||
    "";

  if (
    !supabaseUrl ||
    !serviceRoleKey ||
    !googleClientId ||
    !googleClientSecret ||
    !googleRefreshToken ||
    !draftsFolderId
  ) {
    console.error(
      "[import-docx-to-google-docs] Missing required Supabase or Google Drive environment secrets.",
    );
    return errorResponse(
      "La configuración del servidor para Google Docs está incompleta.",
      "SERVER_MISCONFIGURED",
      500,
    );
  }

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
      "La sesión es inválida o ha expirado. Inicia sesión nuevamente.",
      "UNAUTHORIZED",
      401,
    );
  }

  // 3. Parse multipart/form-data payload
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return errorResponse(
      "El cuerpo de la solicitud debe enviarse como multipart/form-data.",
      "INVALID_FORM_DATA",
      400,
    );
  }

  const rawFile = formData.get("file");
  const title = String(formData.get("title") ?? "").trim();
  const code = String(formData.get("code") ?? "").trim();
  const processArea = String(formData.get("process_area") ?? "").trim();
  const rawVersion = formData.get("version");
  const version =
    rawVersion !== null && String(rawVersion).trim() !== ""
      ? String(rawVersion).trim()
      : null;

  if (!title || !processArea) {
    return errorResponse(
      "El título y el proceso del documento son obligatorios.",
      "MISSING_REQUIRED_FIELDS",
      400,
    );
  }

  if (!rawFile || typeof rawFile === "string" || typeof rawFile.arrayBuffer !== "function") {
    return errorResponse(
      "Debe adjuntar un archivo .docx válido.",
      "MISSING_FILE",
      400,
    );
  }

  // 4. Verify RBAC against caller's active roles & process assignment
  const { data: callerProfile, error: callerError } =
    await adminClient.getCallerProfile(callerId);

  if (callerError || !callerProfile || callerProfile.is_active !== true) {
    return errorResponse(
      "Tu cuenta está inactiva o no tiene permisos para importar borradores.",
      "FORBIDDEN",
      403,
    );
  }

  const callerRoles = extractUserRoleNames(callerProfile);
  if (!canImportDocxForProcess(callerProfile, callerRoles, processArea)) {
    return errorResponse(
      "No tienes permisos autorizados para cargar borradores .docx en este proceso.",
      "FORBIDDEN",
      403,
    );
  }

  // 5. Validate .docx file metadata + PKZIP binary header
  const fileBytes = new Uint8Array(await rawFile.arrayBuffer());
  const fileName = "name" in rawFile && typeof rawFile.name === "string" ? rawFile.name : "";
  const validation = validateDocxFile(
    {
      name: fileName,
      type: rawFile.type ?? "",
      size: rawFile.size ?? fileBytes.length,
    },
    fileBytes,
  );

  if (!validation.valid) {
    return errorResponse(validation.error, validation.code, validation.status);
  }

  // 6. Exchange OAuth 2.0 refresh token for Google Drive access token
  let accessToken: string;
  try {
    accessToken = await exchangeGoogleAccessToken(
      deps.fetchFn,
      googleClientId,
      googleClientSecret,
      googleRefreshToken,
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : "OAuth error";
    console.error(`[import-docx-to-google-docs] Google token exchange failed: ${reason}`);
    return errorResponse(
      "No se pudo autenticar con Google Drive para convertir el documento.",
      "GOOGLE_AUTH_FAILED",
      502,
    );
  }

  // 7. Upload & convert .docx -> Google Docs in Drive API v3
  const driveFileName = formatDraftDriveFileName({ code, title, version });
  let uploadedFile: { id: string; name: string };
  try {
    uploadedFile = await uploadAndConvertDocxToGoogleDoc(
      deps.fetchFn,
      accessToken,
      driveFileName,
      draftsFolderId,
      fileBytes,
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Upload error";
    console.error(`[import-docx-to-google-docs] ${reason}`);
    return errorResponse(
      "No se pudo subir y convertir el borrador .docx a Google Docs.",
      "GOOGLE_DRIVE_UPLOAD_FAILED",
      502,
    );
  }

  const googleDocUrl = buildCanonicalGoogleDocUrl(uploadedFile.id);
  const permissionMode = resolvePermissionMode(
    deps.getEnv("GOOGLE_DRIVE_DRAFT_PERMISSION_MODE"),
  );
  const warnings: string[] = [];
  let permissionsApplied = 0;

  // 8. Configure Google Drive permissions according to environment mode
  if (permissionMode === "link") {
    const linkResult = await createDrivePermission(
      deps.fetchFn,
      accessToken,
      uploadedFile.id,
      { type: "anyone", role: "writer" },
      true,
    );
    if (linkResult.ok) {
      permissionsApplied = 1;
    } else {
      warnings.push(
        `No se pudo habilitar el permiso por enlace en Google Drive (${linkResult.message ?? "error desconocido"}).`,
      );
    }
  } else {
    const { data: activeUsers, error: usersError } =
      await adminClient.listActiveUsers();
    if (usersError || !activeUsers) {
      warnings.push(
        "No se pudieron consultar los usuarios activos para asignar permisos individuales en Google Docs.",
      );
    } else {
      const targets = resolveUserDrivePermissions(activeUsers, processArea);
      for (const target of targets) {
        const permResult = await createDrivePermission(
          deps.fetchFn,
          accessToken,
          uploadedFile.id,
          {
            type: "user",
            role: target.role,
            emailAddress: target.email,
          },
          false,
        );
        if (permResult.ok) {
          permissionsApplied += 1;
        } else {
          warnings.push(
            `No se pudo asignar permiso '${target.role}' a ${target.email} (${permResult.message ?? "error"}).`,
          );
        }
      }
    }
  }

  return jsonResponse({
    google_doc_id: uploadedFile.id,
    google_doc_url: googleDocUrl,
    drive_file_name: uploadedFile.name,
    permission_mode: permissionMode,
    permissions_applied: permissionsApplied,
    warnings,
  });
}

if (import.meta.main) {
  serve((req: Request) => handleImportDocxRequest(req));
}
