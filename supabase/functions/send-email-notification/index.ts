/**
 * Supabase Edge Function: send-email-notification
 *
 * Triggered by a Supabase Database Webhook on INSERT into public.notifications
 * (or directly by the send-pending-reminders Edge Function).
 * Fetches the recipient's email and document context via the Supabase Admin Client,
 * then sends a transactional email (HTML + plain text) through the Resend API.
 *
 * Required environment variables (set in Supabase Dashboard > Edge Functions > Secrets):
 *   - SUPABASE_URL              : Your Supabase project URL (auto-injected in hosted env)
 *   - SUPABASE_SERVICE_ROLE_KEY : Service-role key for admin-level DB access (auto-injected)
 *   - RESEND_API_KEY            : API key from https://resend.com
 *   - EMAIL_FROM                : Verified sender address in Resend (e.g. "SGC <noreply@yourdomain.com>")
 *   - APP_URL                   : Public HTTPS URL of the deployed SGC frontend (used for CTA button)
 */

import { serve } from "std/server";
import { createClient } from "@supabase/supabase-js";
import {
  buildEmailHtml,
  buildEmailSubject,
  buildEmailText,
  type DocumentContext,
  parseResendResponseBody,
  resolveAppUrl,
  resolveEmailFrom,
} from "./email-template.ts";

// Types & Constants

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Shape of a row in public.notifications */
interface NotificationRecord {
  id: string;
  user_id: string;
  document_id: number | null;
  type: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

/** Supabase Database Webhook payload structure for INSERT events */
interface WebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  schema: string;
  record: NotificationRecord;
  old_record: NotificationRecord | null;
}

