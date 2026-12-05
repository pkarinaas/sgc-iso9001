export interface DocumentContext {
  code: string | null;
  title: string | null;
  version: number | null;
  status: string | null;
}

export interface EmailTemplateParams {
  message: string;
  notificationType: string;
  recipientName?: string | null;
  appUrl: string | null;
  document?: DocumentContext | null;
}

const PLACEHOLDER_APP_HOSTS = new Set<string>([
  "your-sgc-app.com",
  "www.your-sgc-app.com",
  "example.com",
  "www.example.com",
]);

const PLACEHOLDER_EMAIL_DOMAINS = new Set<string>([
  "example.com",
  "yourdomain.com",
]);

/**
 * Escapes HTML special characters to safely embed dynamic text in HTML emails.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Validates and normalizes the application URL from `APP_URL`, returning `null`
 * when missing, invalid, or set to a known placeholder/localhost host.
 *
 * @param rawAppUrl - Raw `APP_URL` environment variable value.
 * @returns Normalized base URL without trailing slashes, or `null` if unsafe/unset.
 */
export function resolveAppUrl(rawAppUrl: string | undefined): string | null {
  const trimmed = rawAppUrl?.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  if (
    PLACEHOLDER_APP_HOSTS.has(normalizedHost) ||
    normalizedHost === "localhost" ||
    normalizedHost === "127.0.0.1"
  ) {
    return null;
  }

  return trimmed.replace(/\/+$/, "");
}

/**
 * Validates `EMAIL_FROM` from environment configuration, rejecting empty strings
 * or placeholder `@example.com` / `@yourdomain.com` addresses that Resend rejects.
 *
 * @param rawEmailFrom - Raw `EMAIL_FROM` secret (either `"Name <addr>"` or `"addr"`).
 * @returns Trimmed sender header string, or `null` if invalid or placeholder.
 */
export function resolveEmailFrom(rawEmailFrom: string | undefined): string | null {
  const trimmed = rawEmailFrom?.trim();
  if (!trimmed) {
    return null;
  }

  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const address = (angleMatch ? angleMatch[1] : trimmed).trim();
  const atIndex = address.indexOf("@");
  if (atIndex <= 0 || atIndex === address.length - 1 || /\s/.test(address)) {
    return null;
  }

  const domain = address.slice(atIndex + 1).toLowerCase();
  if (!domain.includes(".") || PLACEHOLDER_EMAIL_DOMAINS.has(domain)) {
    return null;
  }

  return trimmed;
}

/**
 * Maps a notification type code to a clear Spanish email subject line.
 */
export function buildEmailSubject(notificationType: string): string {
  const subjects: Record<string, string> = {
    REVIEW_REQUIRED: "Acción requerida: Documento pendiente de revisión",
    APPROVAL_REQUIRED:
      "Acción requerida: Documento revisado pendiente de aprobación",
    DOCUMENT_APPROVED: "Nuevo documento aprobado pendiente de lectura en el SGC",
    READ_RECEIPT_REQUIRED: "Acción requerida: Confirmar lectura de documento",
    REVIEW_REMINDER:
      "Recordatorio: Documento pendiente de revisión hace más de 3 días",
    APPROVAL_REMINDER:
      "Recordatorio: Documento revisado pendiente de aprobación hace más de 3 días",
    READ_REMINDER:
      "Recordatorio: Documento aprobado pendiente de lectura hace más de 3 días",
  };

  return (
    subjects[notificationType] ??
    "Nueva notificación del Sistema de Gestión de Calidad"
  );
}

/**
 * Maps a notification type code to a human-readable Spanish category label for the footer.
 */
export function formatNotificationTypeLabel(notificationType: string): string {
  const labels: Record<string, string> = {
    REVIEW_REQUIRED: "Revisión de documento",
    APPROVAL_REQUIRED: "Aprobación de documento",
    DOCUMENT_APPROVED: "Lectura obligatoria",
    READ_RECEIPT_REQUIRED: "Confirmación de lectura",
    REVIEW_REMINDER: "Recordatorio de revisión",
    APPROVAL_REMINDER: "Recordatorio de aprobación",
    READ_REMINDER: "Recordatorio de lectura",
  };

  return labels[notificationType] ?? "Flujo documental SGC";
}

/**
 * Maps database document status codes to Spanish labels.
 */
export function formatDocumentStatusLabel(
  status: string | null | undefined,
): string {
  const labels: Record<string, string> = {
    DRAFT: "Borrador",
    REVIEWED: "Revisado",
    APPROVED: "Aprobado",
    OBSOLETE: "Obsoleto",
    DISCONTINUED: "Dado de baja",
  };

  const normalized = status?.trim().toUpperCase() ?? "";
  return labels[normalized] ?? "Actualizado";
}

