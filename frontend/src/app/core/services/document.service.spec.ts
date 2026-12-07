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
});
