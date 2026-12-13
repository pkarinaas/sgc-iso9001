/**
 * Pure validation, formatting, RBAC, and Google Drive payload helpers for
 * the `approve-google-doc` Supabase Edge Function.
 */

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Supabase Storage bucket storing official controlled PDFs. */
export const STORAGE_BUCKET = "sgc-files";

/** Canonical MIME type for exported official PDFs. */
export const PDF_MIME_TYPE = "application/pdf";

/** Canonical OOXML MIME type for `.docx` backup exports. */
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Expected PDF signature header bytes (`%PDF-`). */
export const PDF_MAGIC_BYTES: readonly [number, number, number, number, number] = [
  0x25,
  0x50,
  0x44,
  0x46,
  0x2d,
];

/** Expected PKZIP archive magic header bytes (`PK\x03\x04`) for `.docx` exports. */
export const ZIP_MAGIC_BYTES: readonly [number, number, number, number] = [
  0x50,
  0x4b,
  0x03,
  0x04,
];

/** Reason recorded inside Google Drive `contentRestrictions` upon ISO 9001 approval. */
export const READ_ONLY_REASON = "Documento aprobado bajo SGC ISO 9001";

/** Maximum length persisted inside `public.documents.drive_sync_error`. */
export const MAX_SYNC_ERROR_LENGTH = 500;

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

export interface DocumentApprovalRecord {
  id: number;
  code: string | null;
  title: string | null;
  version: number | null;
  status: string;
  process_area: string | null;
  source_format: string | null;
  file_url: string | null;
  google_doc_id: string | null;
  google_doc_url: string | null;
  drive_file_id?: string | null;
  docx_drive_file_id?: string | null;
}

export interface DrivePermissionEntry {
  id?: string | null;
  type?: string | null;
  role?: string | null;
  emailAddress?: string | null;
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
 * Parses and validates a positive integer `document_id`.
 */
export function parsePositiveDocumentId(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Checks whether binary bytes start with the `%PDF-` magic header (`0x25 0x50 0x44 0x46 0x2D`).
 */
export function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC_BYTES.length) {
    return false;
  }
  return PDF_MAGIC_BYTES.every((expectedByte, index) => bytes[index] === expectedByte);
}

/**
 * Checks whether binary bytes start with the PKZIP signature (`0x50 0x4B 0x03 0x04`).
 */
export function hasZipMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < ZIP_MAGIC_BYTES.length) {
    return false;
  }
  return ZIP_MAGIC_BYTES.every((expectedByte, index) => bytes[index] === expectedByte);
}

/**
 * Formats the zero-padded version segment matching `DocumentService` and `sync-document-to-drive`.
 */
export function formatVersionSuffix(version: number | null | undefined): string {
  const numericVersion =
    version !== null && version !== undefined && Number.isFinite(Number(version))
      ? Number(version)
      : 0;
  const normalizedVersion = numericVersion >= 0 ? numericVersion : 0;
  const rawVersion = Number.isInteger(normalizedVersion)
    ? String(normalizedVersion)
    : normalizedVersion.toFixed(1);
  return rawVersion.length < 2 ? rawVersion.padStart(2, "0") : rawVersion;
}

/**
 * Builds the Supabase Storage object path inside `sgc-files` matching `DocumentService.createDocument()`:
 * `${cleanCode}_${titleSlug}_v${versionStr}.pdf` (or `${titleSlug}_v${versionStr}.pdf` when `code` is absent).
 */
export function buildStoragePdfPath(doc: {
  code?: string | null;
  title?: string | null;
  version?: number | null;
}): string {
  const sanitizeSegment = (value: string): string =>
    value.replace(/[/\\:*?"<>|]/g, "-").trim();

  const cleanCode = sanitizeSegment(doc.code ?? "");
  const cleanTitle = sanitizeSegment(doc.title ?? "") || "Documento";
  const titleSlug = cleanTitle.replace(/\s+/g, "_");
  const versionStr = formatVersionSuffix(doc.version);

  return cleanCode
    ? `${cleanCode}_${titleSlug}_v${versionStr}.pdf`
    : `${titleSlug}_v${versionStr}.pdf`;
}

/**
 * Formats approved Drive backup filenames matching `sync-document-to-drive`:
 * `[${code}] ${title} (v${version}).${extension}`.
 */
export function formatApprovedDriveFileName(
  doc: {
    code?: string | null;
    title?: string | null;
    version?: number | null;
  },
  extension: "pdf" | "docx",
): string {
  const sanitize = (value: string): string =>
    value.replace(/[/\\:*?"<>|]/g, "-").trim();

  const code = sanitize(doc.code ?? "") || "NO-CODE";
  const title = sanitize(doc.title ?? "") || "Untitled Document";
  const versionStr = formatVersionSuffix(doc.version);

  return `[${code}] ${title} (v${versionStr}).${extension}`;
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
 * Enforces ISO 9001 approval RBAC aligned with `documents_update_policy`:
 * active `ADMIN`, or active `APPROVER` assigned to the document's `process_area`.
 */
export function canApproveDocumentForProcess(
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

  return roles.includes("APPROVER") && userHasProcess(user, targetProcess);
}

/**
 * Returns true if a Google Drive permission entry grants mutable access
 * (`writer`, `commenter`, `organizer`, `fileOrganizer`) and should be downgraded to `reader`.
 */
export function isDowngradeablePermission(
  permission: DrivePermissionEntry | null | undefined,
): boolean {
  if (!permission || !permission.id?.trim()) {
    return false;
  }

  const role = (permission.role ?? "").trim().toLowerCase();
  return (
    role === "writer" ||
    role === "commenter" ||
    role === "organizer" ||
    role === "fileorganizer"
  );
}

/**
 * Strips any accidental sensitive credentials/tokens and truncates to `MAX_SYNC_ERROR_LENGTH`.
 */
export function sanitizeErrorSummary(
  message: string,
  secretsToRedact: readonly string[] = [],
): string {
  let sanitized = message;
  for (const secret of secretsToRedact) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      sanitized = sanitized.split(trimmed).join("[REDACTED]");
    }
  }
  return sanitized.trim().slice(0, MAX_SYNC_ERROR_LENGTH);
}
