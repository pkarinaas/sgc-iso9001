import type {
  Document,
  DocumentStatus,
  RelatedDocumentSummary,
} from '../../../core/models/document.model';

/**
 * Typed row representation produced for the Master List PDF tree export.
 */
export interface PdfTreeRow {
  isChild: boolean;
  depth: number;
  documentId: string;
  code: string;
  title: string;
  processArea: string | null;
  version: number;
  status: DocumentStatus;
  dateSource: Document | null;
}

/**
 * Options controlling hierarchical export visibility filtering.
 */
export interface ExportHierarchyOptions {
  readerOnly?: boolean;
}

/**
 * Filters and deterministically sorts associated child documents by `code` ascending
 * (Spanish numeric collation), `version` descending, and `id` ascending.
 * When `readerOnly` is `true`, excludes non-`'APPROVED'` children.
 */
export function filterVisibleChildren(
  children: readonly RelatedDocumentSummary[] | undefined,
  readerOnly = false,
  visibleIds?: ReadonlySet<string>,
): RelatedDocumentSummary[] {
  if (!Array.isArray(children) || children.length === 0) {
    return [];
  }

  return children
    .filter(
      (child) =>
        (!readerOnly || child.status === 'APPROVED') &&
        (!visibleIds || visibleIds.has(String(child.id))),
    )
    .slice()
    .sort((a, b) => {
      const codeComparison = (a.code ?? '').localeCompare(b.code ?? '', 'es', {
        numeric: true,
        sensitivity: 'base',
      });
      if (codeComparison !== 0) {
        return codeComparison;
      }
      const versionDiff = Number(b.version) - Number(a.version);
      if (versionDiff !== 0) {
        return versionDiff;
      }
      return Number(a.id) - Number(b.id);
    });
}

/**
 * Formats associated child document codes as a comma-separated string for the flat
 * Excel Master List export (`"INS-QUI-01, INS-QUI-02"` or `"-"` when none apply).
 */
export function formatAssociatedDocumentCodes(
  children: readonly RelatedDocumentSummary[] | undefined,
  readerOnly = false,
  visibleIds?: ReadonlySet<string>,
): string {
  const visibleChildren = filterVisibleChildren(children, readerOnly, visibleIds);
  if (visibleChildren.length === 0) {
    return '-';
  }

  const uniqueCodes: string[] = [];
  const seen = new Set<string>();
  for (const child of visibleChildren) {
    const label = (child.code ?? '').trim() || 'S/C';
    if (!seen.has(label)) {
      seen.add(label);
      uniqueCodes.push(label);
    }
  }

  return uniqueCodes.length > 0 ? uniqueCodes.join(', ') : '-';
}

/**
 * Transforms a filtered list of documents into an ordered tree sequence for PDF export:
 * - Root documents preserve the input sort order and are only included at root level if
 *   none of their parents are present in `documents` (avoiding duplicate root rows while
 *   promoting filtered-in children whose parents are filtered out).
 * - Immediately after each root row, appends its visible associated children as indented
 *   sub-rows (`isChild: true`) with an ancestor-path guard against cycles.
 */
export function buildPdfTreeRows(
  documents: readonly Document[],
  options?: ExportHierarchyOptions,
): PdfTreeRow[] {
  if (!Array.isArray(documents) || documents.length === 0) {
    return [];
  }

  const readerOnly = options?.readerOnly === true;
  const docsById = new Map<string, Document>();
  const visibleIds = new Set<string>();

  for (const doc of documents) {
    const idKey = String(doc.id);
    docsById.set(idKey, doc);
    visibleIds.add(idKey);
  }

  // Track visible parent relationships from both parent_document_ids and outgoing child_documents.
  const parentIdsByChild = new Map<string, Set<string>>();
  const registerParent = (childKey: string, parentKey: string): void => {
    if (!childKey || !parentKey || childKey === parentKey) {
      return;
    }
    let parents = parentIdsByChild.get(childKey);
    if (!parents) {
      parents = new Set<string>();
      parentIdsByChild.set(childKey, parents);
    }
    parents.add(parentKey);
  };

  for (const doc of documents) {
    const docKey = String(doc.id);

    for (const rawParentId of doc.parent_document_ids ?? []) {
      registerParent(docKey, String(rawParentId));
    }

    for (const child of filterVisibleChildren(doc.child_documents, readerOnly, visibleIds)) {
      registerParent(String(child.id), docKey);
    }
  }

  const roots = documents.filter((doc) => {
    const parents = parentIdsByChild.get(String(doc.id));
    if (!parents) {
      return true;
    }
    for (const parentId of parents) {
      if (visibleIds.has(parentId)) {
        return false;
      }
    }
    return true;
  });

  // Defensive fallback: should never happen in an acyclic graph, preserves all rows if cyclic.
  const orderedRoots = roots.length > 0 ? roots : documents;
  const result: PdfTreeRow[] = [];

  const appendChildren = (
    parentDoc: Document,
    depth: number,
    ancestorPath: Set<string>,
  ): void => {
    const visibleChildren = filterVisibleChildren(
      parentDoc.child_documents,
      readerOnly,
      visibleIds,
    );
    for (const child of visibleChildren) {
      const childKey = String(child.id);
      if (ancestorPath.has(childKey)) {
        continue;
      }

      const fullChildDoc = docsById.get(childKey) ?? null;
      const resolvedProcessArea =
        (child.process_area?.trim() ? child.process_area : null) ??
        fullChildDoc?.process_area ??
        null;
      result.push({
        isChild: true,
        depth,
        documentId: childKey,
        code: child.code ?? fullChildDoc?.code ?? '',
        title: child.title ?? fullChildDoc?.title ?? '',
        processArea: resolvedProcessArea,
        version: Number(fullChildDoc?.version ?? child.version ?? 0),
        status: (fullChildDoc?.status ?? child.status) as DocumentStatus,
        dateSource: fullChildDoc,
      });

      if (fullChildDoc) {
        const nextBranch = new Set(ancestorPath);
        nextBranch.add(childKey);
        appendChildren(fullChildDoc, depth + 1, nextBranch);
      }
    }
  };

  for (const root of orderedRoots) {
    const rootKey = String(root.id);
    result.push({
      isChild: false,
      depth: 0,
      documentId: rootKey,
      code: root.code ?? '',
      title: root.title ?? '',
      processArea: root.process_area ?? null,
      version: Number(root.version ?? 0),
      status: root.status,
      dateSource: root,
    });

    const branchPath = new Set<string>([rootKey]);
    appendChildren(root, 1, branchPath);
  }

  return result;
}
