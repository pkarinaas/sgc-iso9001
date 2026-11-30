-- Migration: Rename Canonical Role VIEWER -> READER and Align Notification & Acknowledgement Matrix

-- 1. Rename 'VIEWER' -> 'READER' in public.roles and enforce constraint
ALTER TABLE public.roles
    DROP CONSTRAINT IF EXISTS check_roles_name;

DO $$
DECLARE
    v_viewer_id INT;
    v_reader_id INT;
BEGIN
    SELECT id INTO v_viewer_id FROM public.roles WHERE name = 'VIEWER' LIMIT 1;
    SELECT id INTO v_reader_id FROM public.roles WHERE name = 'READER' LIMIT 1;

    IF v_viewer_id IS NOT NULL AND v_reader_id IS NULL THEN
        UPDATE public.roles
        SET name = 'READER',
            description = COALESCE(description, 'Personnel with mandatory reading and consultation permissions')
        WHERE id = v_viewer_id;
    ELSIF v_viewer_id IS NOT NULL AND v_reader_id IS NOT NULL THEN
        INSERT INTO public.user_roles (user_id, role_id)
        SELECT ur.user_id, v_reader_id
        FROM public.user_roles ur
        WHERE ur.role_id = v_viewer_id
        ON CONFLICT (user_id, role_id) DO NOTHING;

        UPDATE public.users
        SET role_id = v_reader_id
        WHERE role_id = v_viewer_id;

        DELETE FROM public.user_roles
        WHERE role_id = v_viewer_id;

        DELETE FROM public.roles
        WHERE id = v_viewer_id;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND column_name = 'role'
    ) THEN
        UPDATE public.users
        SET role = 'READER'
        WHERE UPPER(BTRIM(role)) = 'VIEWER';
    END IF;
END;
$$;

ALTER TABLE public.roles
    ADD CONSTRAINT check_roles_name
    CHECK (name IN ('ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER', 'READER'));

-- 2. Update public.get_current_user_role() priority mapping ('VIEWER' -> 'READER')
CREATE OR REPLACE FUNCTION public.get_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
    SELECT r.name::TEXT
    FROM public.user_roles ur
    JOIN public.users u ON u.id = ur.user_id
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid()
      AND u.is_active = TRUE
    ORDER BY
        CASE r.name
            WHEN 'ADMIN' THEN 1
            WHEN 'APPROVER' THEN 2
            WHEN 'REVIEWER' THEN 3
            WHEN 'EDITOR' THEN 4
            WHEN 'READER' THEN 5
            ELSE 6
        END,
        r.id
    LIMIT 1;
$$;

COMMENT ON FUNCTION public.get_current_user_role() IS
    'Backward-compatibility helper returning the highest-priority active role from public.user_roles (ADMIN > APPROVER > REVIEWER > EDITOR > READER).';

GRANT EXECUTE ON FUNCTION public.get_current_user_role() TO authenticated, service_role;

-- 3. Update Workflow Notification Trigger Function: public.handle_document_status_change()
CREATE OR REPLACE FUNCTION public.handle_document_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_code         TEXT;
    v_title        TEXT;
    v_version      TEXT;
    v_doc_label    TEXT;
    v_process      TEXT;
    v_actor_id     UUID;
    v_target_roles TEXT[];
    v_notif_type   TEXT;
    v_message      TEXT;
BEGIN
    -- Require a non-empty process_area so workflow alerts never broadcast globally
    v_process := NULLIF(BTRIM(NEW.process_area), '');
    IF v_process IS NULL THEN
        RETURN NEW;
    END IF;

    -- Determine role/type strictly according to the ISO 9001 lifecycle matrix
    IF NEW.status = 'DRAFT' THEN
        IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'DRAFT') THEN
            v_target_roles := ARRAY['REVIEWER'];
            v_notif_type := 'REVIEW_REQUIRED';
        ELSE
            RETURN NEW;
        END IF;
    ELSIF NEW.status = 'REVIEWED' THEN
        IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'REVIEWED' THEN
            v_target_roles := ARRAY['APPROVER'];
            v_notif_type := 'APPROVAL_REQUIRED';
        ELSE
            RETURN NEW;
        END IF;
    ELSIF NEW.status = 'APPROVED' THEN
        IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
            v_target_roles := ARRAY['READER'];
            v_notif_type := 'DOCUMENT_APPROVED';
        ELSE
            RETURN NEW;
        END IF;
    ELSE
        -- Terminal states (OBSOLETE, DISCONTINUED) do not generate pending-action notifications
        RETURN NEW;
    END IF;

    -- Build formatted document label: [CODE] Title (vVersion)
    v_code := COALESCE(NULLIF(BTRIM(NEW.code), ''), 'S/C');
    v_title := COALESCE(NULLIF(BTRIM(NEW.title), ''), 'Sin título');
    v_version := 'v' || CASE
        WHEN LENGTH(COALESCE(NEW.version, 0)::TEXT) < 2
            THEN LPAD(COALESCE(NEW.version, 0)::TEXT, 2, '0')
        ELSE COALESCE(NEW.version, 0)::TEXT
    END;
    v_doc_label := '[' || v_code || '] ' || v_title || ' (' || v_version || ')';

    v_message := CASE v_notif_type
        WHEN 'REVIEW_REQUIRED' THEN 'Nuevo borrador pendiente de revisión: ' || v_doc_label
        WHEN 'APPROVAL_REQUIRED' THEN 'Documento revisado pendiente de aprobación: ' || v_doc_label
        ELSE 'Nuevo documento aprobado pendiente de lectura: ' || v_doc_label
    END;

    -- Exclude the acting user from self-notifications while preserving automated transitions when NULL
    v_actor_id := COALESCE(
        auth.uid(),
        CASE
            WHEN TG_OP = 'INSERT' THEN NEW.creator_id
            ELSE COALESCE(NEW.updater_id, NEW.creator_id)
        END
    );

    -- Insert deduplicated notifications for active users matching role and process assignment
    INSERT INTO public.notifications (user_id, document_id, type, message)
    SELECT DISTINCT
        u.id,
        NEW.id,
        v_notif_type,
        v_message
    FROM public.users u
    WHERE u.is_active = TRUE
      AND (v_actor_id IS NULL OR u.id IS DISTINCT FROM v_actor_id)
      AND EXISTS (
          SELECT 1
          FROM public.user_roles ur
          JOIN public.roles r ON r.id = ur.role_id
          WHERE ur.user_id = u.id
            AND r.name = ANY(v_target_roles)
      )
      AND (
          EXISTS (
              SELECT 1
              FROM unnest(COALESCE(u.assigned_processes, ARRAY[]::TEXT[])) AS ap
              WHERE LOWER(BTRIM(ap)) = LOWER(v_process)
          )
          OR LOWER(BTRIM(COALESCE(u.process_area, ''))) = LOWER(v_process)
      );

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_document_status_change() IS
    'Dispatches deduplicated workflow notifications strictly to active users matching the role and process matrix (DRAFT -> REVIEWER, REVIEWED -> APPROVER, APPROVED -> READER), excluding the acting user.';

