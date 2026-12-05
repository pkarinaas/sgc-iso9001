/**
 * Supabase Edge Function: send-pending-reminders
 *
 * Scheduled daily task (invoked via pg_cron + pg_net or an authorized manual POST)
 * that detects SGC documents stuck in DRAFT, REVIEWED, or APPROVED for more than 3 days,
 * resolves eligible active recipients according to the Role & Process Matrix, prevents
 * same-day duplicate reminders (America/Argentina/Cordoba, UTC-3), inserts in-app
 * notifications into public.notifications, and invokes send-email-notification.
 *
 * Required environment variables:
 *   - SUPABASE_URL              : Supabase project URL (auto-injected in hosted env)
 *   - SUPABASE_SERVICE_ROLE_KEY : Service-role key for admin DB access (auto-injected)
 *
 * Optional environment variables:
 *   - CRON_SECRET               : Shared bearer/header secret accepted alongside SUPABASE_SERVICE_ROLE_KEY
 *   - SKIP_DIRECT_EMAIL_INVOKE  : Set to "true" only if your Database Webhook already handles INSERTs
 */

import { serve } from "std/server";
import { createClient } from "@supabase/supabase-js";

// Types & Constants

type PendingDocumentStatus = "DRAFT" | "REVIEWED" | "APPROVED";
type ReminderNotificationType =
  | "REVIEW_REMINDER"
  | "APPROVAL_REMINDER"
  | "READ_REMINDER";
type TargetRoleName = "REVIEWER" | "APPROVER" | "READER";

