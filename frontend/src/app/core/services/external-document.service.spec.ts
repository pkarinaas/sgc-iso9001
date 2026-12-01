import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalDocumentService } from './external-document.service';
import type { ExternalDocument } from '../models/external-document.model';

const { mockSaveAs } = vi.hoisted(() => ({
  mockSaveAs: vi.fn(),
}));

vi.mock('file-saver', () => ({
  saveAs: mockSaveAs,
}));

describe('ExternalDocumentService', () => {
  let service: ExternalDocumentService;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockSaveAs.mockReset();

    TestBed.configureTestingModule({});
    service = TestBed.inject(ExternalDocumentService);
  });

  it('should fetch external documents ordered by created_at DESC and resolve uploader fallbacks', async () => {
    const rows = [
      {
        id: 'ext-1',
        title: 'Manual Analizador Mindray BS-200',
        provider: 'Mindray',
        process_area: 'quimica_clinica',
        file_path: 'external/mindray-bs200.pdf',
        file_name: 'mindray-bs200.pdf',
        status: 'ACTIVE',
        uploaded_by: 'usr-1',
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T10:00:00Z',
        uploader: { full_name: 'Ana García', email: 'ana@lab.com' },
      },
      {
        id: 'ext-2',
        title: 'Inserto Reactivo Hemoglobina',
        provider: 'Wiener Lab',
        process_area: 'hematologia',
        file_path: 'external/wiener-hb.pdf',
        file_name: null,
        status: 'DISCONTINUED',
        uploaded_by: 'usr-2',
        created_at: '2026-11-29T10:00:00Z',
        updated_at: '2026-11-29T12:00:00Z',
        uploader: { full_name: null, email: 'carlos@lab.com' },
      },
      {
        id: 'ext-3',
        title: 'Guía Bioseguridad Externa',
        provider: 'OPS',
        process_area: 'guardia',
        file_path: 'external/ops-guia.pdf',
        file_name: 'ops-guia.pdf',
        status: 'ACTIVE',
        uploaded_by: 'usr-3',
        created_at: '2026-11-28T10:00:00Z',
        updated_at: '2026-11-28T10:00:00Z',
        uploader: null,
      },
    ];

    const orderSpy = vi.fn().mockResolvedValue({ data: rows, error: null });
    const selectSpy = vi.fn().mockReturnValue({ order: orderSpy });
    vi.spyOn(service.supabase, 'from').mockReturnValue({ select: selectSpy } as never);

    const result = await service.getExternalDocuments();

    expect(service.loading()).toBe(false);
    expect(service.error()).toBeNull();
    expect(orderSpy).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(result).toHaveLength(3);
    expect(result[0].uploader_name).toBe('Ana García');
    expect(result[1].uploader_name).toBe('carlos@lab.com');
    expect(result[2].uploader_name).toBe('Usuario del sistema');
    expect(service.documents()).toEqual(result);
  });

  it('should set translated error signal, reset loading, and throw when query fails', async () => {
    const orderSpy = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'permission denied for table external_documents' },
    });
    const selectSpy = vi.fn().mockReturnValue({ order: orderSpy });
    vi.spyOn(service.supabase, 'from').mockReturnValue({ select: selectSpy } as never);

    await expect(service.getExternalDocuments()).rejects.toThrow(
      'Error al cargar los documentos externos: No tienes permisos para realizar esta operación en la base de datos.',
    );

    expect(service.loading()).toBe(false);
    expect(service.error()).toContain('No tienes permisos para realizar esta operación');
  });

  it('should generate signed URL from sgc-files bucket and return null for invalid or failed paths', async () => {
    const createSignedUrlSpy = vi
      .fn()
      .mockResolvedValueOnce({
        data: { signedUrl: 'https://storage.supabase.co/signed/external/manual.pdf' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Object not found' },
      });

    vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
      createSignedUrl: createSignedUrlSpy,
    } as never);

    expect(await service.getPdfUrl('   ')).toBeNull();

    const url = await service.getPdfUrl(
      'https://proj.supabase.co/storage/v1/object/public/sgc-files/external/manual.pdf',
    );
    expect(createSignedUrlSpy).toHaveBeenCalledWith('external/manual.pdf', 300);
    expect(url).toBe('https://storage.supabase.co/signed/external/manual.pdf');

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failedUrl = await service.getPdfUrl('external/missing.pdf');
    expect(failedUrl).toBeNull();
  });

  it('should download PDF blob using file_name or sanitized title fallback', async () => {
    const pdfBlob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const downloadSpy = vi.fn().mockResolvedValue({ data: pdfBlob, error: null });
    vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
      download: downloadSpy,
    } as never);

    const docWithFileName: ExternalDocument = {
      id: 'ext-1',
      title: 'Manual Analizador',
      provider: 'Mindray',
      process_area: 'quimica_clinica',
      file_path: 'external/mindray-bs200.pdf',
      file_name: 'Mindray BS-200 Oficial.pdf',
      status: 'ACTIVE',
      uploaded_by: 'usr-1',
      created_at: '2026-11-30T10:00:00Z',
      updated_at: '2026-11-30T10:00:00Z',
      uploader_name: 'Ana García',
    };

    await service.downloadPdf(docWithFileName);
    expect(downloadSpy).toHaveBeenCalledWith('external/mindray-bs200.pdf');
    expect(mockSaveAs).toHaveBeenCalledWith(pdfBlob, 'Mindray BS-200 Oficial.pdf');

    const docWithoutFileName: ExternalDocument = {
      ...docWithFileName,
      id: 'ext-2',
      title: 'Guía Rápida Química Clínica',
      file_name: null,
    };

    await service.downloadPdf(docWithoutFileName);
    expect(mockSaveAs).toHaveBeenLastCalledWith(pdfBlob, 'guia_rapida_quimica_clinica.pdf');
  });

  it('should throw localized error when storage download fails', async () => {
    const downloadSpy = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'Object not found' },
    });
    vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
      download: downloadSpy,
    } as never);

    const doc: ExternalDocument = {
      id: 'ext-404',
      title: 'Manual Inexistente',
      provider: 'Roche',
      process_area: 'quimica_clinica',
      file_path: 'external/missing.pdf',
      file_name: 'missing.pdf',
      status: 'ACTIVE',
      uploaded_by: 'usr-1',
      created_at: '2026-11-30T10:00:00Z',
      updated_at: '2026-11-30T10:00:00Z',
      uploader_name: 'Ana García',
    };

    await expect(service.downloadPdf(doc)).rejects.toThrow(
      'Error al descargar el documento externo: El archivo PDF no se encontró en el almacenamiento.',
    );
  });

  describe('CRUD lifecycle operations', () => {
    it('should validate PDF file type, empty files, and 10 MB limit', () => {
      const nonPdf = new File(['hello'], 'notes.txt', { type: 'text/plain' });
      expect(() => service.validatePdfFile(nonPdf)).toThrow(
        'Solo se permiten archivos en formato PDF (.pdf).',
      );

      const emptyPdf = new File([], 'empty.pdf', { type: 'application/pdf' });
      expect(() => service.validatePdfFile(emptyPdf)).toThrow(
        'El archivo PDF seleccionado está vacío.',
      );

      const oversizedPdf = new File(['x'], 'big.pdf', { type: 'application/pdf' });
      Object.defineProperty(oversizedPdf, 'size', {
        value: ExternalDocumentService.MAX_FILE_SIZE_BYTES + 1,
      });
      expect(() => service.validatePdfFile(oversizedPdf)).toThrow(
        'El archivo PDF supera el límite máximo permitido de 10 MB.',
      );
    });

    it('should create external document, upload PDF under external/, and insert ACTIVE row', async () => {
      const file = new File(['%PDF-1.4'], 'Manual Óptico BS200.pdf', {
        type: 'application/pdf',
      });
      vi.spyOn(Date, 'now').mockReturnValue(1732999999000);
      vi.spyOn(service.supabase.auth, 'getUser').mockResolvedValueOnce({
        data: { user: { id: 'admin-usr-1' } },
        error: null,
      } as never);

      const uploadSpy = vi.fn().mockResolvedValue({ data: { path: 'external/x.pdf' }, error: null });
      const removeSpy = vi.fn().mockResolvedValue({ data: [], error: null });
      vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
        upload: uploadSpy,
        remove: removeSpy,
      } as never);

      const insertSpy = vi.fn().mockResolvedValue({ error: null });
      vi.spyOn(service.supabase, 'from').mockReturnValue({ insert: insertSpy } as never);

      await service.createExternalDocument(
        {
          title: '  Manual Analizador  ',
          provider: '  Mindray  ',
          process_area: 'quimica_clinica',
        },
        file,
      );

      expect(uploadSpy).toHaveBeenCalledWith(
        'external/1732999999000_manual_optico_bs200.pdf',
        file,
        { contentType: 'application/pdf', upsert: false },
      );
      expect(insertSpy).toHaveBeenCalledWith({
        title: 'Manual Analizador',
        provider: 'Mindray',
        process_area: 'quimica_clinica',
        file_path: 'external/1732999999000_manual_optico_bs200.pdf',
        file_name: 'Manual Óptico BS200.pdf',
        status: 'ACTIVE',
        uploaded_by: 'admin-usr-1',
      });
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it('should clean up uploaded storage object if DB insert fails during createExternalDocument', async () => {
      const file = new File(['%PDF-1.4'], 'manual.pdf', { type: 'application/pdf' });
      vi.spyOn(Date, 'now').mockReturnValue(1732999999111);
      vi.spyOn(service.supabase.auth, 'getUser').mockResolvedValueOnce({
        data: { user: { id: 'admin-usr-1' } },
        error: null,
      } as never);

      const uploadSpy = vi.fn().mockResolvedValue({ data: { path: 'external/ok.pdf' }, error: null });
      const removeSpy = vi.fn().mockResolvedValue({ data: [], error: null });
      vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
        upload: uploadSpy,
        remove: removeSpy,
      } as never);

      const insertSpy = vi.fn().mockResolvedValue({
        error: { message: 'new row violates row-level security policy' },
      });
      vi.spyOn(service.supabase, 'from').mockReturnValue({ insert: insertSpy } as never);

      await expect(
        service.createExternalDocument(
          { title: 'Manual', provider: 'Roche', process_area: 'quimica_clinica' },
          file,
        ),
      ).rejects.toThrow(
        'Error al registrar el documento externo: No tienes permisos para realizar esta operación en la base de datos.',
      );

      expect(removeSpy).toHaveBeenCalledWith(['external/1732999999111_manual.pdf']);
    });

    it('should update metadata only without touching storage when no replacement file is provided', async () => {
      const eqSpy = vi.fn().mockResolvedValue({ error: null });
      const updateSpy = vi.fn().mockReturnValue({ eq: eqSpy });
      const storageFromSpy = vi.spyOn(service.supabase.storage, 'from');
      vi.spyOn(service.supabase, 'from').mockReturnValue({ update: updateSpy } as never);

      await service.updateExternalDocument('ext-1', {
        title: 'Título Actualizado',
        provider: 'Mindray Argentina',
        process_area: 'hematologia',
      });

      expect(storageFromSpy).not.toHaveBeenCalled();
      expect(updateSpy).toHaveBeenCalledWith({
        title: 'Título Actualizado',
        provider: 'Mindray Argentina',
        process_area: 'hematologia',
      });
      expect(eqSpy).toHaveBeenCalledWith('id', 'ext-1');
    });

    it('should upload new PDF, update DB row, and remove previous file when replacing PDF', async () => {
      const newFile = new File(['%PDF-1.5'], 'Manual v2.pdf', { type: 'application/pdf' });
      vi.spyOn(Date, 'now').mockReturnValue(1733000000000);

      const uploadSpy = vi.fn().mockResolvedValue({ data: { path: 'external/new.pdf' }, error: null });
      const removeSpy = vi.fn().mockResolvedValue({ data: [], error: null });
      vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
        upload: uploadSpy,
        remove: removeSpy,
      } as never);

      const eqSpy = vi.fn().mockResolvedValue({ error: null });
      const updateSpy = vi.fn().mockReturnValue({ eq: eqSpy });
      vi.spyOn(service.supabase, 'from').mockReturnValue({ update: updateSpy } as never);

      await service.updateExternalDocument(
        'ext-1',
        { title: 'Manual v2', provider: 'Mindray', process_area: 'quimica_clinica' },
        newFile,
        'external/old.pdf',
      );

      expect(uploadSpy).toHaveBeenCalledWith(
        'external/1733000000000_manual_v2.pdf',
        newFile,
        { contentType: 'application/pdf', upsert: false },
      );
      expect(updateSpy).toHaveBeenCalledWith({
        title: 'Manual v2',
        provider: 'Mindray',
        process_area: 'quimica_clinica',
        file_path: 'external/1733000000000_manual_v2.pdf',
        file_name: 'Manual v2.pdf',
      });
      expect(removeSpy).toHaveBeenCalledWith(['external/old.pdf']);
    });

    it('should roll back newly uploaded PDF if DB update fails during replacement', async () => {
      const newFile = new File(['%PDF-1.5'], 'Manual v2.pdf', { type: 'application/pdf' });
      vi.spyOn(Date, 'now').mockReturnValue(1733000000222);

      const uploadSpy = vi.fn().mockResolvedValue({ data: { path: 'external/new.pdf' }, error: null });
      const removeSpy = vi.fn().mockResolvedValue({ data: [], error: null });
      vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
        upload: uploadSpy,
        remove: removeSpy,
      } as never);

      const eqSpy = vi.fn().mockResolvedValue({ error: { message: 'Update failed' } });
      const updateSpy = vi.fn().mockReturnValue({ eq: eqSpy });
      vi.spyOn(service.supabase, 'from').mockReturnValue({ update: updateSpy } as never);

      await expect(
        service.updateExternalDocument(
          'ext-1',
          { title: 'Manual v2', provider: 'Mindray', process_area: 'quimica_clinica' },
          newFile,
          'external/old.pdf',
        ),
      ).rejects.toThrow('Error al actualizar el documento externo: Update failed');

      expect(removeSpy).toHaveBeenCalledWith(['external/1733000000222_manual_v2.pdf']);
    });

    it('should discontinue external document and delete row with storage cleanup', async () => {
      const eqUpdateSpy = vi.fn().mockResolvedValue({ error: null });
      const updateSpy = vi.fn().mockReturnValue({ eq: eqUpdateSpy });
      const eqDeleteSpy = vi.fn().mockResolvedValue({ error: null });
      const deleteSpy = vi.fn().mockReturnValue({ eq: eqDeleteSpy });
      vi.spyOn(service.supabase, 'from').mockImplementation(
        () => ({ update: updateSpy, delete: deleteSpy }) as never,
      );

      const removeSpy = vi.fn().mockResolvedValue({ data: [], error: null });
      vi.spyOn(service.supabase.storage, 'from').mockReturnValue({
        remove: removeSpy,
      } as never);

      await service.discontinueExternalDocument('ext-1');
      expect(updateSpy).toHaveBeenCalledWith({ status: 'DISCONTINUED' });
      expect(eqUpdateSpy).toHaveBeenCalledWith('id', 'ext-1');

      const targetDoc: ExternalDocument = {
        id: 'ext-1',
        title: 'Manual',
        provider: 'Mindray',
        process_area: 'quimica_clinica',
        file_path: 'external/manual.pdf',
        file_name: 'manual.pdf',
        status: 'ACTIVE',
        uploaded_by: 'usr-1',
        created_at: '',
        updated_at: '',
        uploader_name: 'Ana',
      };

      await service.deleteExternalDocument(targetDoc);
      expect(eqDeleteSpy).toHaveBeenCalledWith('id', 'ext-1');
      expect(removeSpy).toHaveBeenCalledWith(['external/manual.pdf']);
    });
  });
});
