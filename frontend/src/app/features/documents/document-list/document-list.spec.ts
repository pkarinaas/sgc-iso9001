import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FilterService, MessageService, ConfirmationService, type Confirmation } from 'primeng/api';
import { Menu } from 'primeng/menu';
import type { Table } from 'primeng/table';
import type { Select } from 'primeng/select';

const mockSavePdf = vi.fn();
const mockPdfText = vi.fn();
vi.mock('jspdf', () => {
  return {
    default: class MockJsPDF {
      setFontSize = vi.fn();
      setTextColor = vi.fn();
      text = mockPdfText;
      save = mockSavePdf;
    },
  };
});

const mockAutoTable = vi.fn();
vi.mock('jspdf-autotable', () => ({
  default: (...args: unknown[]) => mockAutoTable(...args),
}));

const mockSaveAs = vi.fn();
vi.mock('file-saver', () => ({
  saveAs: (...args: unknown[]) => mockSaveAs(...args),
}));

import * as XLSX from 'xlsx';
import { DocumentListComponent } from './document-list';
import { AuthService } from '../../../core/services/auth.service';
import { AuditReportService } from '../../../core/services/audit-report.service';
import { DocumentService } from '../../../core/services/document.service';
import { ProcessService } from '../../../core/services/process.service';
import type { Document, DriveSyncSnapshot } from '../../../core/models/document.model';