interface PendingDocumentRow {
  id: number;
  code: string | null;
  title: string | null;
  version: number | null;
  status: string;
  process_area: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface ActiveUserRow {
  id: string;
  email: string;
  full_name: string | null;
  is_active: boolean;
  assigned_processes: string[] | null;
  process_area: string | null;
}

interface RoleNameRecord {
  name: string;
}

interface UserRoleJoinRow {
  user_id: string;
  roles: RoleNameRecord | RoleNameRecord[] | null;
}

interface AcknowledgementRow {
  document_id: number;
  user_id: string;
}

interface ExistingReminderRow {
  user_id: string;
  document_id: number | null;
  type: string;
}

interface ProcessCatalogRow {
  code: string;
  name: string;
}

interface InsertedNotificationRow {
  id: string;
  user_id: string;
  document_id: number | null;
  type: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

interface ReminderErrorEntry {
  documentId: number;
  userId?: string;
  stage: "notification_insert" | "email_dispatch";
  message: string;
}

interface ReminderSummaryResponse {
  evaluatedDocuments: number;
  remindersSent: number;
  emailsDispatched: number;
  skippedSameDayDuplicates: number;
  errors: ReminderErrorEntry[];
}

interface EmailDispatchResponse {
  success?: boolean;
  skipped?: boolean;
  error?: string;
}

interface StatusReminderRule {
  role: TargetRoleName;
  notificationType: ReminderNotificationType;
  messagePrefix: string;
}

const PENDING_STATUSES: readonly PendingDocumentStatus[] = [
  "DRAFT",
  "REVIEWED",
  "APPROVED",
];

const TERMINAL_STATUSES = new Set<string>(["OBSOLETE", "DISCONTINUED"]);

const REMINDER_TYPES: readonly ReminderNotificationType[] = [
  "REVIEW_REMINDER",
  "APPROVAL_REMINDER",
  "READ_REMINDER",
];

const REMINDER_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;
const CORDOBA_UTC_OFFSET_MS = -3 * 60 * 60 * 1000;

const STATUS_REMINDER_RULES: Record<PendingDocumentStatus, StatusReminderRule> =
  {
    DRAFT: {
      role: "REVIEWER",
      notificationType: "REVIEW_REMINDER",
      messagePrefix:
        "Recordatorio: borrador pendiente de revisión hace más de 3 días",
    },
    REVIEWED: {
      role: "APPROVER",
      notificationType: "APPROVAL_REMINDER",
      messagePrefix:
        "Recordatorio: documento revisado pendiente de aprobación hace más de 3 días",
    },
    APPROVED: {
      role: "READER",
      notificationType: "READ_REMINDER",
      messagePrefix:
        "Recordatorio: documento aprobado pendiente de lectura hace más de 3 días",
    },
  };

// Helpers

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Constant-time string comparison over UTF-8 bytes for bearer/cron tokens.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  if (aBytes.length !== bBytes.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

/**
 * Extracts the bearer token from Authorization or fallback x-cron-secret header.
 */
function extractAuthToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  const cronHeader = req.headers.get("x-cron-secret");
  if (cronHeader && cronHeader.trim().length > 0) {
    return cronHeader.trim();
  }

  return null;
}

/**
 * Verifies that the caller presented SUPABASE_SERVICE_ROLE_KEY or configured CRON_SECRET.
 */
function isAuthorized(
  providedToken: string | null,
  serviceRoleKey: string,
  cronSecret: string | undefined,
): boolean {
  if (!providedToken) {
    return false;
  }

  if (timingSafeEqual(providedToken, serviceRoleKey)) {
    return true;
  }

  if (cronSecret && cronSecret.trim().length > 0) {
    return timingSafeEqual(providedToken, cronSecret.trim());
  }

  return false;
}

function isPendingDocumentStatus(
  status: string,
): status is PendingDocumentStatus {
  return status === "DRAFT" || status === "REVIEWED" || status === "APPROVED";
}

/**
 * Computes UTC ISO bounds `[dayStartIso, dayEndIso)` corresponding to the current
 * calendar day in America/Argentina/Cordoba (permanent UTC-3, no DST).
 * Used to enforce once-per-day reminder deduplication regardless of UTC midnight boundary.
 *
 * @param now - Reference timestamp (`new Date()`).
 * @returns Exclusive UTC ISO bounds and formatted `YYYY-MM-DD` Cordoba date key.
 */
function getCordobaDayBoundsUtc(now: Date): {
  dayStartIso: string;
  dayEndIso: string;
  cordobaDate: string;
} {
  const cordobaWallClock = new Date(now.getTime() + CORDOBA_UTC_OFFSET_MS);
  const year = cordobaWallClock.getUTCFullYear();
  const month = cordobaWallClock.getUTCMonth();
  const day = cordobaWallClock.getUTCDate();

  const dayStartMs = Date.UTC(year, month, day, 0, 0, 0, 0) -
    CORDOBA_UTC_OFFSET_MS;
  const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;

  const cordobaDate = `${year}-${String(month + 1).padStart(2, "0")}-${
    String(day).padStart(2, "0")
  }`;

  return {
    dayStartIso: new Date(dayStartMs).toISOString(),
    dayEndIso: new Date(dayEndMs).toISOString(),
    cordobaDate,
  };
}

function normalizeProcessKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Checks whether an active user belongs to a document's process area by matching either
 * the normalized `assigned_processes` array or legacy `process_area` column.
 *
 * @param user - Active user record from `public.users`.
 * @param normalizedDocProcess - Lowercased, trimmed document `process_area`.
 * @returns `true` if the user is assigned to that process.
 */
function userHasProcess(
  user: ActiveUserRow,
  normalizedDocProcess: string,
): boolean {
  if (!normalizedDocProcess) {
    return false;
  }

  const assigned = Array.isArray(user.assigned_processes)
    ? user.assigned_processes
    : [];
  const matchesAssigned = assigned.some(
    (entry) => normalizeProcessKey(entry) === normalizedDocProcess,
  );
  if (matchesAssigned) {
    return true;
  }

  return normalizeProcessKey(user.process_area) === normalizedDocProcess;
}

function extractRoleNames(joinRow: UserRoleJoinRow): string[] {
  if (!joinRow.roles) {
    return [];
  }

  if (Array.isArray(joinRow.roles)) {
    return joinRow.roles
      .map((entry) => entry.name?.trim())
      .filter((name): name is string => Boolean(name));
  }

  const singleName = joinRow.roles.name?.trim();
  return singleName ? [singleName] : [];
}

function formatDocumentLabel(doc: PendingDocumentRow): string {
  const code = doc.code?.trim() || "S/C";
  const title = doc.title?.trim() || "Sin título";
  const versionStr = `v${String(doc.version ?? 0).padStart(2, "0")}`;
  return `[${code}] ${title} (${versionStr})`;
}

/**
 * Formats the localized Spanish reminder message combining SLA prefix, document
 * label (`[CODE] Title (vXX)`), and human-readable process name.
 *
 * @param status - Pending document lifecycle state (`DRAFT` | `REVIEWED` | `APPROVED`).
 * @param doc - Pending document row.
 * @param processLabel - Resolved display name for the process area.
 * @returns Spanish notification message stored in `public.notifications`.
 */
function buildReminderMessage(
  status: PendingDocumentStatus,
  doc: PendingDocumentRow,
  processLabel: string,
): string {
  const rule = STATUS_REMINDER_RULES[status];
  return `${rule.messagePrefix}: ${
    formatDocumentLabel(doc)
  } (Proceso: ${processLabel})`;
}

/**
 * Triggers transactional email delivery through `send-email-notification` using its
 * Database Webhook contract. Relies on `Idempotency-Key: notification-<id>` inside
 * `send-email-notification` so direct invocation and Database Webhook triggers never
 * send duplicate emails for the same inserted notification row.
 *
 * @param supabaseUrl - Base Supabase project URL.
 * @param serviceRoleKey - Supabase service-role bearer token.
 * @param notification - Newly inserted row in `public.notifications`.
 * @returns Dispatch status flag and optional error diagnostic.
 */
async function dispatchEmailNotification(
  supabaseUrl: string,
  serviceRoleKey: string,
  notification: InsertedNotificationRow,
): Promise<{ dispatched: boolean; error?: string }> {
  const endpoint = `${
    supabaseUrl.replace(/\/+$/, "")
  }/functions/v1/send-email-notification`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
      },
      body: JSON.stringify({
        type: "INSERT",
        table: "notifications",
        schema: "public",
        record: notification,
        old_record: null,
      }),
    });

    if (!response.ok) {
      const responseText = await response.text();
      return {
        dispatched: false,
        error: `HTTP ${response.status}: ${responseText}`,
      };
    }

    const body = (await response.json()) as EmailDispatchResponse;
    if (body.error) {
      return {
        dispatched: false,
        error: body.error,
      };
    }

    return { dispatched: body.success === true };
  } catch (err) {
    return {
      dispatched: false,
      error: err instanceof Error
        ? err.message
        : "Unknown email dispatch error",
    };
  }
}