GRANT EXECUTE ON FUNCTION public.handle_document_status_change() TO authenticated, service_role;

DROP TRIGGER IF EXISTS on_document_workflow_update ON public.documents;
CREATE TRIGGER on_document_workflow_update
AFTER INSERT OR UPDATE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.handle_document_status_change();

-- 4. Update Dashboard Analytics Metrics RPC: public.get_dashboard_metrics()
CREATE OR REPLACE FUNCTION public.get_dashboard_metrics()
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
    -- 1. Document counts grouped by status
    SELECT json_object_agg(status, doc_count)
    INTO status_counts
    FROM (
        SELECT d.status, count(*) AS doc_count
        FROM public.documents d
        GROUP BY d.status
    ) sub;

    -- 2. Required, completed, and pending reading metrics strictly for active READER users per process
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
        adherence_pct := 100.0;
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

COMMENT ON FUNCTION public.get_dashboard_metrics() IS
    'Returns dashboard analytics: document counts by status and reading adherence scoped strictly to active READER users assigned to each APPROVED document process.';

REVOKE ALL ON FUNCTION public.get_dashboard_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_metrics() TO authenticated, service_role;

-- 5. Update Audit Acknowledgements View to resolve roles via public.user_roles ('READER')
DROP VIEW IF EXISTS public.audit_acknowledgements_view;
CREATE OR REPLACE VIEW public.audit_acknowledgements_view AS
SELECT
    da.id AS ack_id,
    d.id AS document_id,
    d.code AS doc_code,
    d.title AS doc_title,
    d.version AS doc_version,
    d.process_area AS process_area,
    d.status AS doc_status,
    u.id AS user_id,
    u.full_name AS user_name,
    u.email AS user_email,
    COALESCE(ur_role.role_name, legacy_r.name, 'READER') AS user_role,
    da.read_at AS read_at,
    encode(
        sha256(
            concat(da.id::text, ':', da.document_id::text, ':', da.user_id::text, ':', da.read_at::text)::bytea
        ),
        'hex'
    ) AS signature_hash
FROM public.document_acknowledgements da
JOIN public.documents d ON da.document_id = d.id
JOIN public.users u ON da.user_id = u.id
LEFT JOIN public.roles legacy_r ON u.role_id = legacy_r.id
LEFT JOIN LATERAL (
    SELECT r.name::character varying AS role_name
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = u.id
    ORDER BY
        CASE r.name
            WHEN 'READER' THEN 1
            WHEN 'ADMIN' THEN 2
            WHEN 'APPROVER' THEN 3
            WHEN 'REVIEWER' THEN 4
            WHEN 'EDITOR' THEN 5
            ELSE 6
        END,
        r.id
    LIMIT 1
) ur_role ON TRUE;

COMMENT ON VIEW public.audit_acknowledgements_view IS
    'Unified ISO 9001 audit view providing tamper-evident traceability of document reading acknowledgements with READER multi-role resolution.';

GRANT SELECT ON public.audit_acknowledgements_view TO authenticated, service_role;

-- 6. Tighten document_acknowledgements INSERT RLS policy to active READER users of the APPROVED document process
ALTER TABLE public.document_acknowledgements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "document_acknowledgements_insert_policy" ON public.document_acknowledgements;
CREATE POLICY "document_acknowledgements_insert_policy"
ON public.document_acknowledgements
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid()
    AND public.is_active_user()
    AND public.has_role('READER')
    AND EXISTS (
        SELECT 1
        FROM public.documents d
        WHERE d.id = document_id
          AND d.status = 'APPROVED'
          AND public.user_has_process(d.process_area)
    )
);
