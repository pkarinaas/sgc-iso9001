-- Migration: Create Hierarchical Document Relations Table
-- Purpose:
--   1. Stores directed Parent -> Child ISO 9001 hierarchical relationships between controlled documents
--      in `public.documents` (e.g. Manual -> Procedure -> Work Instruction), with future extensibility
--      for `'RECORD'` links.
--   2. Note on schema alignment: `public.documents(id)` is `SERIAL PRIMARY KEY` (INTEGER), so
--      `parent_document_id` and `child_document_id` use `INTEGER` foreign keys to match `public.documents(id)`.
--   3. Enforces uniqueness per pair, prevents self-references, and blocks direct or indirect cycles
--      (e.g. A -> B -> C -> A) via a recursive `BEFORE INSERT OR UPDATE` trigger.
--   4. Applies idempotent RLS policies reusing `public.is_active_user()`, `public.has_role()`,
--      `public.user_has_process()`, and `documents_select_policy`.

-- 1. Create public.document_relations table
CREATE TABLE IF NOT EXISTS public.document_relations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_document_id INTEGER NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    child_document_id INTEGER NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL DEFAULT 'CHILD_DOCUMENT'
        CHECK (relation_type IN ('CHILD_DOCUMENT', 'RECORD')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
    CONSTRAINT uq_document_relations_pair UNIQUE (parent_document_id, child_document_id),
    CONSTRAINT chk_document_relations_no_self_ref CHECK (parent_document_id <> child_document_id)
);

-- 2. Table and column documentation
COMMENT ON TABLE public.document_relations IS
    'Stores directed Parent -> Child ISO 9001 hierarchical links between controlled documents (e.g. Procedure -> Instruction) and extensible quality records.';
COMMENT ON COLUMN public.document_relations.id IS
    'Unique UUID identifier for the document relation row.';
COMMENT ON COLUMN public.document_relations.parent_document_id IS
    'Parent document ID referencing public.documents(id) (INTEGER SERIAL FK). Deleting the parent cascades relation removal.';
COMMENT ON COLUMN public.document_relations.child_document_id IS
    'Child document ID referencing public.documents(id) (INTEGER SERIAL FK). Deleting the child cascades relation removal.';
COMMENT ON COLUMN public.document_relations.relation_type IS
    'Hierarchy link classification: CHILD_DOCUMENT (controlled child document) or RECORD (reserved for quality record attachments).';
COMMENT ON COLUMN public.document_relations.created_at IS
    'UTC timestamp when the hierarchical association was created.';
COMMENT ON COLUMN public.document_relations.created_by IS
    'User UUID referencing public.users(id) who created the association (NULL if user account is deleted).';

-- 3. Performance indexes
CREATE INDEX IF NOT EXISTS idx_document_relations_parent_id
    ON public.document_relations (parent_document_id);

CREATE INDEX IF NOT EXISTS idx_document_relations_child_id
    ON public.document_relations (child_document_id);

CREATE INDEX IF NOT EXISTS idx_document_relations_relation_type
    ON public.document_relations (relation_type);

-- 4. Anti-cycle trigger function and trigger (direct and indirect cycles)
CREATE OR REPLACE FUNCTION public.prevent_document_relation_cycles()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_current_relation_id UUID;
    v_creates_cycle       BOOLEAN;