// Handler

serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const cronSecret = Deno.env.get("CRON_SECRET");
  const skipDirectEmailInvoke =
    Deno.env.get("SKIP_DIRECT_EMAIL_INVOKE") === "true";

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "[send-pending-reminders] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY",
    );
    return jsonResponse({ error: "Server misconfiguration" }, 500);
  }

  const providedToken = extractAuthToken(req);
  if (!isAuthorized(providedToken, serviceRoleKey, cronSecret)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const now = new Date();
  const cutoffMs = now.getTime() - REMINDER_THRESHOLD_MS;
  const cutoffIso = new Date(cutoffMs).toISOString();
  const { dayStartIso, dayEndIso, cordobaDate } = getCordobaDayBoundsUtc(now);

  console.log(
    `[send-pending-reminders] Starting run for Cordoba date ${cordobaDate} (cutoff <= ${cutoffIso})`,
  );

  // 1. Fetch pending non-terminal documents older than 3 days
  const { data: rawDocs, error: docsError } = await adminClient
    .from("documents")
    .select(
      "id, code, title, version, status, process_area, created_at, updated_at",
    )
    .in("status", [...PENDING_STATUSES])
    .or(
      `updated_at.lte.${cutoffIso},and(updated_at.is.null,created_at.lte.${cutoffIso})`,
    );

  if (docsError) {
    console.error(
      "[send-pending-reminders] Failed to query pending documents:",
      docsError.message,
    );
    return jsonResponse(
      { error: `Failed to query pending documents: ${docsError.message}` },
      500,
    );
  }

  const pendingDocs = ((rawDocs ?? []) as PendingDocumentRow[]).filter(
    (doc) => {
      if (TERMINAL_STATUSES.has(doc.status)) {
        return false;
      }
      if (!isPendingDocumentStatus(doc.status)) {
        return false;
      }
      if (normalizeProcessKey(doc.process_area).length === 0) {
        return false;
      }
      const lastActivityRaw = doc.updated_at ?? doc.created_at ?? "";
      const lastActivityMs = Date.parse(lastActivityRaw);
      return Number.isFinite(lastActivityMs) && lastActivityMs <= cutoffMs;
    },
  );

  const evaluatedDocuments = pendingDocs.length;
  if (evaluatedDocuments === 0) {
    const emptySummary: ReminderSummaryResponse = {
      evaluatedDocuments: 0,
      remindersSent: 0,
      emailsDispatched: 0,
      skippedSameDayDuplicates: 0,
      errors: [],
    };
    return jsonResponse(emptySummary, 200);
  }

  const evaluatedDocIds = pendingDocs.map((doc) => doc.id);
  const approvedDocIds = pendingDocs
    .filter((doc) => doc.status === "APPROVED")
    .map((doc) => doc.id);

  // 2. Load active users, multi-role assignments, acknowledgements, same-day reminders, and processes
  const [
    usersResult,
    userRolesResult,
    acknowledgementsResult,
    existingRemindersResult,
    processesResult,
  ] = await Promise.all([
    adminClient
      .from("users")
      .select(
        "id, email, full_name, is_active, assigned_processes, process_area",
      )
      .eq("is_active", true),
    adminClient.from("user_roles").select("user_id, roles(name)"),
    approvedDocIds.length > 0
      ? adminClient
        .from("document_acknowledgements")
        .select("document_id, user_id")
        .in("document_id", approvedDocIds)
      : Promise.resolve({ data: [] as AcknowledgementRow[], error: null }),
    adminClient
      .from("notifications")
      .select("user_id, document_id, type")
      .in("document_id", evaluatedDocIds)
      .in("type", [...REMINDER_TYPES])
      .gte("created_at", dayStartIso)
      .lt("created_at", dayEndIso),
    adminClient.from("processes").select("code, name"),
  ]);

  if (usersResult.error) {
    return jsonResponse(
      { error: `Failed to query active users: ${usersResult.error.message}` },
      500,
    );
  }
  if (userRolesResult.error) {
    return jsonResponse(
      {
        error: `Failed to query user_roles: ${userRolesResult.error.message}`,
      },
      500,
    );
  }
  if (acknowledgementsResult.error) {
    return jsonResponse(
      {
        error:
          `Failed to query document_acknowledgements: ${acknowledgementsResult.error.message}`,
      },
      500,
    );
  }
  if (existingRemindersResult.error) {
    return jsonResponse(
      {
        error:
          `Failed to query same-day notifications: ${existingRemindersResult.error.message}`,
      },
      500,
    );
  }

  const activeUsers = ((usersResult.data ?? []) as ActiveUserRow[]).filter(
    (user) => user.is_active === true,
  );

  const userRolesMap = new Map<string, Set<string>>();
  for (const row of (userRolesResult.data ?? []) as UserRoleJoinRow[]) {
    const roleSet = userRolesMap.get(row.user_id) ?? new Set<string>();
    for (const roleName of extractRoleNames(row)) {
      roleSet.add(roleName);
    }
    userRolesMap.set(row.user_id, roleSet);
  }

  const acknowledgedSet = new Set<string>();
  for (
    const ack of (acknowledgementsResult.data ?? []) as AcknowledgementRow[]
  ) {
    acknowledgedSet.add(`${ack.document_id}:${ack.user_id}`);
  }

  const sentTodaySet = new Set<string>();
  for (
    const notif of (existingRemindersResult.data ?? []) as ExistingReminderRow[]
  ) {
    if (notif.document_id !== null && notif.document_id !== undefined) {
      sentTodaySet.add(`${notif.user_id}:${notif.document_id}`);
    }
  }

  const processNameMap = new Map<string, string>();
  if (!processesResult.error && Array.isArray(processesResult.data)) {
    for (const proc of processesResult.data as ProcessCatalogRow[]) {
      const displayName = proc.name?.trim();
      if (!displayName) {
        continue;
      }
      const normalizedCode = normalizeProcessKey(proc.code);
      const normalizedName = normalizeProcessKey(displayName);
      if (normalizedCode) {
        processNameMap.set(normalizedCode, displayName);
      }
      if (normalizedName) {
        processNameMap.set(normalizedName, displayName);
      }
    }
  }

  let remindersSent = 0;
  let emailsDispatched = 0;
  let skippedSameDayDuplicates = 0;
  const errors: ReminderErrorEntry[] = [];

  // 3. Resolve recipients per document and dispatch non-duplicate reminders
  for (const doc of pendingDocs) {
    if (!isPendingDocumentStatus(doc.status)) {
      continue;
    }

    const rule = STATUS_REMINDER_RULES[doc.status];
    const rawProcessArea = (doc.process_area ?? "").trim();
    const normalizedDocProcess = normalizeProcessKey(rawProcessArea);
    const processLabel = processNameMap.get(normalizedDocProcess) ??
      rawProcessArea;

    const eligibleUsers = activeUsers.filter((user) => {
      const userRoles = userRolesMap.get(user.id);
      if (!userRoles?.has(rule.role)) {
        return false;
      }
      if (!userHasProcess(user, normalizedDocProcess)) {
        return false;
      }
      if (doc.status === "APPROVED") {
        return !acknowledgedSet.has(`${doc.id}:${user.id}`);
      }
      return true;
    });

    for (const user of eligibleUsers) {
      const dedupKey = `${user.id}:${doc.id}`;
      if (sentTodaySet.has(dedupKey)) {
        skippedSameDayDuplicates += 1;
        continue;
      }

      const message = buildReminderMessage(doc.status, doc, processLabel);

      const { data: insertedRow, error: insertError } = await adminClient
        .from("notifications")
        .insert({
          user_id: user.id,
          document_id: doc.id,
          type: rule.notificationType,
          message,
        })
        .select("id, user_id, document_id, type, message, is_read, created_at")
        .single();

      if (insertError || !insertedRow) {
        errors.push({
          documentId: doc.id,
          userId: user.id,
          stage: "notification_insert",
          message: insertError?.message ??
            "Notification insert returned empty row",
        });
        continue;
      }

      remindersSent += 1;
      sentTodaySet.add(dedupKey);

      if (!skipDirectEmailInvoke) {
        const emailResult = await dispatchEmailNotification(
          supabaseUrl,
          serviceRoleKey,
          insertedRow as InsertedNotificationRow,
        );

        if (emailResult.dispatched) {
          emailsDispatched += 1;
        } else {
          errors.push({
            documentId: doc.id,
            userId: user.id,
            stage: "email_dispatch",
            message: emailResult.error ?? "Email dispatch failed",
          });
        }
      }
    }
  }

  const summary: ReminderSummaryResponse = {
    evaluatedDocuments,
    remindersSent,
    emailsDispatched,
    skippedSameDayDuplicates,
    errors,
  };

  console.log(
    `[send-pending-reminders] Completed run: ${JSON.stringify(summary)}`,
  );

  return jsonResponse(summary, 200);
});
