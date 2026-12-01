import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';

import { DashboardDateFilterComponent } from './dashboard-date-filter/dashboard-date-filter.component';

const mockChartToggleDataVisibility = vi.fn();
const mockChartUpdate = vi.fn();
const mockChartDestroy = vi.fn();

interface MockChartInstance {
  ctx: unknown;
  config: unknown;
  toggleDataVisibility: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}

vi.mock('chart.js/auto', () => {
  return {
    Chart: vi.fn().mockImplementation(function (
      this: MockChartInstance,
      ctx: unknown,
      config: unknown,
    ) {
      this.ctx = ctx;
      this.config = config;
      this.toggleDataVisibility = mockChartToggleDataVisibility;
      this.update = mockChartUpdate;
      this.destroy = mockChartDestroy;
      return this;
    }),
  };
});

import { DashboardComponent } from './dashboard.component';
import { AuthService } from '../../core/services/auth.service';
import { DocumentService } from '../../core/services/document.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ProcessService } from '../../core/services/process.service';
import type { Document } from '../../core/models/document.model';
import type { Process } from '../../core/models/process.model';
import type { User } from '../../core/models/user.model';
import type { DashboardMetrics } from '../../core/models/dashboard.model';

describe('DashboardComponent', () => {
  let component: DashboardComponent;
  let fixture: ComponentFixture<DashboardComponent>;

  beforeAll(() => {
    // Mock HTMLCanvasElement.getContext for Chart.js rendering in JSDOM
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      fillRect: vi.fn(),
      clearRect: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Array(4) })),
      putImageData: vi.fn(),
      createImageData: vi.fn(() => []),
      setTransform: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      fillText: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      measureText: vi.fn(() => ({ width: 0 })),
      transform: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
    });
  });

  const mockUser: User = {
    id: 'usr-123',
    email: 'empleado@empresa.com',
    full_name: 'Juan Pérez',
    role_id: 5,
    is_active: true,
    created_at: new Date().toISOString(),
    assigned_processes: ['quimica_clinica', 'hematologia'],
    user_roles: [{ role_id: 5, roles: { id: 5, name: 'READER' } }],
  };

  const mockAdminUser: User = {
    id: 'usr-admin',
    email: 'admin@empresa.com',
    full_name: 'Admin User',
    role_id: 1,
    is_active: true,
    created_at: new Date().toISOString(),
    assigned_processes: ['quimica_clinica'],
    roles: { id: 1, name: 'ADMIN', description: 'Administrador', created_at: '' },
  };

  const mockMetrics: DashboardMetrics = {
    documentsByStatus: {
      DRAFT: 2,
      APPROVED: 5,
    },
    totalCompleted: 14,
    totalPending: 3,
    adherencePercentage: 82.35,
    pendingDetails: [
      {
        documentTitle: 'Procedimiento de Toma de Muestra',
        processArea: 'quimica_clinica',
        pendingUsers: ['Carlos Gómez', 'María López'],
        code: 'SGC-PR-001',
      },
    ],
    totalAcknowledgements: 14,
  };

  const mockPendingDocs: Document[] = [
    {
      id: 'doc-1',
      code: 'SGC-PR-001',
      title: 'Procedimiento de Toma de Muestra',
      version: 1,
      status: 'APPROVED',
      process_area: 'quimica_clinica',
      file_url: 'https://storage.supabase.com/docs/pr01.pdf',
      creator_id: 'usr-admin',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'doc-2',
      code: 'SGC-IN-002',
      title: 'Instructivo de Frotis Sanguíneo',
      version: 2,
      status: 'APPROVED',
      process_area: 'hematologia',
      file_url: 'https://storage.supabase.com/docs/in02.pdf',
      creator_id: 'usr-admin',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  let mockAuthService: {
    getCurrentUserProfile: ReturnType<typeof vi.fn>;
  };

  let mockDocumentService: {
    getPendingDocuments: ReturnType<typeof vi.fn>;
    getSignedDocumentUrl: ReturnType<typeof vi.fn>;
    acknowledgeDocument: ReturnType<typeof vi.fn>;
  };

  let mockDashboardService: {
    getPendingDocuments: ReturnType<typeof vi.fn>;
    getDashboardMetrics: ReturnType<typeof vi.fn>;
  };

  let mockProcessService: {
    getProcesses: ReturnType<typeof vi.fn>;
    getProcessLabel: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    const catalogProcesses: Process[] = [
      {
        id: 'proc-1',
        code: 'quimica_clinica',
        name: 'Química Clínica',
        description: null,
        is_active: true,
        created_at: '',
        updated_at: '',
      },
    ];

    mockAuthService = {
      getCurrentUserProfile: vi.fn().mockResolvedValue({ ...mockUser }),
    };

    mockDocumentService = {
      getPendingDocuments: vi.fn().mockResolvedValue([...mockPendingDocs]),
      getSignedDocumentUrl: vi
        .fn()
        .mockResolvedValue('https://storage.supabase.com/signed/test.pdf'),
      acknowledgeDocument: vi.fn().mockResolvedValue({ id: 1 }),
    };

    mockDashboardService = {
      getPendingDocuments: vi.fn().mockResolvedValue([...mockPendingDocs]),
      getDashboardMetrics: vi.fn().mockResolvedValue({ ...mockMetrics }),
    };

    mockProcessService = {
      getProcesses: vi.fn().mockResolvedValue(catalogProcesses),
      getProcessLabel: vi.fn((code: string | null | undefined, fallback = 'General') => {
        if (!code) return fallback;
        const found = catalogProcesses.find((p) => p.code === code.toLowerCase());
        return found ? found.name : code;
      }),
    };

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideNoopAnimations(),
        { provide: AuthService, useValue: mockAuthService },
        { provide: DocumentService, useValue: mockDocumentService },
        { provide: DashboardService, useValue: mockDashboardService },
        { provide: ProcessService, useValue: mockProcessService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await component.initPromise;
    fixture.detectChanges();
  });

  it('should create the dashboard component', () => {
    expect(component).toBeTruthy();
  });

  it('should fetch user profile and pending documents on ngOnInit', () => {
    expect(mockAuthService.getCurrentUserProfile).toHaveBeenCalled();
    expect(mockDocumentService.getPendingDocuments).toHaveBeenCalledWith(
      'usr-123',
      ['quimica_clinica', 'hematologia'],
      ['READER'],
    );
    expect(component.pendingDocuments).toEqual(mockPendingDocs);
    expect(component.isLoading()).toBe(false);
  });

  describe('Version formatting (Instruction 2)', () => {
    it('should format version numbers padded to two digits with v prefix', () => {
      expect(component.formatVersion(0)).toBe('v00');
      expect(component.formatVersion(1)).toBe('v01');
      expect(component.formatVersion(9)).toBe('v09');
      expect(component.formatVersion(10)).toBe('v10');
      expect(component.formatVersion(25)).toBe('v25');
      expect(component.formatVersion('v03')).toBe('v03');
      expect(component.formatVersion('3')).toBe('v3');
      expect(component.formatVersion(null)).toBe('v00');
      expect(component.formatVersion(undefined)).toBe('v00');
    });

    it('should render padded versions matching repository styling in table rows', () => {
      const compiled = fixture.nativeElement as HTMLElement;
      const versionSpans = compiled.querySelectorAll('.doc-version');
      expect(versionSpans.length).toBe(2);
      expect(versionSpans[0].textContent?.trim()).toBe('v01');
      expect(versionSpans[1].textContent?.trim()).toBe('v02');
    });
  });

  describe('Action button and PDF reader (Instructions 3 & 4)', () => {
    it('should render the view button with pi-eye icon and repository classes', () => {
      const viewBtn = fixture.nativeElement.querySelector('#btn-view-doc-1') as HTMLButtonElement;
      expect(viewBtn).not.toBeNull();
      expect(viewBtn.classList.contains('p-button-rounded')).toBe(true);
      expect(viewBtn.classList.contains('p-button-text')).toBe(true);
      expect(viewBtn.classList.contains('p-button-sm')).toBe(true);
      expect(viewBtn.classList.contains('p-button-info')).toBe(true);

      const eyeIcon = viewBtn.querySelector('.pi.pi-eye');
      expect(eyeIcon).not.toBeNull();
    });

    it('should open PDF viewer when clicking the view button', async () => {
      const viewBtn = fixture.nativeElement.querySelector('#btn-view-doc-1') as HTMLButtonElement;
      expect(viewBtn).not.toBeNull();

      await component.openReader(mockPendingDocs[0]);
      fixture.detectChanges();

      expect(mockDocumentService.getSignedDocumentUrl).toHaveBeenCalledWith(
        'https://storage.supabase.com/docs/pr01.pdf',
      );
      expect(component.isPdfViewerVisible).toBe(true);
      expect(component.currentPdfUrl).toBe('https://storage.supabase.com/signed/test.pdf');
    });

    it('should close PDF viewer and clear URL when closePdfViewer is called', async () => {
      await component.openReader(mockPendingDocs[0]);
      expect(component.isPdfViewerVisible).toBe(true);

      component.closePdfViewer();
      expect(component.isPdfViewerVisible).toBe(false);
      expect(component.currentPdfUrl).toBeNull();
    });

    it('should block context menu when PDF viewer is open (ISO 9001)', async () => {
      component.isPdfViewerVisible = true;
      const event = new MouseEvent('contextmenu', { cancelable: true });
      const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

      component.onWindowContextMenu(event);
      expect(preventDefaultSpy).toHaveBeenCalled();
    });

    it('should block Ctrl+P and Ctrl+S print/save shortcuts when PDF viewer is open', () => {
      component.isPdfViewerVisible = true;
      const printEvent = new KeyboardEvent('keydown', {
        key: 'p',
        ctrlKey: true,
        cancelable: true,
      });
      const preventPrintSpy = vi.spyOn(printEvent, 'preventDefault');

      component.onWindowKeyDown(printEvent);
      expect(preventPrintSpy).toHaveBeenCalled();

      const saveEvent = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
      const preventSaveSpy = vi.spyOn(saveEvent, 'preventDefault');

      component.onWindowKeyDown(saveEvent);
      expect(preventSaveSpy).toHaveBeenCalled();
    });

    it('should show warning toast and not open viewer if doc has no file_url', async () => {
      const toastSpy = vi.spyOn(component.messageService, 'add');
      const docWithoutFile = { ...mockPendingDocs[0], file_url: null as unknown as string };

      await component.openReader(docWithoutFile);
      expect(component.isPdfViewerVisible).toBe(false);
      expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warn' }));
    });

    it('should show error toast if signed url generation returns null', async () => {
      const toastSpy = vi.spyOn(component.messageService, 'add');
      mockDocumentService.getSignedDocumentUrl.mockResolvedValueOnce(null);

      await component.openReader(mockPendingDocs[0]);
      expect(component.isPdfViewerVisible).toBe(false);
      expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ severity: 'error' }));
    });
  });

  describe('Mandatory Reading Acknowledgement (SCRUM-59)', () => {
    it('should set requiresAcknowledgement = true when openReader is called from pending documents', async () => {
      await component.openReader(mockPendingDocs[0], true);
      expect(component.requiresAcknowledgement).toBe(true);
      expect(component.acknowledgementChecked).toBe(false);
    });

    it('should show acknowledgement footer in dialog when requiresAcknowledgement is true', async () => {
      await component.openReader(mockPendingDocs[0], true);
      fixture.detectChanges();

      const ackCheck = document.body.querySelector('#ack-check');
      expect(ackCheck).not.toBeNull();
      expect(document.body.textContent).toContain(
        'Declaro haber leído y comprendido las directrices de este documento.',
      );
      const confirmBtn = document.body.querySelector('button[label="Confirmar lectura"]');
      expect(confirmBtn).not.toBeNull();
    });

    it('should not show acknowledgement footer when requiresAcknowledgement is false', async () => {
      await component.openReader(mockPendingDocs[0], false);
      fixture.detectChanges();

      const ackCheck = document.body.querySelector('#ack-check');
      expect(ackCheck).toBeNull();
    });

    it('should disable confirm button when acknowledgementChecked is false', async () => {
      await component.openReader(mockPendingDocs[0], true);
      component.acknowledgementChecked = false;
      fixture.detectChanges();

      const confirmBtn = document.body.querySelector(
        'button[label="Confirmar lectura"]',
      ) as HTMLButtonElement;
      expect(confirmBtn?.disabled).toBe(true);
    });

    it('should emit acknowledge event and close modal on confirmAcknowledgement when checked', async () => {
      const acknowledgeSpy = vi.spyOn(component.acknowledge, 'emit');
      const closeSpy = vi.spyOn(component, 'closePdfViewer');

      await component.openReader(mockPendingDocs[0], true);
      component.acknowledgementChecked = true;

      await component.confirmAcknowledgement();

      expect(acknowledgeSpy).toHaveBeenCalled();
      expect(closeSpy).toHaveBeenCalled();
      expect(component.isPdfViewerVisible).toBe(false);
    });

    it('should not emit acknowledge event if confirmAcknowledgement is called when unchecked', async () => {
      const acknowledgeSpy = vi.spyOn(component.acknowledge, 'emit');

      await component.openReader(mockPendingDocs[0], true);
      component.acknowledgementChecked = false;

      await component.confirmAcknowledgement();

      expect(acknowledgeSpy).not.toHaveBeenCalled();
      expect(component.isPdfViewerVisible).toBe(true);
    });

    it('should reset acknowledgement state when modal is closed', async () => {
      await component.openReader(mockPendingDocs[0], true);
      component.acknowledgementChecked = true;

      component.closePdfViewer();

      expect(component.isPdfViewerVisible).toBe(false);
      expect(component.acknowledgementChecked).toBe(false);
      expect(component.requiresAcknowledgement).toBe(false);
    });
  });

  describe('Document Acknowledgement & Auto-Refresh (SCRUM-60)', () => {
    it('should refresh pending documents when onDocumentAcknowledged is triggered', async () => {
      const closeSpy = vi.spyOn(component, 'closePdfViewer');
      const getPendingSpy = vi.spyOn(component, 'getPendingDocuments');

      // First call was on ngOnInit. Now simulating reading completion for doc-1
      mockDocumentService.getPendingDocuments.mockResolvedValueOnce([mockPendingDocs[1]]);

      await component.onDocumentAcknowledged();

      expect(closeSpy).toHaveBeenCalled();
      expect(getPendingSpy).toHaveBeenCalled();
      expect(component.pendingDocuments.length).toBe(1);
      expect(component.pendingDocuments[0].id).toBe('doc-2');
    });

    it('should call acknowledgeDocument and refresh pending list on confirmAcknowledgement', async () => {
      const toastSpy = vi.spyOn(component.messageService, 'add');
      await component.openReader(mockPendingDocs[0], true);
      component.acknowledgementChecked = true;

      mockDocumentService.getPendingDocuments.mockResolvedValueOnce([mockPendingDocs[1]]);

      await component.confirmAcknowledgement();

      expect(mockDocumentService.acknowledgeDocument).toHaveBeenCalledWith(
        mockPendingDocs[0].id,
        mockUser.id,
      );
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          summary: 'Éxito',
          detail: 'Lectura confirmada correctamente',
        }),
      );
      expect(component.pendingDocuments.length).toBe(1);
      expect(component.pendingDocuments[0].id).toBe('doc-2');
      expect(component.isPdfViewerVisible).toBe(false);
    });
  });

  it('should display friendly empty state when there are no pending documents', async () => {
    mockDocumentService.getPendingDocuments.mockResolvedValue([]);
    await component.loadPendingDocuments();
    fixture.detectChanges();

    expect(component.pendingDocuments.length).toBe(0);

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('¡Al día! No tienes documentos pendientes de lectura.');
  });

  it('should display friendly empty state if user has no assigned processes', async () => {
    mockAuthService.getCurrentUserProfile.mockResolvedValue({
      ...mockUser,
      assigned_processes: [],
    });

    await component.loadPendingDocuments();
    fixture.detectChanges();

    expect(component.pendingDocuments.length).toBe(0);
    expect(mockDocumentService.getPendingDocuments).toHaveBeenCalledTimes(1);

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('¡Al día! No tienes documentos pendientes de lectura.');
  });

  describe('Dashboard Analytics & Charts', () => {
    it('should hide analytics section when user is not an Admin', () => {
      expect(component.isAdmin).toBe(false);

      const compiled = fixture.nativeElement as HTMLElement;
      const analyticsSection = compiled.querySelector('#dashboard-analytics-section');
      expect(analyticsSection).toBeNull();
    });

    it('should display analytics section with redesigned cards and traceability table when user is an Admin', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isAdmin).toBe(true);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalled();

      const compiled = fixture.nativeElement as HTMLElement;
      const analyticsSection = compiled.querySelector('#dashboard-analytics-section');
      expect(analyticsSection).not.toBeNull();
      expect(compiled.textContent).not.toContain('Métricas del Sistema');

      // Verify card ordering: Documents by Status (Chart) first, Adherence second
      const analyticsGrid = compiled.querySelector('.analytics-grid');
      expect(analyticsGrid).not.toBeNull();
      const firstCard = analyticsGrid?.children[0];
      const secondCard = analyticsGrid?.children[1];
      expect(firstCard?.id).toBe('card-documents-chart');
      expect(secondCard?.id).toBe('card-total-acknowledgements');

      // Card 1: Documents chart card with native canvas
      const chartCard = compiled.querySelector('#card-documents-chart');
      expect(chartCard).not.toBeNull();
      expect(chartCard?.textContent).toContain('Documentos por Estado');
      const pChartEl = chartCard?.querySelector('p-chart');
      expect(pChartEl).toBeNull();
      const canvasEl = chartCard?.querySelector('canvas#dashboard-chart-canvas');
      expect(canvasEl).not.toBeNull();

      // Card 2: Confirmaciones de lectura & Adherencia
      const summaryCard = compiled.querySelector('#card-total-acknowledgements');
      expect(summaryCard).not.toBeNull();
      expect(summaryCard?.textContent).toContain('Confirmaciones de Lectura');
      expect(summaryCard?.textContent).toContain('14');
      expect(summaryCard?.textContent).toContain('82.35% de Adherencia');
      expect(summaryCard?.textContent).toContain('14 completadas');
      expect(summaryCard?.textContent).toContain('3 pendientes');

      const progressBar = summaryCard?.querySelector('p-progressbar');
      expect(progressBar).not.toBeNull();

      // Card 3: Control de Trazabilidad table
      const traceabilityCard = compiled.querySelector('#card-traceability-table');
      expect(traceabilityCard).not.toBeNull();
      expect(traceabilityCard?.textContent).toContain('Control de Trazabilidad');
      expect(traceabilityCard?.textContent).toContain('SGC-PR-001');
      expect(traceabilityCard?.textContent).toContain('Procedimiento de Toma de Muestra');
      expect(traceabilityCard?.textContent).toContain('Química Clínica');
      expect(traceabilityCard?.textContent).toContain('Carlos Gómez');
      expect(traceabilityCard?.textContent).toContain('María López');
      expect(traceabilityCard?.textContent).toContain('Pendiente de Lectura');
    });

    it('should grant Admin analytics access for multi-role users holding ADMIN and deny it for non-ADMIN multi-role users', async () => {
      mockDashboardService.getDashboardMetrics.mockClear();
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({
        ...mockUser,
        user_roles: [
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 1, roles: { id: 1, name: 'ADMIN' } },
        ],
      });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isAdmin).toBe(true);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(1);
      expect(fixture.nativeElement.querySelector('#dashboard-analytics-section')).not.toBeNull();

      mockDashboardService.getDashboardMetrics.mockClear();
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({
        ...mockUser,
        user_roles: [
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
        ],
      });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isAdmin).toBe(false);
      expect(mockDashboardService.getDashboardMetrics).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('#dashboard-analytics-section')).toBeNull();
    });

    it('should map documentsByStatus to Chart.js data format in strict chronological lifecycle order with fallback to 0', () => {
      // Input in arbitrary order with missing statuses (DRAFT and REVIEWED absent)
      component.setupChartData({
        DISCONTINUED: 2,
        OBSOLETE: 4,
        APPROVED: 9,
      });

      expect(component.chartData).toBeTruthy();
      expect(component.chartData?.labels).toEqual([
        'Borrador',
        'Revisado',
        'Aprobado',
        'Obsoleto',
        'Dado de baja',
      ]);
      expect(component.chartData?.datasets[0].data).toEqual([0, 0, 9, 4, 2]);
      expect(component.chartData?.datasets[0].backgroundColor).toEqual([
        '#f59e0b',
        '#3b82f6',
        '#10b981',
        '#64748b',
        '#be123c',
      ]);
      expect(component.chartOptions?.cutout).toBe('60%');
      expect(component.chartOptions?.responsive).toBe(true);
      expect(component.chartOptions?.maintainAspectRatio).toBe(false);
    });

    it('should destroy previous chart instance before re-creating or on ngOnDestroy', () => {
      const mockDestroy = vi.fn();
      const chartComponent = component as unknown as {
        chartInstance: { destroy: () => void } | null;
      };
      chartComponent.chartInstance = { destroy: mockDestroy };

      component.destroyChart();

      expect(mockDestroy).toHaveBeenCalled();
      expect(chartComponent.chartInstance).toBeNull();
    });

    it('should hide the "Obsoleto" (index 3) and "Dado de baja" (index 4) slices by default when chart initializes', () => {
      mockChartToggleDataVisibility.mockClear();
      mockChartUpdate.mockClear();

      component.chartData = {
        labels: ['Borrador', 'Revisado', 'Aprobado', 'Obsoleto', 'Dado de baja'],
        datasets: [{ data: [0, 0, 9, 4, 2] }],
      };

      const canvas = document.createElement('canvas');
      component.chartRef = { nativeElement: canvas };

      component.initOrUpdateChart();

      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(3);
      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(4);
      expect(mockChartUpdate).toHaveBeenCalled();
    });

    it('should exclude DISCONTINUED documents from pendingDocuments and disable acknowledgement prompts', async () => {
      const discontinuedDoc: Document = {
        ...mockPendingDocs[0],
        id: 'doc-discontinued',
        status: 'DISCONTINUED',
      };
      mockDocumentService.getPendingDocuments.mockResolvedValueOnce([
        mockPendingDocs[0],
        discontinuedDoc,
      ]);

      await component.loadPendingDocuments();
      expect(component.pendingDocuments.map((d) => d.id)).toEqual(['doc-1']);

      await component.openReader(discontinuedDoc, true);
      expect(component.requiresAcknowledgement).toBe(false);
    });

    it('should load pending documents for READER/multi-role users and fallback to legacy process_area', async () => {
      mockDocumentService.getPendingDocuments.mockClear();
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({
        ...mockUser,
        assigned_processes: [],
        process_area: 'hematologia',
        user_roles: [
          { role_id: 1, roles: { id: 1, name: 'ADMIN' } },
          { role_id: 5, roles: { id: 5, name: 'READER' } },
        ],
      });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isReader).toBe(true);
      expect(mockDocumentService.getPendingDocuments).toHaveBeenCalledWith(
        'usr-123',
        ['hematologia'],
        ['ADMIN', 'READER'],
      );
      await component.openReader(mockPendingDocs[0], true);
      expect(component.requiresAcknowledgement).toBe(true);
    });

    it('should skip pending read queries and disable acknowledgements for non-READER and inactive users', async () => {
      mockDocumentService.getPendingDocuments.mockClear();
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({
        ...mockUser,
        user_roles: [
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
        ],
      });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isReader).toBe(false);
      expect(component.pendingDocuments).toEqual([]);
      expect(mockDocumentService.getPendingDocuments).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('#non-reader-pending-info')).not.toBeNull();
      await component.openReader(mockPendingDocs[0], true);
      expect(component.requiresAcknowledgement).toBe(false);

      // Inactive READER user must also be excluded from mandatory reading acknowledgements
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({
        ...mockUser,
        is_active: false,
      });

      await component.loadPendingDocuments();
      expect(component.isReader).toBe(false);
      expect(component.pendingDocuments).toEqual([]);
      expect(mockDocumentService.getPendingDocuments).not.toHaveBeenCalled();
      await component.openReader(mockPendingDocs[0], true);
      expect(component.requiresAcknowledgement).toBe(false);
    });

    it('should correctly format process area labels and severities', () => {
      expect(component.formatProcessArea('quimica_clinica')).toBe('Química Clínica');
      expect(component.formatProcessArea('calidad')).toBe('Calidad');
      expect(component.formatProcessArea(null)).toBe('General');
      expect(component.getProcessAreaSeverity('calidad')).toBe('success');
      expect(component.getProcessAreaSeverity('quimica_clinica')).toBe('info');
      expect(component.getProcessAreaSeverity(null)).toBe('secondary');
    });

    it('should handle empty metrics response gracefully', async () => {
      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce(null);

      await component.loadMetrics();
      fixture.detectChanges();

      expect(component.totalAcknowledgements).toBe(0);
      expect(component.totalCompleted).toBe(0);
      expect(component.totalPending).toBe(0);
      expect(component.adherencePercentage).toBe(0);
      expect(component.pendingDetails).toEqual([]);
    });

    it('should render the dashboard date filter and sync valid/invalid state without altering metrics calls', async () => {
      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('#dashboard-date-filter')).not.toBeNull();
      expect(component.dateRange()).toEqual({ startDate: null, endDate: null });
      expect(component.hasActiveDateFilter()).toBe(false);
      expect(component.isDateRangeInvalid()).toBe(false);

      const initialMetricsCallCount = mockDashboardService.getDashboardMetrics.mock.calls.length;

      // Apply preset via UI button
      (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(component.hasActiveDateFilter()).toBe(true);
      expect(component.dateRange().startDate).not.toBeNull();
      expect(component.dateRange().endDate).not.toBeNull();
      expect(component.isDateRangeInvalid()).toBe(false);
      expect(mockDashboardService.getDashboardMetrics.mock.calls.length).toBe(
        initialMetricsCallCount,
      );

      // Simulate invalid custom range in child filter and verify parent preserves last valid range
      const lastValidRange = component.dateRange();
      const filterDebug = fixture.debugElement.query(By.directive(DashboardDateFilterComponent));
      const filterComponent = filterDebug.componentInstance as DashboardDateFilterComponent;

      filterComponent.onEndDateChange(new Date(2025, 0, 5));
      filterComponent.onStartDateChange(new Date(2025, 0, 20));
      fixture.detectChanges();

      expect(component.isDateRangeInvalid()).toBe(true);
      expect(component.dateRange()).not.toEqual({ startDate: new Date(2025, 0, 20), endDate: new Date(2025, 0, 5) });
      expect(lastValidRange.startDate).not.toBeNull();

      // Clear via UI button
      (host.querySelector('#btn-clear-date-filter') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(component.isDateRangeInvalid()).toBe(false);
      expect(component.hasActiveDateFilter()).toBe(false);
      expect(component.dateRange()).toEqual({ startDate: null, endDate: null });
    });

    it('should reload Admin KPIs, chart data, and traceability on valid preset/reset and ignore invalid or duplicate ranges', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });
      mockDashboardService.getDashboardMetrics.mockClear();

      await component.loadPendingDocuments();
      fixture.detectChanges();

      expect(component.isAdmin).toBe(true);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(1);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenLastCalledWith({
        startDate: null,
        endDate: null,
      });

      const filteredMetrics = {
        ...mockMetrics,
        documentsByStatus: {
          DRAFT: 1,
          REVIEWED: 0,
          APPROVED: 4,
          OBSOLETE: 1,
          DISCONTINUED: 0,
        },
        totalCompleted: 6,
        totalPending: 2,
        adherencePercentage: 75,
        pendingDetails: [
          {
            documentTitle: 'Control Interno',
            processArea: 'calidad',
            pendingUsers: ['Lucía Fernández'],
            documentId: 'doc-99',
            code: 'SGC-PR-099',
          },
        ],
      };

      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce(filteredMetrics);
      mockChartToggleDataVisibility.mockClear();

      const host = fixture.nativeElement as HTMLElement;
      (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(2);
      const lastCallRange = mockDashboardService.getDashboardMetrics.mock.calls[1][0];
      expect(lastCallRange.startDate).toBeInstanceOf(Date);
      expect(lastCallRange.endDate).toBeInstanceOf(Date);
      expect(component.totalCompleted).toBe(6);
      expect(component.totalPending).toBe(2);
      expect(component.adherencePercentage).toBe(75);
      expect(component.pendingDetails).toHaveLength(1);
      expect(component.chartData?.datasets[0].data).toEqual([1, 0, 4, 1, 0]);
      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(3);
      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(4);

      // Clicking the already-active preset should not trigger a duplicate RPC call
      (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
      await Promise.resolve();
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(2);

      // Invalid custom range (Desde > Hasta) must NOT call getDashboardMetrics (guarded in child & parent)
      const filterDebug = fixture.debugElement.query(By.directive(DashboardDateFilterComponent));
      const filterComponent = filterDebug.componentInstance as DashboardDateFilterComponent;
      filterComponent.onEndDateChange(new Date(2025, 0, 5));
      filterComponent.onStartDateChange(new Date(2025, 0, 20));
      component.onDateRangeChange({
        startDate: new Date(2025, 0, 20),
        endDate: new Date(2025, 0, 5),
      });
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.isDateRangeInvalid()).toBe(true);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(2);

      // Reset via Limpiar button should restore unfiltered metrics
      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce({ ...mockMetrics });
      (host.querySelector('#btn-clear-date-filter') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.isDateRangeInvalid()).toBe(false);
      expect(component.hasActiveDateFilter()).toBe(false);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(3);
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenLastCalledWith({
        startDate: null,
        endDate: null,
      });
      expect(component.totalCompleted).toBe(14);
      expect(component.totalPending).toBe(3);
    });

    it('should ignore stale responses when Admin switches date presets rapidly', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });
      await component.loadPendingDocuments();
      fixture.detectChanges();

      let resolveFirst!: (value: typeof mockMetrics) => void;
      let resolveSecond!: (value: typeof mockMetrics) => void;

      const firstPromise = new Promise<typeof mockMetrics>((res) => {
        resolveFirst = res;
      });
      const secondPromise = new Promise<typeof mockMetrics>((res) => {
        resolveSecond = res;
      });

      mockDashboardService.getDashboardMetrics
        .mockReturnValueOnce(firstPromise)
        .mockReturnValueOnce(secondPromise);

      const host = fixture.nativeElement as HTMLElement;
      (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
      (host.querySelector('#btn-preset-CURRENT_YEAR') as HTMLButtonElement).click();

      // Resolve latest request first
      resolveSecond({
        ...mockMetrics,
        totalCompleted: 99,
        totalPending: 1,
        adherencePercentage: 99,
      });
      await secondPromise;
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.totalCompleted).toBe(99);

      // Now resolve the older request; it must be ignored
      resolveFirst({
        ...mockMetrics,
        totalCompleted: 5,
        totalPending: 10,
        adherencePercentage: 33.33,
      });
      await firstPromise;
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.totalCompleted).toBe(99);
      expect(component.totalPending).toBe(1);
    });

    it('should update KPIs and charts for all presets and custom Desde/Hasta while preserving data on invalid range', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });
      await component.loadPendingDocuments();
      fixture.detectChanges();

      mockDashboardService.getDashboardMetrics.mockClear();

      const presets: {
        id: string;
        completed: number;
        pending: number;
        adherence: number;
        docs: Record<string, number>;
      }[] = [
        {
          id: '#btn-preset-LAST_30_DAYS',
          completed: 4,
          pending: 1,
          adherence: 80,
          docs: { DRAFT: 1, REVIEWED: 1, APPROVED: 2, OBSOLETE: 0, DISCONTINUED: 0 },
        },
        {
          id: '#btn-preset-LAST_QUARTER',
          completed: 8,
          pending: 2,
          adherence: 80,
          docs: { DRAFT: 2, REVIEWED: 1, APPROVED: 5, OBSOLETE: 1, DISCONTINUED: 0 },
        },
        {
          id: '#btn-preset-CURRENT_YEAR',
          completed: 12,
          pending: 3,
          adherence: 80,
          docs: { DRAFT: 3, REVIEWED: 2, APPROVED: 7, OBSOLETE: 1, DISCONTINUED: 1 },
        },
      ];

      const host = fixture.nativeElement as HTMLElement;

      for (const preset of presets) {
        mockDashboardService.getDashboardMetrics.mockResolvedValueOnce({
          ...mockMetrics,
          documentsByStatus: preset.docs,
          totalCompleted: preset.completed,
          totalPending: preset.pending,
          adherencePercentage: preset.adherence,
        });

        (host.querySelector(preset.id) as HTMLButtonElement).click();
        await Promise.resolve();
        await Promise.resolve();
        fixture.detectChanges();

        expect(component.totalCompleted).toBe(preset.completed);
        expect(component.totalPending).toBe(preset.pending);
        expect(host.querySelector('#total-ack-count')?.textContent?.trim()).toBe(
          String(preset.completed),
        );
        expect(component.chartData?.datasets[0].data).toEqual([
          preset.docs['DRAFT'],
          preset.docs['REVIEWED'],
          preset.docs['APPROVED'],
          preset.docs['OBSOLETE'],
          preset.docs['DISCONTINUED'],
        ]);
      }

      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(3);

      // Custom valid range via filter component methods
      const filterDebug = fixture.debugElement.query(By.directive(DashboardDateFilterComponent));
      const filterComponent = filterDebug.componentInstance as DashboardDateFilterComponent;

      const customRangeMetrics = {
        ...mockMetrics,
        documentsByStatus: { DRAFT: 0, REVIEWED: 1, APPROVED: 3, OBSOLETE: 0, DISCONTINUED: 0 },
        totalCompleted: 5,
        totalPending: 0,
        adherencePercentage: 100,
        pendingDetails: [],
      };

      mockDashboardService.getDashboardMetrics
        .mockResolvedValueOnce({ ...mockMetrics })
        .mockResolvedValueOnce(customRangeMetrics);

      filterComponent.onStartDateChange(new Date(2025, 4, 1));
      await Promise.resolve();
      filterComponent.onEndDateChange(new Date(2025, 4, 31));
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(5);
      expect(component.totalCompleted).toBe(5);
      expect(component.adherencePercentage).toBe(100);

      // Invalid custom range (Desde > Hasta): must show Spanish warning and preserve current metrics/chart intact
      filterComponent.onStartDateChange(new Date(2025, 5, 15));
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.isDateRangeInvalid()).toBe(true);
      expect(host.querySelector('#dashboard-date-filter-error')?.textContent).toContain(
        'La fecha "Desde" no puede ser posterior a la fecha "Hasta".',
      );
      expect(mockDashboardService.getDashboardMetrics).toHaveBeenCalledTimes(5);
      expect(component.totalCompleted).toBe(5);
      expect(component.chartData?.datasets[0].data).toEqual([0, 1, 3, 0, 0]);
    });

    it('should render Spanish empty states for zero-record filtered ranges and restore charts on Limpiar without errors', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });
      await component.loadPendingDocuments();
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('canvas#dashboard-chart-canvas')).not.toBeNull();
      expect(host.querySelector('#chart-empty-state')).toBeNull();

      mockChartDestroy.mockClear();
      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce({
        documentsByStatus: {},
        totalCompleted: 0,
        totalPending: 0,
        adherencePercentage: 0,
        pendingDetails: [],
        totalAcknowledgements: 0,
      });

      (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(mockChartDestroy).toHaveBeenCalled();
      expect(component.hasDocumentsData()).toBe(false);
      expect(component.hasAcknowledgementsData()).toBe(false);
      expect(component.isFilteredEmptyState()).toBe(true);
      expect(host.querySelector('canvas#dashboard-chart-canvas')).toBeNull();

      const chartEmptyState = host.querySelector('#chart-empty-state');
      expect(chartEmptyState).not.toBeNull();
      expect(chartEmptyState?.textContent).toContain('Sin documentos en el período seleccionado');
      expect(chartEmptyState?.textContent).toContain(
        'Ajustá el rango de fechas o limpiá el filtro para ver el historial completo.',
      );

      const adherenceBadge = host.querySelector('#badge-adherence');
      expect(host.querySelector('#total-ack-count')?.textContent?.trim()).toBe('0');
      expect(adherenceBadge?.classList.contains('adherence-badge--neutral')).toBe(true);
      expect(adherenceBadge?.textContent?.trim()).toBe('Sin registros');
      expect(host.querySelector('#text-breakdown-adherence')?.textContent?.trim()).toBe(
        '0% de Adherencia',
      );
      expect(host.querySelector('#traceability-empty-state')?.textContent).toContain(
        'No hay registros de lectura en el período seleccionado.',
      );

      // Click Limpiar to recover populated state and re-mount chart preserving hidden slices
      mockChartToggleDataVisibility.mockClear();
      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce({ ...mockMetrics });

      (host.querySelector('#btn-clear-date-filter') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(component.hasActiveDateFilter()).toBe(false);
      expect(component.hasDocumentsData()).toBe(true);
      expect(component.isFilteredEmptyState()).toBe(false);
      expect(host.querySelector('#chart-empty-state')).toBeNull();
      expect(host.querySelector('canvas#dashboard-chart-canvas')).not.toBeNull();
      expect(host.querySelector('#badge-adherence')?.classList.contains('adherence-badge--neutral')).toBe(
        false,
      );
      expect(host.querySelector('#badge-adherence')?.textContent?.trim()).toBe('82.35% de Adherencia');
      expect(host.querySelector('#total-ack-count')?.textContent?.trim()).toBe('14');
      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(3);
      expect(mockChartToggleDataVisibility).toHaveBeenCalledWith(4);
    });

    it('should distinguish unfiltered empty state messaging from filtered empty state', async () => {
      mockAuthService.getCurrentUserProfile.mockResolvedValueOnce({ ...mockAdminUser });
      mockDashboardService.getDashboardMetrics.mockResolvedValueOnce({
        documentsByStatus: {},
        totalCompleted: 0,
        totalPending: 0,
        adherencePercentage: 100,
        pendingDetails: [],
        totalAcknowledgements: 0,
      });

      await component.loadPendingDocuments();
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      expect(component.hasActiveDateFilter()).toBe(false);
      expect(component.isAcknowledgementsFilteredEmpty()).toBe(false);
      expect(host.querySelector('#chart-empty-state')?.textContent).toContain(
        'No hay documentos registrados',
      );
      expect(host.querySelector('#badge-adherence')?.classList.contains('adherence-badge--neutral')).toBe(
        false,
      );
      expect(host.querySelector('#badge-adherence')?.textContent?.trim()).toBe(
        '100% de Adherencia',
      );
      expect(host.querySelector('#traceability-empty-state')?.textContent).toContain(
        '¡Todas las lecturas requeridas están al día!',
      );
    });
  });
});
