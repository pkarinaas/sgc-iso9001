-- Migration: Notification Reminder Types, Partial Dedup Index, and Daily pg_cron Job
-- Purpose: Supports automated 3-day pending document reminders at 08:00 America/Argentina/Cordoba (11:00 UTC).

-- 1. Enforce supported notification types (workflow + 3-day reminder alerts) and add dedup index
ALTER TABLE public.notifications
    DROP CONSTRAINT IF EXISTS check_notifications_type;

ALTER TABLE public.notifications
    ADD CONSTRAINT check_notifications_type CHECK (
        type IN (
            'REVIEW_REQUIRED',
            'APPROVAL_REQUIRED',
            'DOCUMENT_APPROVED',
            'READ_RECEIPT_REQUIRED',
            'REVIEW_REMINDER',
            'APPROVAL_REMINDER',
            'READ_REMINDER'
        )
    );

COMMENT ON COLUMN public.notifications.type IS
    'Notification classification (REVIEW_REQUIRED, APPROVAL_REQUIRED, DOCUMENT_APPROVED, READ_RECEIPT_REQUIRED, REVIEW_REMINDER, APPROVAL_REMINDER, READ_REMINDER).';

CREATE INDEX IF NOT EXISTS idx_notifications_reminder_dedup
    ON public.notifications (user_id, document_id, created_at DESC)
    WHERE type IN ('REVIEW_REMINDER', 'APPROVAL_REMINDER', 'READ_REMINDER');

-- 2. Enable pg_cron and pg_net extensions idempotently
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 3. Dispatcher helper invoking the send-pending-reminders Edge Function via Supabase Vault + pg_net
CREATE OR REPLACE FUNCTION public.trigger_pending_document_reminders()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_project_url TEXT;
    v_auth_token  TEXT;
    v_request_id  BIGINT;
BEGIN
    SELECT decrypted_secret
    INTO v_project_url
    FROM vault.decrypted_secrets
    WHERE name = 'project_url'
    LIMIT 1;

    SELECT decrypted_secret
    INTO v_auth_token
    FROM vault.decrypted_secrets
    WHERE name IN ('cron_secret', 'service_role_key')
    ORDER BY CASE name WHEN 'cron_secret' THEN 1 ELSE 2 END
    LIMIT 1;

    IF v_project_url IS NULL
       OR BTRIM(v_project_url) = ''
       OR v_auth_token IS NULL
       OR BTRIM(v_auth_token) = '' THEN
        RAISE WARNING 'Skipping send-pending-reminders dispatch: missing Vault secrets (project_url and cron_secret or service_role_key). Run SELECT vault.create_secret(...) once in the SQL Editor.';
        RETURN NULL;
    END IF;

    SELECT net.http_post(
        url := RTRIM(BTRIM(v_project_url), '/') || '/functions/v1/send-pending-reminders',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || BTRIM(v_auth_token)
        ),
        body := jsonb_build_object(
            'source', 'pg_cron',
            'scheduled_at', NOW()
        ),
        timeout_milliseconds := 30000
    )
    INTO v_request_id;

    RETURN v_request_id;
END;
$$;

COMMENT ON FUNCTION public.trigger_pending_document_reminders() IS
    'Reads Vault credentials and dispatches an authenticated POST request via pg_net to the send-pending-reminders Edge Function.';

REVOKE ALL ON FUNCTION public.trigger_pending_document_reminders() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.trigger_pending_document_reminders() TO postgres, service_role;

-- 4. Schedule daily cron job at 08:00 America/Argentina/Cordoba (11:00 UTC, UTC-3)
DO $$
DECLARE
    v_job_id BIGINT;
BEGIN
    SELECT jobid
    INTO v_job_id
    FROM cron.job
    WHERE jobname = 'sgc-send-pending-reminders-daily'
    LIMIT 1;

    IF v_job_id IS NOT NULL THEN
        PERFORM cron.unschedule(v_job_id);
    END IF;
END;
$$;

SELECT cron.schedule(
    'sgc-send-pending-reminders-daily',
    '0 11 * * *',
    'SELECT public.trigger_pending_document_reminders();'
);

-- 5. One-time Vault Secret Setup (execute manually in Supabase SQL Editor with your project values):
--
-- SELECT vault.create_secret('https://<PROJECT_REF>.supabase.co', 'project_url');
-- SELECT vault.create_secret('<CRON_SECRET_OR_SERVICE_ROLE_KEY>', 'cron_secret');
--
-- Optional alternative if you prefer reusing service_role_key in Vault (without CRON_SECRET env var):
-- SELECT vault.create_secret('<SUPABASE_SERVICE_ROLE_KEY>', 'service_role_key');