describe('DocumentListComponent', () => {
  let component: DocumentListComponent;
  let fixture: ComponentFixture<DocumentListComponent>;

  const mockDocuments: Document[] = [
    {
      id: 'doc-1',
      code: 'SGC-MAN-001',
      title: 'Manual de Calidad',
      version: 1,
      status: 'APPROVED',
      file_url: 'https://storage.supabase.com/docs/manual.pdf',
      creator_id: 'usr-1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  const mockAuthService = {
    getUserRoles: vi.fn().mockResolvedValue(['ADMIN']),
    getUserRole: vi.fn().mockResolvedValue('ADMIN'),
    userRoles: signal<string[]>(['ADMIN']),
    userRole: signal<string | null>('ADMIN'),
    hasRole: vi.fn((role: string) => mockAuthService.userRoles().includes(role.toUpperCase())),
    hasAnyRole: vi.fn((roles: readonly string[]) =>
      roles.some((r) => mockAuthService.userRoles().includes(r.toUpperCase())),
    ),
  };

  const mockDocumentService = {
    documents: signal<Document[]>(mockDocuments),
    loading: signal<boolean>(false),
    error: signal<string | null>(null),
    loadDocuments: vi.fn().mockResolvedValue(undefined),
    createDocument: vi.fn().mockResolvedValue(null),
    updateDocument: vi.fn().mockResolvedValue(undefined),
    deleteDocument: vi.fn().mockResolvedValue(undefined),
    updateDocumentStatus: vi.fn().mockResolvedValue(undefined),
    approveGoogleDoc: vi.fn().mockResolvedValue({
      document_id: 1,
      status: 'APPROVED',
      file_url: 'https://storage.supabase.com/sgc-files/mock.pdf',
      drive_file_id: 'drive-pdf-default',
      docx_drive_file_id: null,
      pdf_drive_name: '[MOCK] Mock (v00).pdf',
      pdf_read_only_applied: true,
      read_only_applied: true,
      permissions_downgraded: 0,
      warnings: [],
    }),
    syncDocumentRelations: vi.fn().mockResolvedValue({ added: [], removed: [] }),
    wouldCreateCycle: vi.fn().mockReturnValue(false),
    retryDriveSync: vi.fn().mockResolvedValue(undefined),
    getDriveSyncStatus: vi.fn().mockResolvedValue(null),
    updateLocalDriveSyncState: vi.fn(),
    getNextVersionForCode: vi.fn().mockResolvedValue(1),
    getSignedDocumentUrl: vi
      .fn()
      .mockResolvedValue('https://storage.supabase.com/signed/manual.pdf'),
    downloadWatermarkedDocument: vi.fn().mockResolvedValue(undefined),
  };

  const mockProcesses = [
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
    {
      id: 'proc-3',
      code: 'legacy_inactivo',
      name: 'Proceso Histórico Inactivo',
      description: null,
      is_active: false,
      created_at: '',
      updated_at: '',
    },
  ];

  const mockProcessService = {
    processes: signal(mockProcesses),
    activeProcesses: signal(mockProcesses.filter((p) => p.is_active)),
    loading: signal<boolean>(false),
    getProcesses: vi.fn().mockResolvedValue(mockProcesses),
    getProcessLabel: vi.fn((code: string | null | undefined, fallback = 'N/A') => {
      if (!code) return fallback;
      const found = mockProcesses.find((p) => p.code === code);
      return found ? found.name : code;
    }),
    getSelectableProcesses: vi.fn((assigned: readonly string[] = []) => {
      const active = mockProcesses.filter((p) => p.is_active);
      const extras = assigned
        .filter((code) => !active.some((p) => p.code === code))
        .map(
          (code) =>
            mockProcesses.find((p) => p.code === code) ?? {
              id: code,
              code,
              name: code,
              description: null,
              is_active: false,
              created_at: '',
              updated_at: '',
            },
        );
      return [...active, ...extras];
    }),
  };

  const mockAuditReportService = {
    getDocumentHistory: vi.fn().mockResolvedValue([]),
  };

  let mockMessageService: MessageService;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDocumentService.documents.set([...mockDocuments]);
    mockAuditReportService.getDocumentHistory.mockResolvedValue([]);
    mockDocumentService.retryDriveSync.mockResolvedValue(undefined);
    mockDocumentService.getDriveSyncStatus.mockResolvedValue(null);
    mockDocumentService.updateLocalDriveSyncState.mockImplementation(
      (documentId: number | string, snapshot: DriveSyncSnapshot) => {
        const targetId = String(documentId);
        mockDocumentService.documents.update((docs) =>
          docs.map((doc) =>
            String(doc.id) === targetId
              ? {
                  ...doc,
                  drive_sync_status: snapshot.drive_sync_status,
                  drive_file_id: snapshot.drive_file_id,
                  drive_sync_error:
                    snapshot.drive_sync_status === 'SYNCED' ? null : snapshot.drive_sync_error,
                  drive_synced_at: snapshot.drive_synced_at,
                }
              : doc,
          ),
        );
      },
    );
    mockAuthService.getUserRole.mockResolvedValue('ADMIN');
    mockDocumentService.getSignedDocumentUrl.mockResolvedValue(
      'https://storage.supabase.com/signed/manual.pdf',
    );
    mockDocumentService.downloadWatermarkedDocument.mockResolvedValue(undefined);
    mockDocumentService.approveGoogleDoc.mockResolvedValue({
      document_id: 1,
      status: 'APPROVED',
      file_url: 'https://storage.supabase.com/sgc-files/mock.pdf',
      drive_file_id: 'drive-pdf-default',
      docx_drive_file_id: null,
      pdf_drive_name: '[MOCK] Mock (v00).pdf',
      pdf_read_only_applied: true,
      read_only_applied: true,
      permissions_downgraded: 0,
      warnings: [],
    });
    mockMessageService = new MessageService();
    vi.spyOn(mockMessageService, 'add');
    await TestBed.configureTestingModule({
      imports: [DocumentListComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        FilterService,
        ConfirmationService,
        { provide: AuthService, useValue: mockAuthService },
        { provide: AuditReportService, useValue: mockAuditReportService },
        { provide: DocumentService, useValue: mockDocumentService },
        { provide: ProcessService, useValue: mockProcessService },
        { provide: MessageService, useValue: mockMessageService },
      ],
    })
      .overrideComponent(DocumentListComponent, {
        set: {
          providers: [
            { provide: MessageService, useValue: mockMessageService },
            ConfirmationService,
          ],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(DocumentListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render the Volver al Repositorio back-link pointing to /documents', () => {
    const backLink = fixture.nativeElement.querySelector(
      '#link-back-to-repository',
    ) as HTMLAnchorElement | null;
    expect(backLink).toBeTruthy();
    expect(backLink?.getAttribute('routerLink')).toBe('/documents');
    expect(backLink?.classList.contains('sgc-back-link')).toBe(true);
    expect(backLink?.textContent).toContain('Volver al Repositorio');
  });

  it('should allow READER to view all APPROVED documents across processes and filter by process', () => {
    mockDocumentService.documents.set([
      {
        ...mockDocuments[0],
        id: 'doc-approved-qc',
        status: 'APPROVED',
        process_area: 'quimica_clinica',
      },
      {
        ...mockDocuments[1],
        id: 'doc-approved-hm',
        status: 'APPROVED',
        process_area: 'hematologia',
      },
    ]);
    component.currentUserRole = 'READER';
    component.selectedProcess = null;
    fixture.detectChanges();

    expect(component.displayedDocuments.map((doc) => doc.id)).toEqual([
      'doc-approved-qc',
      'doc-approved-hm',
    ]);
    expect(component.processFilterOptions().map((option) => option.code)).toEqual([
      null,
      'quimica_clinica',
      'hematologia',
    ]);

    component.selectedProcess = 'hematologia';
    fixture.detectChanges();

    expect(component.displayedDocuments.map((doc) => doc.id)).toEqual(['doc-approved-hm']);
  });

  // Component lifecycle

  it('should initialize dialog state and form controls correctly', () => {
    expect(component.isDialogVisible).toBe(false);
    expect(component.isSubmitting).toBe(false);

    expect(component.documentForm.get('title')?.value).toBe('');
    expect(component.documentForm.get('code')?.value).toBe('');
    expect(component.documentForm.get('file')?.value).toBeNull();
    expect(component.documentForm.invalid).toBe(true);
  });

  // Form validation

  it('should validate that title and file are required', () => {
    const titleCtrl = component.documentForm.get('title');
    const fileCtrl = component.documentForm.get('file');

    expect(titleCtrl?.valid).toBe(false);
    expect(titleCtrl?.hasError('required')).toBe(true);

    expect(fileCtrl?.valid).toBe(false);
    expect(fileCtrl?.hasError('required')).toBe(true);
  });

  it('should mark the file control as valid when the selected file is under the 10 MB limit', () => {
    // 2 MB – well within the 10 MB (10_485_760 bytes) limit
    const twoMB = 2 * 1024 * 1024; // 2_097_152 bytes
    const smallFile = new File([new ArrayBuffer(twoMB)], 'small-doc.pdf', {
      type: 'application/pdf',
    });

    component.documentForm.get('file')?.setValue(smallFile);
    component.documentForm.get('file')?.updateValueAndValidity();

    expect(component.documentForm.get('file')?.valid).toBe(true);
    expect(component.documentForm.get('file')?.hasError('maxSize')).toBe(false);
  });

  it('should mark the file control as invalid with a maxSize error when the file exceeds 10 MB', () => {
    // 11 MB – exceeds the 10 MB (10_485_760 bytes) limit
    const elevenMB = 11 * 1024 * 1024;
    const largeFile = new File([new ArrayBuffer(elevenMB)], 'large-doc.pdf', {
      type: 'application/pdf',
    });

    component.documentForm.get('file')?.setValue(largeFile);
    component.documentForm.get('file')?.updateValueAndValidity();

    const fileCtrl = component.documentForm.get('file');
    expect(fileCtrl?.valid).toBe(false);
    expect(fileCtrl?.hasError('maxSize')).toBe(true);

    const error = fileCtrl?.getError('maxSize');
    expect(error?.actual).toBe(elevenMB);
    expect(error?.max).toBe(DocumentListComponent.MAX_FILE_SIZE_BYTES);
  });

  // Dialog state

  it('should open upload dialog and reset the form when openUploadDialog is called', () => {
    component.documentForm.patchValue({
      title: 'Procedimiento de Auditoría',
      code: 'SGC-PRC-002',
      file: new File(['content'], 'test.pdf', { type: 'application/pdf' }),
    });

    component.openUploadDialog();

    expect(component.isDialogVisible).toBe(true);
    expect(component.documentForm.get('title')?.value).toBe('');
    expect(component.documentForm.get('code')?.value).toBe('');
    expect(component.documentForm.get('process_area')?.value).toBe('');
    expect(component.documentForm.get('file')?.value).toBeNull();
  });

  it('should close upload dialog when closeUploadDialog is called', () => {
    component.isDialogVisible = true;
    component.closeUploadDialog();
    expect(component.isDialogVisible).toBe(false);
  });

  // File selection

  it('should assign selected file to documentForm when onFileSelect is triggered', () => {
    const fakeFile = new File(['fake content'], 'sgc-doc.pdf', { type: 'application/pdf' });
    const selectEvent = { files: [fakeFile] };

    component.onFileSelect(selectEvent);

    expect(component.documentForm.get('file')?.value).toBe(fakeFile);
    expect(component.documentForm.get('file')?.valid).toBe(true);
  });

  it('should mark form valid when all required fields (title, process_area, valid-size file) are provided', () => {
    const fakeFile = new File(['dummy'], 'norma.pdf', { type: 'application/pdf' });

    component.documentForm.patchValue({
      title: 'Política de Calidad',
      code: 'SGC-POL-001',
      process_area: 'control_calidad',
      file: fakeFile,
    });

    expect(component.documentForm.valid).toBe(true);
  });

  // Display helpers

  it('should correctly format version strings and numbers', () => {
    expect(component.formatVersion('00')).toBe('v00');
    expect(component.formatVersion('01')).toBe('v01');
    expect(component.formatVersion('v02')).toBe('v02');
    expect(component.formatVersion(0)).toBe('v00');
    expect(component.formatVersion(1)).toBe('v01');
    expect(component.formatVersion(1.5)).toBe('v1.5');
  });

  // Filter state & methods

  it('should initialize selectedStatus to null and statusOptions with "Todos los estados"', () => {
    expect(component.selectedStatus).toBeNull();
    expect(component.statusOptions[0]).toEqual({ label: 'Todos los estados', value: null });
    expect(
      component.statusOptions.some((opt) => opt.value === 'REVIEWED' && opt.label === 'Revisado'),
    ).toBe(true);
    expect(component.getStatusLabel('REVIEWED')).toBe('Revisado');
  });

  it('should update selectedStatus and filter documents table on status change', () => {
    const filterSpy = vi.fn();
    const mockTable = { filter: filterSpy } as unknown as Table;

    component.onStatusChange({ value: 'APPROVED' }, mockTable);

    expect(component.selectedStatus).toBe('APPROVED');
    expect(filterSpy).toHaveBeenCalledWith('APPROVED', 'status', 'equals');

    component.onStatusChange({ value: null }, mockTable);
    expect(component.selectedStatus).toBeNull();
    expect(filterSpy).toHaveBeenCalledWith(null, 'status', 'equals');
  });

  it('should call hide on the select component when onStatusChange is triggered', () => {
    const filterSpy = vi.fn();
    const mockTable = { filter: filterSpy } as unknown as Table;
    const mockSelect = { hide: vi.fn() } as unknown as Select;

    component.onStatusChange({ value: 'REVIEWED' }, mockTable, mockSelect);

    expect(mockSelect.hide).toHaveBeenCalled();
  });

  it('should render process filter select and load dynamic options from ProcessService including historical document processes', () => {
    mockDocumentService.documents.set([
      { ...mockDocuments[0], id: 'doc-q', process_area: 'quimica_clinica' },
      { ...mockDocuments[0], id: 'doc-legacy', process_area: 'legacy_inactivo' },
    ]);
    fixture.detectChanges();

    const processSelectEl = fixture.nativeElement.querySelector(
      '.doc-list-filters #select-doc-process-filter',
    ) as HTMLElement | null;
    expect(processSelectEl).not.toBeNull();
    expect(component.selectedProcess).toBeNull();

    expect(component.processFilterOptions()).toEqual([
      { name: 'Todos los procesos', code: null },
      { name: 'Química Clínica', code: 'quimica_clinica' },
      { name: 'Hematología', code: 'hematologia' },
      { name: 'Proceso Histórico Inactivo', code: 'legacy_inactivo' },
    ]);
  });

  it('should update selectedProcess, filter table and displayedDocuments reactively, and reset on clear', () => {
    mockDocumentService.documents.set([
      {
        ...mockDocuments[0],
        id: 'doc-q',
        code: 'SGC-QC-001',
        title: 'Protocolo Química',
        process_area: 'quimica_clinica',
      },
      {
        ...mockDocuments[0],
        id: 'doc-h',
        code: 'SGC-HM-001',
        title: 'Protocolo Hematología',
        process_area: 'hematologia',
      },
    ]);
    fixture.detectChanges();

    const filterSpy = vi.fn();
    const mockTable = { filter: filterSpy } as unknown as Table;
    const mockSelect = { hide: vi.fn() } as unknown as Select;

    component.onProcessChange({ value: 'quimica_clinica' }, mockTable, mockSelect);
    fixture.detectChanges();

    expect(component.selectedProcess).toBe('quimica_clinica');
    expect(filterSpy).toHaveBeenCalledWith('quimica_clinica', 'process_area', 'processEquals');
    expect(mockSelect.hide).toHaveBeenCalled();
    expect(component.displayedDocuments.map((doc) => doc.id)).toEqual(['doc-q']);

    const renderedText =
      (fixture.nativeElement.querySelector('tbody') as HTMLElement | null)?.textContent ?? '';
    expect(renderedText).toContain('Protocolo Química');
    expect(renderedText).not.toContain('Protocolo Hematología');

    component.onProcessChange({ value: null }, mockTable, mockSelect);
    fixture.detectChanges();

    expect(component.selectedProcess).toBeNull();
    expect(filterSpy).toHaveBeenCalledWith(null, 'process_area', 'processEquals');
    expect(component.displayedDocuments.map((doc) => doc.id)).toEqual(['doc-q', 'doc-h']);
  });

  // Deletion logic and permissions

  it('should allow deletion only for DRAFT and REVIEWED documents', () => {
    const draftDoc = { ...mockDocuments[0], status: 'DRAFT' as const };
    const reviewedDoc = { ...mockDocuments[0], status: 'REVIEWED' as const };
    const approvedDoc = { ...mockDocuments[0], status: 'APPROVED' as const };
    const obsoleteDoc = { ...mockDocuments[0], status: 'OBSOLETE' as const };

    expect(component.canDelete(draftDoc)).toBe(true);
    expect(component.canDelete(reviewedDoc)).toBe(true);
    expect(component.canDelete(approvedDoc)).toBe(false);
    expect(component.canDelete(obsoleteDoc)).toBe(false);
  });

  it('should trigger confirmation dialog with correct configuration on confirmDelete', () => {
    const confirmationService = fixture.debugElement.injector.get(ConfirmationService);
    const confirmSpy = vi.spyOn(confirmationService, 'confirm');

    const draftDoc = { ...mockDocuments[0], status: 'DRAFT' as const };
    component.confirmDelete(draftDoc);

    expect(confirmSpy).toHaveBeenCalledOnce();
    const config = confirmSpy.mock.calls[0][0];
    expect(config.header).toBe('Confirmar Eliminación');
    expect(config.message).toBe('¿Estás seguro de que deseas eliminar este documento?');
    expect(config.accept).toBeDefined();
    expect(config.acceptButtonStyleClass).toBe('btn-confirm-accept');
    expect(config.rejectButtonStyleClass).toBe('btn-confirm-cancel');
    expect(config.acceptButtonProps).toEqual({ severity: 'primary' });
    expect(config.rejectButtonProps).toEqual({ severity: 'secondary', text: true });
  });

  it('should call deleteDocument, show success toast and reload documents when delete is accepted', async () => {
    const confirmationService = fixture.debugElement.injector.get(ConfirmationService);
    let acceptCallback: (() => unknown) | undefined;
    vi.spyOn(confirmationService, 'confirm').mockImplementation((config: Confirmation) => {
      acceptCallback = config.accept as (() => unknown) | undefined;
      return confirmationService;
    });

    const draftDoc = { ...mockDocuments[0], id: 'doc-99', status: 'DRAFT' as const };
    component.confirmDelete(draftDoc);

    expect(acceptCallback).toBeDefined();
    await acceptCallback!();

    expect(mockDocumentService.deleteDocument).toHaveBeenCalledWith('doc-99');
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Éxito',
        detail: 'Documento eliminado correctamente',
      }),
    );
    expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
  });

  it('should display error toast when deleteDocument fails', async () => {
    mockDocumentService.deleteDocument.mockRejectedValueOnce(
      new Error('Violates row-level security policy'),
    );
    const confirmationService = fixture.debugElement.injector.get(ConfirmationService);
    let acceptCallback: (() => unknown) | undefined;
    vi.spyOn(confirmationService, 'confirm').mockImplementation((config: Confirmation) => {
      acceptCallback = config.accept as (() => unknown) | undefined;
      return confirmationService;
    });

    const draftDoc = { ...mockDocuments[0], id: 'doc-99', status: 'DRAFT' as const };
    component.confirmDelete(draftDoc);

    expect(acceptCallback).toBeDefined();
    await acceptCallback!();

    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Error',
      }),
    );
  });

  // Status modal & update tests

  it('should correctly open status modal with filtered states based on current status', () => {
    // DRAFT -> only REVIEWED
    const draftDoc = { ...mockDocuments[0], status: 'DRAFT' as const };
    component.openStatusModal(draftDoc);
    expect(component.isStatusModalVisible).toBe(true);
    expect(component.documentToChange).toEqual(draftDoc);
    expect(component.availableStates).toEqual([{ label: 'Revisado', value: 'REVIEWED' }]);
    expect(component.selectedNewStatus).toBe('REVIEWED');

    // REVIEWED -> APPROVED or DRAFT
    const reviewedDoc = { ...mockDocuments[0], status: 'REVIEWED' as const };
    component.openStatusModal(reviewedDoc);
    expect(component.availableStates).toEqual([
      { label: 'Aprobado', value: 'APPROVED' },
      { label: 'Borrador', value: 'DRAFT' },
    ]);
    expect(component.selectedNewStatus).toBe('APPROVED');

    // APPROVED -> OBSOLETE and DISCONTINUED (for ADMIN / APPROVER)
    const approvedDoc = { ...mockDocuments[0], status: 'APPROVED' as const };
    component.openStatusModal(approvedDoc);
    expect(component.availableStates).toEqual([
      { label: 'Obsoleto', value: 'OBSOLETE' },
      { label: 'Dado de baja', value: 'DISCONTINUED' },
    ]);
    expect(component.selectedNewStatus).toBe('OBSOLETE');

    // OBSOLETE -> none
    const obsoleteDoc = { ...mockDocuments[0], status: 'OBSOLETE' as const };
    component.openStatusModal(obsoleteDoc);
    expect(component.availableStates).toEqual([]);
    expect(component.selectedNewStatus).toBeNull();

    // DISCONTINUED -> none
    const discontinuedDoc = { ...mockDocuments[0], status: 'DISCONTINUED' as const };
    component.openStatusModal(discontinuedDoc);
    expect(component.availableStates).toEqual([]);
    expect(component.selectedNewStatus).toBeNull();
  });

  it('should reset state when closeStatusModal is called', () => {
    const draftDoc = { ...mockDocuments[0], status: 'DRAFT' as const };
    component.openStatusModal(draftDoc);
    expect(component.isStatusModalVisible).toBe(true);

    component.closeStatusModal();
    expect(component.isStatusModalVisible).toBe(false);
    expect(component.documentToChange).toBeNull();
    expect(component.selectedNewStatus).toBeNull();
    expect(component.availableStates).toEqual([]);
  });

  it('should call updateDocumentStatus, display success toast, close modal, and reload documents on saveStatus', async () => {
    const draftDoc = { ...mockDocuments[0], id: 'doc-123', status: 'DRAFT' as const };
    component.openStatusModal(draftDoc);

    await component.saveStatus();

    expect(mockDocumentService.updateDocumentStatus).toHaveBeenCalledWith('doc-123', 'REVIEWED');
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Éxito',
        detail: 'Estado actualizado',
      }),
    );
    expect(component.isStatusModalVisible).toBe(false);
    expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
  });

  it('should display error toast when saveStatus fails', async () => {
    mockDocumentService.updateDocumentStatus.mockRejectedValueOnce(new Error('Update failed'));
    const draftDoc = { ...mockDocuments[0], id: 'doc-123', status: 'DRAFT' as const };
    component.openStatusModal(draftDoc);

    await component.saveStatus();

    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Error',
      }),
    );
    expect(component.isUpdatingStatus).toBe(false);
  });

  // Automated Versioning & Upload without manual version field

  it('should allow entering an existing code without validation error', () => {
    const codeCtrl = component.documentForm.get('code');
    codeCtrl?.setValue('SGC-MAN-001');
    expect(codeCtrl?.valid).toBe(true);
    expect(codeCtrl?.errors).toBeNull();
  });

  it('should call createDocument with title, code, and process_area without manual version on saveDocument', async () => {
    const fakeFile = new File(['dummy'], 'norma.pdf', { type: 'application/pdf' });
    component.documentForm.patchValue({
      title: 'Política de Calidad',
      code: 'SGC-POL-001',
      process_area: 'control_calidad',
      file: fakeFile,
    });

    await component.saveDocument();

    expect(mockDocumentService.createDocument).toHaveBeenCalledWith(
      fakeFile,
      {
        title: 'Política de Calidad',
        code: 'SGC-POL-001',
        process_area: 'control_calidad',
      },
      expect.objectContaining({
        onProgressStep: expect.any(Function),
        onImportWarnings: expect.any(Function),
      }),
    );
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Documento guardado',
      }),
    );
    expect(component.isDialogVisible).toBe(false);
  });

  // Role-based actions and obsolete filtering

  describe('Default Obsolete Filtering', () => {
    it('should hide OBSOLETE documents by default when selectedStatus is null', () => {
      const mixedDocs: Document[] = [
        { ...mockDocuments[0], id: 'doc-draft', status: 'DRAFT' },
        { ...mockDocuments[0], id: 'doc-reviewed', status: 'REVIEWED' },
        { ...mockDocuments[0], id: 'doc-approved', status: 'APPROVED' },
        { ...mockDocuments[0], id: 'doc-obsolete', status: 'OBSOLETE' },
      ];
      mockDocumentService.documents.set(mixedDocs);
      component.selectedStatus = null;

      const displayed = component.displayedDocuments;

      expect(displayed.length).toBe(3);
      expect(displayed.some((d) => d.status === 'OBSOLETE')).toBe(false);
      expect(displayed.map((d) => d.status)).toEqual(['DRAFT', 'REVIEWED', 'APPROVED']);
    });

    it('should include OBSOLETE documents when selectedStatus is explicitly OBSOLETE', () => {
      const mixedDocs: Document[] = [
        { ...mockDocuments[0], id: 'doc-approved', status: 'APPROVED' },
        { ...mockDocuments[0], id: 'doc-obsolete', status: 'OBSOLETE' },
      ];
      mockDocumentService.documents.set(mixedDocs);
      component.selectedStatus = 'OBSOLETE';

      const displayed = component.displayedDocuments;

      expect(displayed.length).toBe(2);
      expect(displayed.some((d) => d.status === 'OBSOLETE')).toBe(true);
    });

    it('should include Dado de baja in statusOptions, resolve label, hide DISCONTINUED by default, and show/export when filtered', () => {
      expect(
        component.statusOptions.some(
          (opt) => opt.value === 'DISCONTINUED' && opt.label === 'Dado de baja',
        ),
      ).toBe(true);
      expect(component.getStatusLabel('DISCONTINUED')).toBe('Dado de baja');

      const mixedDocs: Document[] = [
        { ...mockDocuments[0], id: 'doc-approved', code: 'SGC-AP-001', status: 'APPROVED' },
        { ...mockDocuments[0], id: 'doc-obsolete', code: 'SGC-OB-001', status: 'OBSOLETE' },
        { ...mockDocuments[0], id: 'doc-disc', code: 'SGC-DB-001', status: 'DISCONTINUED' },
      ];
      mockDocumentService.documents.set(mixedDocs);
      component.selectedStatus = null;
      fixture.detectChanges();

      expect(component.displayedDocuments.some((d) => d.status === 'DISCONTINUED')).toBe(false);

      component.selectedStatus = 'DISCONTINUED';
      fixture.detectChanges();

      const discOnly = component.displayedDocuments.filter((d) => d.status === 'DISCONTINUED');
      expect(discOnly).toHaveLength(1);
      const discBadge = fixture.nativeElement.querySelector(
        '.sgc-badge[data-status="DISCONTINUED"]',
      ) as HTMLElement | null;
      expect(discBadge?.textContent).toContain('Dado de baja');

      mockAutoTable.mockClear();
      const jsonToSheetSpy = vi.spyOn(XLSX.utils, 'json_to_sheet');
      component.exportPdf();
      component.exportExcel();

      const pdfBody = mockAutoTable.mock.calls[0][1].body as string[][];
      expect(pdfBody.some((row) => row[0] === 'SGC-DB-001' && row[4] === 'Dado de baja')).toBe(
        true,
      );
      const exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
      expect(
        exportedRows.some((row) => row['Código'] === 'SGC-DB-001' && row['Estado'] === 'Dado de baja'),
      ).toBe(true);
    });
  });

  describe('Role-Based Action Logic', () => {
    const draftDoc: Document = { ...mockDocuments[0], id: 'd-1', status: 'DRAFT' };
    const reviewedDoc: Document = { ...mockDocuments[0], id: 'd-2', status: 'REVIEWED' };
    const approvedDoc: Document = { ...mockDocuments[0], id: 'd-3', status: 'APPROVED' };
    const obsoleteDoc: Document = { ...mockDocuments[0], id: 'd-4', status: 'OBSOLETE' };
    const discontinuedDoc: Document = { ...mockDocuments[0], id: 'd-5', status: 'DISCONTINUED' };

    it('canViewActions should return false for READER and true for other roles', () => {
      expect(component.canViewActions('READER')).toBe(false);
      expect(component.canViewActions('ADMIN')).toBe(true);
      expect(component.canViewActions('EDITOR')).toBe(true);
      expect(component.canViewActions('REVIEWER')).toBe(true);
      expect(component.canViewActions('APPROVER')).toBe(true);
    });

    it('canDelete should return false for READER for all document states', () => {
      expect(component.canDelete(draftDoc, 'READER')).toBe(false);
      expect(component.canDelete(reviewedDoc, 'READER')).toBe(false);
      expect(component.canDelete(approvedDoc, 'READER')).toBe(false);
      expect(component.canDelete(obsoleteDoc, 'READER')).toBe(false);
      expect(component.canDelete(discontinuedDoc, 'READER')).toBe(false);
    });

    it('canDelete should return true for allowed roles only on DRAFT and REVIEWED documents', () => {
      ['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'].forEach((role) => {
        expect(component.canDelete(draftDoc, role)).toBe(true);
        expect(component.canDelete(reviewedDoc, role)).toBe(true);
        // Traceability rule: NO ONE can delete APPROVED, OBSOLETE, or DISCONTINUED
        expect(component.canDelete(approvedDoc, role)).toBe(false);
        expect(component.canDelete(obsoleteDoc, role)).toBe(false);
        expect(component.canDelete(discontinuedDoc, role)).toBe(false);
      });
    });

    it('canChangeStatus should return false for READER for all states', () => {
      expect(component.canChangeStatus(draftDoc, 'READER')).toBe(false);
      expect(component.canChangeStatus(reviewedDoc, 'READER')).toBe(false);
      expect(component.canChangeStatus(approvedDoc, 'READER')).toBe(false);
      expect(component.canChangeStatus(obsoleteDoc, 'READER')).toBe(false);
      expect(component.canChangeStatus(discontinuedDoc, 'READER')).toBe(false);
    });

    it('canChangeStatus should return false for OBSOLETE and DISCONTINUED documents for all roles', () => {
      ['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER', 'READER'].forEach((role) => {
        expect(component.canChangeStatus(obsoleteDoc, role)).toBe(false);
        expect(component.canChangeStatus(discontinuedDoc, role)).toBe(false);
      });
    });

    it('canChangeStatus for EDITOR: returns false for all states (DRAFT edits only)', () => {
      expect(component.canChangeStatus(draftDoc, 'EDITOR')).toBe(false);
      expect(component.canChangeStatus(reviewedDoc, 'EDITOR')).toBe(false);
      expect(component.canChangeStatus(approvedDoc, 'EDITOR')).toBe(false);
    });

    it('canChangeStatus for REVIEWER: allows transitioning DRAFT and REVIEWED documents', () => {
      expect(component.canChangeStatus(draftDoc, 'REVIEWER')).toBe(true);
      expect(component.canChangeStatus(reviewedDoc, 'REVIEWER')).toBe(true);
      expect(component.canChangeStatus(approvedDoc, 'REVIEWER')).toBe(false);
    });

    it('canChangeStatus for APPROVER: allows transitioning REVIEWED and APPROVED documents', () => {
      expect(component.canChangeStatus(draftDoc, 'APPROVER')).toBe(false);
      expect(component.canChangeStatus(reviewedDoc, 'APPROVER')).toBe(true);
      expect(component.canChangeStatus(approvedDoc, 'APPROVER')).toBe(true);
    });

    it('canChangeStatus for ADMIN: allows transitioning DRAFT, REVIEWED, and APPROVED documents', () => {
      expect(component.canChangeStatus(draftDoc, 'ADMIN')).toBe(true);
      expect(component.canChangeStatus(reviewedDoc, 'ADMIN')).toBe(true);
      expect(component.canChangeStatus(approvedDoc, 'ADMIN')).toBe(true);
    });

    it('openStatusModal should expose only role-permitted transitions for REVIEWER, APPROVER, EDITOR, and READER', () => {
      component.currentUserRole = 'REVIEWER';
      component.openStatusModal(draftDoc);
      expect(component.availableStates).toEqual([{ label: 'Revisado', value: 'REVIEWED' }]);
      component.openStatusModal(reviewedDoc);
      expect(component.availableStates).toEqual([{ label: 'Borrador', value: 'DRAFT' }]);
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([]);

      component.currentUserRole = 'APPROVER';
      component.openStatusModal(draftDoc);
      expect(component.availableStates).toEqual([]);
      component.openStatusModal(reviewedDoc);
      expect(component.availableStates).toEqual([
        { label: 'Aprobado', value: 'APPROVED' },
        { label: 'Borrador', value: 'DRAFT' },
      ]);
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([
        { label: 'Obsoleto', value: 'OBSOLETE' },
        { label: 'Dado de baja', value: 'DISCONTINUED' },
      ]);

      component.currentUserRole = 'EDITOR';
      component.openStatusModal(draftDoc);
      expect(component.availableStates).toEqual([]);

      component.currentUserRole = 'READER';
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([]);
    });

    it('canDiscontinue should allow only ADMIN and APPROVER on APPROVED documents and block all others', () => {
      expect(component.canDiscontinue(approvedDoc, 'ADMIN')).toBe(true);
      expect(component.canDiscontinue(approvedDoc, 'APPROVER')).toBe(true);
      expect(component.canDiscontinue(approvedDoc, 'EDITOR')).toBe(false);
      expect(component.canDiscontinue(approvedDoc, 'REVIEWER')).toBe(false);
      expect(component.canDiscontinue(approvedDoc, 'READER')).toBe(false);

      expect(component.canDiscontinue(draftDoc, 'ADMIN')).toBe(false);
      expect(component.canDiscontinue(reviewedDoc, 'ADMIN')).toBe(false);
      expect(component.canDiscontinue(obsoleteDoc, 'ADMIN')).toBe(false);
      expect(component.canDiscontinue(discontinuedDoc, 'ADMIN')).toBe(false);
    });

    it('should NOT render an inline Dar de baja button in table actions and expose Dado de baja in status modal for ADMIN and APPROVER', () => {
      component.currentUserRole = 'ADMIN';
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('#btn-discontinue-' + mockDocuments[0].id),
      ).toBeNull();
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([
        { label: 'Obsoleto', value: 'OBSOLETE' },
        { label: 'Dado de baja', value: 'DISCONTINUED' },
      ]);

      component.currentUserRole = 'APPROVER';
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('#btn-discontinue-' + mockDocuments[0].id),
      ).toBeNull();
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([
        { label: 'Obsoleto', value: 'OBSOLETE' },
        { label: 'Dado de baja', value: 'DISCONTINUED' },
      ]);

      component.currentUserRole = 'READER';
      component.openStatusModal(approvedDoc);
      expect(component.availableStates).toEqual([]);
    });

    it('should require irreversible Spanish confirmation in status modal before persisting DISCONTINUED and keep modal open on cancel', async () => {
      component.currentUserRole = 'APPROVER';
      const confirmationService = fixture.debugElement.injector.get(ConfirmationService);
      const confirmSpy = vi
        .spyOn(confirmationService, 'confirm')
        .mockImplementation(() => confirmationService);

      component.openStatusModal(approvedDoc);
      component.selectedNewStatus = 'DISCONTINUED';

      await component.saveStatus();

      expect(confirmSpy).toHaveBeenCalledTimes(1);
      const confirmConfig = confirmSpy.mock.calls[0][0];
      expect(confirmConfig.header).toBe('Confirmar Baja de Documento');
      expect(confirmConfig.message).toContain('Esta acción es irreversible');
      expect(mockDocumentService.updateDocumentStatus).not.toHaveBeenCalled();
      expect(component.isStatusModalVisible).toBe(true);

      mockDocumentService.updateDocumentStatus.mockResolvedValueOnce(undefined);
      mockDocumentService.loadDocuments.mockResolvedValueOnce(undefined);

      confirmConfig.accept?.();
      await vi.waitFor(() => {
        expect(mockDocumentService.updateDocumentStatus).toHaveBeenCalledWith(
          approvedDoc.id,
          'DISCONTINUED',
        );
      });

      expect(component.isStatusModalVisible).toBe(false);
      expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Documento dado de baja',
        }),
      );
    });

    it('should show error toast and reset isUpdatingStatus when confirming DISCONTINUED fails in status modal', async () => {
      component.currentUserRole = 'ADMIN';
      const confirmationService = fixture.debugElement.injector.get(ConfirmationService);
      vi.spyOn(confirmationService, 'confirm').mockImplementation((opts: Confirmation) => {
        opts.accept?.();
        return confirmationService;
      });
      mockDocumentService.updateDocumentStatus.mockRejectedValueOnce(new Error('Update failed'));

      component.openStatusModal(approvedDoc);
      component.selectedNewStatus = 'DISCONTINUED';

      await component.saveStatus();
      await vi.waitFor(() => {
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error',
            detail: 'Update failed',
          }),
        );
      });
      expect(component.isUpdatingStatus).toBe(false);
    });

    it('should block edit, transition, delete, and discontinue actions for terminal DISCONTINUED documents even as ADMIN', () => {
      component.currentUserRole = 'ADMIN';
      mockDocumentService.documents.set([discontinuedDoc]);
      component.selectedStatus = 'DISCONTINUED';
      fixture.detectChanges();

      expect(component.canEdit(discontinuedDoc)).toBe(false);
      expect(component.canChangeStatus(discontinuedDoc)).toBe(false);
      expect(component.canDelete(discontinuedDoc)).toBe(false);
      expect(component.canDiscontinue(discontinuedDoc)).toBe(false);

      component.openEditDocumentModal(discontinuedDoc);
      expect(component.isEditModalVisible).toBe(false);

      expect(fixture.nativeElement.querySelector('#btn-edit-' + discontinuedDoc.id)).toBeNull();
      expect(fixture.nativeElement.querySelector('#btn-status-' + discontinuedDoc.id)).toBeNull();
      expect(fixture.nativeElement.querySelector('#btn-delete-' + discontinuedDoc.id)).toBeNull();
      expect(
        fixture.nativeElement.querySelector('#btn-discontinue-' + discontinuedDoc.id),
      ).toBeNull();
    });

    it('should not render upload, status, delete, or discontinue buttons in DOM when role is READER', () => {
      component.currentUserRole = 'READER';
      fixture.detectChanges();

      const uploadBtn = fixture.nativeElement.querySelector('#btn-upload-document');
      const statusBtn = fixture.nativeElement.querySelector('#btn-status-' + mockDocuments[0].id);
      const deleteBtn = fixture.nativeElement.querySelector('#btn-delete-' + mockDocuments[0].id);
      const editBtn = fixture.nativeElement.querySelector('#btn-edit-' + mockDocuments[0].id);
      const discontinueBtn = fixture.nativeElement.querySelector(
        '#btn-discontinue-' + mockDocuments[0].id,
      );

      expect(uploadBtn).toBeNull();
      expect(statusBtn).toBeNull();
      expect(deleteBtn).toBeNull();
      expect(editBtn).toBeNull();
      expect(discontinueBtn).toBeNull();
    });

    it('should evaluate combined permissions for multi-role users (e.g. REVIEWER + APPROVER)', () => {
      component.currentUserRoles = ['READER', 'REVIEWER', 'APPROVER'];
      expect(component.isAdmin).toBe(false);
      expect(component.canViewActions()).toBe(true);
      expect(component.canViewAuditHistory()).toBe(true);
      expect(component.canRetryDriveSync()).toBe(true);
      expect(component.canChangeStatus(draftDoc)).toBe(true);
      expect(component.canChangeStatus(reviewedDoc)).toBe(true);
      expect(component.canChangeStatus(approvedDoc)).toBe(true);
      expect(component.canChangeStatus(obsoleteDoc)).toBe(false);
      expect(component.canDelete(draftDoc)).toBe(true);
      expect(component.canDelete(approvedDoc)).toBe(false);

      component.currentUserRoles = ['READER', 'ADMIN'];
      expect(component.isAdmin).toBe(true);
      expect(component.canChangeStatus(draftDoc)).toBe(true);
    });
  });

  // PDF Viewer Integration & Secure Signed URLs
  describe('PDF Viewer Integration & Secure Access', () => {
    it('should fetch signed URL, set currentPdfUrl to signed URL, and open dialog when openPdfViewer is called', async () => {
      const doc = mockDocuments[0];
      mockDocumentService.getSignedDocumentUrl.mockResolvedValueOnce(
        'https://signed-url.com/manual.pdf',
      );

      await component.openPdfViewer(doc);

      expect(mockDocumentService.getSignedDocumentUrl).toHaveBeenCalledWith(doc.file_url);
      expect(component.currentPdfUrl).toBe('https://signed-url.com/manual.pdf');
      expect(component.isPdfViewerVisible).toBe(true);
      expect(component.isLoadingPdf).toBe(false);
    });

    it('should display error toast and not open dialog when getSignedDocumentUrl returns null', async () => {
      const doc = mockDocuments[0];
      mockDocumentService.getSignedDocumentUrl.mockResolvedValueOnce(null);

      await component.openPdfViewer(doc);

      expect(mockDocumentService.getSignedDocumentUrl).toHaveBeenCalledWith(doc.file_url);
      expect(component.isPdfViewerVisible).toBe(false);
      expect(component.currentPdfUrl).toBeNull();
      expect(component.isLoadingPdf).toBe(false);
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'error',
          summary: 'Error',
          detail: 'Error al cargar el documento seguro',
          life: 5000,
        }),
      );
    });

    it('should display error toast and reset isLoadingPdf when getSignedDocumentUrl throws', async () => {
      const doc = mockDocuments[0];
      mockDocumentService.getSignedDocumentUrl.mockRejectedValueOnce(new Error('Network failure'));

      await component.openPdfViewer(doc);

      expect(component.isPdfViewerVisible).toBe(false);
      expect(component.isLoadingPdf).toBe(false);
      expect(mockMessageService.add).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'error',
          summary: 'Error',
          detail: 'Error al cargar el documento seguro',
          life: 5000,
        }),
      );
    });

    it('should ignore duplicate calls while isLoadingPdf is true', async () => {
      const doc = mockDocuments[0];
      component.isLoadingPdf = true;

      await component.openPdfViewer(doc);

      expect(mockDocumentService.getSignedDocumentUrl).not.toHaveBeenCalled();
    });

    it('should not attempt to fetch signed URL if document has no file_url', async () => {
      const docWithoutUrl = { ...mockDocuments[0], file_url: '' };

      await component.openPdfViewer(docWithoutUrl);

      expect(mockDocumentService.getSignedDocumentUrl).not.toHaveBeenCalled();
      expect(component.isPdfViewerVisible).toBe(false);
    });

    it('should close PDF viewer dialog and reset currentPdfUrl when closePdfViewer is called', () => {
      component.isPdfViewerVisible = true;
      component.currentPdfUrl = 'https://example.com/test.pdf';

      component.closePdfViewer();

      expect(component.isPdfViewerVisible).toBe(false);
      expect(component.currentPdfUrl).toBeNull();
    });

    it('should bind the view button to openPdfViewer with document and disable it when isLoadingPdf is true', () => {
      component.currentUserRole = 'ADMIN';
      mockDocumentService.documents.set([...mockDocuments]);
      fixture.detectChanges();

      const openSpy = vi.spyOn(component, 'openPdfViewer');
      const viewBtn = fixture.nativeElement.querySelector(
        '#btn-view-' + mockDocuments[0].id,
      ) as HTMLButtonElement;

      expect(viewBtn).not.toBeNull();
      expect(viewBtn.disabled).toBe(false);

      viewBtn.click();
      expect(openSpy).toHaveBeenCalledWith(mockDocuments[0]);

      component.isLoadingPdf = true;
      fixture.detectChanges();
      expect(viewBtn.disabled).toBe(true);
    });

    // PDF Viewer Security Restrictions
    describe('PDF Viewer Security Restrictions', () => {
      it('should prevent default on contextmenu event when isPdfViewerVisible is true', () => {
        component.isPdfViewerVisible = true;
        const event = new MouseEvent('contextmenu', { cancelable: true });
        const preventSpy = vi.spyOn(event, 'preventDefault');

        window.dispatchEvent(event);

        expect(preventSpy).toHaveBeenCalled();
      });

      it('should NOT prevent default on contextmenu event when isPdfViewerVisible is false', () => {
        component.isPdfViewerVisible = false;
        const event = new MouseEvent('contextmenu', { cancelable: true });
        const preventSpy = vi.spyOn(event, 'preventDefault');

        window.dispatchEvent(event);

        expect(preventSpy).not.toHaveBeenCalled();
      });

      it('should prevent default on Ctrl+P and Cmd+P when isPdfViewerVisible is true', () => {
        component.isPdfViewerVisible = true;

        const ctrlPEvent = new KeyboardEvent('keydown', {
          key: 'p',
          ctrlKey: true,
          cancelable: true,
        });
        const ctrlPreventSpy = vi.spyOn(ctrlPEvent, 'preventDefault');
        window.dispatchEvent(ctrlPEvent);
        expect(ctrlPreventSpy).toHaveBeenCalled();

        const cmdPEvent = new KeyboardEvent('keydown', {
          key: 'P',
          metaKey: true,
          cancelable: true,
        });
        const cmdPreventSpy = vi.spyOn(cmdPEvent, 'preventDefault');
        window.dispatchEvent(cmdPEvent);
        expect(cmdPreventSpy).toHaveBeenCalled();
      });

      it('should prevent default on Ctrl+S and Cmd+S when isPdfViewerVisible is true', () => {
        component.isPdfViewerVisible = true;

        const ctrlSEvent = new KeyboardEvent('keydown', {
          key: 's',
          ctrlKey: true,
          cancelable: true,
        });
        const ctrlPreventSpy = vi.spyOn(ctrlSEvent, 'preventDefault');
        window.dispatchEvent(ctrlSEvent);
        expect(ctrlPreventSpy).toHaveBeenCalled();

        const cmdSEvent = new KeyboardEvent('keydown', {
          key: 'S',
          metaKey: true,
          cancelable: true,
        });
        const cmdPreventSpy = vi.spyOn(cmdSEvent, 'preventDefault');
        window.dispatchEvent(cmdSEvent);
        expect(cmdPreventSpy).toHaveBeenCalled();
      });

      it('should NOT prevent default on other keyboard events when isPdfViewerVisible is true', () => {
        component.isPdfViewerVisible = true;

        const ctrlCEvent = new KeyboardEvent('keydown', {
          key: 'c',
          ctrlKey: true,
          cancelable: true,
        });
        const ctrlCPreventSpy = vi.spyOn(ctrlCEvent, 'preventDefault');
        window.dispatchEvent(ctrlCEvent);
        expect(ctrlCPreventSpy).not.toHaveBeenCalled();

        const plainPEvent = new KeyboardEvent('keydown', { key: 'p', cancelable: true });
        const plainPPreventSpy = vi.spyOn(plainPEvent, 'preventDefault');
        window.dispatchEvent(plainPEvent);
        expect(plainPPreventSpy).not.toHaveBeenCalled();
      });

      it('should NOT prevent default on Ctrl+P or Ctrl+S when isPdfViewerVisible is false', () => {
        component.isPdfViewerVisible = false;

        const ctrlPEvent = new KeyboardEvent('keydown', {
          key: 'p',
          ctrlKey: true,
          cancelable: true,
        });
        const ctrlPreventSpy = vi.spyOn(ctrlPEvent, 'preventDefault');
        window.dispatchEvent(ctrlPEvent);
        expect(ctrlPreventSpy).not.toHaveBeenCalled();

        const ctrlSEvent = new KeyboardEvent('keydown', {
          key: 's',
          ctrlKey: true,
          cancelable: true,
        });
        const ctrlSPreventSpy = vi.spyOn(ctrlSEvent, 'preventDefault');
        window.dispatchEvent(ctrlSEvent);
        expect(ctrlSPreventSpy).not.toHaveBeenCalled();
      });
    });

    // Secure Watermarked Download
    describe('Secure Watermarked Download', () => {
      it('should call downloadWatermarkedDocument, show info toast and success toast on onDownload', async () => {
        const doc = mockDocuments[0];

        await component.onDownload(doc);

        expect(mockDocumentService.downloadWatermarkedDocument).toHaveBeenCalledWith(
          doc.file_url,
          doc.code,
          doc.title,
        );
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'info',
            summary: 'Descarga',
            detail: 'Preparando documento seguro...',
          }),
        );
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'success',
            summary: 'Éxito',
            detail: 'Documento descargado con marca de agua.',
          }),
        );
        expect(component.downloadingDocId).toBeNull();
      });

      it('should show error toast and reset downloadingDocId when downloadWatermarkedDocument fails', async () => {
        const doc = mockDocuments[0];
        mockDocumentService.downloadWatermarkedDocument.mockRejectedValueOnce(
          new Error('Download failed'),
        );

        await component.onDownload(doc);

        expect(component.downloadingDocId).toBeNull();
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error al descargar',
          }),
        );
      });

      it('should ignore repeated calls while downloading the same document', async () => {
        const doc = mockDocuments[0];
        component.downloadingDocId = doc.id;

        await component.onDownload(doc);

        expect(mockDocumentService.downloadWatermarkedDocument).not.toHaveBeenCalled();
      });

      it('should ignore call if document has no file_url', async () => {
        const doc = { ...mockDocuments[0], file_url: '' };

        await component.onDownload(doc);

        expect(mockDocumentService.downloadWatermarkedDocument).not.toHaveBeenCalled();
      });

      it('should bind the download button in DOM to onDownload and disable it while downloading', () => {
        component.currentUserRole = 'ADMIN';
        mockDocumentService.documents.set([...mockDocuments]);
        fixture.detectChanges();

        const onDownloadSpy = vi.spyOn(component, 'onDownload');
        const downloadBtn = fixture.nativeElement.querySelector(
          '#btn-download-' + mockDocuments[0].id,
        ) as HTMLButtonElement;

        expect(downloadBtn).not.toBeNull();
        expect(downloadBtn.disabled).toBe(false);

        downloadBtn.click();
        expect(onDownloadSpy).toHaveBeenCalledWith(mockDocuments[0]);

        component.downloadingDocId = mockDocuments[0].id;
        fixture.detectChanges();
        expect(downloadBtn.disabled).toBe(true);
      });
    });

    describe('Edit Document Modal & Admin Role (SCRUM-22)', () => {
      it('should correctly identify admin users with isAdmin', () => {
        component.currentUserRole = 'ADMIN';
        expect(component.isAdmin).toBe(true);

        component.currentUserRole = 'EDITOR';
        expect(component.isAdmin).toBe(false);

        component.currentUserRole = 'READER';
        expect(component.isAdmin).toBe(false);

        component.currentUserRole = null;
        expect(component.isAdmin).toBe(false);
      });

      it('should render the edit button in DOM when user is ADMIN', () => {
        component.currentUserRole = 'ADMIN';
        mockDocumentService.documents.set([...mockDocuments]);
        fixture.detectChanges();

        const editBtn = fixture.nativeElement.querySelector('#btn-edit-' + mockDocuments[0].id);
        expect(editBtn).not.toBeNull();
      });

      it('should not render the edit button in DOM when user is not ADMIN', () => {
        component.currentUserRole = 'EDITOR';
        mockDocumentService.documents.set([...mockDocuments]);
        fixture.detectChanges();

        const editBtn = fixture.nativeElement.querySelector('#btn-edit-' + mockDocuments[0].id);
        expect(editBtn).toBeNull();
      });

      it('should open edit modal and patch form values including process_area', () => {
        const docWithArea: Document = {
          ...mockDocuments[0],
          process_area: 'quimica_clinica',
        };

        component.openEditDocumentModal(docWithArea);

        expect(component.isEditModalVisible).toBe(true);
        expect(component.editingDocument).toBe(docWithArea);
        expect(component.editDocumentForm.value).toEqual({
          title: docWithArea.title,
          code: docWithArea.code,
          process_area: 'quimica_clinica',
          childDocumentIds: [],
        });
      });

      it('should close edit modal and reset form on closeEditDocumentModal', () => {
        component.openEditDocumentModal(mockDocuments[0]);
        expect(component.isEditModalVisible).toBe(true);

        component.closeEditDocumentModal();
        expect(component.isEditModalVisible).toBe(false);
        expect(component.editingDocument).toBeNull();
      });

      it('should populate uploadProcessOptions with active processes, preserve inactive processes on edit, and resolve process labels dynamically', () => {
        expect(mockProcessService.getProcesses).toHaveBeenCalledWith(true);
        expect(component.uploadProcessOptions().map((p) => p.code)).toEqual([
          'quimica_clinica',
          'hematologia',
        ]);
        expect(component.getProcessAreaLabel('quimica_clinica')).toBe('Química Clínica');
        expect(component.getProcessAreaLabel('legacy_inactivo')).toBe(
          'Proceso Histórico Inactivo',
        );
        expect(component.getProcessAreaLabel('codigo_custom')).toBe('codigo_custom');
        expect(component.getProcessAreaLabel(null)).toBe('N/A');

        component.openEditDocumentModal({
          ...mockDocuments[0],
          process_area: 'legacy_inactivo',
        });
        expect(component.editProcessOptions().map((p) => p.code)).toEqual([
          'quimica_clinica',
          'hematologia',
          'legacy_inactivo',
        ]);
      });

      it('should validate required fields in editDocumentForm', () => {
        component.openEditDocumentModal(mockDocuments[0]);

        component.editDocumentForm.patchValue({
          title: '',
          process_area: '',
        });

        expect(component.editDocumentForm.invalid).toBe(true);
        expect(component.editDocumentForm.controls.title.errors?.['required']).toBe(true);
        expect(component.editDocumentForm.controls.process_area.errors?.['required']).toBe(true);
      });

      it('should call updateDocument with patched fields on saveEditDocument', async () => {
        const docToEdit = mockDocuments[0];
        component.openEditDocumentModal(docToEdit);

        component.editDocumentForm.patchValue({
          title: 'Manual Modificado',
          code: 'SGC-MAN-002',
          process_area: 'hematologia',
        });

        await component.saveEditDocument();

        expect(mockDocumentService.updateDocument).toHaveBeenCalledWith(docToEdit.id, {
          title: 'Manual Modificado',
          code: 'SGC-MAN-002',
          process_area: 'hematologia',
        });
        expect(component.isEditModalVisible).toBe(false);
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'success',
            summary: 'Documento actualizado',
          }),
        );
        expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
      });
    });

    describe('Master Document List Export', () => {
      it('should render the download icon button and initialize popup menu items', () => {
        const btnExportMenu = fixture.nativeElement.querySelector(
          '#btn-export-menu',
        ) as HTMLButtonElement;

        expect(btnExportMenu).not.toBeNull();
        expect(btnExportMenu.getAttribute('aria-label')).toBe('Opciones de exportación');
        expect(btnExportMenu.querySelector('.pi-download')).not.toBeNull();

        expect(component.exportMenuItems.length).toBe(2);
        expect(component.exportMenuItems[0].label).toBe('Exportar a PDF');
        expect(component.exportMenuItems[0].icon).toBe('pi pi-file-pdf');
        expect(component.exportMenuItems[1].label).toBe('Exportar a Excel');
        expect(component.exportMenuItems[1].icon).toBe('pi pi-file-excel');

        const exportMenuEl = fixture.debugElement.query(By.directive(Menu));
        expect(exportMenuEl).not.toBeNull();
        const exportMenu = exportMenuEl.componentInstance as Menu;
        expect(exportMenu.appendTo()).toBe('body');
        expect(exportMenu.style()?.['maxWidth']).toBe('calc(100vw - 2rem)');
      });

      it('should call exportPdf when PDF menu item command is triggered', () => {
        const exportPdfSpy = vi.spyOn(component, 'exportPdf').mockImplementation(() => undefined);

        component.exportMenuItems[0].command?.({
          originalEvent: new Event('click'),
          item: component.exportMenuItems[0],
        });

        expect(exportPdfSpy).toHaveBeenCalled();
      });

      it('should call exportExcel when Excel menu item command is triggered', () => {
        const exportExcelSpy = vi.spyOn(component, 'exportExcel').mockImplementation(() => undefined);

        component.exportMenuItems[1].command?.({
          originalEvent: new Event('click'),
          item: component.exportMenuItems[1],
        });

        expect(exportExcelSpy).toHaveBeenCalled();
      });

      describe('Conditional Date Formatting (getFormattedDocumentDate)', () => {
        it('should return "-" when document or date is undefined/invalid', () => {
          expect(component.getFormattedDocumentDate(null)).toBe('-');
          expect(component.getFormattedDocumentDate({ status: 'DRAFT' })).toBe('-');
          expect(
            component.getFormattedDocumentDate({ status: 'DRAFT', updated_at: 'invalid-date' }),
          ).toBe('-');
        });

        it('should format approved_at as MM/YYYY when status is APPROVED', () => {
          const doc = {
            status: 'APPROVED',
            approved_at: '2026-11-20T10:00:00Z',
            updated_at: '2026-05-10T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(doc)).toBe('11/2026');
        });

        it('should support approvedAt (camelCase) when status is APPROVED', () => {
          const doc = {
            status: 'APPROVED',
            approvedAt: '2026-08-15T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(doc)).toBe('08/2026');
        });

        it('should fallback to updated_at / updatedAt when status is APPROVED but no approval date exists', () => {
          const docSnake = {
            status: 'APPROVED',
            updated_at: '2026-03-12T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(docSnake)).toBe('03/2026');

          const docCamel = {
            status: 'APPROVED',
            updatedAt: '2026-04-12T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(docCamel)).toBe('04/2026');
        });

        it('should use updated_at / updatedAt when status is not APPROVED', () => {
          const docDraft = {
            status: 'DRAFT',
            updated_at: '2026-02-14T10:00:00Z',
            approved_at: '2026-12-01T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(docDraft)).toBe('02/2026');

          const docReviewed = {
            status: 'REVIEWED',
            updatedAt: '2026-07-25T10:00:00Z',
          };
          expect(component.getFormattedDocumentDate(docReviewed)).toBe('07/2026');
        });
      });

      it('should include "Fecha" column in table header and display formatted date in table body', () => {
        fixture.detectChanges();
        const thElements = Array.from(
          fixture.nativeElement.querySelectorAll('th'),
        ) as HTMLElement[];
        const dateHeader = thElements.find((th) => th.textContent?.includes('Fecha'));
        expect(dateHeader).not.toBeUndefined();
        expect(dateHeader?.textContent).not.toContain('Fecha de Modificación');

        const firstDoc = mockDocuments[0];
        const expectedDate = component.getFormattedDocumentDate(firstDoc);
        const tdCells = Array.from(
          fixture.nativeElement.querySelectorAll('tbody tr:first-child td'),
        ) as HTMLElement[];
        const matchingCell = tdCells.find((td) => td.textContent?.trim() === expectedDate);
        expect(matchingCell).not.toBeUndefined();
      });

      it('should execute exportPdf including "Fecha" in table header and body', () => {
        mockSavePdf.mockClear();
        mockAutoTable.mockClear();

        component.exportPdf();

        expect(mockAutoTable).toHaveBeenCalled();
        const callArgs = mockAutoTable.mock.calls[0][1];
        expect(callArgs.head[0]).toEqual([
          'Código',
          'Título',
          'Proceso',
          'Versión',
          'Estado',
          'Fecha',
        ]);
        expect(callArgs.body[0]).toHaveLength(6);
        expect(callArgs.body[0][5]).toBe(component.getFormattedDocumentDate(mockDocuments[0]));
        expect(mockSavePdf).toHaveBeenCalledWith('listado_maestro_sgc.pdf');
      });

      it('should execute exportExcel including "Fecha" property in exported data', () => {
        mockSaveAs.mockClear();
        const jsonToSheetSpy = vi.spyOn(XLSX.utils, 'json_to_sheet');

        component.exportExcel();

        expect(jsonToSheetSpy).toHaveBeenCalled();
        const exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
        expect(exportedRows[0]).toHaveProperty('Proceso');
        expect(exportedRows[0]).not.toHaveProperty('Área / Proceso');
        expect(exportedRows[0]).toHaveProperty('Fecha');
        expect(exportedRows[0]['Fecha']).toBe(
          component.getFormattedDocumentDate(mockDocuments[0]),
        );
        expect(mockSaveAs).toHaveBeenCalledWith(
          expect.any(Blob),
          'listado_maestro_sgc.xlsx',
        );
      });

      it('should export only process-filtered documents to PDF and Excel and include active process in PDF header', () => {
        mockDocumentService.documents.set([
          {
            ...mockDocuments[0],
            id: 'doc-q',
            code: 'SGC-QC-001',
            title: 'Protocolo Química',
            process_area: 'quimica_clinica',
          },
          {
            ...mockDocuments[0],
            id: 'doc-h',
            code: 'SGC-HM-001',
            title: 'Protocolo Hematología',
            process_area: 'hematologia',
          },
        ]);
        fixture.detectChanges();

        mockPdfText.mockClear();
        mockAutoTable.mockClear();
        mockSavePdf.mockClear();
        mockSaveAs.mockClear();
        const jsonToSheetSpy = vi.spyOn(XLSX.utils, 'json_to_sheet');

        component.exportPdf();
        expect(mockAutoTable.mock.calls[0][1].startY).toBe(35);
        expect(
          mockPdfText.mock.calls.some((call) => String(call[0]).startsWith('Proceso: ')),
        ).toBe(false);

        mockPdfText.mockClear();
        mockAutoTable.mockClear();

        component.onProcessChange({ value: 'quimica_clinica' });
        fixture.detectChanges();

        component.exportPdf();
        expect(
          mockPdfText.mock.calls.some((call) => call[0] === 'Proceso: Química Clínica'),
        ).toBe(true);
        const pdfConfig = mockAutoTable.mock.calls[0][1];
        expect(pdfConfig.startY).toBe(40);
        expect(pdfConfig.body).toHaveLength(1);
        expect(pdfConfig.body[0][0]).toBe('SGC-QC-001');
        expect(pdfConfig.body[0][2]).toBe('Química Clínica');

        component.exportExcel();
        const exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
        expect(exportedRows).toHaveLength(1);
        expect(exportedRows[0]['Código']).toBe('SGC-QC-001');
        expect(exportedRows[0]['Proceso']).toBe('Química Clínica');
      });
    });

    describe('Google Drive Backup Status & Manual Retry', () => {
      it('should render "Respaldo" column header immediately before "Acciones" and use colspan 8 on empty table', () => {
        mockDocumentService.documents.set([]);
        fixture.detectChanges();

        const headers = Array.from(
          fixture.nativeElement.querySelectorAll('th'),
        ) as HTMLElement[];
        const headerTexts = headers.map((th) => th.textContent?.trim() ?? '');
        const backupIndex = headerTexts.indexOf('Respaldo');
        const actionsIndex = headerTexts.indexOf('Acciones');

        expect(backupIndex).toBeGreaterThan(-1);
        expect(actionsIndex).toBe(backupIndex + 1);

        const emptyCell = fixture.nativeElement.querySelector('.doc-list-empty') as HTMLElement | null;
        expect(emptyCell?.getAttribute('colspan')).toBe('8');
      });

      it('should display a muted dash for DRAFT and REVIEWED documents', () => {
        mockDocumentService.documents.set([
          { ...mockDocuments[0], id: 'doc-draft', status: 'DRAFT' },
          { ...mockDocuments[0], id: 'doc-rev', status: 'REVIEWED' },
        ]);
        fixture.detectChanges();

        const dashes = fixture.nativeElement.querySelectorAll('.col-backup .drive-sync-dash');
        expect(dashes.length).toBe(2);
        expect(dashes[0].textContent?.trim()).toBe('—');
        expect(dashes[1].textContent?.trim()).toBe('—');
      });

      it('should render green Drive pill link when APPROVED document is SYNCED with drive_file_id', () => {
        mockDocumentService.documents.set([
          {
            ...mockDocuments[0],
            id: 'doc-synced',
            status: 'APPROVED',
            drive_sync_status: 'SYNCED',
            drive_file_id: 'drive-file-abc',
            drive_synced_at: '2026-11-20T15:30:00',
          },
        ]);
        fixture.detectChanges();

        const link = fixture.nativeElement.querySelector(
          '#link-drive-doc-synced',
        ) as HTMLAnchorElement | null;
        expect(link).toBeTruthy();
        expect(link?.classList.contains('drive-pill--synced')).toBe(true);
        expect(link?.getAttribute('href')).toBe(
          'https://drive.google.com/file/d/drive-file-abc/view',
        );
        expect(link?.getAttribute('target')).toBe('_blank');
        expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
        expect(link?.querySelector('.pi-cloud')).toBeTruthy();
        expect(link?.textContent?.trim()).toContain('Respaldado');
        expect(component.getDriveSyncedTooltip(mockDocumentService.documents()[0])).toBe(
          'Respaldado el 20/11/2026 15:30',
        );
      });

      it('should render non-link synced pill when drive_file_id is null', () => {
        mockDocumentService.documents.set([
          {
            ...mockDocuments[0],
            id: 'doc-synced-noid',
            status: 'APPROVED',
            drive_sync_status: 'SYNCED',
            drive_file_id: null,
            drive_synced_at: null,
          },
        ]);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('#link-drive-doc-synced-noid')).toBeNull();
        const indicator = fixture.nativeElement.querySelector('#status-drive-synced-doc-synced-noid');
        expect(indicator).toBeTruthy();
        expect(indicator?.classList.contains('drive-pill--synced')).toBe(true);
        expect(indicator?.querySelector('.pi-cloud')).toBeTruthy();
        expect(indicator?.textContent?.trim()).toContain('Respaldado');
        expect(component.getDriveSyncedTooltip(mockDocumentService.documents()[0])).toBe(
          'Respaldado en Google Drive',
        );
      });

      it('should render amber pill when APPROVED document is PENDING', () => {
        mockDocumentService.documents.set([
          {
            ...mockDocuments[0],
            id: 'doc-pending',
            status: 'APPROVED',
            drive_sync_status: 'PENDING',
          },
        ]);
        fixture.detectChanges();

        const indicator = fixture.nativeElement.querySelector('#status-drive-pending-doc-pending');
        expect(indicator).toBeTruthy();
        expect(indicator?.classList.contains('drive-pill--pending')).toBe(true);
        expect(indicator?.querySelector('.pi-spin.pi-spinner')).toBeTruthy();
        expect(indicator?.textContent?.trim()).toContain('Sincronizando');
      });

      it('should render error pill and retry button for ADMIN/APPROVER when ERROR, hiding button for READER', async () => {
        await fixture.whenStable();
        const errorDoc: Document = {
          ...mockDocuments[0],
          id: 'doc-err',
          status: 'APPROVED',
          drive_sync_status: 'ERROR',
          drive_sync_error: 'No se encontró la carpeta destino configurada en Google Drive.',
        };
        mockDocumentService.documents.set([errorDoc]);
        component.currentUserRole = 'APPROVER';
        fixture.detectChanges();

        const errIndicator = fixture.nativeElement.querySelector('#status-drive-error-doc-err');
        const retryBtn = fixture.nativeElement.querySelector('#btn-retry-drive-doc-err');
        expect(errIndicator?.classList.contains('drive-pill--error')).toBe(true);
        expect(errIndicator?.querySelector('.pi-exclamation-circle')).toBeTruthy();
        expect(errIndicator?.textContent?.trim()).toContain('Error');
        expect(retryBtn).toBeTruthy();
        expect(retryBtn?.classList.contains('drive-retry-btn')).toBe(true);
        expect(retryBtn?.querySelector('.pi-refresh')).toBeTruthy();

        expect(component.getDriveErrorTooltip(errorDoc)).toBe(
          'No se encontró la carpeta destino configurada en Google Drive.',
        );
        expect(
          component.getDriveErrorTooltip({
            ...errorDoc,
            drive_sync_error:
              'Google Drive upload failed: Service Accounts do not have storage quota (https://developers.google.com/drive)',
          }),
        ).toBe('Error al sincronizar con Google Drive. Hacé clic en reintentar.');
        expect(
          component.getDriveErrorTooltip({ ...errorDoc, drive_sync_error: 'Drive quota exceeded' }),
        ).toBe('Error al sincronizar con Google Drive. Hacé clic en reintentar.');
        expect(
          component.getDriveErrorTooltip({ ...errorDoc, drive_sync_error: null }),
        ).toBe('Error al sincronizar con Google Drive. Hacé clic en reintentar.');

        component.currentUserRole = 'READER';
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('#btn-retry-drive-doc-err')).toBeNull();
      });

      it('should render manual send button when APPROVED document has null drive_sync_status for ADMIN/APPROVER', async () => {
        await fixture.whenStable();
        mockDocumentService.documents.set([
          {
            ...mockDocuments[0],
            id: 'doc-null',
            status: 'APPROVED',
            drive_sync_status: null,
          },
        ]);
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();

        const sendBtn = fixture.nativeElement.querySelector('#btn-send-drive-doc-null');
        expect(sendBtn).toBeTruthy();
        expect(sendBtn?.classList.contains('drive-send-btn')).toBe(true);
        expect(sendBtn?.querySelector('.pi-cloud-upload')).toBeTruthy();

        component.currentUserRole = 'READER';
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('#btn-send-drive-doc-null')).toBeNull();
        expect(fixture.nativeElement.querySelector('#status-drive-none-doc-null')).toBeTruthy();
      });

      it('should invoke retryDriveSync and show info toast when clicking retry button', async () => {
        const errorDoc: Document = {
          ...mockDocuments[0],
          id: 'doc-retry',
          status: 'APPROVED',
          drive_sync_status: 'ERROR',
          drive_sync_error: 'Auth error',
        };
        mockDocumentService.documents.set([errorDoc]);
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();

        const retryBtn = fixture.nativeElement.querySelector(
          '#btn-retry-drive-doc-retry',
        ) as HTMLButtonElement;
        retryBtn.click();
        await fixture.whenStable();

        expect(mockDocumentService.retryDriveSync).toHaveBeenCalledWith('doc-retry');
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'info',
            detail: 'Reintentando respaldo en Google Drive...',
          }),
        );

        fixture.destroy();
      });

      it('should show initial sync toast "Iniciando respaldo en Google Drive..." when triggering backup from null status', async () => {
        const unbackedDoc: Document = {
          ...mockDocuments[0],
          id: 'doc-first',
          status: 'APPROVED',
          drive_sync_status: null,
        };
        mockDocumentService.documents.set([unbackedDoc]);
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();

        await component.onRetryDriveSync(unbackedDoc);

        expect(mockDocumentService.retryDriveSync).toHaveBeenCalledWith('doc-first');
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'info',
            summary: 'Respaldo',
            detail: 'Iniciando respaldo en Google Drive...',
          }),
        );

        fixture.destroy();
      });

      it('should show error toast and skip polling when initial sync or retry fails', async () => {
        const startPollingSpy = vi.spyOn(component, 'startDriveSyncPolling');
        const unbackedDoc: Document = {
          ...mockDocuments[0],
          id: 'doc-first-fail',
          status: 'APPROVED',
          drive_sync_status: null,
        };
        const errorDoc: Document = {
          ...mockDocuments[0],
          id: 'doc-retry-fail',
          status: 'APPROVED',
          drive_sync_status: 'ERROR',
          drive_sync_error: 'Auth error',
        };
        mockDocumentService.retryDriveSync.mockRejectedValueOnce(new Error('DB failure'));
        await component.onRetryDriveSync(unbackedDoc);

        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            detail: 'No se pudo iniciar el respaldo en Google Drive.',
          }),
        );

        mockDocumentService.retryDriveSync.mockRejectedValueOnce(new Error('DB failure'));
        await component.onRetryDriveSync(errorDoc);

        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            detail: 'No se pudo iniciar el reintento de respaldo.',
          }),
        );
        expect(startPollingSpy).not.toHaveBeenCalled();
      });

      it('should poll PENDING document every 2s, update row to SYNCED, stop polling, and show success toast', async () => {
        vi.useFakeTimers();
        try {
          const initialDoc: Document = {
            ...mockDocuments[0],
            id: 'doc-poll-sync',
            status: 'APPROVED',
            drive_sync_status: null,
          };
          mockDocumentService.documents.set([initialDoc]);
          mockDocumentService.getDriveSyncStatus
            .mockResolvedValueOnce({
              drive_sync_status: 'PENDING',
              drive_file_id: null,
              drive_sync_error: null,
              drive_synced_at: null,
            })
            .mockResolvedValueOnce({
              drive_sync_status: 'SYNCED',
              drive_file_id: 'drive-id-42',
              drive_sync_error: null,
              drive_synced_at: '2026-11-20T22:25:00Z',
            });

          await component.onRetryDriveSync(initialDoc);
          expect(mockDocumentService.getDriveSyncStatus).not.toHaveBeenCalled();

          await vi.advanceTimersByTimeAsync(2000);
          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledTimes(1);

          await vi.advanceTimersByTimeAsync(2000);
          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledTimes(2);
          expect(mockDocumentService.updateLocalDriveSyncState).toHaveBeenCalledWith(
            'doc-poll-sync',
            {
              drive_sync_status: 'SYNCED',
              drive_file_id: 'drive-id-42',
              drive_sync_error: null,
              drive_synced_at: '2026-11-20T22:25:00Z',
            },
          );
          expect(mockDocumentService.documents()[0].drive_sync_status).toBe('SYNCED');
          expect(mockDocumentService.documents()[0].drive_file_id).toBe('drive-id-42');
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'success',
              summary: 'Respaldo completado',
              detail: 'El documento se respaldó correctamente en Google Drive.',
            }),
          );

          await vi.advanceTimersByTimeAsync(6000);
          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledTimes(2);
        } finally {
          fixture.destroy();
          vi.useRealTimers();
        }
      });

      it('should update row to ERROR and show error toast with backend detail or Spanish fallback', async () => {
        vi.useFakeTimers();
        try {
          const docWithMsg: Document = {
            ...mockDocuments[0],
            id: 'doc-err-msg',
            status: 'APPROVED',
            drive_sync_status: 'PENDING',
          };
          const docWithoutMsg: Document = {
            ...mockDocuments[0],
            id: 'doc-err-null',
            status: 'APPROVED',
            drive_sync_status: 'PENDING',
          };
          mockDocumentService.documents.set([docWithMsg, docWithoutMsg]);
          mockDocumentService.getDriveSyncStatus
            .mockResolvedValueOnce({
              drive_sync_status: 'ERROR',
              drive_file_id: null,
              drive_sync_error: 'Permisos insuficientes o cuota excedida en Google Drive.',
              drive_synced_at: null,
            })
            .mockResolvedValueOnce({
              drive_sync_status: 'ERROR',
              drive_file_id: null,
              drive_sync_error: null,
              drive_synced_at: null,
            });

          component.startDriveSyncPolling('doc-err-msg');
          component.startDriveSyncPolling('doc-err-null');

          await vi.advanceTimersByTimeAsync(2000);

          expect(mockDocumentService.documents()[0].drive_sync_status).toBe('ERROR');
          expect(mockDocumentService.documents()[1].drive_sync_status).toBe('ERROR');
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'error',
              summary: 'Error de respaldo',
              detail: 'Permisos insuficientes o cuota excedida en Google Drive.',
            }),
          );
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'error',
              summary: 'Error de respaldo',
              detail: 'No se pudo completar el respaldo en Google Drive.',
            }),
          );
        } finally {
          fixture.destroy();
          vi.useRealTimers();
        }
      });

      it('should stop polling automatically after 15 attempts when status stays PENDING', async () => {
        vi.useFakeTimers();
        try {
          mockDocumentService.getDriveSyncStatus.mockResolvedValue({
            drive_sync_status: 'PENDING',
            drive_file_id: null,
            drive_sync_error: null,
            drive_synced_at: null,
          });

          component.startDriveSyncPolling('doc-timeout');

          await vi.advanceTimersByTimeAsync(2000 * 20);

          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledTimes(15);
          expect(mockMessageService.add).not.toHaveBeenCalled();
        } finally {
          fixture.destroy();
          vi.useRealTimers();
        }
      });

      it('should avoid creating duplicate polling loops for the same documentId', async () => {
        vi.useFakeTimers();
        try {
          mockDocumentService.getDriveSyncStatus.mockResolvedValue({
            drive_sync_status: 'PENDING',
            drive_file_id: null,
            drive_sync_error: null,
            drive_synced_at: null,
          });

          component.startDriveSyncPolling('doc-dup');
          component.startDriveSyncPolling('doc-dup');

          await vi.advanceTimersByTimeAsync(2000);

          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledTimes(1);
        } finally {
          fixture.destroy();
          vi.useRealTimers();
        }
      });

      it('should clear active polling timers when component is destroyed', async () => {
        vi.useFakeTimers();
        try {
          component.startDriveSyncPolling('doc-destroy');
          fixture.destroy();

          await vi.advanceTimersByTimeAsync(10000);

          expect(mockDocumentService.getDriveSyncStatus).not.toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });

      it('should show initial sync toast and start polling when approving a document via saveStatus', async () => {
        vi.useFakeTimers();
        try {
          const reviewedDoc: Document = {
            ...mockDocuments[0],
            id: 'doc-rev-approve',
            status: 'REVIEWED',
            drive_sync_status: null,
          };
          mockDocumentService.documents.set([reviewedDoc]);
          mockDocumentService.loadDocuments.mockImplementationOnce(async () => {
            mockDocumentService.documents.set([
              { ...reviewedDoc, status: 'APPROVED', drive_sync_status: 'PENDING' },
            ]);
          });
          mockDocumentService.getDriveSyncStatus.mockResolvedValueOnce({
            drive_sync_status: 'SYNCED',
            drive_file_id: 'drive-approved-1',
            drive_sync_error: null,
            drive_synced_at: '2026-11-20T22:30:00Z',
          });

          component.openStatusModal(reviewedDoc);
          await component.saveStatus();

          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'info',
              summary: 'Respaldo',
              detail: 'Iniciando respaldo en Google Drive...',
            }),
          );

          await vi.advanceTimersByTimeAsync(2000);

          expect(mockDocumentService.getDriveSyncStatus).toHaveBeenCalledWith('doc-rev-approve');
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'success',
              summary: 'Respaldo completado',
              detail: 'El documento se respaldó correctamente en Google Drive.',
            }),
          );
        } finally {
          fixture.destroy();
          vi.useRealTimers();
        }
      });
    });

    describe('Document Traceability History Drawer', () => {
      it('should show history button for ADMIN and APPROVER and hide it for READER', () => {
        const doc = mockDocuments[0];
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();
        const adminBtn = fixture.nativeElement.querySelector(`#btn-history-${doc.id}`);
        expect(adminBtn).toBeTruthy();
        expect(adminBtn?.querySelector('.pi-history')).toBeTruthy();

        component.currentUserRole = 'APPROVER';
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector(`#btn-history-${doc.id}`)).toBeTruthy();

        component.currentUserRole = 'READER';
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector(`#btn-history-${doc.id}`)).toBeNull();
      });

      it('should open history drawer and load document history when clicking history button', async () => {
        const doc = mockDocuments[0];
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();

        const historyBtn = fixture.nativeElement.querySelector(
          `#btn-history-${doc.id}`,
        ) as HTMLButtonElement;
        historyBtn.click();
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.isHistoryDrawerVisible).toBe(true);
        expect(component.selectedHistoryDocument).toEqual(doc);
        expect(mockAuditReportService.getDocumentHistory).toHaveBeenCalledWith(doc.id);

        component.onHistoryDrawerVisibleChange(false);
        expect(component.isHistoryDrawerVisible).toBe(false);
        expect(component.selectedHistoryDocument).toBeNull();
      });
    });

    describe('Onboarding tour data-tour anchors', () => {
      it('should render repository-table, repository-search, repository-upload-btn when permitted, and document-read-eye exclusively on the first row', () => {
        component.currentUserRole = 'EDITOR';
        mockDocumentService.documents.set([...mockDocuments]);
        fixture.detectChanges();

        const compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.querySelector('[data-tour="repository-table"]')).toBeTruthy();
        expect(compiled.querySelector('input[data-tour="repository-search"]')).toBeTruthy();
        expect(
          compiled.querySelector('#btn-upload-document[data-tour="repository-upload-btn"]'),
        ).toBeTruthy();

        const eyeAnchors = compiled.querySelectorAll('[data-tour="document-read-eye"]');
        expect(eyeAnchors).toHaveLength(1);
        expect(eyeAnchors[0].id).toBe(`btn-view-${mockDocuments[0].id}`);

        component.currentUserRole = 'READER';
        fixture.detectChanges();
        expect(compiled.querySelector('[data-tour="repository-upload-btn"]')).toBeNull();
      });
    });

    describe('Hierarchical Document Associations & Row Expansion', () => {
      const parentApproved: Document = {
        id: '100',
        code: 'PE-02',
        title: 'Procedimiento Química Clínica',
        version: 1,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/pe02.pdf',
        creator_id: 'usr-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-03T10:00:00Z',
        parent_document_ids: [],
        child_documents: [
          {
            id: 101,
            code: 'INS-QUI-01',
            title: 'Instructivo Borrador',
            version: 0,
            status: 'DRAFT',
            file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
            process_area: 'quimica_clinica',
            relation_type: 'CHILD_DOCUMENT',
          },
          {
            id: 102,
            code: 'INS-QUI-02',
            title: 'Instructivo Aprobado',
            version: 0,
            status: 'APPROVED',
            file_url: 'https://storage.supabase.com/sgc-files/ins02.pdf',
            process_area: 'quimica_clinica',
            relation_type: 'CHILD_DOCUMENT',
          },
        ],
      };

      const childDraftDoc: Document = {
        id: '101',
        code: 'INS-QUI-01',
        title: 'Instructivo Borrador',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
        creator_id: 'usr-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-04T10:00:00Z',
        parent_document_ids: [100],
        child_documents: [],
      };

      const childApprovedDoc: Document = {
        id: '102',
        code: 'INS-QUI-02',
        title: 'Instructivo Aprobado',
        version: 0,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/ins02.pdf',
        creator_id: 'usr-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
        parent_document_ids: [100],
        child_documents: [],
      };

      const obsoleteDoc: Document = {
        id: '103',
        code: 'INS-OBS-01',
        title: 'Instructivo Obsoleto',
        version: 0,
        status: 'OBSOLETE',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/insobs.pdf',
        creator_id: 'usr-1',
        created_at: '2026-11-01T10:00:00Z',
        updated_at: '2026-11-05T10:00:00Z',
        parent_document_ids: [],
        child_documents: [],
      };

      const discontinuedDoc: Document = {
        id: '104',
        code: 'INS-BAJ-01',
        title: 'Instructivo Dado de Baja',
        version: 0,
        status: 'DISCONTINUED',
        process_area: 'quimica_clinica',
        file_url: null,
        creator_id: 'usr-1',
        created_at: '2026-11-01T10:00:00Z',
        updated_at: '2026-11-05T10:00:00Z',
        parent_document_ids: [],
        child_documents: [],
      };

      it('should filter modal candidate options excluding self, cycles, and OBSOLETE/DISCONTINUED unless already linked', () => {
        mockDocumentService.documents.set([
          parentApproved,
          childDraftDoc,
          childApprovedDoc,
          obsoleteDoc,
          discontinuedDoc,
        ]);
        mockDocumentService.wouldCreateCycle.mockImplementation(
          (_parentId: number, candidateId: number) => candidateId === 101,
        );

        try {
          component.openUploadDialog();
          expect(component.uploadChildDocumentOptions().map((o) => o.id)).toEqual([
            101,
            102,
            100,
          ]);

          const editingWithLinkedObsolete: Document = {
            ...parentApproved,
            child_documents: [
              ...(parentApproved.child_documents ?? []),
              {
                id: 103,
                code: 'INS-OBS-01',
                title: 'Instructivo Obsoleto',
                version: 0,
                status: 'OBSOLETE',
                file_url: null,
                process_area: 'quimica_clinica',
                relation_type: 'CHILD_DOCUMENT',
              },
            ],
          };
          component.openEditDocumentModal(editingWithLinkedObsolete);

          const editOptionIds = component.editChildDocumentOptions().map((o) => o.id);
          // Excludes self (100), cyclic candidate (101), and unlinked DISCONTINUED (104), while keeping linked OBSOLETE (103)
          expect(editOptionIds).toEqual([103, 102]);
        } finally {
          mockDocumentService.wouldCreateCycle.mockReturnValue(false);
        }
      });

      it('should pre-populate inherited childDocumentIds when entering an existing code and from doc.child_documents on edit', () => {
        mockDocumentService.documents.set([parentApproved, childDraftDoc, childApprovedDoc]);

        component.openUploadDialog();
        component.documentForm.controls.code.setValue('PE-02');
        expect(component.documentForm.controls.childDocumentIds.value).toEqual([101, 102]);

        // Manual edit stops code changes from overwriting selection
        component.onUploadChildDocumentsChange();
        component.documentForm.controls.childDocumentIds.setValue([102]);
        component.documentForm.controls.code.setValue('PE-02');
        expect(component.documentForm.controls.childDocumentIds.value).toEqual([102]);

        component.openEditDocumentModal(parentApproved);
        expect(component.editDocumentForm.controls.childDocumentIds.value).toEqual([101, 102]);
      });

      it('should persist child relations via syncDocumentRelations on saveDocument and saveEditDocument', async () => {
        mockDocumentService.documents.set([parentApproved, childDraftDoc, childApprovedDoc]);
        mockDocumentService.createDocument.mockResolvedValueOnce(250);
        mockDocumentService.syncDocumentRelations.mockResolvedValue({ added: [102], removed: [] });

        const pdfFile = new File(['pdf'], 'new.pdf', { type: 'application/pdf' });
        component.openUploadDialog();
        component.documentForm.patchValue({
          title: 'Nuevo Documento Padre',
          code: 'PE-99',
          process_area: 'quimica_clinica',
          childDocumentIds: [102],
          file: pdfFile,
        });

        await component.saveDocument();

        expect(mockDocumentService.syncDocumentRelations).toHaveBeenCalledWith(250, [102]);

        mockDocumentService.syncDocumentRelations.mockClear();
        component.openEditDocumentModal(parentApproved);
        component.editDocumentForm.patchValue({
          childDocumentIds: [101],
        });

        await component.saveEditDocument();

        expect(mockDocumentService.syncDocumentRelations).toHaveBeenCalledWith(100, [101]);
      });

      it('should keep edit modal open and show Spanish error toast when syncDocumentRelations fails', async () => {
        mockDocumentService.syncDocumentRelations.mockRejectedValueOnce(
          new Error(
            'No se puede crear la asociación porque generaría una referencia circular en la jerarquía documental.',
          ),
        );

        component.openEditDocumentModal(parentApproved);
        component.editDocumentForm.patchValue({ childDocumentIds: [101] });

        await component.saveEditDocument();

        expect(component.isEditModalVisible).toBe(true);
        expect(component.editDocumentForm.controls.childDocumentIds.value).toEqual([101]);
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error al actualizar',
            detail:
              'No se puede crear la asociación porque generaría una referencia circular en la jerarquía documental.',
          }),
        );
      });

      it('should render expand toggle only when visible child documents exist', () => {
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        mockDocumentService.documents.set([parentApproved, childApprovedDoc]);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const parentToggle = host.querySelector('#btn-expand-100') as HTMLButtonElement | null;
        const leafToggle = host.querySelector('#btn-expand-102') as HTMLButtonElement | null;

        expect(parentToggle).not.toBeNull();
        expect(parentToggle?.textContent).toContain('2');
        expect(leafToggle).toBeNull();
      });

      it('should render subtable on expanded row and open PDF viewer via openRelatedDocumentPdf', async () => {
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        mockDocumentService.documents.set([parentApproved, childDraftDoc, childApprovedDoc]);
        component.expandedRows = { '100': true };
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const subtable = host.querySelector('app-related-documents-subtable');
        expect(subtable).not.toBeNull();
        expect(subtable?.textContent).toContain('INS-QUI-01');
        expect(subtable?.textContent).toContain('INS-QUI-02');

        const openPdfSpy = vi.spyOn(component, 'openPdfViewer').mockResolvedValue(undefined);
        const childBtn = host.querySelector('#btn-child-pdf-102') as HTMLButtonElement;
        childBtn.click();
        await Promise.resolve();

        expect(openPdfSpy).toHaveBeenCalledWith(childApprovedDoc);
      });

      it('should show graceful Spanish warning toast in openRelatedDocumentPdf when document or file_url is unavailable', async () => {
        mockDocumentService.documents.set([parentApproved, discontinuedDoc]);

        await component.openRelatedDocumentPdf({
          id: 999,
          code: 'MISSING',
          title: 'Inexistente',
          version: 0,
          status: 'APPROVED',
          file_url: 'https://example.com/missing.pdf',
          process_area: null,
          relation_type: 'CHILD_DOCUMENT',
        });

        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'warn',
            summary: 'Documento no disponible',
          }),
        );

        await component.openRelatedDocumentPdf({
          id: 104,
          code: 'INS-BAJ-01',
          title: 'Sin PDF',
          version: 0,
          status: 'DISCONTINUED',
          file_url: null,
          process_area: 'quimica_clinica',
          relation_type: 'CHILD_DOCUMENT',
        });

        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'warn',
            summary: 'Archivo no disponible',
          }),
        );
      });

      it('should hide status filter and restrict parents/children/expand toggles to APPROVED for READER-only users', () => {
        const parentWithOnlyDraftChild: Document = {
          ...parentApproved,
          id: '110',
          code: 'PE-05',
          child_documents: [parentApproved.child_documents![0]],
        };
        mockDocumentService.documents.set([
          parentApproved,
          parentWithOnlyDraftChild,
          childDraftDoc,
          childApprovedDoc,
        ]);
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        expect(component.isReaderOnly()).toBe(true);
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('#select-doc-status-filter')).toBeNull();
        expect(component.displayedDocuments.map((d) => d.id)).toEqual(['100', '110', '102']);
        expect(component.getVisibleChildDocuments(parentApproved).map((c) => c.id)).toEqual([102]);
        expect(host.querySelector('#btn-expand-100')).not.toBeNull();
        expect(host.querySelector('#btn-expand-110')).toBeNull();
      });

      it('should exclude non-matching children and prune stale expanded rows when ADMIN filters by APPROVED', () => {
        const parentOnlyDraftChildren: Document = {
          ...parentApproved,
          child_documents: [parentApproved.child_documents![0]],
        };
        mockDocumentService.documents.set([parentOnlyDraftChildren, childDraftDoc]);
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        component.expandedRows = { '100': true };
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('app-related-documents-subtable')).not.toBeNull();

        component.selectedStatus = 'APPROVED';
        fixture.detectChanges();

        expect(component.getVisibleChildDocuments(parentOnlyDraftChildren)).toEqual([]);
        expect(component.expandedRows['100']).toBeUndefined();
        expect(fixture.nativeElement.querySelector('#btn-expand-100')).toBeNull();
        expect(fixture.nativeElement.querySelector('app-related-documents-subtable')).toBeNull();
      });

      it('should restore non-obsolete and non-discontinued children when ADMIN clears the status filter', () => {
        const parentMixed: Document = {
          ...parentApproved,
          child_documents: [
            ...(parentApproved.child_documents ?? []),
            {
              id: 103,
              code: 'INS-OBS-01',
              title: 'Obsoleto',
              version: 0,
              status: 'OBSOLETE',
              file_url: null,
              process_area: 'quimica_clinica',
              relation_type: 'CHILD_DOCUMENT',
            },
            {
              id: 104,
              code: 'INS-BAJ-01',
              title: 'Dado de baja',
              version: 0,
              status: 'DISCONTINUED',
              file_url: null,
              process_area: 'quimica_clinica',
              relation_type: 'CHILD_DOCUMENT',
            },
          ],
        };
        mockDocumentService.documents.set([parentMixed]);
        component.currentUserRole = 'ADMIN';

        component.selectedStatus = 'APPROVED';
        expect(component.getVisibleChildDocuments(parentMixed).map((c) => c.id)).toEqual([102]);

        component.selectedStatus = null;
        expect(component.getVisibleChildDocuments(parentMixed).map((c) => c.id)).toEqual([
          101,
          102,
        ]);
      });

      it('exportPdf() should output tree rows with child Proceso, Fecha, Latin-1 prefix, and visibleIds/readerOnly scoping', () => {
        mockAutoTable.mockClear();
        mockDocumentService.documents.set([parentApproved, childDraftDoc, childApprovedDoc]);
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = 'APPROVED';
        component.documentsTable.filteredValue = [parentApproved, childApprovedDoc];
        fixture.detectChanges();

        component.exportPdf();

        const callConfig = mockAutoTable.mock.calls[0][1];
        expect(callConfig.body).toHaveLength(2);
        expect(callConfig.body[0][0]).toBe('PE-02');
        expect(callConfig.body[1][0]).toBe('- INS-QUI-02');
        expect(callConfig.body[1][2]).toBe('Química Clínica');
        expect(callConfig.body[1][5]).toBe('12/2026');
        // No unsupported Unicode arrow characters
        expect(String(callConfig.body[1][0])).not.toMatch(/[^\x20-\xFF]/);

        // Also verify READER-only scoping excludes DRAFT children even if present in input rows
        mockAutoTable.mockClear();
        component.documentsTable.filteredValue = null;
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        component.exportPdf();
        const readerCallConfig = mockAutoTable.mock.calls[0][1];
        expect(readerCallConfig.body).toHaveLength(2);
        expect(readerCallConfig.body.map((r: string[]) => r[0])).toEqual(['PE-02', '- INS-QUI-02']);
      });

      it('exportExcel() should export flat rows with Documentos Asociados scoped by visibleIds and readerOnly', () => {
        mockSaveAs.mockClear();
        const jsonToSheetSpy = vi.spyOn(XLSX.utils, 'json_to_sheet');
        mockDocumentService.documents.set([parentApproved, childDraftDoc, childApprovedDoc]);

        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        fixture.detectChanges();

        component.exportExcel();
        let exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
        // Strictly flat: 1 row per document in repository (no extra child sub-rows)
        expect(exportedRows).toHaveLength(3);
        const parentRowUnfiltered = exportedRows.find((r) => r['Código'] === 'PE-02');
        expect(parentRowUnfiltered?.['Documentos Asociados']).toBe('INS-QUI-01, INS-QUI-02');

        jsonToSheetSpy.mockClear();
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        component.exportExcel();
        exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
        expect(exportedRows).toHaveLength(2);
        const parentRowReader = exportedRows.find((r) => r['Código'] === 'PE-02');
        expect(parentRowReader?.['Documentos Asociados']).toBe('INS-QUI-02');
        const leafRowReader = exportedRows.find((r) => r['Código'] === 'INS-QUI-02');
        expect(leafRowReader?.['Documentos Asociados']).toBe('-');
      });
    });

    describe('DOCX Draft Upload, Google Docs Editing & Format Badges', () => {
      const docxDraftDoc: Document = {
        id: '901',
        code: 'PE-DOCX-901',
        title: 'Procedimiento Colaborativo Borrador',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-901',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-901/edit',
        creator_id: 'user-1',
        created_at: '2026-12-09T10:00:00Z',
        updated_at: '2026-12-09T10:00:00Z',
      };

      const docxReviewedDoc: Document = {
        ...docxDraftDoc,
        id: '902',
        code: 'PE-DOCX-902',
        title: 'Procedimiento Colaborativo Revisado',
        status: 'REVIEWED',
        google_doc_id: 'gdoc-902',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-902/edit',
      };

      const docxApprovedDoc: Document = {
        ...docxDraftDoc,
        id: '903',
        code: 'PE-DOCX-903',
        title: 'Procedimiento Colaborativo Aprobado',
        status: 'APPROVED',
        file_url: 'https://storage.supabase.com/sgc-files/PE-DOCX-903.pdf',
      };

      const pdfDraftDoc: Document = {
        id: '904',
        code: 'PE-PDF-904',
        title: 'Procedimiento Estático PDF',
        version: 1,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/PE-PDF-904.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'user-1',
        created_at: '2026-12-09T10:00:00Z',
        updated_at: '2026-12-09T10:00:00Z',
      };

      it('onFileSelect() accepts valid .docx and .pdf files and updates selectedUploadFormat', () => {
        const docxFile = new File(['PK\u0003\u0004'], 'borrador.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });

        component.openUploadDialog();
        component.onFileSelect({ files: [docxFile] });

        expect(component.selectedUploadFormat()).toBe('DOCX');
        expect(component.fileValidationError()).toBeNull();
        expect(component.documentForm.controls.file.value).toBe(docxFile);
        expect(component.documentForm.controls.file.valid).toBe(true);

        const pdfFile = new File(['%PDF-1.7'], 'manual.pdf', { type: 'application/pdf' });
        component.onFileSelect({ files: [pdfFile] });

        expect(component.selectedUploadFormat()).toBe('PDF');
        expect(component.fileValidationError()).toBeNull();
        expect(component.documentForm.controls.file.value).toBe(pdfFile);
        expect(component.documentForm.controls.file.valid).toBe(true);
      });

      it('onFileSelect() rejects unsupported extension (.txt) and files > 10 MB with Spanish inline errors', () => {
        component.openUploadDialog();

        const txtFile = new File(['plain text'], 'notas.txt', { type: 'text/plain' });
        component.onFileSelect({ files: [txtFile] });

        expect(component.selectedUploadFormat()).toBeNull();
        expect(component.documentForm.controls.file.value).toBeNull();
        expect(component.fileValidationError()).toBe(
          'Formato no permitido. Seleccioná un archivo PDF (.pdf) o Word (.docx).',
        );

        const oversizedDocx = new File(
          [new ArrayBuffer(10 * 1024 * 1024 + 512)],
          'pesado.docx',
          {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          },
        );
        component.onFileSelect({ files: [oversizedDocx] });

        expect(component.selectedUploadFormat()).toBeNull();
        expect(component.documentForm.controls.file.value).toBeNull();
        expect(component.fileValidationError()).toBe(
          'El archivo supera el límite máximo permitido de 10 MB.',
        );
      });

      it('upload modal renders the Google Docs conversion info notice only when a .docx file is selected', () => {
        component.openUploadDialog();
        fixture.detectChanges();

        expect(document.body.textContent).not.toContain(
          'Este archivo Word se convertirá automáticamente en un borrador editable de Google Docs.',
        );

        const docxFile = new File(['PK\u0003\u0004'], 'borrador.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });
        component.onFileSelect({ files: [docxFile] });
        fixture.detectChanges();

        expect(document.body.textContent).toContain(
          'Este archivo Word se convertirá automáticamente en un borrador editable de Google Docs.',
        );

        const pdfFile = new File(['%PDF-1.7'], 'manual.pdf', { type: 'application/pdf' });
        component.onFileSelect({ files: [pdfFile] });
        fixture.detectChanges();

        expect(document.body.textContent).not.toContain(
          'Este archivo Word se convertirá automáticamente en un borrador editable de Google Docs.',
        );
      });

      it('saveDocument() keeps upload modal open with preserved inputs and shows Spanish error toast when .docx conversion fails', async () => {
        mockDocumentService.createDocument.mockRejectedValueOnce(
          new Error('No se pudo autenticar con Google Drive para convertir el documento.'),
        );
        vi.mocked(mockMessageService.add).mockClear();

        const docxFile = new File(['PK\u0003\u0004'], 'borrador.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });
        component.openUploadDialog();
        component.documentForm.patchValue({
          title: 'Instructivo Crítico',
          code: 'INS-CRIT-01',
          process_area: 'quimica_clinica',
        });
        component.onFileSelect({ files: [docxFile] });

        await component.saveDocument();

        expect(component.isDialogVisible).toBe(true);
        expect(component.isSubmitting).toBe(false);
        expect(component.documentForm.controls.title.value).toBe('Instructivo Crítico');
        expect(component.documentForm.controls.code.value).toBe('INS-CRIT-01');
        expect(component.documentForm.controls.file.value).toBe(docxFile);
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error al guardar',
            detail: 'No se pudo autenticar con Google Drive para convertir el documento.',
          }),
        );
      });

      it('saveDocument() shows .docx success toast and secondary warning toast when import warnings are emitted', async () => {
        mockDocumentService.createDocument.mockImplementationOnce(
          async (
            _file: File,
            _meta: Partial<Document>,
            options?: {
              onProgressStep?: (msg: string) => void;
              onImportWarnings?: (warnings: string[]) => void;
            },
          ) => {
            options?.onProgressStep?.('Convirtiendo borrador .docx a Google Docs...');
            options?.onImportWarnings?.(['No se pudo asignar permiso a revisor@lab.com.']);
            return 950;
          },
        );
        vi.mocked(mockMessageService.add).mockClear();

        const docxFile = new File(['PK\u0003\u0004'], 'borrador.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });
        component.openUploadDialog();
        component.documentForm.patchValue({
          title: 'Instructivo Nuevo',
          code: 'INS-NEW-01',
          process_area: 'quimica_clinica',
        });
        component.onFileSelect({ files: [docxFile] });

        await component.saveDocument();

        expect(component.isDialogVisible).toBe(false);
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'success',
            summary: 'Documento guardado',
            detail: 'Borrador .docx importado a Google Docs correctamente.',
          }),
        );
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'warn',
            summary: 'Advertencia de permisos en Google Docs',
            detail: 'No se pudo asignar permiso a revisor@lab.com.',
          }),
        );
      });

      it('canEditGoogleDoc() returns true for DOCX drafts in DRAFT and REVIEWED for ADMIN, EDITOR, REVIEWER, and APPROVER', () => {
        for (const role of ['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER']) {
          expect(component.canEditGoogleDoc(docxDraftDoc, role)).toBe(true);
          expect(component.canEditGoogleDoc(docxReviewedDoc, role)).toBe(true);
        }
      });

      it('canEditGoogleDoc() returns false for READER-only users across all states', () => {
        expect(component.canEditGoogleDoc(docxDraftDoc, ['READER'])).toBe(false);
        expect(component.canEditGoogleDoc(docxReviewedDoc, ['READER'])).toBe(false);
        expect(component.canEditGoogleDoc(docxApprovedDoc, ['READER'])).toBe(false);
      });

      it('canEditGoogleDoc() returns false for APPROVED, OBSOLETE, DISCONTINUED, PDF documents, and missing google_doc_url', () => {
        expect(component.canEditGoogleDoc(docxApprovedDoc, 'ADMIN')).toBe(false);
        expect(
          component.canEditGoogleDoc({ ...docxDraftDoc, status: 'OBSOLETE' }, 'ADMIN'),
        ).toBe(false);
        expect(
          component.canEditGoogleDoc({ ...docxDraftDoc, status: 'DISCONTINUED' }, 'ADMIN'),
        ).toBe(false);
        expect(component.canEditGoogleDoc(pdfDraftDoc, 'ADMIN')).toBe(false);
        expect(
          component.canEditGoogleDoc({ ...docxDraftDoc, google_doc_url: null }, 'ADMIN'),
        ).toBe(false);
        expect(
          component.canEditGoogleDoc({ ...docxDraftDoc, google_doc_url: '   ' }, 'ADMIN'),
        ).toBe(false);
      });

      it('openGoogleDoc() opens valid https://docs.google.com/ URL in new tab with noopener,noreferrer when authorized', () => {
        component.currentUserRole = 'EDITOR';
        const windowOpenSpy = vi.spyOn(window, 'open').mockReturnValue(null);

        try {
          component.openGoogleDoc(docxDraftDoc);
          expect(windowOpenSpy).toHaveBeenCalledWith(
            'https://docs.google.com/document/d/gdoc-901/edit',
            '_blank',
            'noopener,noreferrer',
          );
        } finally {
          windowOpenSpy.mockRestore();
        }
      });

      it('openGoogleDoc() blocks window.open and shows Spanish warning toast for unauthorized role or invalid URL', () => {
        const windowOpenSpy = vi.spyOn(window, 'open').mockReturnValue(null);
        vi.mocked(mockMessageService.add).mockClear();

        try {
          component.currentUserRoles = ['READER'];
          component.openGoogleDoc(docxDraftDoc);
          expect(windowOpenSpy).not.toHaveBeenCalled();
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'warn',
              summary: 'Acceso no disponible',
            }),
          );

          vi.mocked(mockMessageService.add).mockClear();
          component.currentUserRole = 'ADMIN';
          component.openGoogleDoc({
            ...docxDraftDoc,
            google_doc_url: 'https://evil.example.com/phishing',
          });
          expect(windowOpenSpy).not.toHaveBeenCalled();
          expect(mockMessageService.add).toHaveBeenCalledWith(
            expect.objectContaining({
              severity: 'warn',
              summary: 'Enlace no disponible',
            }),
          );
        } finally {
          windowOpenSpy.mockRestore();
        }
      });

      it('template replaces pi-eye with #btn-edit-gdoc-<id> when canEditGoogleDoc() is true and keeps #btn-view-<id> otherwise', () => {
        mockDocumentService.documents.set([docxDraftDoc, pdfDraftDoc]);
        component.currentUserRole = 'EDITOR';
        fixture.detectChanges();

        const editGdocBtn = fixture.nativeElement.querySelector(
          '#btn-edit-gdoc-' + docxDraftDoc.id,
        ) as HTMLButtonElement | null;
        const docxEyeBtn = fixture.nativeElement.querySelector(
          '#btn-view-' + docxDraftDoc.id,
        ) as HTMLButtonElement | null;
        const pdfEyeBtn = fixture.nativeElement.querySelector(
          '#btn-view-' + pdfDraftDoc.id,
        ) as HTMLButtonElement | null;

        expect(editGdocBtn).not.toBeNull();
        expect(editGdocBtn?.querySelector('.pi-file-edit')).not.toBeNull();
        expect(docxEyeBtn).toBeNull();
        expect(pdfEyeBtn).not.toBeNull();
        expect(pdfEyeBtn?.querySelector('.pi-eye')).not.toBeNull();

        // READER sees only APPROVED docs and never sees #btn-edit-gdoc-*
        mockDocumentService.documents.set([docxApprovedDoc]);
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        expect(
          fixture.nativeElement.querySelector('#btn-edit-gdoc-' + docxApprovedDoc.id),
        ).toBeNull();
      });

      it('template renders DOCS micro-badge only for active DOCX drafts without file_url and PDF micro-badge for approved DOCX and PDF documents', () => {
        mockDocumentService.documents.set([
          docxDraftDoc,
          docxReviewedDoc,
          docxApprovedDoc,
          pdfDraftDoc,
        ]);
        component.currentUserRole = 'ADMIN';
        fixture.detectChanges();

        expect(component.getDisplayFormat(docxDraftDoc)).toBe('DOCS');
        expect(component.getDisplayFormat(docxReviewedDoc)).toBe('DOCS');
        expect(component.getDisplayFormat(docxApprovedDoc)).toBe('PDF');
        expect(component.getDisplayFormat(pdfDraftDoc)).toBe('PDF');

        const docxDraftBadge = fixture.nativeElement.querySelector(
          '#badge-format-' + docxDraftDoc.id,
        ) as HTMLElement | null;
        const docxReviewedBadge = fixture.nativeElement.querySelector(
          '#badge-format-' + docxReviewedDoc.id,
        ) as HTMLElement | null;
        const docxApprovedBadge = fixture.nativeElement.querySelector(
          '#badge-format-' + docxApprovedDoc.id,
        ) as HTMLElement | null;
        const pdfBadge = fixture.nativeElement.querySelector(
          '#badge-format-' + pdfDraftDoc.id,
        ) as HTMLElement | null;

        expect(docxDraftBadge?.textContent?.trim()).toBe('DOCS');
        expect(docxDraftBadge?.querySelector('.pi-file-edit')).not.toBeNull();

        expect(docxReviewedBadge?.textContent?.trim()).toBe('DOCS');
        expect(docxReviewedBadge?.querySelector('.pi-file-edit')).not.toBeNull();

        expect(docxApprovedBadge?.textContent?.trim()).toBe('PDF');
        expect(docxApprovedBadge?.querySelector('.pi-file-pdf')).not.toBeNull();
        expect(docxApprovedBadge?.querySelector('.pi-file-edit')).toBeNull();

        expect(pdfBadge?.textContent?.trim()).toBe('PDF');
        expect(pdfBadge?.querySelector('.pi-file-pdf')).not.toBeNull();
      });
    });

    describe('Tree Table Child Deduplication, Promotion & Subtable Action Parity', () => {
      const parentDoc: Document = {
        id: '100',
        code: 'PE-02',
        title: 'Procedimiento de Química',
        version: 1,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/pe02.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'u-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
        parent_document_ids: [],
        child_documents: [
          {
            id: 101,
            code: 'INS-QUI-01',
            title: 'Instructivo Aprobado PDF',
            version: 0,
            status: 'APPROVED',
            file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
            process_area: 'quimica_clinica',
            relation_type: 'CHILD_DOCUMENT',
          },
          {
            id: 102,
            code: 'INS-QUI-02',
            title: 'Instructivo Borrador DOCX',
            version: 0,
            status: 'DRAFT',
            file_url: null,
            process_area: 'quimica_clinica',
            relation_type: 'CHILD_DOCUMENT',
          },
          {
            id: 103,
            code: 'INS-QUI-03',
            title: 'Instructivo Borrador PDF',
            version: 0,
            status: 'DRAFT',
            file_url: 'https://storage.supabase.com/sgc-files/ins03.pdf',
            process_area: 'quimica_clinica',
            relation_type: 'CHILD_DOCUMENT',
          },
        ],
      };

      const approvedChildPdf: Document = {
        id: '101',
        code: 'INS-QUI-01',
        title: 'Instructivo Aprobado PDF',
        version: 0,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'u-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
        parent_document_ids: [100],
      };

      const draftChildDocx: Document = {
        id: '102',
        code: 'INS-QUI-02',
        title: 'Instructivo Borrador DOCX',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-102',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-102/edit',
        creator_id: 'u-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
        parent_document_ids: [100],
      };

      const draftChildPdf: Document = {
        id: '103',
        code: 'INS-QUI-03',
        title: 'Instructivo Borrador PDF',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/ins03.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'u-1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T10:00:00Z',
        parent_document_ids: [100],
      };

      it('excludes child rows from rootFilteredDocuments when their parent is visible, while keeping flat exports complete', () => {
        mockDocumentService.documents.set([parentDoc, approvedChildPdf, draftChildDocx, draftChildPdf]);
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        fixture.detectChanges();

        expect(component.rootFilteredDocuments().map((d) => d.id)).toEqual(['100']);
        expect(component.filteredDocuments().map((d) => d.id)).toEqual([
          '100',
          '101',
          '102',
          '103',
        ]);
        expect(component.getDocumentsToExport().map((d) => d.id)).toEqual([
          '100',
          '101',
          '102',
          '103',
        ]);

        const jsonToSheetSpy = vi.spyOn(XLSX.utils, 'json_to_sheet');
        component.exportExcel();
        const exportedRows = jsonToSheetSpy.mock.calls[0][0] as Record<string, string>[];
        expect(exportedRows).toHaveLength(4);
      });

      it('promotes child documents to rootFilteredDocuments when status or search filters exclude all parents', () => {
        mockDocumentService.documents.set([parentDoc, approvedChildPdf, draftChildDocx, draftChildPdf]);
        component.currentUserRole = 'ADMIN';

        // Status filter excludes APPROVED parent -> DRAFT children promote to root
        component.selectedStatus = 'DRAFT';
        fixture.detectChanges();
        expect(component.rootFilteredDocuments().map((d) => d.id)).toEqual(['102', '103']);

        // Clearing status restores parent-only root, then text search promotes matching child
        component.selectedStatus = null;
        component.globalFilterValue.set('INS-QUI-03');
        fixture.detectChanges();
        expect(component.rootFilteredDocuments().map((d) => d.id)).toEqual(['103']);
      });

      it('promotes APPROVED children to root when READER-only visibility excludes their non-approved parent', () => {
        const draftParent: Document = {
          ...parentDoc,
          id: '200',
          code: 'PE-DRAFT',
          status: 'DRAFT',
        };
        const approvedOrphanChild: Document = {
          ...approvedChildPdf,
          id: '201',
          code: 'INS-APR-201',
          parent_document_ids: [200],
        };

        mockDocumentService.documents.set([draftParent, approvedOrphanChild]);
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        expect(component.rootFilteredDocuments().map((d) => d.id)).toEqual(['201']);
      });

      it('renders DOCS/PDF badges and full 6-slot actions on expanded child rows for ADMIN and restricts READER to read-only eye', () => {
        mockDocumentService.documents.set([parentDoc, approvedChildPdf, draftChildDocx, draftChildPdf]);
        component.currentUserRole = 'ADMIN';
        component.expandedRows = { '100': true };
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('#badge-child-format-101')?.textContent?.trim()).toBe('PDF');
        expect(host.querySelector('#badge-child-format-102')?.textContent?.trim()).toBe('DOCS');

        // Child 102 is DRAFT DOCX -> contextual Google Docs button + edit/status/history/delete
        const gdocBtn = host.querySelector('#btn-child-gdoc-102') as HTMLButtonElement | null;
        expect(gdocBtn).not.toBeNull();
        expect(host.querySelector('#btn-child-pdf-102')).toBeNull();

        const openGoogleDocSpy = vi.spyOn(component, 'openGoogleDoc').mockImplementation(() => undefined);
        const editSpy = vi.spyOn(component, 'openEditDocumentModal').mockImplementation(() => undefined);
        const statusSpy = vi.spyOn(component, 'openStatusModal').mockImplementation(() => undefined);
        const historySpy = vi.spyOn(component, 'openHistoryDrawer').mockImplementation(() => undefined);
        const deleteSpy = vi.spyOn(component, 'confirmDelete').mockImplementation(() => undefined);
        const downloadSpy = vi.spyOn(component, 'onDownload').mockResolvedValue(undefined);
        const pdfSpy = vi.spyOn(component, 'openPdfViewer').mockResolvedValue(undefined);

        gdocBtn?.click();
        (host.querySelector('#btn-child-edit-102') as HTMLButtonElement).click();
        (host.querySelector('#btn-child-status-102') as HTMLButtonElement).click();
        (host.querySelector('#btn-child-history-101') as HTMLButtonElement).click();
        (host.querySelector('#btn-child-delete-102') as HTMLButtonElement).click();
        (host.querySelector('#btn-child-download-101') as HTMLButtonElement).click();
        (host.querySelector('#btn-child-pdf-101') as HTMLButtonElement).click();

        expect(openGoogleDocSpy).toHaveBeenCalledWith(draftChildDocx);
        expect(editSpy).toHaveBeenCalledWith(draftChildDocx);
        expect(statusSpy).toHaveBeenCalledWith(draftChildDocx);
        expect(historySpy).toHaveBeenCalledWith(approvedChildPdf);
        expect(deleteSpy).toHaveBeenCalledWith(draftChildDocx);
        expect(downloadSpy).toHaveBeenCalledWith(approvedChildPdf);
        expect(pdfSpy).toHaveBeenCalledWith(approvedChildPdf);

        // READER sees only APPROVED child 101 with strictly read-only PDF view + download
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();

        expect(host.querySelector('#btn-child-edit-101')).toBeNull();
        expect(host.querySelector('#btn-child-status-101')).toBeNull();
        expect(host.querySelector('#btn-child-history-101')).toBeNull();
        expect(host.querySelector('#btn-child-delete-101')).toBeNull();
        expect(host.querySelector('#btn-child-gdoc-102')).toBeNull();
        expect(host.querySelector('#btn-child-pdf-101')).not.toBeNull();
      });

      it('builds dynamic paginatorReportTemplate distinguishing root rows from total visible documents when children are nested', () => {
        const extraRoots: Document[] = [104, 105, 106, 107].map((num) => ({
          ...parentDoc,
          id: String(num),
          code: `PO-${num}`,
          title: `Procedimiento Raíz ${num}`,
          child_documents: [],
          parent_document_ids: [],
        }));

        mockDocumentService.documents.set([
          parentDoc,
          approvedChildPdf,
          draftChildDocx,
          draftChildPdf,
          ...extraRoots,
        ]);
        component.currentUserRole = 'ADMIN';
        component.selectedStatus = null;
        fixture.detectChanges();

        expect(component.filteredDocuments()).toHaveLength(8);
        expect(component.rootFilteredDocuments()).toHaveLength(5);
        expect(component.paginatorReportTemplate()).toBe(
          'Mostrando {first} a {last} de {totalRecords} principales (8 documentos en total)',
        );

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('.p-paginator-current')?.textContent?.trim()).toBe(
          'Mostrando 1 a 5 de 5 principales (8 documentos en total)',
        );

        // Filtering by DRAFT promotes the 2 DRAFT children to root so total === root
        component.selectedStatus = 'DRAFT';
        fixture.detectChanges();

        expect(component.filteredDocuments()).toHaveLength(2);
        expect(component.rootFilteredDocuments()).toHaveLength(2);
        expect(component.paginatorReportTemplate()).toBe(
          'Mostrando {first} a {last} de {totalRecords} documentos',
        );
        expect(host.querySelector('.p-paginator-current')?.textContent?.trim()).toBe(
          'Mostrando 1 a 2 de 2 documentos',
        );
      });
    });

    describe('Google Docs Approval Dialog & Full DOCX Lifecycle Integration', () => {
      const reviewedDocxDoc: Document = {
        id: '700',
        code: 'PE-GDOC-700',
        title: 'Procedimiento Google Docs Revisado',
        version: 0,
        status: 'REVIEWED',
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-700',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-700/edit',
        creator_id: 'user-editor-1',
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T11:00:00Z',
      };

      const reviewedPdfDoc: Document = {
        id: '701',
        code: 'PE-PDF-701',
        title: 'Procedimiento PDF Revisado',
        version: 0,
        status: 'REVIEWED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/PE-PDF-701_v00.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'user-editor-1',
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T11:00:00Z',
      };

      const approvalNoticeText =
        'Al aprobar este borrador, se generará el PDF oficial, se bloqueará la edición en Google Docs y se archivará el PDF oficial en solo lectura en Google Drive.';

      it('shows Google Docs approval pre-confirmation notice when APPROVED is selected for a REVIEWED DOCX draft', () => {
        component.currentUserRoles = ['APPROVER'];

        component.openStatusModal(reviewedDocxDoc);
        component.selectedNewStatus = 'APPROVED';
        fixture.detectChanges();

        expect(component.isGoogleDocApprovalSelected).toBe(true);
        expect(document.body.textContent).toContain(approvalNoticeText);

        component.selectedNewStatus = 'DRAFT';
        expect(component.isGoogleDocApprovalSelected).toBe(false);
      });

      it('does not render Google Docs approval pre-confirmation notice for DRAFT transition or traditional PDF documents', () => {
        component.currentUserRoles = ['REVIEWER'];
        component.openStatusModal(reviewedDocxDoc);
        fixture.detectChanges();

        expect(component.selectedNewStatus).toBe('DRAFT');
        expect(component.isGoogleDocApprovalSelected).toBe(false);
        expect(document.body.textContent).not.toContain(approvalNoticeText);

        component.documentToChange = reviewedPdfDoc;
        component.selectedNewStatus = 'APPROVED';
        expect(component.isGoogleDocApprovalSelected).toBe(false);
      });

      it('displays progress state while approveGoogleDoc() is pending, reloads, and emits success plus warn toast for non-fatal warnings', async () => {
        component.currentUserRoles = ['APPROVER'];
        component.openStatusModal(reviewedDocxDoc);
        component.selectedNewStatus = 'APPROVED';
        fixture.detectChanges();

        let resolveApproval!: (value: {
          document_id: number;
          status: 'APPROVED';
          file_url: string;
          drive_file_id: string;
          docx_drive_file_id: null;
          pdf_drive_name: string;
          pdf_read_only_applied: boolean;
          read_only_applied: boolean;
          permissions_downgraded: number;
          warnings: string[];
        }) => void;
        const pendingApproval = new Promise<{
          document_id: number;
          status: 'APPROVED';
          file_url: string;
          drive_file_id: string;
          docx_drive_file_id: null;
          pdf_drive_name: string;
          pdf_read_only_applied: boolean;
          read_only_applied: boolean;
          permissions_downgraded: number;
          warnings: string[];
        }>((resolve) => {
          resolveApproval = resolve;
        });
        mockDocumentService.approveGoogleDoc.mockReturnValueOnce(pendingApproval);
        vi.mocked(mockMessageService.add).mockClear();

        const savePromise = component.saveStatus();
        fixture.detectChanges();

        expect(component.isApprovingGoogleDoc()).toBe(true);
        expect(document.body.querySelector('p-progressbar')).not.toBeNull();
        const saveBtn = document.body.querySelector('#btn-save-status') as HTMLButtonElement | null;
        expect(saveBtn?.disabled).toBe(true);
        expect(saveBtn?.querySelector('.pi-spinner')).not.toBeNull();

        resolveApproval({
          document_id: 700,
          status: 'APPROVED',
          file_url: 'https://storage.supabase.com/sgc-files/PE-GDOC-700_v00.pdf',
          drive_file_id: 'drive-pdf-700',
          docx_drive_file_id: null,
          pdf_drive_name: '[PE-GDOC-700] Procedimiento Google Docs Revisado (v00).pdf',
          pdf_read_only_applied: false,
          read_only_applied: true,
          permissions_downgraded: 1,
          warnings: ['Advertencia de restricción en Drive.'],
        });
        await savePromise;
        fixture.detectChanges();

        expect(mockDocumentService.approveGoogleDoc).toHaveBeenCalledWith('700');
        expect(mockDocumentService.updateDocumentStatus).not.toHaveBeenCalled();
        expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
        expect(component.isStatusModalVisible).toBe(false);
        expect(component.isApprovingGoogleDoc()).toBe(false);
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'success',
            summary: 'Documento aprobado',
          }),
        );
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'warn',
            summary: 'Advertencia al bloquear Google Docs',
            detail: 'Advertencia de restricción en Drive.',
          }),
        );
      });

      it('keeps status dialog open, resets loading flags, reloads sync state, and shows Spanish error toast when approveGoogleDoc() rejects', async () => {
        component.currentUserRoles = ['APPROVER'];
        component.openStatusModal(reviewedDocxDoc);
        component.selectedNewStatus = 'APPROVED';
        fixture.detectChanges();

        mockDocumentService.approveGoogleDoc.mockRejectedValueOnce(
          new Error(
            'No se pudo exportar el documento a PDF desde Google Docs. El documento permanece en estado Revisado.',
          ),
        );
        vi.mocked(mockMessageService.add).mockClear();
        mockDocumentService.loadDocuments.mockClear();

        await component.saveStatus();
        fixture.detectChanges();

        expect(component.isStatusModalVisible).toBe(true);
        expect(component.isApprovingGoogleDoc()).toBe(false);
        expect(component.isUpdatingStatus).toBe(false);
        expect(mockDocumentService.loadDocuments).toHaveBeenCalled();
        expect(mockMessageService.add).toHaveBeenCalledWith(
          expect.objectContaining({
            severity: 'error',
            summary: 'Error al aprobar',
            detail:
              'No se pudo exportar el documento a PDF desde Google Docs. El documento permanece en estado Revisado.',
          }),
        );
      });

      it('executes full DOCX lifecycle end-to-end: upload DRAFT -> Google Docs edit -> REVIEWED -> APPROVED PDF & READER access', async () => {
        const storedDocs: Document[] = [];
        mockDocumentService.documents.set([]);
        mockDocumentService.loadDocuments.mockImplementation(async () => {
          mockDocumentService.documents.set(storedDocs.map((d) => ({ ...d })));
        });

        mockDocumentService.createDocument.mockImplementationOnce(
          async (_file: File, meta: Partial<Document>) => {
            const newDoc: Document = {
              id: '888',
              code: meta.code ?? 'PE-INT-01',
              title: meta.title ?? 'Procedimiento Integración',
              version: 0,
              status: 'DRAFT',
              process_area: meta.process_area ?? 'quimica_clinica',
              file_url: null,
              source_format: 'DOCX',
              google_doc_id: 'gdoc-int-1',
              google_doc_url: 'https://docs.google.com/document/d/gdoc-int-1/edit',
              creator_id: 'user-editor-1',
              created_at: '2026-12-16T10:00:00Z',
              updated_at: '2026-12-16T10:00:00Z',
            };
            storedDocs.splice(0, storedDocs.length, newDoc);
            return 888;
          },
        );

        mockDocumentService.updateDocumentStatus.mockImplementationOnce(
          async (docId: number | string, nextStatus: Document['status']) => {
            const target = storedDocs.find((d) => String(d.id) === String(docId));
            if (target) {
              target.status = nextStatus;
            }
          },
        );

        mockDocumentService.approveGoogleDoc.mockImplementationOnce(async (docId: number | string) => {
          const target = storedDocs.find((d) => String(d.id) === String(docId));
          const officialPdfUrl =
            'https://storage.supabase.com/sgc-files/PE-INT-01_Procedimiento_Integración_v00.pdf';
          if (target) {
            target.status = 'APPROVED';
            target.file_url = officialPdfUrl;
            target.drive_sync_status = 'SYNCED';
            target.drive_file_id = 'drive-pdf-int-1';
            target.docx_drive_file_id = null;
          }
          return {
            document_id: 888,
            status: 'APPROVED' as const,
            file_url: officialPdfUrl,
            drive_file_id: 'drive-pdf-int-1',
            docx_drive_file_id: null,
            pdf_drive_name: '[PE-INT-01] Procedimiento Integración (v00).pdf',
            pdf_read_only_applied: true,
            read_only_applied: true,
            permissions_downgraded: 2,
            warnings: [],
          };
        });

        const host = fixture.nativeElement as HTMLElement;

        // Step A: EDITOR uploads .docx -> persisted as DRAFT without file_url
        component.currentUserRoles = ['EDITOR'];
        fixture.detectChanges();

        const docxFile = new File(['PK\u0003\u0004'], 'integracion.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });
        component.openUploadDialog();
        component.documentForm.patchValue({
          title: 'Procedimiento Integración',
          code: 'PE-INT-01',
          process_area: 'quimica_clinica',
        });
        component.onFileSelect({ files: [docxFile] });
        await component.saveDocument();
        fixture.detectChanges();

        const draftDoc = component.rootFilteredDocuments()[0];
        expect(draftDoc).toBeDefined();
        expect(draftDoc.status).toBe('DRAFT');
        expect(draftDoc.source_format).toBe('DOCX');
        expect(draftDoc.file_url).toBeNull();
        expect(component.getDisplayFormat(draftDoc)).toBe('DOCS');
        expect(host.querySelector('#badge-format-888')?.textContent?.trim()).toBe('DOCS');
        expect(component.canEditGoogleDoc(draftDoc, 'EDITOR')).toBe(true);
        expect(component.canEditGoogleDoc(draftDoc, 'ADMIN')).toBe(true);
        expect(host.querySelector('#btn-edit-gdoc-888')).not.toBeNull();
        expect(host.querySelector('#btn-view-888')).toBeNull();
        expect((host.querySelector('#btn-download-888') as HTMLButtonElement).disabled).toBe(true);

        const windowOpenSpy = vi.spyOn(window, 'open').mockReturnValue(null);
        try {
          component.openGoogleDoc(draftDoc);
          expect(windowOpenSpy).toHaveBeenCalledWith(
            'https://docs.google.com/document/d/gdoc-int-1/edit',
            '_blank',
            'noopener,noreferrer',
          );
        } finally {
          windowOpenSpy.mockRestore();
        }

        // READER-only cannot view or edit DRAFT DOCX
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();
        expect(component.rootFilteredDocuments()).toHaveLength(0);
        expect(component.canEditGoogleDoc(draftDoc, ['READER'])).toBe(false);

        // Step B: REVIEWER transitions DRAFT -> REVIEWED; DOCS badge and edit remain active
        component.currentUserRoles = ['REVIEWER'];
        fixture.detectChanges();
        component.openStatusModal(component.rootFilteredDocuments()[0]);
        component.selectedNewStatus = 'REVIEWED';
        await component.saveStatus();
        fixture.detectChanges();

        const reviewedDoc = component.rootFilteredDocuments()[0];
        expect(reviewedDoc.status).toBe('REVIEWED');
        expect(component.getDisplayFormat(reviewedDoc)).toBe('DOCS');
        expect(component.canEditGoogleDoc(reviewedDoc, 'REVIEWER')).toBe(true);
        expect(host.querySelector('#btn-edit-gdoc-888')).not.toBeNull();

        component.currentUserRoles = ['READER'];
        fixture.detectChanges();
        expect(component.rootFilteredDocuments()).toHaveLength(0);

        // Step C: APPROVER approves via approveGoogleDoc() -> official PDF, DOCS->PDF flip, READER view
        component.currentUserRoles = ['APPROVER'];
        fixture.detectChanges();
        component.openStatusModal(component.rootFilteredDocuments()[0]);
        component.selectedNewStatus = 'APPROVED';
        fixture.detectChanges();
        expect(document.body.textContent).toContain(approvalNoticeText);

        await component.saveStatus();
        fixture.detectChanges();

        const approvedDoc = component.rootFilteredDocuments()[0];
        expect(approvedDoc.status).toBe('APPROVED');
        expect(approvedDoc.file_url).toBe(
          'https://storage.supabase.com/sgc-files/PE-INT-01_Procedimiento_Integración_v00.pdf',
        );
        expect(approvedDoc.drive_sync_status).toBe('SYNCED');
        expect(approvedDoc.drive_file_id).toBe('drive-pdf-int-1');
        expect(approvedDoc.docx_drive_file_id).toBeNull();
        expect(component.getDisplayFormat(approvedDoc)).toBe('PDF');
        expect(host.querySelector('#badge-format-888')?.textContent?.trim()).toBe('PDF');
        expect(host.querySelector('#badge-format-888 .pi-file-pdf')).not.toBeNull();
        expect(component.canEditGoogleDoc(approvedDoc, 'APPROVER')).toBe(false);
        expect(host.querySelector('#btn-edit-gdoc-888')).toBeNull();
        const eyeBtn = host.querySelector('#btn-view-888') as HTMLButtonElement | null;
        expect(eyeBtn).not.toBeNull();
        expect(eyeBtn?.disabled).toBe(false);
        expect((host.querySelector('#btn-download-888') as HTMLButtonElement).disabled).toBe(false);

        // READER-only can now view and download the approved PDF, with no Google Docs access
        component.currentUserRoles = ['READER'];
        fixture.detectChanges();
        expect(component.rootFilteredDocuments()).toHaveLength(1);
        expect(component.canEditGoogleDoc(approvedDoc, ['READER'])).toBe(false);
        expect(host.querySelector('#btn-edit-gdoc-888')).toBeNull();
        expect((host.querySelector('#btn-view-888') as HTMLButtonElement).disabled).toBe(false);
        expect((host.querySelector('#btn-download-888') as HTMLButtonElement).disabled).toBe(false);
      });
    });
  });
});
