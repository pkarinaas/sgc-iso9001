-- Migration: Add optional date range parameters to public.get_dashboard_metrics
-- Purpose:
--   1. Replace legacy zero-argument public.get_dashboard_metrics() unambiguously
--      with public.get_dashboard_metrics(p_start_date TIMESTAMPTZ DEFAULT NULL,
--      p_end_date TIMESTAMPTZ DEFAULT NULL) for PostgREST RPC resolution.
--   2. Preserve exact backwards compatibility when both bounds are NULL.
--   3. Apply inclusive date bounds (>= p_start_date, <= p_end_date) across:
--      - Document lifecycle status counts (documents.created_at)
--      - Required active READER reading scope (documents.created_at for APPROVED docs)
--      - Completed vs. pending reading adherence and traceability details
--        (document_acknowledgements.read_at)
--   4. Preserve SECURITY DEFINER, SET search_path = '', active READER scoping,
--      and camelCase + snake_case JSON payload keys.

DROP FUNCTION IF EXISTS public.get_dashboard_metrics();

CREATE OR REPLACE FUNCTION public.get_dashboard_metrics(
    p_start_date TIMESTAMPTZ DEFAULT NULL,
    p_end_date TIMESTAMPTZ DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    status_counts        json;
    completed_count      bigint;
    pending_count        bigint;
    adherence_pct        numeric;
    pending_details_json json;
BEGIN
    -- 1. Document counts grouped by status (filtered by documents.created_at)
    SELECT json_object_agg(status, doc_count)
    INTO status_counts
    FROM (
        SELECT d.status, count(*) AS doc_count
        FROM public.documents d
        WHERE (p_start_date IS NULL OR d.created_at >= p_start_date)
          AND (p_end_date IS NULL OR d.created_at <= p_end_date)
        GROUP BY d.status
    ) sub;

    -- 2. Required, completed, and pending reading metrics strictly for active READER users
    --    scoped by APPROVED documents.created_at and document_acknowledgements.read_at
    WITH required_reads AS (
        SELECT
            d.id AS document_id,
            d.code AS document_code,
            d.title AS document_title,
            d.process_area,
            u.id AS user_id,
            u.full_name AS user_name
        FROM public.documents d
        JOIN public.users u
            ON u.is_active = TRUE
        WHERE d.status = 'APPROVED'
          AND d.process_area IS NOT NULL
          AND BTRIM(d.process_area) <> ''
          AND (p_start_date IS NULL OR d.created_at >= p_start_date)
          AND (p_end_date IS NULL OR d.created_at <= p_end_date)
          AND EXISTS (
              SELECT 1
              FROM public.user_roles ur
              JOIN public.roles r ON r.id = ur.role_id
              WHERE ur.user_id = u.id
                AND r.name = 'READER'
          )
          AND (
              EXISTS (
                  SELECT 1
                  FROM unnest(COALESCE(u.assigned_processes, ARRAY[]::TEXT[])) AS ap
                  WHERE LOWER(BTRIM(ap)) = LOWER(BTRIM(d.process_area))
              )
              OR LOWER(BTRIM(COALESCE(u.process_area, ''))) = LOWER(BTRIM(d.process_area))
          )
    ),
    ack_status AS (
        SELECT
            rr.document_id,
            rr.document_code,
            rr.document_title,
            rr.process_area,
            rr.user_id,
            rr.user_name,
            (da.id IS NOT NULL) AS is_acknowledged
        FROM required_reads rr
        LEFT JOIN public.document_acknowledgements da
            ON da.document_id = rr.document_id
           AND da.user_id = rr.user_id
           AND (p_start_date IS NULL OR da.read_at >= p_start_date)
           AND (p_end_date IS NULL OR da.read_at <= p_end_date)
    ),
    doc_grouped AS (
        SELECT
            a.document_id,
            a.document_code,
            a.document_title,
            a.process_area,
            json_agg(a.user_name ORDER BY a.user_name) AS pending_users,
            count(*) AS doc_pending_count
        FROM ack_status a
        WHERE a.is_acknowledged = FALSE
        GROUP BY a.document_id, a.document_code, a.document_title, a.process_area
        ORDER BY a.document_title
    )
    SELECT
        COALESCE((SELECT count(*) FROM ack_status WHERE is_acknowledged = TRUE), 0),
        COALESCE((SELECT SUM(dg.doc_pending_count) FROM doc_grouped dg), 0),
        COALESCE(
            (
                SELECT json_agg(
                    json_build_object(
                        'documentTitle', dg.document_title,
                        'document_title', dg.document_title,
                        'processArea', dg.process_area,
                        'process_area', dg.process_area,
                        'pendingUsers', dg.pending_users,
                        'pending_users', dg.pending_users,
                        'documentId', dg.document_id,
                        'document_id', dg.document_id,
                        'code', dg.document_code
                    )
                )
                FROM doc_grouped dg
            ),
            '[]'::json
        )
    INTO completed_count, pending_count, pending_details_json;

    completed_count := COALESCE(completed_count, 0);
    pending_count := COALESCE(pending_count, 0);

    -- 3. Calculate adherence percentage across active required READER users
    IF (completed_count + pending_count) = 0 THEN
        IF p_start_date IS NULL AND p_end_date IS NULL THEN
            adherence_pct := 100.0;
        ELSE
            adherence_pct := 0.0;
        END IF;
    ELSE
        adherence_pct := ROUND(
            ((completed_count::numeric / (completed_count + pending_count)::numeric) * 100.0),
            2
        );
    END IF;

    -- 4. Return structured JSON payload preserving camelCase and snake_case keys
    RETURN json_build_object(
        'documentsByStatus', COALESCE(status_counts, '{}'::json),
        'documents_by_status', COALESCE(status_counts, '{}'::json),
        'totalCompleted', completed_count,
        'total_completed', completed_count,
        'totalPending', pending_count,
        'total_pending', pending_count,
        'adherencePercentage', adherence_pct,
        'adherence_percentage', adherence_pct,
        'pendingDetails', COALESCE(pending_details_json, '[]'::json),
        'pending_details', COALESCE(pending_details_json, '[]'::json),
        'totalAcknowledgements', completed_count,
        'total_acknowledgements', completed_count
    );
END;
$$;

COMMENT ON FUNCTION public.get_dashboard_metrics(TIMESTAMPTZ, TIMESTAMPTZ) IS
    'Returns dashboard analytics optionally filtered by inclusive TIMESTAMPTZ bounds (p_start_date, p_end_date) across documents.created_at and document_acknowledgements.read_at, scoped strictly to active READER users assigned to each APPROVED document process.';

REVOKE ALL ON FUNCTION public.get_dashboard_metrics(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_metrics(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;