BEGIN
    IF NEW.parent_document_id = NEW.child_document_id THEN
        RAISE EXCEPTION
            'A document cannot reference itself as both parent and child (document_id=%).',
            NEW.parent_document_id
            USING ERRCODE = 'check_violation';
    END IF;

    v_current_relation_id := CASE
        WHEN TG_OP = 'UPDATE' THEN OLD.id
        ELSE NULL
    END;

    WITH RECURSIVE ancestors (doc_id, depth, visited_path) AS (
        SELECT
            dr.parent_document_id AS doc_id,
            1 AS depth,
            ARRAY[NEW.parent_document_id, dr.parent_document_id]::INTEGER[] AS visited_path
        FROM public.document_relations dr
        WHERE dr.child_document_id = NEW.parent_document_id
          AND (v_current_relation_id IS NULL OR dr.id <> v_current_relation_id)

        UNION ALL

        SELECT
            dr.parent_document_id AS doc_id,
            a.depth + 1 AS depth,
            (a.visited_path || dr.parent_document_id)::INTEGER[] AS visited_path
        FROM public.document_relations dr
        JOIN ancestors a ON dr.child_document_id = a.doc_id
        WHERE (v_current_relation_id IS NULL OR dr.id <> v_current_relation_id)
          AND NOT (dr.parent_document_id = ANY(a.visited_path))
          AND a.depth < 100
    )
    SELECT EXISTS (
        SELECT 1
        FROM ancestors
        WHERE doc_id = NEW.child_document_id
    )
    INTO v_creates_cycle;

    IF v_creates_cycle THEN
        RAISE EXCEPTION
            'Circular document relation detected: linking parent % -> child % creates an ancestor cycle.',
            NEW.parent_document_id,
            NEW.child_document_id
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.prevent_document_relation_cycles() IS
    'Prevents self-references and direct or indirect ancestor cycles on public.document_relations via a recursive CTE walk before INSERT or UPDATE.';

GRANT EXECUTE ON FUNCTION public.prevent_document_relation_cycles() TO authenticated, service_role;

DROP TRIGGER IF EXISTS tr_document_relations_prevent_cycles ON public.document_relations;
CREATE TRIGGER tr_document_relations_prevent_cycles
BEFORE INSERT OR UPDATE OF parent_document_id, child_document_id
ON public.document_relations
FOR EACH ROW
EXECUTE FUNCTION public.prevent_document_relation_cycles();

-- 5. Row Level Security (reuses public.is_active_user, public.has_role, public.user_has_process, and documents_select_policy)
ALTER TABLE public.document_relations ENABLE ROW LEVEL SECURITY;

-- SELECT: active authenticated users who are allowed to read BOTH parent and child documents
DROP POLICY IF EXISTS "document_relations_select_policy" ON public.document_relations;
CREATE POLICY "document_relations_select_policy"
ON public.document_relations
FOR SELECT
TO authenticated
USING (
    public.is_active_user()
    AND EXISTS (
        SELECT 1
        FROM public.documents p
        WHERE p.id = parent_document_id
    )
    AND EXISTS (
        SELECT 1
        FROM public.documents c
        WHERE c.id = child_document_id
    )
);

-- INSERT: active ADMIN (any non-discontinued or managed documents) or active EDITOR within assigned parent process
DROP POLICY IF EXISTS "document_relations_insert_policy" ON public.document_relations;
CREATE POLICY "document_relations_insert_policy"
ON public.document_relations
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_active_user()
    AND (created_by IS NULL OR created_by = auth.uid())
    AND (
        public.has_role('ADMIN')
        OR (
            public.has_role('EDITOR')
            AND EXISTS (
                SELECT 1
                FROM public.documents p
                WHERE p.id = parent_document_id
                  AND p.status <> 'DISCONTINUED'
                  AND public.user_has_process(p.process_area)
            )
            AND EXISTS (
                SELECT 1
                FROM public.documents c
                WHERE c.id = child_document_id
                  AND c.status <> 'DISCONTINUED'
            )
        )
    )
);

-- DELETE: active ADMIN or active EDITOR assigned to the parent document's process
DROP POLICY IF EXISTS "document_relations_delete_policy" ON public.document_relations;
CREATE POLICY "document_relations_delete_policy"
ON public.document_relations
FOR DELETE
TO authenticated
USING (
    public.is_active_user()
    AND (
        public.has_role('ADMIN')
        OR (
            public.has_role('EDITOR')
            AND EXISTS (
                SELECT 1
                FROM public.documents p
                WHERE p.id = parent_document_id
                  AND p.status <> 'DISCONTINUED'
                  AND public.user_has_process(p.process_area)
            )
        )
    )
);

-- 6. Role Grants
GRANT SELECT, INSERT, DELETE ON public.document_relations TO authenticated;
GRANT ALL ON public.document_relations TO service_role;