/**
 * Formats document version numbers as zero-padded `v00`, `v01`, etc.
 */
export function formatDocumentVersion(
  version: number | null | undefined,
): string {
  const numericVersion = Number.isFinite(version) ? Number(version) : 0;
  return `v${String(Math.max(0, Math.trunc(numericVersion))).padStart(2, "0")}`;
}

/**
 * Builds the ISO 9001 HTML email body for Resend transactional delivery.
 * All dynamic text fields are HTML-escaped; the CTA button is rendered only when
 * `params.appUrl` resolves to a validated HTTPS/HTTP URL.
 *
 * @param params - Message copy, category, optional recipient/document metadata, and app URL.
 * @returns Complete responsive HTML email document in Spanish.
 */
export function buildEmailHtml(params: EmailTemplateParams): string {
  const safeGreeting = params.recipientName?.trim()
    ? `Hola, ${escapeHtml(params.recipientName.trim())}:`
    : "Hola:";
  const safeMessage = escapeHtml(params.message);
  const safeCategory = escapeHtml(
    formatNotificationTypeLabel(params.notificationType),
  );

  const documentSection = params.document
    ? `
        <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;">
          <tr>
            <td style="padding:14px 18px;font-size:13px;line-height:1.5;color:#334155;">
              <div style="font-weight:700;color:#881337;margin-bottom:6px;">Detalle del documento</div>
              <div><strong>Código:</strong> ${escapeHtml(params.document.code?.trim() || "S/C")}</div>
              <div><strong>Título:</strong> ${escapeHtml(params.document.title?.trim() || "Sin título")}</div>
              <div><strong>Versión:</strong> ${escapeHtml(formatDocumentVersion(params.document.version))}</div>
              <div><strong>Estado actual:</strong> ${escapeHtml(formatDocumentStatusLabel(params.document.status))}</div>
            </td>
          </tr>
        </table>`
    : "";

  const ctaSection = params.appUrl
    ? `
        <a href="${escapeHtml(params.appUrl)}"
           style="display:inline-block;background:#881337;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:14px;font-weight:600;">
          Ir al SGC
        </a>`
    : "";

  return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Notificación SGC</title>
</head>
<body style="margin:0;padding:0;font-family:sans-serif;background:#f8fafc;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <!-- Header -->
    <tr>
      <td style="background:#881337;padding:24px 32px;">
        <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">
          Sistema de Gestión de Calidad
        </h1>
        <p style="color:#fda4af;margin:4px 0 0;font-size:13px;">ISO 9001</p>
      </td>
    </tr>
    <!-- Body -->
    <tr>
      <td style="padding:32px;">
        <p style="color:#0f172a;font-size:15px;font-weight:600;margin:0 0 12px;">
          ${safeGreeting}
        </p>
        <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 20px;">
          ${safeMessage}
        </p>${documentSection}${ctaSection}
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background:#f1f5f9;padding:16px 32px;">
        <p style="color:#64748b;font-size:12px;margin:0;">
          Notificación automática del SGC · Categoría: <strong>${safeCategory}</strong>.
          Por favor no responda a este correo.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

/**
 * Builds the matching plain-text email body (`text/plain`) to maximize inbox deliverability.
 *
 * @param params - Message copy, category, optional recipient/document metadata, and app URL.
 * @returns Plain-text Spanish notification email body.
 */
export function buildEmailText(params: EmailTemplateParams): string {
  const greeting = params.recipientName?.trim()
    ? `Hola, ${params.recipientName.trim()}:`
    : "Hola:";

  const lines: string[] = [
    "Sistema de Gestión de Calidad - ISO 9001",
    "",
    greeting,
    "",
    params.message,
  ];

  if (params.document) {
    lines.push(
      "",
      "Detalle del documento:",
      `- Código: ${params.document.code?.trim() || "S/C"}`,
      `- Título: ${params.document.title?.trim() || "Sin título"}`,
      `- Versión: ${formatDocumentVersion(params.document.version)}`,
      `- Estado actual: ${formatDocumentStatusLabel(params.document.status)}`,
    );
  }

  if (params.appUrl) {
    lines.push("", `Acceder al SGC: ${params.appUrl}`);
  }

  lines.push(
    "",
    `Notificación automática del SGC · Categoría: ${formatNotificationTypeLabel(params.notificationType)}. Por favor no responda a este correo.`,
  );

  return lines.join("\n");
}

/**
 * Safely parses a raw Resend HTTP response body, returning `null` for empty or non-JSON
 * error responses (such as HTML 502/504 gateway pages).
 *
 * @param rawText - Raw HTTP response body text from Resend API.
 * @returns Parsed JSON object, or `null` when empty or invalid JSON.
 */
export function parseResendResponseBody(
  rawText: string,
): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
