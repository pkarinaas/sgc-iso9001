/**
 * Pure validation, formatting, RBAC, and Google Drive payload helpers for
 * the `import-docx-to-google-docs` Supabase Edge Function.
 */

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Maximum allowed `.docx` upload size (10 MB). */
export const MAX_DOCX_SIZE_BYTES = 10 * 1024 * 1024;

/** Canonical OOXML MIME type for `.docx` files. */
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Target Google Drive MIME type triggering native conversion to Google Docs. */
export const GOOGLE_DOC_MIME_TYPE = "application/vnd.google-apps.document";

/** Expected ZIP archive magic header bytes (`PK\x03\x04`) for `.docx` containers. */
export const ZIP_MAGIC_BYTES: readonly [number, number, number, number] = [
  0x50,
  0x4b,
  0x03,
  0x04,
];

export type DrivePermissionMode = "link" | "user";
export type DriveShareRole = "writer" | "commenter";

export interface DocxFileMetadata {
  name: string;
  type: string;
  size: number;
}

export type DocxValidationResult =
  | { valid: true }
  | { valid: false; status: number; code: string; error: string };

export interface UserRoleRow {
  roles?: { name?: string | null } | Array<{ name?: string | null }> | null;
}

export interface UserAccessRecord {
  id: string;
  email?: string | null;
  is_active?: boolean | null;
  assigned_processes?: string[] | null;
  process_area?: string | null;
  roles?: { name?: string | null } | Array<{ name?: string | null }> | null;
  user_roles?: UserRoleRow[] | null;
}

export interface DrivePermissionTarget {
  email: string;
  role: DriveShareRole;
}

/**
 * Serializes a JSON HTTP response with standard CORS headers.
 */
export function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

/**
 * Serializes a standardized `{ error, code }` JSON error response.
 */
export function errorResponse(
  error: string,
  code: string,
  status: number,
): Response {
  return jsonResponse({ error, code }, status);
}

/**
 * Resolves `GOOGLE_DRIVE_DRAFT_PERMISSION_MODE` (`'link' | 'user'`), defaulting to `'link'`.
 */
export function resolvePermissionMode(
  rawMode: string | null | undefined,
): DrivePermissionMode {
  const normalized = (rawMode ?? "").trim().toLowerCase();
  return normalized === "user" ? "user" : "link";
}

/**
 * Checks whether raw binary bytes begin with the PKZIP signature (`0x50 0x4B 0x03 0x04`).
 */
export function hasZipMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) {
    return false;
  }
  return (
    bytes[0] === ZIP_MAGIC_BYTES[0] &&
    bytes[1] === ZIP_MAGIC_BYTES[1] &&
    bytes[2] === ZIP_MAGIC_BYTES[2] &&
    bytes[3] === ZIP_MAGIC_BYTES[3]
  );
}

/**
 * Validates `.docx` upload presence, size limit, extension, MIME type, and ZIP magic signature.
 */
export function validateDocxFile(
  fileMeta: DocxFileMetadata,
  bytes: Uint8Array,
): DocxValidationResult {
  if (!fileMeta || fileMeta.size <= 0 || bytes.length === 0) {
    return {
      valid: false,
      status: 400,
      code: "EMPTY_FILE",
      error: "El archivo .docx seleccionado está vacío.",
    };
  }

  if (fileMeta.size > MAX_DOCX_SIZE_BYTES || bytes.length > MAX_DOCX_SIZE_BYTES) {
    return {
      valid: false,
      status: 413,
      code: "FILE_TOO_LARGE",
      error: "El archivo .docx supera el tamaño máximo permitido de 10 MB.",
    };
  }

  const trimmedName = (fileMeta.name ?? "").trim();
  if (!trimmedName.toLowerCase().endsWith(".docx")) {
    return {
      valid: false,
      status: 400,
      code: "INVALID_FILE_EXTENSION",
      error: "Solo se admiten archivos con extensión .docx.",
    };
  }

  const normalizedMime = (fileMeta.type ?? "").trim().toLowerCase();
  const isAllowedMime =
    normalizedMime === DOCX_MIME_TYPE ||
    normalizedMime === "application/octet-stream" ||
    normalizedMime === "";

  if (!isAllowedMime) {
    return {
      valid: false,
      status: 400,
      code: "INVALID_MIME_TYPE",
      error:
        "El tipo MIME del archivo no corresponde a un documento Word (.docx) válido.",
    };
  }

  if (!hasZipMagicBytes(bytes)) {
    return {
      valid: false,
      status: 400,
      code: "INVALID_DOCX_SIGNATURE",
      error:
        "El archivo no posee una firma binaria .docx válida y no puede importarse.",
    };
  }

  return { valid: true };
}

/**
 * Formats a descriptive, filesystem-safe Drive filename for imported Google Docs drafts:
 * `[CODE] Title (vXX) - Borrador` (or omitting `CODE` / `version` when absent).
 */
