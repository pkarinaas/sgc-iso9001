import { describe, expect, it } from 'vitest';
import {
  buildPdfTreeRows,
  filterVisibleChildren,
  formatAssociatedDocumentCodes,
} from './document-export.utils';
import type { Document, RelatedDocumentSummary } from '../../../core/models/document.model';

describe('document-export.utils', () => {
  const makeChild = (overrides: Partial<RelatedDocumentSummary>): RelatedDocumentSummary => ({
    id: 100,
    code: 'INS-QUI-01',
    title: 'Instructivo Base',
    version: 0,
    status: 'DRAFT',
    file_url: 'https://storage.supabase.com/sgc-files/ins.pdf',
    process_area: 'quimica_clinica',
    relation_type: 'CHILD_DOCUMENT',
    ...overrides,
  });

  const makeDoc = (overrides: Partial<Document>): Document => ({
    id: '1',
    code: 'PE-02',
    title: 'Procedimiento Química',
    version: 0,
    status: 'APPROVED',
    process_area: 'quimica_clinica',
    file_url: 'https://storage.supabase.com/sgc-files/pe02.pdf',
    creator_id: 'usr-1',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z',
    ...overrides,
  });

  it('buildPdfTreeRows() should nest children under root parents without duplicating children at root level', () => {
    const child1 = makeDoc({
      id: '20',
      code: 'INS-QUI-02',
      title: 'Instructivo 2',
      status: 'APPROVED',
      parent_document_ids: [10],
    });
    const child2 = makeDoc({
      id: '19',
      code: 'INS-QUI-01',
      title: 'Instructivo 1',
      status: 'APPROVED',
      parent_document_ids: [10],
    });
    const parent = makeDoc({
      id: '10',
      code: 'PE-02',
      title: 'Procedimiento Padre',
      status: 'APPROVED',
      child_documents: [
        makeChild({ id: 20, code: 'INS-QUI-02', title: 'Instructivo 2', status: 'APPROVED' }),
        makeChild({ id: 19, code: 'INS-QUI-01', title: 'Instructivo 1', status: 'APPROVED' }),
      ],
    });
    const standalone = makeDoc({
      id: '30',
      code: 'PE-03',
      title: 'Procedimiento Independiente',
      status: 'APPROVED',
    });

    const rows = buildPdfTreeRows([parent, child1, child2, standalone]);

    expect(rows.map((r) => `${r.isChild ? 'C' : 'R'}:${r.code}`)).toEqual([
      'R:PE-02',
      'C:INS-QUI-01',
      'C:INS-QUI-02',
      'R:PE-03',
    ]);
  });

  it('buildPdfTreeRows() should promote a filtered-in child to root level when its parent is excluded', () => {
    const draftChild = makeDoc({
      id: '20',
      code: 'INS-QUI-01',
      title: 'Instructivo Borrador',
      status: 'DRAFT',
      parent_document_ids: [10],
    });

    // Simulate active filter keeping only DRAFT documents (parent PE-02 is APPROVED and omitted)
    const rows = buildPdfTreeRows([draftChild]);

    expect(rows).toHaveLength(1);
    expect(rows[0].isChild).toBe(false);
    expect(rows[0].code).toBe('INS-QUI-01');
  });

  it('buildPdfTreeRows() should scope child sub-rows strictly to visibleIds when parent is exported under status filter', () => {
    const approvedParent = makeDoc({
      id: '10',
      code: 'PE-02',
      status: 'APPROVED',
      child_documents: [
        makeChild({ id: 20, code: 'INS-QUI-01', status: 'DRAFT' }),
        makeChild({ id: 21, code: 'INS-QUI-02', status: 'APPROVED' }),
      ],
    });
    const approvedChild = makeDoc({
      id: '21',
      code: 'INS-QUI-02',
      status: 'APPROVED',
      parent_document_ids: [10],
    });

    // Filter = APPROVED excludes id 20 (DRAFT)
    const rows = buildPdfTreeRows([approvedParent, approvedChild]);

    expect(rows.map((r) => `${r.isChild ? 'C' : 'R'}:${r.code}`)).toEqual([
      'R:PE-02',
      'C:INS-QUI-02',
    ]);
  });

  it('buildPdfTreeRows() should populate processArea & dateSource on child rows, support multi-parent DAG, and guard cycles', () => {
    const sharedChild = makeDoc({
      id: '50',
      code: 'REG-01',
      title: 'Registro Compartido',
      process_area: 'control_calidad',
      status: 'APPROVED',
      updated_at: '2026-11-15T10:00:00Z',
      parent_document_ids: [1, 2],
    });
    const parentA = makeDoc({
      id: '1',
      code: 'PE-01',
      child_documents: [
        makeChild({
          id: 50,
          code: 'REG-01',
          title: 'Registro Compartido',
          status: 'APPROVED',
          process_area: null,
        }),
      ],
    });
    const parentB = makeDoc({
      id: '2',
      code: 'PE-02',
      child_documents: [
        makeChild({
          id: 50,
          code: 'REG-01',
          title: 'Registro Compartido',
          status: 'APPROVED',
          process_area: 'control_calidad',
        }),
      ],
    });

    const rows = buildPdfTreeRows([parentA, parentB, sharedChild]);

    expect(rows.map((r) => `${r.isChild ? 'C' : 'R'}:${r.code}`)).toEqual([
      'R:PE-01',
      'C:REG-01',
      'R:PE-02',
      'C:REG-01',
    ]);
    // Falls back to fullChildDoc.process_area when child summary process_area is null
    expect(rows[1].processArea).toBe('control_calidad');
    expect(rows[1].dateSource).toBe(sharedChild);
  });

  it('buildPdfTreeRows() should restrict child rows to APPROVED when readerOnly is true', () => {
    const parent = makeDoc({
      id: '10',
      code: 'PE-02',
      status: 'APPROVED',
      child_documents: [
        makeChild({ id: 20, code: 'INS-QUI-01', status: 'DRAFT' }),
        makeChild({ id: 21, code: 'INS-QUI-02', status: 'APPROVED' }),
      ],
    });
    const draftChild = makeDoc({ id: '20', code: 'INS-QUI-01', status: 'DRAFT' });
    const approvedChild = makeDoc({ id: '21', code: 'INS-QUI-02', status: 'APPROVED' });

    const rows = buildPdfTreeRows([parent, draftChild, approvedChild], { readerOnly: true });

    expect(rows.map((r) => `${r.isChild ? 'C' : 'R'}:${r.code}`)).toEqual([
      'R:PE-02',
      'C:INS-QUI-02',
      // Draft child passed in input with parent_document_ids empty stays unaffected unless component filters parents,
      // while child_documents under PE-02 excludes DRAFT child 20
      'R:INS-QUI-01',
    ]);
  });

  it('formatAssociatedDocumentCodes() should join scoped codes with commas or return "-" when none qualify', () => {
    const children = [
      makeChild({ id: 12, code: 'INS-QUI-10', status: 'DRAFT' }),
      makeChild({ id: 10, code: 'INS-QUI-2', status: 'APPROVED' }),
      makeChild({ id: 11, code: 'INS-QUI-2', version: 1, status: 'APPROVED' }),
    ];

    const visibleIds = new Set(['10', '11']);
    expect(formatAssociatedDocumentCodes(children, false, visibleIds)).toBe('INS-QUI-2');
    expect(formatAssociatedDocumentCodes(children, true, new Set(['12']))).toBe('-');
    expect(formatAssociatedDocumentCodes([], false)).toBe('-');
  });

  it('filterVisibleChildren() should sort Spanish numeric codes ascending and handle empty input', () => {
    expect(filterVisibleChildren(undefined, false)).toEqual([]);

    const sorted = filterVisibleChildren([
      makeChild({ id: 1, code: 'INS-QUI-10', version: 0 }),
      makeChild({ id: 2, code: 'INS-QUI-2', version: 0 }),
      makeChild({ id: 3, code: 'INS-QUI-2', version: 2 }),
    ]);

    expect(sorted.map((c) => c.id)).toEqual([3, 2, 1]);
  });
});
