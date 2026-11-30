import { Component, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MessageService } from 'primeng/api';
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

    mockMessageService = new MessageService();
    vi.spyOn(mockMessageService, 'add');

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
      ],
    })
      .overrideComponent(ExternalDocumentListComponent, {
        set: {
          providers: [{ provide: MessageService, useValue: mockMessageService }],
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
});