export function formatDraftDriveFileName(params: {
  code?: string | null;
  title: string;
  version?: string | number | null;
}): string {
  const sanitize = (value: string): string =>
    value.replace(/[/\\:*?"<>|]/g, "-").trim();

  const cleanCode = sanitize(params.code ?? "");
  const cleanTitle = sanitize(params.title) || "Documento Sin Título";

  let versionSuffix = "";
  if (
    params.version !== undefined &&
    params.version !== null &&
    String(params.version).trim() !== ""
  ) {
    const parsedVersion = Number(params.version);
    if (Number.isFinite(parsedVersion) && parsedVersion >= 0) {
      const rawVersion = Number.isInteger(parsedVersion)
        ? String(parsedVersion)
        : parsedVersion.toFixed(1);
      const padded =
        rawVersion.length < 2 ? rawVersion.padStart(2, "0") : rawVersion;
      versionSuffix = ` (v${padded})`;
    }
  }

  const prefix = cleanCode ? `[${cleanCode}] ` : "";
  return `${prefix}${cleanTitle}${versionSuffix} - Borrador`;
}

/**
 * Returns the canonical Google Docs editor URL matching `chk_documents_google_doc_url`.
 */
export function buildCanonicalGoogleDocUrl(fileId: string): string {
  return `https://docs.google.com/document/d/${encodeURIComponent(fileId.trim())}/edit`;
}

/**
 * Builds an RFC 2387 `multipart/related` payload pairing JSON metadata with raw binary bytes.
 */
export function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  mediaBytes: Uint8Array,
  mediaContentType: string,
  boundary: string,
): Uint8Array {
  const encoder = new TextEncoder();
  const metadataPart = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mediaContentType}\r\n\r\n`,
  );
  const closingPart = encoder.encode(`\r\n--${boundary}--`);

  const combined = new Uint8Array(
    metadataPart.length + mediaBytes.length + closingPart.length,
  );
  combined.set(metadataPart, 0);
  combined.set(mediaBytes, metadataPart.length);
  combined.set(closingPart, metadataPart.length + mediaBytes.length);

  return combined;
}

/**
 * Extracts normalized uppercase role names from `public.user_roles` (with legacy `roles` fallback).
 */
export function extractUserRoleNames(
  user: Pick<UserAccessRecord, "roles" | "user_roles"> | null | undefined,
): string[] {
  if (!user) {
    return [];
  }

  const roleSet = new Set<string>();
  const collect = (
    roleObj:
      | { name?: string | null }
      | Array<{ name?: string | null }>
      | null
      | undefined,
  ): void => {
    if (!roleObj) {
      return;
    }
    const items = Array.isArray(roleObj) ? roleObj : [roleObj];
    for (const item of items) {
      const normalized = item?.name?.trim().toUpperCase();
      if (normalized) {
        roleSet.add(normalized);
      }
    }
  };

  for (const relation of user.user_roles ?? []) {
    collect(relation?.roles);
  }
  if (roleSet.size === 0) {
    collect(user.roles);
  }

  return Array.from(roleSet);
}

/**
 * Checks whether the user is assigned to `targetProcess` (case-insensitive, trimmed).
 */
export function userHasProcess(
  user: Pick<UserAccessRecord, "assigned_processes" | "process_area"> | null | undefined,
  targetProcess: string,
): boolean {
  const normalizedTarget = targetProcess.trim().toLowerCase();
  if (!user || !normalizedTarget) {
    return false;
  }

  const assigned = Array.isArray(user.assigned_processes)
    ? user.assigned_processes
    : [];
  if (
    assigned.some(
      (proc) =>
        typeof proc === "string" &&
        proc.trim().toLowerCase() === normalizedTarget,
    )
  ) {
    return true;
  }

  return (
    typeof user.process_area === "string" &&
    user.process_area.trim().toLowerCase() === normalizedTarget
  );
}

/**
 * Enforces document upload RBAC aligned with `documents_insert_policy` and process isolation:
 * active `ADMIN`, or active `EDITOR` / `REVIEWER` / `APPROVER` assigned to `targetProcess`.
 * Strictly denies `READER`-only and inactive users.
 */
export function canImportDocxForProcess(
  user: UserAccessRecord | null | undefined,
  roles: readonly string[],
  targetProcess: string,
): boolean {
  if (!user || user.is_active !== true || roles.length === 0) {
    return false;
  }

  if (roles.includes("ADMIN")) {
    return true;
  }

  const hasAuthorRole =
    roles.includes("EDITOR") ||
    roles.includes("REVIEWER") ||
    roles.includes("APPROVER");
  return hasAuthorRole && userHasProcess(user, targetProcess);
}

/**
 * Computes deduplicated Google Drive per-user permission targets for `'user'` permission mode:
 * - Active `ADMIN` and active `EDITOR` (assigned to `targetProcess`) -> `'writer'`
 * - Active `REVIEWER` and `APPROVER` (assigned to `targetProcess`, not already writer) -> `'commenter'`
 * - `READER`-only and inactive users -> omitted
 */
export function resolveUserDrivePermissions(
  users: readonly UserAccessRecord[],
  targetProcess: string,
): DrivePermissionTarget[] {
  const roleByEmail = new Map<string, DriveShareRole>();

  for (const user of users) {
    if (!user || user.is_active !== true) {
      continue;
    }

    const email = (user.email ?? "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      continue;
    }

    const roles = extractUserRoleNames(user);
    if (roles.length === 0) {
      continue;
    }

    const isProcessMember = userHasProcess(user, targetProcess);
    const isWriter =
      roles.includes("ADMIN") ||
      (roles.includes("EDITOR") && isProcessMember);

    if (isWriter) {
      roleByEmail.set(email, "writer");
      continue;
    }

    const isCommenter =
      (roles.includes("REVIEWER") || roles.includes("APPROVER")) &&
      isProcessMember;
    if (isCommenter && !roleByEmail.has(email)) {
      roleByEmail.set(email, "commenter");
    }
  }

  return Array.from(roleByEmail.entries()).map(([email, role]) => ({
    email,
    role,
  }));
}
