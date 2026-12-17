import { PDFDocument, PDFPage } from 'pdf-lib';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import {
  buildWatermarkLines,
  buildWatermarkText,
  DocumentService,
  formatWatermarkDate,
} from './document.service';
import { supabase } from '../supabase/supabase.client';
import type { Document } from '../models/document.model';

describe('DocumentService - Versioning & Creation (SCRUM-20 Subtask 4)', () => {
  let service: DocumentService;

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.configureTestingModule({
      providers: [DocumentService],
    });
    service = TestBed.inject(DocumentService);
  });

  describe('getNextVersionForCode', () => {
    it('should return 0 when code is empty or whitespace', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');

      expect(await service.getNextVersionForCode('')).toBe(0);
      expect(await service.getNextVersionForCode('   ')).toBe(0);
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('should return 0 when no prior document with the code exists', async () => {
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      const nextVersion = await service.getNextVersionForCode('PE-03');

      expect(supabase.from).toHaveBeenCalledWith('documents');
      expect(mockQueryBuilder.select).toHaveBeenCalledWith('version');
      expect(mockQueryBuilder.eq).toHaveBeenCalledWith('code', 'PE-03');
      expect(mockQueryBuilder.order).toHaveBeenCalledWith('version', { ascending: false });
      expect(mockQueryBuilder.limit).toHaveBeenCalledWith(1);
      expect(nextVersion).toBe(0);
    });

    it('should return max(version) + 1 when previous version exists', async () => {
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [{ version: 2 }], error: null }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      const nextVersion = await service.getNextVersionForCode('PE-03');

      expect(nextVersion).toBe(3);
    });
  });

  describe('createDocument', () => {
    it('should query max version, assign 0 if not found, and insert integer version into DB', async () => {
      const insertSingleMock = vi.fn().mockResolvedValue({ data: { id: 10 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      const uploadMock = vi.fn().mockResolvedValue({ error: null });
      const getPublicUrlMock = vi.fn().mockReturnValue({
        data: { publicUrl: 'https://example.com/PE-03_New_Doc_v00.pdf' },
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        upload: uploadMock,
        getPublicUrl: getPublicUrlMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });

      await service.createDocument(dummyFile, {
        title: 'New Doc',
        code: 'PE-03',
      });

      // Verify version query was executed for code
      expect(mockQueryBuilder.select).toHaveBeenCalledWith('id, version');
      expect(mockQueryBuilder.eq).toHaveBeenCalledWith('code', 'PE-03');

      // Verify file upload used v00
      expect(uploadMock).toHaveBeenCalledWith(
        'PE-03_New_Doc_v00.pdf',
        dummyFile,
        { upsert: true },
      );

      // Verify insert used version 0 as number and null for missing process_area
      expect(mockQueryBuilder.insert).toHaveBeenCalledWith({
        title: 'New Doc',
        code: 'PE-03',
        version: 0,
        process_area: null,
        file_url: 'https://example.com/PE-03_New_Doc_v00.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
      });
    });

    it('should calculate max(version) + 1, format v02, and insert integer version when older version exists', async () => {
      const insertSingleMock = vi.fn().mockResolvedValue({ data: { id: 11 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [{ version: 1 }], error: null }),
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      const uploadMock = vi.fn().mockResolvedValue({ error: null });
      const getPublicUrlMock = vi.fn().mockReturnValue({
        data: { publicUrl: 'https://example.com/PE-03_Procedimiento_v02.pdf' },
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        upload: uploadMock,
        getPublicUrl: getPublicUrlMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });

      await service.createDocument(dummyFile, {
        title: 'Procedimiento',
        code: 'PE-03',
      });

      // Upload should have formatted filename with next version 'v02'
      expect(uploadMock).toHaveBeenCalledWith(
        'PE-03_Procedimiento_v02.pdf',
        dummyFile,
        { upsert: true },
      );

      // Database insert must store version as integer 2
      expect(mockQueryBuilder.insert).toHaveBeenCalledWith({
        title: 'Procedimiento',
        code: 'PE-03',
        version: 2,
        process_area: null,
        file_url: 'https://example.com/PE-03_Procedimiento_v02.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
      });
    });
  });

  describe('extractFilePath (SCRUM-54)', () => {
    it('should return empty string if input is empty or null', () => {
      expect(service.extractFilePath('')).toBe('');
      expect(service.extractFilePath(null as unknown as string)).toBe('');
      expect(service.extractFilePath(undefined as unknown as string)).toBe('');
    });

    it('should return the relative path as-is if not an HTTP/HTTPS URL', () => {
      expect(service.extractFilePath('PE-03_Title_v00.pdf')).toBe('PE-03_Title_v00.pdf');
      expect(service.extractFilePath('subfolder/document.pdf')).toBe('subfolder/document.pdf');
    });

    it('should extract filename from full Supabase URL containing /sgc-files/', () => {
      const fullUrl = 'https://proj.supabase.co/storage/v1/object/public/sgc-files/PE-03_Title_v00.pdf';
      expect(service.extractFilePath(fullUrl)).toBe('PE-03_Title_v00.pdf');
    });

    it('should extract nested path from full Supabase URL containing /sgc-files/', () => {
      const fullUrl = 'https://proj.supabase.co/storage/v1/object/public/sgc-files/reports/2026/doc_v01.pdf';
      expect(service.extractFilePath(fullUrl)).toBe('reports/2026/doc_v01.pdf');
    });

    it('should strip query parameters and decode URL encoded characters', () => {
      const fullUrl = 'https://proj.supabase.co/storage/v1/object/public/sgc-files/PE-03%20Manual%20Calidad_v00.pdf?token=secret123';
      expect(service.extractFilePath(fullUrl)).toBe('PE-03 Manual Calidad_v00.pdf');
    });
  });

  describe('getSignedDocumentUrl (SCRUM-54)', () => {
    it('should return null if filePath is empty', async () => {
      const storageSpy = vi.spyOn(supabase.storage, 'from');
      const result = await service.getSignedDocumentUrl('');

      expect(result).toBeNull();
      expect(storageSpy).not.toHaveBeenCalled();
    });

    it('should call createSignedUrl with bucket sgc-files and 60 seconds expiration', async () => {
      const createSignedUrlMock = vi.fn().mockResolvedValue({
        data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/sgc-files/doc.pdf?token=xyz' },
        error: null,
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        createSignedUrl: createSignedUrlMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const result = await service.getSignedDocumentUrl('https://proj.supabase.co/storage/v1/object/public/sgc-files/doc.pdf');

      expect(supabase.storage.from).toHaveBeenCalledWith('sgc-files');
      expect(createSignedUrlMock).toHaveBeenCalledWith('doc.pdf', 60);
      expect(result).toBe('https://proj.supabase.co/storage/v1/object/sign/sgc-files/doc.pdf?token=xyz');
    });

    it('should handle Supabase storage error gracefully and return null', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const createSignedUrlMock = vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'Object not found' },
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        createSignedUrl: createSignedUrlMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const result = await service.getSignedDocumentUrl('missing-file.pdf');

      expect(result).toBeNull();
      expect(consoleSpy).toHaveBeenCalledWith('Error creating signed URL for document:', 'Object not found');
      consoleSpy.mockRestore();
    });

    it('should handle unexpected exception gracefully and return null', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(supabase.storage, 'from').mockImplementation(() => {
        throw new Error('Network failure');
      });

      const result = await service.getSignedDocumentUrl('doc.pdf');

      expect(result).toBeNull();
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('downloadWatermarkedDocument (Secure Download)', () => {
    it('should throw error if filePath is empty', async () => {
      await expect(service.downloadWatermarkedDocument('')).rejects.toThrow(
        'No se proporcionó una ruta de archivo válida.',
      );
    });

    it('should throw error if storage download fails', async () => {
      const downloadMock = vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'Object not found' },
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        download: downloadMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      await expect(
        service.downloadWatermarkedDocument('PE-03.pdf', 'PE-03'),
      ).rejects.toThrow('Error al descargar el archivo');
    });

    it('should format Argentina DD/MM/YYYY date and build the required Spanish watermark legend', () => {
      // 2026-12-05T02:30:00Z is still 2026-12-04 23:30 in America/Argentina/Cordoba (UTC-3)
      const utcMidnightBoundaryDate = new Date('2026-12-05T02:30:00Z');
      const formatted = formatWatermarkDate(utcMidnightBoundaryDate);
      expect(formatted).toBe('04/12/2026');

      const legend = buildWatermarkText(utcMidnightBoundaryDate);
      expect(legend).toBe(
        'Copia no controlada, válida sólo para el día 04/12/2026, destruir pasada esa fecha.',
      );

      const lines = buildWatermarkLines(legend);
      expect(lines).toEqual([
        'Copia no controlada,',
        'válida sólo para el día 04/12/2026,',
        'destruir pasada esa fecha.',
      ]);
      expect(lines.join(' ')).toBe(legend);
    });

    it('should download original PDF, watermark portrait and landscape pages, and trigger client-side download', async () => {
      const sampleDoc = await PDFDocument.create();
      sampleDoc.addPage([595, 842]);
      sampleDoc.addPage([842, 595]);
      const sampleBytes = await sampleDoc.save();
      const sampleBlob = new Blob([sampleBytes as unknown as BlobPart], { type: 'application/pdf' });

      const downloadMock = vi.fn().mockResolvedValue({
        data: sampleBlob,
        error: null,
      });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        download: downloadMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const drawTextSpy = vi.spyOn(PDFPage.prototype, 'drawText');

      const createObjectURLSpy = vi
        .spyOn(URL, 'createObjectURL')
        .mockReturnValue('blob:http://localhost/mock-blob-url');
      const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

      let createdAnchor: HTMLAnchorElement | null = null;
      const originalCreateElement = document.createElement.bind(document);
      const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        const el = originalCreateElement(tagName);
        if (tagName === 'a') {
          createdAnchor = el as HTMLAnchorElement;
          vi.spyOn(createdAnchor, 'click').mockImplementation(() => undefined);
        }
        return el;
      });

      const expectedLegend = buildWatermarkText();
      const expectedLines = buildWatermarkLines(expectedLegend);

      await service.downloadWatermarkedDocument(
        'https://supabase.co/storage/v1/object/public/sgc-files/PE-03_Title_v00.pdf',
        'PE-03',
        'Control Calidad',
      );

      expect(supabase.storage.from).toHaveBeenCalledWith('sgc-files');
      expect(downloadMock).toHaveBeenCalledWith('PE-03_Title_v00.pdf');
      expect(drawTextSpy).toHaveBeenCalledTimes(6);

      const drawnTexts = drawTextSpy.mock.calls.map((call) => call[0]);
      expect(drawnTexts).toEqual([
        expectedLines[0],
        expectedLines[1],
        expectedLines[2],
        expectedLines[0],
        expectedLines[1],
        expectedLines[2],
      ]);

      for (const [, options] of drawTextSpy.mock.calls) {
        const size = options?.size ?? 0;
        const x = options?.x ?? -1;
        const y = options?.y ?? -1;
        expect(size).toBeGreaterThanOrEqual(10);
        expect(size).toBeLessThanOrEqual(26);
        expect(x).toBeGreaterThan(0);
        expect(y).toBeGreaterThan(0);
      }

      expect(createObjectURLSpy).toHaveBeenCalled();
      expect(createdAnchor).not.toBeNull();
      const anchor = createdAnchor as unknown as HTMLAnchorElement;
      expect(anchor.download).toBe('PE-03_Control_Calidad_COPIA_NO_CONTROLADA.pdf');
      expect(anchor.href).toBe('blob:http://localhost/mock-blob-url');
      expect(anchor.click).toHaveBeenCalled();

      createElementSpy.mockRestore();
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    });
  });

  describe('updateDocument', () => {
    it('should send updated metadata to Supabase including process_area', async () => {
      const mockQueryBuilder = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ error: null }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      await service.updateDocument('doc-123', {
        title: 'Updated Title',
        code: 'SGC-01',
        process_area: 'quimica_clinica',
      });

      expect(supabase.from).toHaveBeenCalledWith('documents');
      expect(mockQueryBuilder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Updated Title',
          code: 'SGC-01',
          process_area: 'quimica_clinica',
          updated_at: expect.any(String),
        }),
      );
      expect(mockQueryBuilder.eq).toHaveBeenCalledWith('id', 'doc-123');
    });

    it('should throw an error with translated message when DB update fails', async () => {
      const mockQueryBuilder = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ error: { message: 'new row violates row-level security policy' } }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      await expect(
        service.updateDocument('doc-123', { title: 'Title' }),
      ).rejects.toThrow('No tienes permisos para realizar esta operación en la base de datos.');
    });
  });

  describe('getPendingDocuments (SCRUM-58)', () => {
    it('should return empty array if userId or userAreas is empty', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');

      expect(await service.getPendingDocuments('', ['quimica_clinica'])).toEqual([]);
      expect(await service.getPendingDocuments('usr-1', [])).toEqual([]);
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('should query approved documents and filter out acknowledged ones', async () => {
      const mockApprovedDocs = [
        { id: 101, title: 'Doc 1', status: 'APPROVED', process_area: 'quimica_clinica' },
        { id: 102, title: 'Doc 2', status: 'APPROVED', process_area: 'hematologia' },
        { id: 103, title: 'Doc 3', status: 'APPROVED', process_area: 'quimica_clinica' },
      ];

      const mockAcknowledgements = [
        { document_id: 101 },
      ];

      vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'documents') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({ data: mockApprovedDocs, error: null }),
          };
        }
        if (table === 'document_acknowledgements') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ data: mockAcknowledgements, error: null }),
          };
        }
        return {};
      }) as unknown as typeof supabase.from);

      const pending = await service.getPendingDocuments('usr-1', ['quimica_clinica', 'hematologia']);

      expect(supabase.from).toHaveBeenCalledWith('documents');
      expect(supabase.from).toHaveBeenCalledWith('document_acknowledgements');
      expect(pending.length).toBe(2);
      expect(pending.map((d) => d.id)).toEqual([102, 103]);
    });

    it('should return all approved docs when user has zero acknowledgements', async () => {
      const mockApprovedDocs = [
        { id: 101, title: 'Doc 1', status: 'APPROVED', process_area: 'quimica_clinica' },
      ];

      vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'documents') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({ data: mockApprovedDocs, error: null }),
          };
        }
        if (table === 'document_acknowledgements') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          };
        }
        return {};
      }) as unknown as typeof supabase.from);

      const pending = await service.getPendingDocuments('usr-1', ['quimica_clinica']);

      expect(pending.length).toBe(1);
      expect(pending[0].id).toBe(101);
    });

    it('should return empty array without querying Supabase when userRoles lacks READER', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');

      expect(await service.getPendingDocuments('usr-1', ['quimica_clinica'], ['ADMIN'])).toEqual(
        [],
      );
      expect(
        await service.getPendingDocuments('usr-1', ['quimica_clinica'], ['EDITOR', 'APPROVER']),
      ).toEqual([]);
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('should return unacknowledged APPROVED docs when userRoles includes READER and exclude terminal states', async () => {
      const mixedDocs = [
        { id: 101, title: 'Doc Approved', status: 'APPROVED', process_area: 'quimica_clinica' },
        {
          id: 102,
          title: 'Doc Discontinued',
          status: 'DISCONTINUED',
          process_area: 'quimica_clinica',
        },
      ];

      vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'documents') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({ data: mixedDocs, error: null }),
          };
        }
        if (table === 'document_acknowledgements') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          };
        }
        return {};
      }) as unknown as typeof supabase.from);

      const pending = await service.getPendingDocuments(
        'usr-1',
        [' quimica_clinica ', 'quimica_clinica'],
        ['REVIEWER', 'READER'],
      );

      expect(pending.map((doc) => doc.id)).toEqual([101]);
    });
  });

  describe('acknowledgeDocument (SCRUM-60)', () => {
    it('should throw error if documentId or userId is missing', async () => {
      await expect(service.acknowledgeDocument('', 'usr-1')).rejects.toThrow(
        'Faltan datos obligatorios para confirmar la lectura.',
      );
      await expect(service.acknowledgeDocument('doc-101', '')).rejects.toThrow(
        'Faltan datos obligatorios para confirmar la lectura.',
      );
    });

    it('should insert into document_acknowledgements table and return data', async () => {
      const mockInserted = [{ id: 'ack-1', document_id: 'doc-101', user_id: 'usr-1' }];
      const mockQueryBuilder = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({ data: mockInserted, error: null }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      const result = await service.acknowledgeDocument('doc-101', 'usr-1');

      expect(supabase.from).toHaveBeenCalledWith('document_acknowledgements');
      expect(mockQueryBuilder.insert).toHaveBeenCalledWith({
        document_id: 'doc-101',
        user_id: 'usr-1',
      });
      expect(result).toEqual(mockInserted);
    });

    it('should throw translated error when database insert fails', async () => {
      const mockQueryBuilder = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'row-level security policy violated' },
        }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      await expect(service.acknowledgeDocument('doc-101', 'usr-1')).rejects.toThrow(
        'No tienes permisos para realizar esta operación en la base de datos.',
      );
    });
  });

  describe('getDashboardMetrics', () => {
    it('should call supabase.rpc with get_dashboard_metrics and return data', async () => {
      const mockMetrics = {
        documentsByStatus: { APPROVED: 5 },
        totalAcknowledgements: 12,
      };
      const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: mockMetrics,
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.rpc>>);

      const result = await service.getDashboardMetrics();

      expect(rpcSpy).toHaveBeenCalledWith('get_dashboard_metrics');
      expect(result).toEqual(mockMetrics);
    });

    it('should throw translated error when RPC fails', async () => {
      vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for function get_dashboard_metrics' },
      } as unknown as Awaited<ReturnType<typeof supabase.rpc>>);

      await expect(service.getDashboardMetrics()).rejects.toThrow(
        'Error al obtener métricas del dashboard',
      );
    });
  });

  describe('retryDriveSync', () => {
    const sampleDocs: Document[] = [
      {
        id: '101',
        code: 'PE-01',
        title: 'Procesamiento Analítico',
        version: 0,
        status: 'APPROVED',
        process_area: 'laboratorio',
        file_url: 'https://storage.supabase.com/sgc-files/pe01.pdf',
        creator_id: 'usr-1',
        drive_sync_status: 'ERROR',
        drive_sync_error: 'Timeout uploading to Drive',
        created_at: '2026-11-18T10:00:00Z',
        updated_at: '2026-11-18T10:00:00Z',
      },
    ];

    it('should update local documents signal to PENDING immediately and persist in Supabase', async () => {
      const loadOrderMock = vi.fn().mockResolvedValueOnce({ data: sampleDocs, error: null });
      const loadSelectMock = vi.fn().mockReturnValue({ order: loadOrderMock });

      const eqMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });

      const fromSpy = vi
        .spyOn(supabase, 'from')
        .mockReturnValueOnce({ select: loadSelectMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ update: updateMock } as unknown as ReturnType<typeof supabase.from>);

      await service.loadDocuments();
      await service.retryDriveSync('101');

      expect(fromSpy).toHaveBeenLastCalledWith('documents');
      expect(updateMock).toHaveBeenCalledWith({
        drive_sync_status: 'PENDING',
        drive_sync_error: null,
      });
      expect(eqMock).toHaveBeenCalledWith('id', '101');
      expect(service.documents()[0].drive_sync_status).toBe('PENDING');
      expect(service.documents()[0].drive_sync_error).toBeNull();
    });

    it('should roll back local signal state and throw translated error when Supabase update fails', async () => {
      const loadOrderMock = vi.fn().mockResolvedValueOnce({ data: sampleDocs, error: null });
      const loadSelectMock = vi.fn().mockReturnValue({ order: loadOrderMock });

      const eqMock = vi.fn().mockResolvedValueOnce({
        error: { message: 'row-level security policy violated' },
      });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });

      vi.spyOn(supabase, 'from')
        .mockReturnValueOnce({ select: loadSelectMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ update: updateMock } as unknown as ReturnType<typeof supabase.from>);

      await service.loadDocuments();

      await expect(service.retryDriveSync('101')).rejects.toThrow(
        'No se pudo iniciar el reintento de respaldo: No tienes permisos para realizar esta operación en la base de datos.',
      );

      expect(service.documents()[0].drive_sync_status).toBe('ERROR');
      expect(service.documents()[0].drive_sync_error).toBe('Timeout uploading to Drive');
    });
  });

  describe('updateDocumentStatus', () => {
    it('should include PENDING drive_sync_status and clear drive_sync_error when approving a document', async () => {
      const eqMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        update: updateMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.updateDocumentStatus('101', 'APPROVED');

      expect(supabase.from).toHaveBeenCalledWith('documents');
      expect(updateMock).toHaveBeenCalledWith({
        status: 'APPROVED',
        drive_sync_status: 'PENDING',
        drive_sync_error: null,
      });
      expect(eqMock).toHaveBeenCalledWith('id', '101');
    });

    it('should send only status when transitioning to REVIEWED', async () => {
      const eqMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        update: updateMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.updateDocumentStatus('101', 'REVIEWED');

      expect(updateMock).toHaveBeenCalledWith({ status: 'REVIEWED' });
      expect(eqMock).toHaveBeenCalledWith('id', '101');
    });

    it('should send only status when returning a document to DRAFT (REVIEWED -> DRAFT)', async () => {
      const eqMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        update: updateMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.updateDocumentStatus('101', 'DRAFT');

      expect(updateMock).toHaveBeenCalledWith({ status: 'DRAFT' });
      expect(eqMock).toHaveBeenCalledWith('id', '101');
    });

    it('should send only terminal status when transitioning to OBSOLETE or DISCONTINUED', async () => {
      const eqObsoleteMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateObsoleteMock = vi.fn().mockReturnValue({ eq: eqObsoleteMock });
      const eqDiscontinuedMock = vi.fn().mockResolvedValueOnce({ error: null });
      const updateDiscontinuedMock = vi.fn().mockReturnValue({ eq: eqDiscontinuedMock });

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce({ update: updateObsoleteMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({
          update: updateDiscontinuedMock,
        } as unknown as ReturnType<typeof supabase.from>);

      await service.updateDocumentStatus('101', 'OBSOLETE');
      await service.updateDocumentStatus('102', 'DISCONTINUED');

      expect(updateObsoleteMock).toHaveBeenCalledWith({ status: 'OBSOLETE' });
      expect(eqObsoleteMock).toHaveBeenCalledWith('id', '101');
      expect(updateDiscontinuedMock).toHaveBeenCalledWith({ status: 'DISCONTINUED' });
      expect(eqDiscontinuedMock).toHaveBeenCalledWith('id', '102');
    });

    it('should propagate a translated Spanish error when Supabase update fails', async () => {
      const eqMock = vi.fn().mockResolvedValueOnce({
        error: { message: 'new row violates row-level security policy' },
      });
      const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        update: updateMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await expect(service.updateDocumentStatus('101', 'APPROVED')).rejects.toThrow(
        'Error al actualizar el estado del documento:',
      );
    });
  });

  describe('getDriveSyncStatus & updateLocalDriveSyncState', () => {
    const sampleDocs: Document[] = [
      {
        id: '101',
        code: 'PE-01',
        title: 'Procesamiento Analítico',
        version: 0,
        status: 'APPROVED',
        process_area: 'laboratorio',
        file_url: 'https://storage.supabase.com/sgc-files/pe01.pdf',
        creator_id: 'usr-1',
        drive_sync_status: 'PENDING',
        drive_sync_error: null,
        created_at: '2026-11-18T10:00:00Z',
        updated_at: '2026-11-18T10:00:00Z',
      },
      {
        id: '102',
        code: 'PE-02',
        title: 'Control Documental',
        version: 1,
        status: 'APPROVED',
        process_area: 'calidad',
        file_url: 'https://storage.supabase.com/sgc-files/pe02.pdf',
        creator_id: 'usr-1',
        drive_sync_status: null,
        created_at: '2026-11-18T10:00:00Z',
        updated_at: '2026-11-18T10:00:00Z',
      },
    ];

    it('should query Drive sync fields for a document and return a normalized snapshot', async () => {
      const singleMock = vi.fn().mockResolvedValueOnce({
        data: {
          drive_sync_status: 'SYNCED',
          drive_file_id: 'drive-file-999',
          drive_sync_error: null,
          drive_synced_at: '2026-11-20T20:15:00Z',
        },
        error: null,
      });
      const eqMock = vi.fn().mockReturnValue({ single: singleMock });
      const selectMock = vi.fn().mockReturnValue({ eq: eqMock });

      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        select: selectMock,
      } as unknown as ReturnType<typeof supabase.from>);

      const snapshot = await service.getDriveSyncStatus('101');

      expect(supabase.from).toHaveBeenCalledWith('documents');
      expect(selectMock).toHaveBeenCalledWith(
        'drive_sync_status, drive_file_id, drive_sync_error, drive_synced_at',
      );
      expect(eqMock).toHaveBeenCalledWith('id', '101');
      expect(singleMock).toHaveBeenCalledOnce();
      expect(snapshot).toEqual({
        drive_sync_status: 'SYNCED',
        drive_file_id: 'drive-file-999',
        drive_sync_error: null,
        drive_synced_at: '2026-11-20T20:15:00Z',
      });
    });

    it('should return null when polling Drive sync status fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const singleMock = vi.fn().mockResolvedValueOnce({
        data: null,
        error: { message: 'network timeout' },
      });
      const eqMock = vi.fn().mockReturnValue({ single: singleMock });
      const selectMock = vi.fn().mockReturnValue({ eq: eqMock });

      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        select: selectMock,
      } as unknown as ReturnType<typeof supabase.from>);

      const snapshot = await service.getDriveSyncStatus('101');

      expect(snapshot).toBeNull();
      expect(consoleSpy).toHaveBeenCalledWith(
        'Error polling Google Drive sync status:',
        'network timeout',
      );
    });

    it('should update only the target document in the local documents signal', async () => {
      const loadOrderMock = vi.fn().mockResolvedValueOnce({ data: sampleDocs, error: null });
      const loadSelectMock = vi.fn().mockReturnValue({ order: loadOrderMock });

      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        select: loadSelectMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.loadDocuments();

      service.updateLocalDriveSyncState('101', {
        drive_sync_status: 'SYNCED',
        drive_file_id: 'drive-file-101',
        drive_sync_error: 'stale error',
        drive_synced_at: '2026-11-20T20:30:00Z',
      });

      expect(service.documents()[0]).toEqual(
        expect.objectContaining({
          id: '101',
          drive_sync_status: 'SYNCED',
          drive_file_id: 'drive-file-101',
          drive_sync_error: null,
          drive_synced_at: '2026-11-20T20:30:00Z',
        }),
      );
      expect(service.documents()[1]).toEqual(expect.objectContaining(sampleDocs[1]));
    });
  });

  describe('Hierarchical Document Relations', () => {
    it('loadDocuments() should hydrate deduplicated sorted child_documents and parent_document_ids in a single query', async () => {
      const rawRow = {
        id: '10',
        code: 'PE-02',
        title: 'Procedimiento Química',
        version: 0,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/pe02.pdf',
        creator_id: 'usr-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        outgoing_relations: [
          {
            relation_type: 'CHILD_DOCUMENT',
            child_document: {
              id: 22,
              code: 'INS-QUI-10',
              title: 'Instructivo 10',
              version: 0,
              status: 'DRAFT',
              file_url: 'https://storage.supabase.com/sgc-files/ins10.pdf',
              process_area: 'quimica_clinica',
            },
          },
          {
            relation_type: 'CHILD_DOCUMENT',
            child_document: {
              id: 20,
              code: 'INS-QUI-2',
              title: 'Instructivo 2 v00',
              version: 0,
              status: 'APPROVED',
              file_url: 'https://storage.supabase.com/sgc-files/ins2_v00.pdf',
              process_area: 'quimica_clinica',
            },
          },
          {
            relation_type: 'CHILD_DOCUMENT',
            child_document: {
              id: 21,
              code: 'INS-QUI-2',
              title: 'Instructivo 2 v01',
              version: 1,
              status: 'APPROVED',
              file_url: 'https://storage.supabase.com/sgc-files/ins2_v01.pdf',
              process_area: 'quimica_clinica',
            },
          },
          // Duplicate child ID should be ignored
          {
            relation_type: 'RECORD',
            child_document: {
              id: 21,
              code: 'INS-QUI-2',
              title: 'Duplicate',
              version: 1,
              status: 'APPROVED',
              file_url: null,
              process_area: 'quimica_clinica',
            },
          },
        ],
        incoming_relations: [{ parent_document_id: 5 }, { parent_document_id: 2 }],
      };

      const orderMock = vi.fn().mockResolvedValueOnce({ data: [rawRow], error: null });
      const selectMock = vi.fn().mockReturnValue({ order: orderMock });
      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValueOnce({
        select: selectMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.loadDocuments();

      expect(fromSpy).toHaveBeenCalledTimes(1);
      expect(fromSpy).toHaveBeenCalledWith('documents');
      const [hydrated] = service.documents();
      expect(hydrated.child_documents?.map((c) => c.id)).toEqual([21, 20, 22]);
      expect(hydrated.parent_document_ids).toEqual([2, 5]);
    });

    it('loadDocuments() should strip raw relation embed properties and ignore invalid child payloads', async () => {
      const rawRow = {
        id: '15',
        code: 'MAN-01',
        title: 'Manual SGC',
        version: 0,
        status: 'APPROVED',
        process_area: 'calidad',
        file_url: 'https://storage.supabase.com/sgc-files/man01.pdf',
        creator_id: 'usr-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        outgoing_relations: [
          { relation_type: 'CHILD_DOCUMENT', child_document: null },
          { relation_type: 'CHILD_DOCUMENT', child_document: { id: 0, code: 'BAD', title: 'Bad', version: 0, status: 'DRAFT' } },
        ],
        incoming_relations: [{ parent_document_id: -3 }, { parent_document_id: 4 }],
      };

      const orderMock = vi.fn().mockResolvedValueOnce({ data: [rawRow], error: null });
      const selectMock = vi.fn().mockReturnValue({ order: orderMock });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        select: selectMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.loadDocuments();

      const [hydrated] = service.documents() as unknown as Record<string, unknown>[];
      expect(hydrated['outgoing_relations']).toBeUndefined();
      expect(hydrated['incoming_relations']).toBeUndefined();
      expect(hydrated['child_documents']).toEqual([]);
      expect(hydrated['parent_document_ids']).toEqual([4]);
    });

    it('wouldCreateCycle() should reject self-references and invalid non-positive IDs', () => {
      expect(service.wouldCreateCycle(10, 10, [])).toBe(true);
      expect(service.wouldCreateCycle(0, 10, [])).toBe(true);
      expect(service.wouldCreateCycle(10, -1, [])).toBe(true);
    });

    it('wouldCreateCycle() should reject direct cycles (A -> B when B -> A exists)', () => {
      const docs: Document[] = [
        {
          id: '1',
          code: 'A',
          title: 'Doc A',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [2],
          child_documents: [],
        },
        {
          id: '2',
          code: 'B',
          title: 'Doc B',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [],
          child_documents: [
            {
              id: 1,
              code: 'A',
              title: 'Doc A',
              version: 0,
              status: 'APPROVED',
              file_url: null,
              process_area: null,
              relation_type: 'CHILD_DOCUMENT',
            },
          ],
        },
      ];

      expect(service.wouldCreateCycle(1, 2, docs)).toBe(true);
    });

    it('wouldCreateCycle() should reject indirect transitive cycles (C -> A when A -> B -> C)', () => {
      const docs: Document[] = [
        {
          id: '1',
          code: 'A',
          title: 'Doc A',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [],
        },
        {
          id: '2',
          code: 'B',
          title: 'Doc B',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [1],
        },
        {
          id: '3',
          code: 'C',
          title: 'Doc C',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [2],
        },
      ];

      expect(service.wouldCreateCycle(3, 1, docs)).toBe(true);
      expect(service.wouldCreateCycle(2, 1, docs)).toBe(true);
    });

    it('wouldCreateCycle() should allow valid multi-parent DAG links (A -> C and B -> C)', () => {
      const docs: Document[] = [
        {
          id: '1',
          code: 'A',
          title: 'Doc A',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [],
        },
        {
          id: '2',
          code: 'B',
          title: 'Doc B',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [],
        },
        {
          id: '3',
          code: 'C',
          title: 'Shared Child C',
          version: 0,
          status: 'APPROVED',
          file_url: null,
          creator_id: 'u1',
          created_at: '',
          updated_at: '',
          parent_document_ids: [1],
        },
      ];

      expect(service.wouldCreateCycle(2, 3, docs)).toBe(false);
    });

    it('addDocumentRelation() should block self-reference/invalid IDs before querying and insert valid relations', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');

      await expect(service.addDocumentRelation(5, 5)).rejects.toThrow(
        'Un documento no puede asociarse consigo mismo.',
      );
      await expect(service.addDocumentRelation(0, 5)).rejects.toThrow(
        'El documento padre no es válido.',
      );
      expect(fromSpy).not.toHaveBeenCalled();

      const insertedRelation = {
        id: 'rel-1',
        parent_document_id: 5,
        child_document_id: 8,
        relation_type: 'CHILD_DOCUMENT',
        created_at: '2026-12-08T10:00:00Z',
        created_by: 'usr-1',
      };
      const singleMock = vi.fn().mockResolvedValueOnce({ data: insertedRelation, error: null });
      const selectMock = vi.fn().mockReturnValue({ single: singleMock });
      const insertMock = vi.fn().mockReturnValue({ select: selectMock });
      fromSpy.mockReturnValueOnce({
        insert: insertMock,
      } as unknown as ReturnType<typeof supabase.from>);

      const result = await service.addDocumentRelation(5, 8);

      expect(fromSpy).toHaveBeenCalledWith('document_relations');
      expect(insertMock).toHaveBeenCalledWith({
        parent_document_id: 5,
        child_document_id: 8,
        relation_type: 'CHILD_DOCUMENT',
      });
      expect(result).toEqual(insertedRelation);
    });

    it('removeDocumentRelation() should validate IDs and delete directed pair', async () => {
      const eqChildMock = vi.fn().mockResolvedValueOnce({ error: null });
      const eqParentMock = vi.fn().mockReturnValue({ eq: eqChildMock });
      const deleteMock = vi.fn().mockReturnValue({ eq: eqParentMock });
      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValueOnce({
        delete: deleteMock,
      } as unknown as ReturnType<typeof supabase.from>);

      await service.removeDocumentRelation(5, 8);

      expect(fromSpy).toHaveBeenCalledWith('document_relations');
      expect(eqParentMock).toHaveBeenCalledWith('parent_document_id', 5);
      expect(eqChildMock).toHaveBeenCalledWith('child_document_id', 8);
    });

    it('syncDocumentRelations() should deduplicate desired IDs, compute exact delta, and batch delete/insert', async () => {
      const fetchEqTypeMock = vi.fn().mockResolvedValueOnce({
        data: [{ child_document_id: 2 }, { child_document_id: 3 }],
        error: null,
      });
      const fetchEqParentMock = vi.fn().mockReturnValue({ eq: fetchEqTypeMock });
      const fetchSelectMock = vi.fn().mockReturnValue({ eq: fetchEqParentMock });

      const deleteInMock = vi.fn().mockResolvedValueOnce({ error: null });
      const deleteEqTypeMock = vi.fn().mockReturnValue({ in: deleteInMock });
      const deleteEqParentMock = vi.fn().mockReturnValue({ eq: deleteEqTypeMock });
      const deleteMock = vi.fn().mockReturnValue({ eq: deleteEqParentMock });

      const insertMock = vi.fn().mockResolvedValueOnce({ error: null });

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce({ select: fetchSelectMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ delete: deleteMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ insert: insertMock } as unknown as ReturnType<typeof supabase.from>);

      const delta = await service.syncDocumentRelations(1, [3, 4, 4, 5]);

      expect(delta).toEqual({ added: [4, 5], removed: [2] });
      expect(deleteInMock).toHaveBeenCalledWith('child_document_id', [2]);
      expect(insertMock).toHaveBeenCalledWith([
        { parent_document_id: 1, child_document_id: 4, relation_type: 'CHILD_DOCUMENT' },
        { parent_document_id: 1, child_document_id: 5, relation_type: 'CHILD_DOCUMENT' },
      ]);

      // Unchanged set performs only 1 fetch and 0 writes
      const unchangedEqTypeMock = vi.fn().mockResolvedValueOnce({
        data: [{ child_document_id: 3 }],
        error: null,
      });
      fromSpy.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({ eq: unchangedEqTypeMock }),
        }),
      } as unknown as ReturnType<typeof supabase.from>);

      const noopDelta = await service.syncDocumentRelations(1, [3]);
      expect(noopDelta).toEqual({ added: [], removed: [] });
      expect(fromSpy).toHaveBeenCalledTimes(4);
    });

    it('syncDocumentRelations() should reject self-reference or invalid child IDs before querying Supabase', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');

      await expect(service.syncDocumentRelations(10, [10])).rejects.toThrow(
        'Un documento no puede asociarse consigo mismo.',
      );
      await expect(service.syncDocumentRelations(10, [-2])).rejects.toThrow(
        'Uno de los documentos hijos no es válido.',
      );
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('should translate PostgreSQL 23505 (duplicate) and 23514 (self-ref / cycle) errors into Spanish', async () => {
      const makeSingleError = (error: { code: string; message: string }) => {
        const single = vi.fn().mockResolvedValueOnce({ data: null, error });
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({ single }),
          }),
        } as unknown as ReturnType<typeof supabase.from>;
      };

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy.mockReturnValueOnce(
        makeSingleError({
          code: '23505',
          message: 'duplicate key value violates unique constraint "uq_document_relations_pair"',
        }),
      );
      await expect(service.addDocumentRelation(1, 2)).rejects.toThrow(
        'Esta asociación entre los documentos ya existe.',
      );

      fromSpy.mockReturnValueOnce(
        makeSingleError({
          code: '23514',
          message: 'Circular document relation detected for ancestor',
        }),
      );
      await expect(service.addDocumentRelation(1, 2)).rejects.toThrow(
        'No se puede crear la asociación porque generaría una referencia circular en la jerarquía documental.',
      );

      fromSpy.mockReturnValueOnce(
        makeSingleError({
          code: '23514',
          message: 'new row violates check constraint "chk_document_relations_no_self_ref"',
        }),
      );
      await expect(service.addDocumentRelation(1, 2)).rejects.toThrow(
        'Un documento no puede asociarse consigo mismo.',
      );
    });

    it('should translate PostgreSQL 42501 (RLS permission denied) errors into Spanish', async () => {
      const single = vi.fn().mockResolvedValueOnce({
        data: null,
        error: {
          code: '42501',
          message: 'new row violates row-level security policy for table "document_relations"',
        },
      });
      vi.spyOn(supabase, 'from').mockReturnValueOnce({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({ single }),
        }),
      } as unknown as ReturnType<typeof supabase.from>);

      await expect(service.addDocumentRelation(1, 2)).rejects.toThrow(
        'No tienes permisos suficientes para administrar las relaciones de este documento.',
      );
    });

    it('createDocument() should call inheritDocumentRelations() on new version and return inserted ID', async () => {
      const insertSingleMock = vi.fn().mockResolvedValueOnce({ data: { id: 25 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValueOnce({ data: [{ id: 12, version: 0 }], error: null }),
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };

      const outgoingEqMock = vi.fn().mockResolvedValueOnce({
        data: [{ child_document_id: 90, relation_type: 'CHILD_DOCUMENT' }],
        error: null,
      });
      const incomingEqMock = vi.fn().mockResolvedValueOnce({ data: [], error: null });
      const relInsertMock = vi.fn().mockResolvedValueOnce({ error: null });

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({ eq: outgoingEqMock }),
        } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({ eq: incomingEqMock }),
        } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ insert: relInsertMock } as unknown as ReturnType<typeof supabase.from>);

      vi.spyOn(supabase.storage, 'from').mockReturnValueOnce({
        upload: vi.fn().mockResolvedValueOnce({ error: null }),
        getPublicUrl: vi.fn().mockReturnValueOnce({
          data: { publicUrl: 'https://example.com/PE-02_v01.pdf' },
        }),
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const inheritSpy = vi.spyOn(service, 'inheritDocumentRelations');
      const file = new File(['pdf'], 'pe02.pdf', { type: 'application/pdf' });

      const newId = await service.createDocument(file, {
        title: 'Procedimiento',
        code: 'PE-02',
        process_area: 'quimica_clinica',
      });

      expect(newId).toBe(25);
      expect(inheritSpy).toHaveBeenCalledWith(12, 25);
      expect(relInsertMock).toHaveBeenCalledWith([
        {
          parent_document_id: 25,
          child_document_id: 90,
          relation_type: 'CHILD_DOCUMENT',
        },
      ]);
    });

    it('inheritDocumentRelations() should copy incoming links only from active (non-OBSOLETE / non-DISCONTINUED) parents', async () => {
      const outgoingEqMock = vi.fn().mockResolvedValueOnce({ data: [], error: null });
      const incomingEqMock = vi.fn().mockResolvedValueOnce({
        data: [
          {
            parent_document_id: 1,
            relation_type: 'CHILD_DOCUMENT',
            parent_document: { status: 'APPROVED' },
          },
          {
            parent_document_id: 2,
            relation_type: 'CHILD_DOCUMENT',
            parent_document: { status: 'OBSOLETE' },
          },
          {
            parent_document_id: 3,
            relation_type: 'CHILD_DOCUMENT',
            parent_document: { status: 'DISCONTINUED' },
          },
          {
            parent_document_id: 4,
            relation_type: 'RECORD',
            parent_document: [{ status: 'DRAFT' }],
          },
        ],
        error: null,
      });
      const relInsertMock = vi.fn().mockResolvedValueOnce({ error: null });

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({ eq: outgoingEqMock }),
        } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({ eq: incomingEqMock }),
        } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ insert: relInsertMock } as unknown as ReturnType<typeof supabase.from>);

      const inheritedCount = await service.inheritDocumentRelations(50, 51);

      expect(inheritedCount).toBe(2);
      expect(relInsertMock).toHaveBeenCalledWith([
        { parent_document_id: 1, child_document_id: 51, relation_type: 'CHILD_DOCUMENT' },
        { parent_document_id: 4, child_document_id: 51, relation_type: 'RECORD' },
      ]);
    });

    it('createDocument() should succeed and return inserted ID even if inheritDocumentRelations() fails', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const insertSingleMock = vi.fn().mockResolvedValueOnce({ data: { id: 30 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValueOnce({ data: [{ id: 19, version: 0 }], error: null }),
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };

      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce(mockQueryBuilder as unknown as ReturnType<typeof supabase.from>);

      vi.spyOn(supabase.storage, 'from').mockReturnValueOnce({
        upload: vi.fn().mockResolvedValueOnce({ error: null }),
        getPublicUrl: vi.fn().mockReturnValueOnce({
          data: { publicUrl: 'https://example.com/PE-04_v01.pdf' },
        }),
      } as unknown as ReturnType<typeof supabase.storage.from>);

      vi.spyOn(service, 'inheritDocumentRelations').mockRejectedValueOnce(
        new Error('Inheritance error'),
      );

      const file = new File(['pdf'], 'pe04.pdf', { type: 'application/pdf' });
      const newId = await service.createDocument(file, {
        title: 'Procedimiento 4',
        code: 'PE-04',
      });

      expect(newId).toBe(30);
      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });

  describe('DOCX Google Docs Import & Delete Hardening', () => {

    it('importDocxToGoogleDocs() builds FormData with file, title, code, process_area, version, invokes Edge Function with Bearer JWT, and returns normalized response', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
        data: { session: { access_token: 'jwt-abc' } },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      const invokeSpy = vi.fn().mockResolvedValueOnce({
        data: {
          google_doc_id: 'gdoc-777',
          google_doc_url: 'https://docs.google.com/document/d/gdoc-777/edit',
          drive_file_name: '[PE-10] Borrador DOCX (v01) - Borrador',
          permission_mode: 'user',
          permissions_applied: 2,
          warnings: ['Permiso pendiente para revisor@lab.com'],
        },
        error: null,
      });
      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      const docxFile = new File(['PK\u0003\u0004content'], 'procedimiento.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      const result = await service.importDocxToGoogleDocs({
        file: docxFile,
        title: '  Procedimiento Analítico  ',
        code: ' PE-10 ',
        process_area: ' quimica_clinica ',
        version: 1,
      });

      expect(result).toEqual({
        google_doc_id: 'gdoc-777',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-777/edit',
        drive_file_name: '[PE-10] Borrador DOCX (v01) - Borrador',
        permission_mode: 'user',
        permissions_applied: 2,
        warnings: ['Permiso pendiente para revisor@lab.com'],
      });

      expect(invokeSpy).toHaveBeenCalledTimes(1);
      const [fnName, invokeOptions] = invokeSpy.mock.calls[0];
      expect(fnName).toBe('import-docx-to-google-docs');
      expect(invokeOptions?.headers).toEqual({ Authorization: 'Bearer jwt-abc' });
      const formBody = invokeOptions?.body as FormData;
      expect(formBody instanceof FormData).toBe(true);
      expect(formBody.get('title')).toBe('Procedimiento Analítico');
      expect(formBody.get('code')).toBe('PE-10');
      expect(formBody.get('process_area')).toBe('quimica_clinica');
      expect(formBody.get('version')).toBe('1');
      const sentFile = formBody.get('file') as File;
      expect(sentFile.name).toBe('procedimiento.docx');
    });

    it('importDocxToGoogleDocs() throws Spanish session error when active session is missing', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
        data: { session: null },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const invokeSpy = vi.fn();
      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      const docxFile = new File(['PK\u0003\u0004'], 'borrador.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      await expect(
        service.importDocxToGoogleDocs({
          file: docxFile,
          title: 'Sin Sesión',
          process_area: 'quimica_clinica',
        }),
      ).rejects.toThrow('Tu sesión expiró. Iniciá sesión nuevamente para importar borradores .docx.');
      expect(invokeSpy).not.toHaveBeenCalled();
    });

    it('importDocxToGoogleDocs() extracts Spanish error from FunctionsHttpError JSON body and maps network failures to Spanish', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
        data: { session: { access_token: 'jwt-abc' } },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      const errorResponse = new Response(
        JSON.stringify({
          error: 'El archivo no posee una firma binaria .docx válida y no puede importarse.',
          code: 'INVALID_DOCX_SIGNATURE',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );

      const invokeSpy = vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: {
            name: 'FunctionsHttpError',
            message: 'Edge Function returned a non-2xx status code',
            context: errorResponse,
          },
        })
        .mockResolvedValueOnce({
          data: null,
          error: {
            name: 'FunctionsFetchError',
            message: 'Failed to fetch',
          },
        });
      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      const docxFile = new File(['bad'], 'falso.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      await expect(
        service.importDocxToGoogleDocs({
          file: docxFile,
          title: 'Inválido',
          process_area: 'quimica_clinica',
        }),
      ).rejects.toThrow('El archivo no posee una firma binaria .docx válida y no puede importarse.');

      await expect(
        service.importDocxToGoogleDocs({
          file: docxFile,
          title: 'Red Caída',
          process_area: 'quimica_clinica',
        }),
      ).rejects.toThrow(
        'No se pudo conectar con el servicio de Google Docs. Verificá tu conexión e intentá nuevamente.',
      );
    });

    it('createDocument() with .docx invokes importDocxToGoogleDocs() before DB insert and persists source_format DOCX with null file_url', async () => {
      const importSpy = vi.spyOn(service, 'importDocxToGoogleDocs').mockResolvedValueOnce({
        google_doc_id: 'gdoc-900',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-900/edit',
        drive_file_name: '[PE-15] Instructivo (v00) - Borrador',
        permission_mode: 'user',
        permissions_applied: 1,
        warnings: ['Advertencia menor de Drive'],
      });
      const storageSpy = vi.spyOn(supabase.storage, 'from');

      const insertSingleMock = vi.fn().mockResolvedValueOnce({ data: { id: 91 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const versionLimitMock = vi.fn().mockResolvedValueOnce({ data: [], error: null });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: versionLimitMock,
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };

      vi.spyOn(supabase, 'from').mockReturnValue(
        mockQueryBuilder as unknown as ReturnType<typeof supabase.from>,
      );

      const steps: string[] = [];
      let receivedWarnings: string[] = [];
      const docxFile = new File(['PK\u0003\u0004'], 'instructivo.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      const createdId = await service.createDocument(
        docxFile,
        {
          title: 'Instructivo Operativo',
          code: 'PE-15',
          process_area: 'quimica_clinica',
        },
        {
          onProgressStep: (step) => steps.push(step),
          onImportWarnings: (warnings) => {
            receivedWarnings = warnings;
          },
        },
      );

      expect(createdId).toBe(91);
      expect(storageSpy).not.toHaveBeenCalled();
      expect(importSpy).toHaveBeenCalledWith({
        file: docxFile,
        title: 'Instructivo Operativo',
        code: 'PE-15',
        process_area: 'quimica_clinica',
        version: 0,
      });
      expect(mockQueryBuilder.insert).toHaveBeenCalledWith({
        title: 'Instructivo Operativo',
        code: 'PE-15',
        version: 0,
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-900',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-900/edit',
      });
      expect(steps).toEqual([
        'Convirtiendo borrador .docx a Google Docs...',
        'Guardando registro del documento...',
      ]);
      expect(receivedWarnings).toEqual(['Advertencia menor de Drive']);
    });

    it('createDocument() with .docx does NOT insert into public.documents when importDocxToGoogleDocs() fails', async () => {
      vi.spyOn(service, 'importDocxToGoogleDocs').mockRejectedValueOnce(
        new Error('No se pudo subir y convertir el borrador .docx a Google Docs.'),
      );

      const insertSpy = vi.fn();
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValueOnce({ data: [], error: null }),
        insert: insertSpy,
      };
      vi.spyOn(supabase, 'from').mockReturnValue(
        mockQueryBuilder as unknown as ReturnType<typeof supabase.from>,
      );

      const docxFile = new File(['PK\u0003\u0004'], 'fallo.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

      await expect(
        service.createDocument(docxFile, {
          title: 'Borrador Fallido',
          code: 'PE-16',
          process_area: 'quimica_clinica',
        }),
      ).rejects.toThrow('No se pudo subir y convertir el borrador .docx a Google Docs.');

      expect(insertSpy).not.toHaveBeenCalled();
    });

    it('createDocument() with .pdf uploads to sgc-files Storage and inserts source_format PDF with non-null file_url', async () => {
      const insertSingleMock = vi.fn().mockResolvedValueOnce({ data: { id: 92 }, error: null });
      const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValueOnce({ data: [], error: null }),
        insert: vi.fn().mockReturnValue({ select: insertSelectMock }),
      };
      vi.spyOn(supabase, 'from').mockReturnValue(
        mockQueryBuilder as unknown as ReturnType<typeof supabase.from>,
      );

      const uploadMock = vi.fn().mockResolvedValueOnce({ error: null });
      vi.spyOn(supabase.storage, 'from').mockReturnValue({
        upload: uploadMock,
        getPublicUrl: vi.fn().mockReturnValue({
          data: { publicUrl: 'https://storage.supabase.com/sgc-files/PE-17_Guia_v00.pdf' },
        }),
      } as unknown as ReturnType<typeof supabase.storage.from>);

      const pdfFile = new File(['%PDF-1.7'], 'guia.pdf', { type: 'application/pdf' });
      const id = await service.createDocument(pdfFile, {
        title: 'Guia',
        code: 'PE-17',
        process_area: 'calidad',
      });

      expect(id).toBe(92);
      expect(uploadMock).toHaveBeenCalledWith('PE-17_Guia_v00.pdf', pdfFile, { upsert: true });
      expect(mockQueryBuilder.insert).toHaveBeenCalledWith({
        title: 'Guia',
        code: 'PE-17',
        version: 0,
        process_area: 'calidad',
        file_url: 'https://storage.supabase.com/sgc-files/PE-17_Guia_v00.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
      });
    });

    it('deleteDocument() skips Storage removal when file_url is null (DOCX draft) and removes Storage object when file_url is present (PDF)', async () => {
      const docxDraft: Document = {
        id: '301',
        code: 'PE-DOCX-01',
        title: 'Borrador DOCX',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-301',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-301/edit',
        creator_id: 'user-1',
        created_at: '',
        updated_at: '',
      };
      const pdfDraft: Document = {
        ...docxDraft,
        id: '302',
        code: 'PE-PDF-01',
        title: 'Borrador PDF',
        file_url: 'https://project.supabase.co/storage/v1/object/public/sgc-files/PE-PDF-01_v00.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
      };

      const loadSelectMock = vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValueOnce({ data: [docxDraft, pdfDraft], error: null }),
      });
      const eqDeleteMock = vi.fn().mockResolvedValue({ error: null });
      const deleteMock = vi.fn().mockReturnValue({ eq: eqDeleteMock });

      vi.spyOn(supabase, 'from')
        .mockReturnValueOnce({ select: loadSelectMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ delete: deleteMock } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({ delete: deleteMock } as unknown as ReturnType<typeof supabase.from>);

      const removeMock = vi.fn().mockResolvedValue({ error: null });
      const storageFromSpy = vi.spyOn(supabase.storage, 'from').mockReturnValue({
        remove: removeMock,
      } as unknown as ReturnType<typeof supabase.storage.from>);

      await service.loadDocuments();

      // Delete DOCX draft with file_url === null -> must NOT call storage.from(...).remove(...)
      await service.deleteDocument('301');
      expect(storageFromSpy).not.toHaveBeenCalled();

      // Delete PDF draft with file_url -> must extract relative path and call remove
      await service.deleteDocument('302');
      expect(storageFromSpy).toHaveBeenCalledWith('sgc-files');
      expect(removeMock).toHaveBeenCalledWith(['PE-PDF-01_v00.pdf']);
    });

    it('deleteDocument() maps 42501 / RLS errors to Spanish without raw SQL leakage', async () => {
      vi.spyOn(supabase, 'from').mockReturnValue({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValueOnce({
            error: {
              code: '42501',
              message: 'new row violates row-level security policy for table "documents"',
            },
          }),
        }),
      } as unknown as ReturnType<typeof supabase.from>);

      await expect(service.deleteDocument('10')).rejects.toThrow(
        'No tienes permisos para eliminar este documento.',
      );
    });

    it('deleteDocument() maps status control violation (23514) and audit_logs immutability errors to Spanish', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');
      fromSpy
        .mockReturnValueOnce({
          delete: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValueOnce({
              error: {
                code: '23514',
                message:
                  'ISO 9001 Control Violation: Documents in status APPROVED cannot be deleted. Only DRAFT or REVIEWED documents may be deleted.',
              },
            }),
          }),
        } as unknown as ReturnType<typeof supabase.from>)
        .mockReturnValueOnce({
          delete: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValueOnce({
              error: {
                code: 'P0001',
                message:
                  'ISO 9001 Audit Violation: Records in audit_logs are immutable and cannot be updated or deleted.',
              },
            }),
          }),
        } as unknown as ReturnType<typeof supabase.from>);

      await expect(service.deleteDocument('11')).rejects.toThrow(
        'Solo se pueden eliminar documentos en estado Borrador o Revisado.',
      );

      await expect(service.deleteDocument('12')).rejects.toThrow(
        'No se puede eliminar este documento porque tiene registros de auditoría o referencias protegidas.',
      );
    });

    it('deleteDocument() maps unknown database errors to a clean Spanish fallback without English SQL text', async () => {
      vi.spyOn(supabase, 'from').mockReturnValue({
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValueOnce({
            error: {
              code: 'XX000',
              message: 'internal postgres unexpected state detail',
            },
          }),
        }),
      } as unknown as ReturnType<typeof supabase.from>);

      await expect(service.deleteDocument('13')).rejects.toThrow(
        'No se pudo eliminar el documento. Intenta nuevamente.',
      );
    });
  });

  describe('Google Docs Approval (approveGoogleDoc)', () => {
    it('approveGoogleDoc() invokes approve-google-doc with Bearer JWT and returns normalized ApproveGoogleDocResult', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
        data: { session: { access_token: 'jwt-approver' } },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      const expectedResult = {
        document_id: 42,
        status: 'APPROVED' as const,
        file_url: 'https://storage.supabase.com/sgc-files/PE-02_Procedimiento_v01.pdf',
        drive_file_id: 'drive-pdf-999',
        docx_drive_file_id: null,
        pdf_drive_name: '[PE-02] Procedimiento (v01).pdf',
        pdf_read_only_applied: true,
        read_only_applied: true,
        permissions_downgraded: 2,
        warnings: ['Advertencia de solo lectura'],
      };

      const invokeSpy = vi.fn().mockResolvedValueOnce({
        data: expectedResult,
        error: null,
      });
      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      const result = await service.approveGoogleDoc('42');

      expect(result).toEqual(expectedResult);
      expect(invokeSpy).toHaveBeenCalledTimes(1);
      expect(invokeSpy).toHaveBeenCalledWith('approve-google-doc', {
        body: { document_id: 42 },
        headers: { Authorization: 'Bearer jwt-approver' },
      });
    });

    it('approveGoogleDoc() rejects invalid documentId or missing session before invoking Edge Function', async () => {
      const invokeSpy = vi.fn();
      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      for (const invalidId of [0, -1, 'abc']) {
        await expect(service.approveGoogleDoc(invalidId)).rejects.toThrow(
          'El identificador del documento no es válido.',
        );
      }

      vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
        data: { session: null },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      await expect(service.approveGoogleDoc(42)).rejects.toThrow(
        'Tu sesión expiró. Iniciá sesión nuevamente para aprobar documentos.',
      );
      expect(invokeSpy).not.toHaveBeenCalled();
    });

    it('approveGoogleDoc() extracts Spanish error from FunctionsHttpError JSON and maps network or generic failures to Spanish', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
        data: { session: { access_token: 'jwt-approver' } },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      const httpErrorResponse = new Response(
        JSON.stringify({
          error:
            'No se pudo exportar el documento a PDF desde Google Docs. El documento permanece en estado Revisado.',
          code: 'GOOGLE_EXPORT_FAILED',
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      );

      const invokeSpy = vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: {
            name: 'FunctionsHttpError',
            message: 'Edge Function returned a non-2xx status code',
            context: httpErrorResponse,
          },
        })
        .mockResolvedValueOnce({
          data: null,
          error: {
            name: 'FunctionsFetchError',
            message: 'Failed to fetch',
          },
        })
        .mockResolvedValueOnce({
          data: null,
          error: {
            name: 'FunctionsHttpError',
            message: 'Edge Function returned a non-2xx status code',
          },
        });

      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: invokeSpy,
      } as unknown as typeof supabase.functions);

      await expect(service.approveGoogleDoc(42)).rejects.toThrow(
        'No se pudo exportar el documento a PDF desde Google Docs. El documento permanece en estado Revisado.',
      );

      await expect(service.approveGoogleDoc(42)).rejects.toThrow(
        'No se pudo conectar con el servicio de Google Docs. Verificá tu conexión e intentá nuevamente.',
      );

      await expect(service.approveGoogleDoc(42)).rejects.toThrow(
        'No se pudo aprobar el borrador de Google Docs. El documento permanece en estado Revisado.',
      );
    });

    it('approveGoogleDoc() rejects incomplete response missing file_url or drive_file_id', async () => {
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
        data: { session: { access_token: 'jwt-approver' } },
        error: null,
      } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);

      vi.spyOn(supabase, 'functions', 'get').mockReturnValue({
        invoke: vi.fn().mockResolvedValueOnce({
          data: { document_id: 42, status: 'APPROVED', file_url: '' },
          error: null,
        }),
      } as unknown as typeof supabase.functions);

      await expect(service.approveGoogleDoc(42)).rejects.toThrow(
        'La respuesta del servidor de aprobación es incompleta. Verificá el estado del documento e intentá nuevamente.',
      );
    });
  });
});
