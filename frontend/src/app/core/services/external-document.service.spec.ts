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
});
