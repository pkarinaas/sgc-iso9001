import { Component, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ConfirmationService, MessageService, type Confirmation } from 'primeng/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalDocumentListComponent } from './external-document-list.component';
import { ExternalDocumentService } from '../../../core/services/external-document.service';
import { ProcessService } from '../../../core/services/process.service';
import { AuthService } from '../../../core/services/auth.service';
import type { ExternalDocument } from '../../../core/models/external-document.model';
import type { Process } from '../../../core/models/process.model';

@Component({ selector: 'app-dummy-hub', standalone: true, template: '<p>Hub Dummy</p>' })
class DummyHubComponent {}

describe('ExternalDocumentListComponent', () => {
  let fixture: ComponentFixture<ExternalDocumentListComponent>;
  let component: ExternalDocumentListComponent;
  let location: Location;
  let mockMessageService: MessageService;
  let mockConfirmationService: ConfirmationService;

  const mockProcesses: Process[] = [
    {
      id: 'proc-1',
      code: 'quimica_clinica',
      name: 'Química Clínica',
      description: null,
      is_active: true,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'proc-2',
      code: 'hematologia',
      name: 'Hematología',
      description: null,
      is_active: true,
      created_at: '',
      updated_at: '',
    },
  ];

  const mockExternalDocs: ExternalDocument[] = [
    {
      id: 'ext-1',
      title: 'Manual Analizador BS-200',
      provider: 'Mindray',
      process_area: 'quimica_clinica',
      file_path: 'external/mindray-bs200.pdf',
      file_name: 'mindray-bs200.pdf',
      status: 'ACTIVE',
      uploaded_by: 'usr-1',
      created_at: '2026-11-15T14:30:00Z',
      updated_at: '2026-11-15T14:30:00Z',
      uploader_name: 'Ana García',
    },
    {
      id: 'ext-2',
      title: 'Inserto Reactivo Hemoglobina',
      provider: 'Wiener Lab',
      process_area: 'hematologia',
      file_path: 'external/wiener-hb.pdf',
      file_name: 'wiener-hb.pdf',
      status: 'ACTIVE',
      uploaded_by: 'usr-2',
      created_at: '2026-11-10T09:15:00Z',
      updated_at: '2026-11-10T09:15:00Z',
      uploader_name: 'Carlos Pérez',
    },
    {
      id: 'ext-3',
      title: 'Manual Equipo Obsoleto Antiguo',
      provider: 'Abbott',
      process_area: 'quimica_clinica',
      file_path: 'external/abbott-old.pdf',
      file_name: 'abbott-old.pdf',
      status: 'DISCONTINUED',
      uploaded_by: 'usr-1',
      created_at: '2026-10-01T08:00:00Z',
      updated_at: '2026-11-01T08:00:00Z',
      uploader_name: 'Ana García',
    },
  ];

  const mockExternalDocumentService = {
    documents: signal<ExternalDocument[]>(mockExternalDocs),
    loading: signal<boolean>(false),
    error: signal<string | null>(null),
    getExternalDocuments: vi.fn().mockResolvedValue(mockExternalDocs),
    getPdfUrl: vi.fn().mockResolvedValue('https://storage.supabase.co/signed/external/manual.pdf'),
    downloadPdf: vi.fn().mockResolvedValue(undefined),
    createExternalDocument: vi.fn().mockResolvedValue(undefined),
    updateExternalDocument: vi.fn().mockResolvedValue(undefined),
    discontinueExternalDocument: vi.fn().mockResolvedValue(undefined),
    deleteExternalDocument: vi.fn().mockResolvedValue(undefined),
  };

  const mockProcessService = {
    processes: signal<Process[]>(mockProcesses),
    loading: signal<boolean>(false),
    getProcesses: vi.fn().mockResolvedValue(mockProcesses),
    getProcessLabel: vi.fn((code: string | null | undefined, fallback = 'Sin proceso') => {
      if (!code) return fallback;
      const found = mockProcesses.find((p) => p.code === code);
      return found ? found.name : code;
    }),
    getSelectableProcesses: vi.fn(() => mockProcesses),
  };

  const mockUserRoles = signal<string[]>(['READER']);
  const mockAuthService = {
    userRoles: mockUserRoles,
    getUserRoles: vi.fn(async () => mockUserRoles()),
    getUserRole: vi.fn(async () => mockUserRoles()[0] ?? null),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockUserRoles.set(['READER']);
    mockExternalDocumentService.documents.set([...mockExternalDocs]);
    mockExternalDocumentService.error.set(null);
    mockExternalDocumentService.loading.set(false);
    mockExternalDocumentService.getExternalDocuments.mockResolvedValue(mockExternalDocs);
    mockExternalDocumentService.getPdfUrl.mockResolvedValue(
      'https://storage.supabase.co/signed/external/manual.pdf',
    );
    mockExternalDocumentService.downloadPdf.mockResolvedValue(undefined);
    mockExternalDocumentService.createExternalDocument.mockResolvedValue(undefined);
    mockExternalDocumentService.updateExternalDocument.mockResolvedValue(undefined);
    mockExternalDocumentService.discontinueExternalDocument.mockResolvedValue(undefined);
    mockExternalDocumentService.deleteExternalDocument.mockResolvedValue(undefined);

    mockMessageService = new MessageService();
    vi.spyOn(mockMessageService, 'add');
    mockConfirmationService = new ConfirmationService();

    await TestBed.configureTestingModule({
      imports: [ExternalDocumentListComponent],
      providers: [
        provideRouter([
          { path: 'documents', component: DummyHubComponent },
          { path: 'documents/external', component: ExternalDocumentListComponent },
        ]),
        provideNoopAnimations(),
        { provide: ExternalDocumentService, useValue: mockExternalDocumentService },
        { provide: ProcessService, useValue: mockProcessService },
        { provide: AuthService, useValue: mockAuthService },
        { provide: MessageService, useValue: mockMessageService },
        { provide: ConfirmationService, useValue: mockConfirmationService },
      ],
    })
      .overrideComponent(ExternalDocumentListComponent, {
        set: {
          providers: [
            { provide: MessageService, useValue: mockMessageService },
            { provide: ConfirmationService, useValue: mockConfirmationService },
          ],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ExternalDocumentListComponent);
    component = fixture.componentInstance;
    location = TestBed.inject(Location);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('should create, load external documents and processes, and display back-link and table columns', () => {
    expect(component).toBeTruthy();
    expect(mockExternalDocumentService.getExternalDocuments).toHaveBeenCalledOnce();
    expect(mockProcessService.getProcesses).toHaveBeenCalledWith(true);

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.external-doc-header__title')?.textContent?.trim()).toBe(
      'Documentos Externos',
    );

    const backLink = compiled.querySelector('#link-back-to-repository') as HTMLAnchorElement | null;
    expect(backLink).toBeTruthy();
    expect(backLink?.classList.contains('sgc-back-link')).toBe(true);

    // READER defaults to ACTIVE documents only (2 rows) and does not see the status filter dropdown
    expect(component.canFilterByStatus()).toBe(false);
    expect(compiled.querySelector('#select-external-doc-status')).toBeNull();
    expect(component.filteredDocuments().map((doc) => doc.id)).toEqual(['ext-1', 'ext-2']);

    const tableText = compiled.querySelector('p-table')?.textContent ?? '';
    expect(tableText).toContain('Manual Analizador BS-200');
    expect(tableText).toContain('Mindray');
    expect(tableText).toContain('Química Clínica');
    expect(tableText).toContain('Vigente');
    expect(tableText).toContain('Ana García');
    expect(tableText).not.toContain('Manual Equipo Obsoleto Antiguo');
  });

  it('should navigate back to /documents when clicking Volver al Repositorio', async () => {
    const backLink = fixture.nativeElement.querySelector(
      '#link-back-to-repository',
    ) as HTMLAnchorElement;
    backLink.click();
    await fixture.whenStable();

    expect(location.path()).toBe('/documents');
  });

  it('should filter documents by title/provider search, provider select, and process select', () => {
    // Sorted providers for visible ACTIVE docs
    expect(component.providerOptions().map((opt) => opt.value)).toEqual([
      null,
      'Mindray',
      'Wiener Lab',
    ]);
    expect(component.processFilterOptions().map((opt) => opt.code)).toEqual([
      null,
      'quimica_clinica',
      'hematologia',
    ]);

    // Search by provider
    component.searchQuery.set('wiener');
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-2']);

    // Search by title
    component.searchQuery.set('bs-200');
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-1']);

    // Clear search and filter by provider dropdown
    component.searchQuery.set('');
    component.onProviderChange('Wiener Lab');
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-2']);

    // Clear provider and filter by process dropdown
    component.onProviderChange(null);
    component.onProcessChange('quimica_clinica');
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-1']);
  });

  it('should render empty state message when no documents match filters', () => {
    component.searchQuery.set('documento-inexistente');
    fixture.detectChanges();

    expect(component.filteredDocuments()).toEqual([]);
    const emptyEl = fixture.nativeElement.querySelector('.external-doc-empty') as HTMLElement | null;
    expect(emptyEl).toBeTruthy();
    expect(emptyEl?.textContent).toContain('No se encontraron documentos externos');
  });

  it('should allow ADMIN/APPROVER to filter by DISCONTINUED or all statuses while defaulting to ACTIVE', () => {
    component.currentUserRoles = ['APPROVER'];
    fixture.detectChanges();

    expect(component.canFilterByStatus()).toBe(true);
    expect(fixture.nativeElement.querySelector('#select-external-doc-status')).toBeTruthy();
    expect(component.selectedStatus()).toBe('ACTIVE');
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-1', 'ext-2']);

    component.onStatusChange('DISCONTINUED');
    fixture.detectChanges();
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-3']);

    component.onStatusChange(null);
    fixture.detectChanges();
    expect(component.filteredDocuments().map((d) => d.id)).toEqual(['ext-1', 'ext-2', 'ext-3']);
  });

  it('should open PDF viewer modal with signed URL, metadata, download button, and no acknowledgement controls', async () => {
    const doc = mockExternalDocs[0];
    await component.openPdfViewer(doc);
    fixture.detectChanges();

    expect(mockExternalDocumentService.getPdfUrl).toHaveBeenCalledWith(doc.file_path);
    expect(component.isPdfViewerVisible()).toBe(true);
    expect(component.selectedDocument()).toEqual(doc);
    expect(component.viewerPdfUrl()).toBe('https://storage.supabase.co/signed/external/manual.pdf');

    const viewerMeta = document.querySelector('.external-viewer-metadata') as HTMLElement | null;
    expect(viewerMeta).toBeTruthy();
    expect(viewerMeta?.textContent).toContain('Manual Analizador BS-200');
    expect(viewerMeta?.textContent).toContain('Mindray');
    expect(viewerMeta?.textContent).toContain('Química Clínica');
    expect(viewerMeta?.textContent).toContain('Ana García');
    expect(document.querySelector('#btn-viewer-download-external-doc')).toBeTruthy();
    expect(document.querySelector('#ack-check')).toBeNull();

    component.closePdfViewer();
    expect(component.isPdfViewerVisible()).toBe(false);
    expect(component.viewerPdfUrl()).toBeNull();
  });

  it('should show error toast if getPdfUrl fails or downloadPdf throws', async () => {
    const doc = mockExternalDocs[0];

    mockExternalDocumentService.getPdfUrl.mockResolvedValueOnce(null);
    await component.openPdfViewer(doc);
    expect(component.isPdfViewerVisible()).toBe(false);
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Error',
      }),
    );

    await component.downloadDocument(doc);
    expect(mockExternalDocumentService.downloadPdf).toHaveBeenCalledWith(doc);

    mockExternalDocumentService.downloadPdf.mockRejectedValueOnce(new Error('Storage error'));
    await component.downloadDocument(doc);
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Error de descarga',
        detail: 'Storage error',
      }),
    );
  });

  describe('Management CRUD & Role Visibility', () => {
    it('should show upload and management actions only for ADMIN and APPROVER roles', () => {
      const restrictedRoles = ['READER', 'EDITOR', 'REVIEWER'] as const;
      for (const role of restrictedRoles) {
        component.currentUserRoles = [role];
        fixture.detectChanges();

        expect(component.canManageExternalDocs()).toBe(false);
        expect(fixture.nativeElement.querySelector('#btn-open-upload-external-doc')).toBeNull();
        expect(fixture.nativeElement.querySelector('#btn-edit-external-ext-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('#btn-discontinue-external-ext-1')).toBeNull();
        expect(fixture.nativeElement.querySelector('#btn-delete-external-ext-1')).toBeNull();
      }

      for (const allowedRole of ['ADMIN', 'APPROVER'] as const) {
        component.currentUserRoles = [allowedRole];
        fixture.detectChanges();

        expect(component.canManageExternalDocs()).toBe(true);
        expect(
          fixture.nativeElement.querySelector('#btn-open-upload-external-doc'),
        ).toBeTruthy();
        expect(fixture.nativeElement.querySelector('#btn-edit-external-ext-1')).toBeTruthy();
        expect(
          fixture.nativeElement.querySelector('#btn-discontinue-external-ext-1'),
        ).toBeTruthy();
        expect(fixture.nativeElement.querySelector('#btn-delete-external-ext-1')).toBeTruthy();
      }
    });

    it('should validate required fields and PDF rules in create modal and submit valid document', async () => {
      component.currentUserRoles = ['ADMIN'];
      fixture.detectChanges();

      component.openCreateModal();
      expect(component.isFormModalVisible()).toBe(true);
      expect(component.isEditMode()).toBe(false);

      // Submit invalid empty form
      await component.submitForm();
      expect(mockExternalDocumentService.createExternalDocument).not.toHaveBeenCalled();
      expect(component.fileError()).toBe('Debe adjuntar el archivo PDF del documento externo.');

      // Reject non-PDF file via drop
      const invalidFile = new File(['hello'], 'invalid.txt', { type: 'text/plain' });
      component.onFileSelected({ target: { files: [invalidFile], value: 'fake' } } as unknown as Event);
      expect(component.selectedFile()).toBeNull();
      expect(component.fileError()).toBe('Solo se permiten archivos en formato PDF (.pdf).');

      // Select valid PDF and populate form
      const validFile = new File(['%PDF-1.4'], 'manual-bs200.pdf', { type: 'application/pdf' });
      component.onFileSelected({ target: { files: [validFile], value: 'fake' } } as unknown as Event);
      expect(component.selectedFile()).toBe(validFile);
      expect(component.fileError()).toBeNull();

      component.documentForm.setValue({
        title: 'Manual Analizador BS-200',
        provider: 'Mindray',
        process_area: 'quimica_clinica',
      });

      await component.submitForm();

      expect(mockExternalDocumentService.createExternalDocument).toHaveBeenCalledWith(
        {
          title: 'Manual Analizador BS-200',
          provider: 'Mindray',
          process_area: 'quimica_clinica',
        },
        validFile,
      );
      expect(component.isFormModalVisible()).toBe(false);
      expect(mockExternalDocumentService.getExternalDocuments).toHaveBeenCalledTimes(2);
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Documento cargado',
        }),
      );
    });

    it('should prefill edit modal, allow metadata-only save without new PDF, and support PDF replacement', async () => {
      component.currentUserRoles = ['APPROVER'];
      const targetDoc = mockExternalDocs[0];

      component.openEditModal(targetDoc);
      expect(component.isFormModalVisible()).toBe(true);
      expect(component.isEditMode()).toBe(true);
      expect(component.documentForm.getRawValue()).toEqual({
        title: targetDoc.title,
        provider: targetDoc.provider,
        process_area: targetDoc.process_area,
      });

      // Metadata-only edit
      component.documentForm.patchValue({ title: 'Manual BS-200 Revisado' });
      await component.submitForm();

      expect(mockExternalDocumentService.updateExternalDocument).toHaveBeenCalledWith(
        targetDoc.id,
        {
          title: 'Manual BS-200 Revisado',
          provider: targetDoc.provider,
          process_area: targetDoc.process_area,
        },
        null,
        targetDoc.file_path,
      );
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Documento actualizado',
        }),
      );

      // Reopen and replace PDF
      component.openEditModal(targetDoc);
      const replacementPdf = new File(['%PDF-1.6'], 'manual-nuevo.pdf', {
        type: 'application/pdf',
      });
      component.onFileSelected({
        target: { files: [replacementPdf], value: 'fake' },
      } as unknown as Event);

      await component.submitForm();
      expect(mockExternalDocumentService.updateExternalDocument).toHaveBeenLastCalledWith(
        targetDoc.id,
        {
          title: targetDoc.title,
          provider: targetDoc.provider,
          process_area: targetDoc.process_area,
        },
        replacementPdf,
        targetDoc.file_path,
      );
    });

    it('should confirm before discontinuing an ACTIVE external document and show toast on success or failure', async () => {
      component.currentUserRoles = ['ADMIN'];
      const targetDoc = mockExternalDocs[0];
      const confirmSpy = vi
        .spyOn(mockConfirmationService, 'confirm')
        .mockImplementation(() => mockConfirmationService);

      component.confirmDiscontinue(targetDoc);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      const config = confirmSpy.mock.calls[0][0] as Confirmation;
      expect(config.message).toContain(
        `¿Desea dar de baja el documento "${targetDoc.title}"? Pasará a estado Dado de baja y dejará de figurar como vigente.`,
      );
      expect(mockExternalDocumentService.discontinueExternalDocument).not.toHaveBeenCalled();

      config.accept?.();
      await vi.waitFor(() => {
        expect(mockExternalDocumentService.discontinueExternalDocument).toHaveBeenCalledWith(
          targetDoc.id,
        );
      });
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Documento dado de baja',
        }),
      );
      await vi.waitFor(() => {
        expect(component.actionInProgressDocId()).toBeNull();
      });

      // Error branch
      mockExternalDocumentService.discontinueExternalDocument.mockRejectedValueOnce(
        new Error('RLS error'),
      );
      component.confirmDiscontinue(targetDoc);
      const retryConfig = confirmSpy.mock.calls[1][0] as Confirmation;
      retryConfig.accept?.();
      await vi.waitFor(() => {
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error al dar de baja',
            detail: 'RLS error',
          }),
        );
      });
    });

    it('should confirm before permanently deleting an external document and clean up list', async () => {
      component.currentUserRoles = ['APPROVER'];
      const targetDoc = mockExternalDocs[2];
      const confirmSpy = vi
        .spyOn(mockConfirmationService, 'confirm')
        .mockImplementation((opts: Confirmation) => {
          opts.accept?.();
          return mockConfirmationService;
        });

      component.confirmDelete(targetDoc);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy.mock.calls[0][0].message).toContain('eliminar permanentemente');

      await vi.waitFor(() => {
        expect(mockExternalDocumentService.deleteExternalDocument).toHaveBeenCalledWith(targetDoc);
      });
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Documento eliminado',
        }),
      );
    });
  });
});