/** Resend send-email request body */
interface ResendEmailPayload {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Serializes a JSON HTTP response with CORS headers.
 * Webhook handlers intentionally return HTTP 200 on permanent errors so Supabase
 * Database Webhooks do not enter infinite retry storms.
 *
 * @param body - Serializable JSON payload.
 * @param status - HTTP status code (defaults to 200).
 * @returns Standard Web `Response` with JSON content type and CORS headers.
 */
function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

// Handler

serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight cleanly
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  // Only accept POST requests (Supabase webhooks always POST)
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  // --- 1. Parse webhook payload ---
  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch (err) {
    console.error(
      "[send-email-notification] Failed to parse webhook payload:",
      err,
    );
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  // Guard: only process INSERT events on the notifications table
  if (payload.type !== "INSERT" || payload.table !== "notifications") {
    console.log(
      `[send-email-notification] Skipping event: type=${payload.type}, table=${payload.table}`,
    );
    return jsonResponse({ skipped: true });
  }

  const record = payload.record;
  if (!record?.user_id || !record?.message || !record?.type) {
    console.error(
      "[send-email-notification] Incomplete notification record:",
      record,
    );
    // Return 200 to prevent webhook retry storms
    return jsonResponse({
      error: "Incomplete record — email not sent",
      record,
    });
  }

  // --- 2. Bootstrap Supabase Admin Client ---
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "[send-email-notification] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY",
    );
    return jsonResponse({ error: "Server misconfiguration — email not sent" });
  }

  // The service-role client bypasses RLS; use strictly for admin lookups.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  // --- 3. Resolve recipient email from public.users (active users only) ---
  let recipientEmail: string;
  let recipientName: string | null = null;
  try {
    const { data: userData, error: userError } = await adminClient
      .from("users")
      .select("email, full_name, is_active")
      .eq("id", record.user_id)
      .single();

    if (userError || !userData?.email) {
      throw new Error(userError?.message ?? "User not found");
    }

    if (userData.is_active !== true) {
      console.log(
        `[send-email-notification] Skipping email for inactive user_id=${record.user_id}`,
      );
      return jsonResponse({
        skipped: true,
        reason: "Recipient is inactive",
      });
    }

    recipientEmail = userData.email.trim();
    recipientName = userData.full_name?.trim() || null;
    console.log(
      `[send-email-notification] Resolved recipient for user_id=${record.user_id}`,
    );
  } catch (err) {
    console.error(
      "[send-email-notification] Failed to resolve recipient email:",
      err,
    );
    // Return 200 — do not retry if the user no longer exists
    return jsonResponse({
      error: "Could not resolve recipient — email not sent",
    });
  }

  // --- 3b. Load document metadata and guard against terminal states (OBSOLETE / DISCONTINUED) ---
  let documentContext: DocumentContext | null = null;
  if (record.document_id !== null && record.document_id !== undefined) {
    try {
      const { data: docData } = await adminClient
        .from("documents")
        .select("code, title, version, status")
        .eq("id", record.document_id)
        .single();

      if (docData?.status === "OBSOLETE" || docData?.status === "DISCONTINUED") {
        console.log(
          `[send-email-notification] Skipping email for terminal document_id=${record.document_id} (status=${docData.status})`,
        );
        return jsonResponse({
          skipped: true,
          reason: "Document is in a terminal state",
        });
      }

      if (docData) {
        documentContext = {
          code: docData.code ?? null,
          title: docData.title ?? null,
          version: docData.version ?? null,
          status: docData.status ?? null,
        };
      }
    } catch (docErr) {
      console.error(
        "[send-email-notification] Warning checking document metadata:",
        docErr,
      );
    }
  }

  // --- 4. Validate provider secrets and build email payload ---
  const resendApiKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const emailFrom = resolveEmailFrom(Deno.env.get("EMAIL_FROM"));
  const appUrl = resolveAppUrl(Deno.env.get("APP_URL"));

  if (!resendApiKey) {
    console.error("[send-email-notification] RESEND_API_KEY is not configured");
    return jsonResponse({
      error: "Email provider not configured — email not sent",
    });
  }

  if (!emailFrom) {
    console.error(
      "[send-email-notification] EMAIL_FROM is missing or uses an unverified placeholder domain",
    );
    return jsonResponse({
      error: "Sender address (EMAIL_FROM) not configured — email not sent",
    });
  }

  if (!appUrl) {
    console.warn(
      "[send-email-notification] APP_URL is missing or placeholder; omitting CTA button from email",
    );
  }

  const templateParams = {
    message: record.message,
    notificationType: record.type,
    recipientName,
    appUrl,
    document: documentContext,
  };

  const emailPayload: ResendEmailPayload = {
    from: emailFrom,
    to: recipientEmail,
    subject: buildEmailSubject(record.type),
    html: buildEmailHtml(templateParams),
    text: buildEmailText(templateParams),
  };

  // --- 5. Send email via Resend API ---
  try {
    const resendHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${resendApiKey}`,
    };
    if (record.id && record.id.trim().length > 0) {
      resendHeaders["Idempotency-Key"] = `notification-${record.id.trim()}`;
    }

    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: resendHeaders,
      body: JSON.stringify(emailPayload),
    });

    if (resendResponse.status === 409) {
      console.log(
        `[send-email-notification] Email already dispatched for notification_id=${record.id} (Resend 409 idempotency match).`,
      );
      return jsonResponse({
        success: true,
        skipped: true,
        reason: "Email already dispatched via idempotency key",
        notification_id: record.id,
        recipient: recipientEmail,
      });
    }

    const rawResponseText = await resendResponse.text();
    const resendBody = parseResendResponseBody(rawResponseText);

    if (!resendResponse.ok) {
      const hint =
        resendResponse.status === 403 || resendResponse.status === 422
          ? " Verify EMAIL_FROM domain in Resend (or Resend sandbox recipient restrictions)."
          : "";
      // Log diagnostics cleanly while returning 200 to avoid webhook retry loops
      console.error(
        `[send-email-notification] Resend API error (${resendResponse.status}):${hint}`,
        resendBody ?? rawResponseText,
      );
      return jsonResponse({
        error: "Email delivery failed",
        status: resendResponse.status,
        details: resendBody ?? rawResponseText,
      });
    }

    const resendId =
      typeof resendBody?.id === "string" ? resendBody.id : undefined;

    console.log(
      `[send-email-notification] Email sent successfully. Resend ID: ${resendId ?? "unknown"}`,
    );

    return jsonResponse({
      success: true,
      notification_id: record.id,
      resend_id: resendId,
      recipient: recipientEmail,
    });
  } catch (err) {
    console.error(
      "[send-email-notification] Network error calling Resend:",
      err,
    );
    // Return 200 to prevent webhook retry storms on transient network failures
    return jsonResponse({
      error: "Network error sending email",
      message: (err as Error).message,
    });
  }
});
