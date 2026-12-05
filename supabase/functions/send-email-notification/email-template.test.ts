import {
  buildEmailHtml,
  buildEmailSubject,
  buildEmailText,
  escapeHtml,
  formatDocumentStatusLabel,
  formatDocumentVersion,
  formatNotificationTypeLabel,
  parseResendResponseBody,
  resolveAppUrl,
  resolveEmailFrom,
} from "./email-template.ts";

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (actual !== expected) {
    throw new Error(
      `${message ?? "Assertion failed"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("buildEmailSubject maps all 7 workflow & reminder notification types to Spanish", () => {
  assertEquals(
    buildEmailSubject("REVIEW_REQUIRED"),
    "Acción requerida: Documento pendiente de revisión",
  );
  assertEquals(
    buildEmailSubject("APPROVAL_REQUIRED"),
    "Acción requerida: Documento revisado pendiente de aprobación",
  );
  assertEquals(
    buildEmailSubject("DOCUMENT_APPROVED"),
    "Nuevo documento aprobado pendiente de lectura en el SGC",
  );
  assertEquals(
    buildEmailSubject("READ_RECEIPT_REQUIRED"),
    "Acción requerida: Confirmar lectura de documento",
  );
  assertEquals(
    buildEmailSubject("REVIEW_REMINDER"),
    "Recordatorio: Documento pendiente de revisión hace más de 3 días",
  );
  assertEquals(
    buildEmailSubject("APPROVAL_REMINDER"),
    "Recordatorio: Documento revisado pendiente de aprobación hace más de 3 días",
  );
  assertEquals(
    buildEmailSubject("READ_REMINDER"),
    "Recordatorio: Documento aprobado pendiente de lectura hace más de 3 días",
  );
  assertEquals(
    buildEmailSubject("CUSTOM_UNKNOWN"),
    "Nueva notificación del Sistema de Gestión de Calidad",
  );
});

Deno.test("formatNotificationTypeLabel avoids exposing raw enum codes", () => {
  assertEquals(formatNotificationTypeLabel("REVIEW_REQUIRED"), "Revisión de documento");
  assertEquals(formatNotificationTypeLabel("APPROVAL_REQUIRED"), "Aprobación de documento");
  assertEquals(formatNotificationTypeLabel("DOCUMENT_APPROVED"), "Lectura obligatoria");
  assertEquals(formatNotificationTypeLabel("READ_REMINDER"), "Recordatorio de lectura");
  assertEquals(formatNotificationTypeLabel("UNKNOWN"), "Flujo documental SGC");
});

Deno.test("resolveAppUrl accepts valid production URLs and rejects placeholders or localhost", () => {
  assertEquals(
    resolveAppUrl("https://sgc-iso9001.vercel.app/"),
    "https://sgc-iso9001.vercel.app",
  );
  assertEquals(resolveAppUrl(undefined), null);
  assertEquals(resolveAppUrl("   "), null);
  assertEquals(resolveAppUrl("https://your-sgc-app.com"), null);
  assertEquals(resolveAppUrl("https://example.com/app"), null);
  assertEquals(resolveAppUrl("http://localhost:4200"), null);
  assertEquals(resolveAppUrl("not-a-valid-url"), null);
  assertEquals(resolveAppUrl("ftp://sgc-iso9001.vercel.app"), null);
});

Deno.test("resolveEmailFrom accepts verified senders and rejects placeholders or malformed values", () => {
  assertEquals(
    resolveEmailFrom("SGC ISO 9001 <notificaciones@laboratorio-sgc.com>"),
    "SGC ISO 9001 <notificaciones@laboratorio-sgc.com>",
  );
  assertEquals(
    resolveEmailFrom("SGC <onboarding@resend.dev>"),
    "SGC <onboarding@resend.dev>",
  );
  assertEquals(resolveEmailFrom(undefined), null);
  assertEquals(resolveEmailFrom(""), null);
  assertEquals(resolveEmailFrom("SGC <noreply@example.com>"), null);
  assertEquals(resolveEmailFrom("SGC <noreply@yourdomain.com>"), null);
  assertEquals(resolveEmailFrom("invalid-email"), null);
});

Deno.test("buildEmailHtml and buildEmailText render personalized Spanish content, document card, and safe CTA", () => {
  const html = buildEmailHtml({
    message: "Documento revisado pendiente de aprobación: [PE-03] Control <Calidad> (v02)",
    notificationType: "APPROVAL_REQUIRED",
    recipientName: "Ana García",
    appUrl: "https://sgc-iso9001.vercel.app",
    document: {
      code: "PE-03",
      title: "Control <Calidad>",
      version: 2,
      status: "REVIEWED",
    },
  });

  assert(html.includes("Hola, Ana García:"), "Expected personalized Spanish greeting");
  assert(html.includes("Control &lt;Calidad&gt;"), "Expected escaped document title");
  assert(html.includes("PE-03"), "Expected document code");
  assert(html.includes("v02"), "Expected zero-padded version");
  assert(html.includes("Revisado"), "Expected Spanish status label");
  assert(
    html.includes('href="https://sgc-iso9001.vercel.app"'),
    "Expected verified APP_URL CTA link",
  );
  assert(html.includes("Aprobación de documento"), "Expected Spanish footer category");
  assert(!html.includes("your-sgc-app.com"), "Must never include placeholder domain");
  assert(!html.includes("APPROVAL_REQUIRED"), "Must not leak raw English enum code in body/footer");

  const text = buildEmailText({
    message: "Nuevo documento aprobado pendiente de lectura: [PE-03] Control Calidad (v02)",
    notificationType: "DOCUMENT_APPROVED",
    recipientName: null,
    appUrl: null,
    document: {
      code: "PE-03",
      title: "Control Calidad",
      version: 2,
      status: "APPROVED",
    },
  });

  assert(text.includes("Hola:"), "Expected fallback Spanish greeting");
  assert(text.includes("- Estado actual: Aprobado"), "Expected Spanish status in plain text");
  assert(!text.includes("Acceder al SGC:"), "Must omit CTA line when APP_URL is null");
});

Deno.test("escapeHtml, status/version formatters, and parseResendResponseBody handle edge cases safely", () => {
  assertEquals(escapeHtml(`<script>"&'</script>`), "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;");
  assertEquals(formatDocumentStatusLabel("DISCONTINUED"), "Dado de baja");
  assertEquals(formatDocumentStatusLabel("OBSOLETE"), "Obsoleto");
  assertEquals(formatDocumentVersion(0), "v00");
  assertEquals(formatDocumentVersion(12), "v12");

  const parsedJson = parseResendResponseBody('{"id":"re_123"}');
  assertEquals(parsedJson?.id, "re_123");
  assertEquals(parseResendResponseBody(""), null);
  assertEquals(parseResendResponseBody("<html>502 Bad Gateway</html>"), null);
});
