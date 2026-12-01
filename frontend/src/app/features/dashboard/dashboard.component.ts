import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  computed,
  ElementRef,
  EventEmitter,
  HostListener,
  inject,
  Input,
  OnDestroy,
  OnInit,
  Output,
  signal,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TableModule } from 'primeng/table';
import { ButtonDirective } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { Tooltip } from 'primeng/tooltip';
import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { ProgressBar } from 'primeng/progressbar';
import { Chart, type ChartData, type ChartOptions } from 'chart.js/auto';
import { PdfViewerComponent } from '../../shared/components/pdf-viewer/pdf-viewer.component';
import { DashboardDateFilterComponent } from './dashboard-date-filter/dashboard-date-filter.component';
import { AuthService } from '../../core/services/auth.service';
import { DocumentService } from '../../core/services/document.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { ProcessService } from '../../core/services/process.service';
import type { Document } from '../../core/models/document.model';
import {
  extractRoleNames,
  hasReaderRole,
  resolveUserProcesses,
  type User,
} from '../../core/models/user.model';
import type {
  DashboardDateRange,
  DashboardMetrics,
  PendingDocumentDetail,
} from '../../core/models/dashboard.model';

/**
 * DashboardComponent displays pending mandatory reading documents for the
 * currently authenticated user based on their assigned processes.
 * For Administrator users, it also displays high-level analytics: total
 * reading acknowledgements, adherence rate, a doughnut chart of documents
 * grouped by status, and a traceability table of pending reads.
 */
@Component({
  selector: 'app-dashboard',
  standalone: true,
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
  providers: [MessageService],
  imports: [
    CommonModule,
    FormsModule,
    TableModule,
    ButtonDirective,
    CardModule,
    TagModule,
    Tooltip,
    ToastModule,
    ProgressBar,
    PdfViewerComponent,
    DashboardDateFilterComponent,
  ],
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly authService = inject(AuthService);
  readonly documentService = inject(DocumentService);
  readonly dashboardService = inject(DashboardService);
  readonly processService = inject(ProcessService);
  readonly messageService = inject(MessageService);
  readonly cdr = inject(ChangeDetectorRef);

  /** Profile of the currently authenticated user. */
  readonly currentUser = signal<User | null>(null);

  /** List of approved documents pending mandatory reading acknowledgement. */
  pendingDocuments: Document[] = [];

  /** Currently selected document for viewing or acknowledgement. */
  selectedDocument: Document | null = null;

  /** Loading state indicator. */
  readonly isLoading = signal<boolean>(false);

  /** Loading state for admin metrics. */
  readonly isLoadingMetrics = signal<boolean>(false);

  /** Selected dashboard date range filter applied across analytics widgets. */
  readonly dateRange = signal<DashboardDateRange>({ startDate: null, endDate: null });

  /** Whether a start or end date filter bound is currently active. */
  readonly hasActiveDateFilter = computed<boolean>(
    () => this.dateRange().startDate !== null || this.dateRange().endDate !== null,
  );

  /** Whether the child date filter currently holds an invalid range. */
  readonly isDateRangeInvalid = signal<boolean>(false);

  /** Total document count across all lifecycle statuses in the current metrics payload. */
  readonly documentsTotalCount = signal<number>(0);

  /** Reactive completed acknowledgement count used to compute empty-state flags. */
  readonly completedCountSignal = signal<number>(0);

  /** Reactive pending acknowledgement count used to compute empty-state flags. */
  readonly pendingCountSignal = signal<number>(0);

  /** Whether any documents exist for the active filter range. */
  readonly hasDocumentsData = computed<boolean>(() => this.documentsTotalCount() > 0);

  /** Whether any reading acknowledgement obligations exist for the active filter range. */
  readonly hasAcknowledgementsData = computed<boolean>(
    () => this.completedCountSignal() + this.pendingCountSignal() > 0,
  );

  /** Whether an active date filter produced zero documents and zero reading obligations. */
  readonly isFilteredEmptyState = computed<boolean>(
    () =>
      this.hasActiveDateFilter() && !this.hasDocumentsData() && !this.hasAcknowledgementsData(),
  );

  /** Whether an active date filter produced zero reading acknowledgement records. */
  readonly isAcknowledgementsFilteredEmpty = computed<boolean>(
    () => this.hasActiveDateFilter() && !this.hasAcknowledgementsData(),
  );

  // Analytics State

  /** Canvas reference for rendering the documents by status doughnut chart. */
  @ViewChild('dashboardChart') chartRef?: ElementRef<HTMLCanvasElement>;

  /** Native Chart.js instance. */
  private chartInstance: Chart | null = null;

  /** Monotonic sequence counter used to ignore stale async metrics responses. */
  private metricsRequestId = 0;

  /** Lifecycle guard preventing state mutations or Chart.js updates after destroy. */
  private isDestroyed = false;

  /** Total count of document reading acknowledgements across the system. */
  totalAcknowledgements = 0;

  /** Total completed reading acknowledgements count. */
  totalCompleted = 0;

  /** Total required reads that haven't been completed. */
  totalPending = 0;

  /** Adherence rate percentage (0-100). */
  adherencePercentage = 0;

  /** Document details with list of pending users. */
  pendingDetails: PendingDocumentDetail[] = [];

  /** Chart.js data configuration for the documents by status chart. */
  chartData: ChartData<'doughnut', number[], string> | null = null;

  /** Chart.js display options for the documents by status chart. */
  chartOptions: ChartOptions<'doughnut'> | null = null;

  /** Promise tracking the pending documents load operation. */
  initPromise?: Promise<void>;

  /**
   * Indicates whether the currently authenticated user is an Administrator.
   * Analytics and system-wide metrics are restricted strictly to Admins.
   */
  get isAdmin(): boolean {
    const user = this.currentUser();
    if (user) {
      return extractRoleNames(user).includes('ADMIN');
    }

    if (typeof this.authService.hasRole === 'function') {
      return this.authService.hasRole('ADMIN');
    }

    const legacyRole =
      typeof this.authService.userRole === 'function' ? this.authService.userRole() : null;
    return legacyRole?.toUpperCase() === 'ADMIN';
  }

  /**
   * Indicates whether the active user holds the 'READER' role and is subject
   * to mandatory reading acknowledgements for approved documents in their processes.
   */
  get isReader(): boolean {
    const user = this.currentUser();
    if (user) {
      return user.is_active !== false && hasReaderRole(user);
    }

    if (typeof this.authService.hasRole === 'function') {
      return this.authService.hasRole('READER');
    }

    const legacyRole =
      typeof this.authService.userRole === 'function' ? this.authService.userRole()?.toUpperCase() : null;
    return legacyRole === 'READER';
  }

  // PDF viewer modal state

  /** Controls the visibility of the PDF viewer modal. */
  isPdfViewerVisible = false;

  /** True while the temporary signed URL is being generated. */
  isLoadingPdf = false;

  /** ID of the document currently loading its PDF. */
  loadingPdfId: number | string | null = null;

  /** Signed URL of the PDF document currently loaded in the viewer. */
  currentPdfUrl: string | null = null;

  /** Flag determining whether the mandatory reading acknowledgement UI is shown. */
  @Input() requiresAcknowledgement = false;

  /** Checkbox state for acknowledging mandatory document reading. */
  acknowledgementChecked = false;

  /** Emitted when the user confirms mandatory reading acknowledgement. */
  @Output() readonly acknowledge = new EventEmitter<void>();

  /** Shortcuts to ignore in ngx-extended-pdf-viewer to prevent download/print. */
  readonly pdfViewerIgnoreKeys: string[] = [
    'ctrl+s',
    'cmd+s',
    'meta+s',
    'ctrl+p',
    'cmd+p',
    'meta+p',
  ];

  ngOnInit(): void {
    this.initPromise = this.loadPendingDocuments();
  }

  ngAfterViewInit(): void {
    if (this.chartData && this.chartRef?.nativeElement) {
      this.initOrUpdateChart();
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.destroyChart();
  }

  /**
   * Fetches the current user profile, pending reading documents,
   * and admin metrics (if the user is an Administrator).
   */
  async loadPendingDocuments(): Promise<void> {
    this.isLoading.set(true);
    try {
      const [user] = await Promise.all([
        this.authService.getCurrentUserProfile(),
        this.processService.getProcesses(true).catch(() => []),
      ]);
      this.currentUser.set(user);
      const assignedProcesses = resolveUserProcesses(user);
      const userRoles = extractRoleNames(user);
      if (
        user?.id &&
        user.is_active !== false &&
        hasReaderRole(user) &&
        assignedProcesses.length > 0
      ) {
        const fetchedPending = await this.documentService.getPendingDocuments(
          user.id,
          assignedProcesses,
          userRoles,
        );
        this.pendingDocuments = fetchedPending.filter((doc) => doc.status === 'APPROVED');
      } else {
        this.pendingDocuments = [];
      }

      if (this.isAdmin) {
        await this.loadMetrics(this.dateRange());
      }
    } catch (error) {
      console.error('Error loading pending reading documents:', error);
      this.pendingDocuments = [];
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Fetches aggregated metrics from DashboardService for the given date range and maps them to Chart.js format.
   * Only relevant for Administrator users; stale responses from superseded requests are ignored.
   *
   * @param range - Optional date range filter; defaults to the active dateRange signal.
   */
  async loadMetrics(range: DashboardDateRange = this.dateRange()): Promise<void> {
    const requestId = ++this.metricsRequestId;
    this.destroyChart();
    this.isLoadingMetrics.set(true);

    try {
      const metrics: DashboardMetrics = await this.dashboardService.getDashboardMetrics(range);
      if (requestId !== this.metricsRequestId || this.isDestroyed) {
        return;
      }

      if (metrics) {
        const rawCompleted =
          metrics.totalCompleted ?? metrics.total_completed ?? metrics.totalAcknowledgements ?? 0;
        const rawPending = metrics.totalPending ?? metrics.total_pending ?? 0;
        const rawAdherence = metrics.adherencePercentage ?? metrics.adherence_percentage ?? 0;

        const safeCompleted = Number.isFinite(rawCompleted) ? rawCompleted : 0;
        const safePending = Number.isFinite(rawPending) ? rawPending : 0;
        const safeAdherence =
          this.hasActiveDateFilter() && safeCompleted + safePending === 0
            ? 0
            : Number.isFinite(rawAdherence)
              ? rawAdherence
              : 0;

        this.totalCompleted = safeCompleted;
        this.totalPending = safePending;
        this.adherencePercentage = safeAdherence;
        this.pendingDetails = metrics.pendingDetails ?? metrics.pending_details ?? [];
        this.totalAcknowledgements = safeCompleted;

        this.completedCountSignal.set(safeCompleted);
        this.pendingCountSignal.set(safePending);

        const byStatus = metrics.documentsByStatus ?? metrics.documents_by_status ?? {};
        this.setupChartData(byStatus);
      } else {
        this.resetAnalyticsMetrics();
      }
    } catch (error) {
      if (requestId === this.metricsRequestId && !this.isDestroyed) {
        console.error('Error loading dashboard metrics:', error);
      }
    } finally {
      if (requestId === this.metricsRequestId && !this.isDestroyed) {
        this.isLoadingMetrics.set(false);
        this.cdr.detectChanges();
        this.initOrUpdateChart();
        setTimeout(() => {
          if (!this.isDestroyed && requestId === this.metricsRequestId && !this.chartInstance) {
            this.initOrUpdateChart();
          }
        }, 0);
      }
    }
  }

  /**
   * Instantiates or re-renders the native Chart.js doughnut chart on the canvas element.
   */
  initOrUpdateChart(): void {
    const datasetValues = this.chartData?.datasets?.[0]?.data ?? [];
    const datasetTotal = datasetValues.reduce(
      (sum, value) => sum + (Number.isFinite(value) ? value : 0),
      0,
    );

    if (!this.chartRef?.nativeElement || !this.chartData || datasetTotal <= 0) {
      this.destroyChart();
      return;
    }

    this.destroyChart();

    const canvas = this.chartRef.nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    this.chartInstance = new Chart(ctx, {
      type: 'doughnut',
      data: this.chartData,
      options: this.chartOptions ?? undefined,
    });

    // Hide 'Obsoleto' (index 3) and 'Dado de baja' (index 4) by default while keeping both toggleable in the legend
    this.chartInstance.toggleDataVisibility(3);
    this.chartInstance.toggleDataVisibility(4);
    this.chartInstance.update();
  }

  /**
   * Destroys any existing Chart.js instance to prevent memory leaks and duplicate canvas contexts.
   */
  destroyChart(): void {
    if (this.chartInstance) {
      this.chartInstance.destroy();
      this.chartInstance = null;
    }
  }

  private resetAnalyticsMetrics(): void {
    this.totalCompleted = 0;
    this.totalPending = 0;
    this.adherencePercentage = 0;
    this.totalAcknowledgements = 0;
    this.pendingDetails = [];
    this.chartData = null;
    this.documentsTotalCount.set(0);
    this.completedCountSignal.set(0);
    this.pendingCountSignal.set(0);
  }

  /**
   * Formats a process area identifier into a readable Spanish label.
   *
   * @param area - Process area key.
   * @returns Formatted label.
   */
  formatProcessArea(area: string | null | undefined): string {
    const trimmed = area?.trim();
    if (!trimmed) {
      return 'General';
    }
    const resolved = this.processService.getProcessLabel(trimmed, 'General');
    if (resolved !== trimmed) {
      return resolved;
    }
    return trimmed.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  /**
   * Returns a PrimeNG tag severity corresponding to the process area.
   *
   * @param area - Process area key.
   * @returns Tag severity type.
   */
  getProcessAreaSeverity(
    area: string | null | undefined,
  ): 'info' | 'success' | 'warn' | 'secondary' {
    if (!area) return 'secondary';
    const normalized = area.toLowerCase();
    if (normalized.includes('calidad') || normalized.includes('direccion')) return 'success';
    if (normalized.includes('quimica') || normalized.includes('hematologia')) return 'info';
    return 'secondary';
  }

  /**
   * Transforms the status count dictionary into Chart.js dataset structure
   * enforcing the chronological document lifecycle order:
   * Borrador (DRAFT) -> Revisado (REVIEWED) -> Aprobado (APPROVED) -> Obsoleto (OBSOLETE) -> Dado de baja (DISCONTINUED).
   *
   * @param documentsByStatus - Object with status keys and document count values.
   */
  setupChartData(documentsByStatus: Record<string, number>): void {
    // Strict chronological document lifecycle order
    const orderedStatuses = [
      'DRAFT',
      'REVIEWED',
      'APPROVED',
      'OBSOLETE',
      'DISCONTINUED',
    ] as const;

    const statusLabels: Record<string, string> = {
      DRAFT: 'Borrador',
      REVIEWED: 'Revisado',
      APPROVED: 'Aprobado',
      OBSOLETE: 'Obsoleto',
      DISCONTINUED: 'Dado de baja',
    };

    const statusColors: Record<string, string> = {
      DRAFT: '#f59e0b',
      REVIEWED: '#3b82f6',
      APPROVED: '#10b981',
      OBSOLETE: '#64748b',
      DISCONTINUED: '#be123c',
    };

    const labels = orderedStatuses.map((status) => statusLabels[status]);
    const data = orderedStatuses.map((status) => {
      const value = documentsByStatus[status] ?? 0;
      return Number.isFinite(value) ? value : 0;
    });
    const totalDocuments = data.reduce((sum, count) => sum + count, 0);
    this.documentsTotalCount.set(totalDocuments);
    const backgroundColor = orderedStatuses.map((status) => statusColors[status]);

    this.chartData = {
      labels,
      datasets: [
        {
          data,
          backgroundColor,
          hoverBackgroundColor: backgroundColor,
        },
      ],
    };

    this.chartOptions = {
      plugins: {
        legend: {
          labels: {
            usePointStyle: true,
            color: '#475569',
            font: {
              family: 'Inter, system-ui, sans-serif',
              size: 13,
              weight: 500,
            },
          },
          position: 'bottom',
        },
        tooltip: {
          enabled: true,
        },
      },
      responsive: true,
      maintainAspectRatio: false,
      cutout: '60%',
    };
  }

  /**
   * Refreshes the list of pending documents for the current user.
   */
  async getPendingDocuments(): Promise<void> {
    await this.loadPendingDocuments();
  }

  /**
   * Handles mandatory reading acknowledgement completion.
   * Closes the viewer and refreshes the pending reading documents list.
   */
  async onDocumentAcknowledged(): Promise<void> {
    this.closePdfViewer();
    await this.getPendingDocuments();
  }

  /**
   * Formats a version number or string to match the repository standard, e.g. 'v00', 'v01'.
   *
   * @param version - The version string or number.
   * @returns Formatted version string.
   */
  formatVersion(version: number | string | null | undefined): string {
    if (version === null || version === undefined) {
      return 'v00';
    }
    if (typeof version === 'string') {
      return version.startsWith('v') ? version : `v${version}`;
    }
    return typeof version === 'number' && !Number.isInteger(version)
      ? `v${version.toFixed(1)}`
      : `v${String(version).padStart(2, '0')}`;
  }

  /**
   * Opens the PDF viewer modal for the given document by retrieving
   * a temporary signed URL from Supabase Storage.
   *
   * @param doc - The document to view.
   * @param requiresAcknowledgement - Whether mandatory reading acknowledgement is required.
   */
  async openReader(doc: Document, requiresAcknowledgement = true): Promise<void> {
    if (this.isLoadingPdf || !doc.file_url) {
      if (!doc.file_url) {
        this.messageService.add({
          severity: 'warn',
          summary: 'Advertencia',
          detail: 'El documento no tiene un archivo PDF asociado.',
          life: 4000,
        });
      }
      return;
    }

    this.selectedDocument = doc;
    this.requiresAcknowledgement =
      requiresAcknowledgement && doc.status === 'APPROVED' && this.isReader;
    this.acknowledgementChecked = false;
    this.isLoadingPdf = true;
    this.loadingPdfId = doc.id;
    this.cdr.markForCheck();

    try {
      const signedUrl = await this.documentService.getSignedDocumentUrl(doc.file_url);
      if (signedUrl) {
        this.currentPdfUrl = signedUrl;
        this.isPdfViewerVisible = true;
        this.cdr.detectChanges();
      } else {
        this.messageService.add({
          severity: 'error',
          summary: 'Error',
          detail: 'Error al cargar el documento seguro.',
          life: 5000,
        });
      }
    } catch (error) {
      console.error('Error opening document viewer:', error);
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail: 'Error al cargar el documento seguro.',
        life: 5000,
      });
    } finally {
      this.isLoadingPdf = false;
      this.loadingPdfId = null;
      this.cdr.markForCheck();
    }
  }

  /**
   * Confirms mandatory reading acknowledgement for the active document.
   * Emits the acknowledge event, persists acknowledgement, and refreshes pending documents.
   */
  async confirmAcknowledgement(): Promise<void> {
    if (!this.acknowledgementChecked) {
      return;
    }
    if (this.selectedDocument?.id && this.currentUser()?.id) {
      try {
        await this.documentService.acknowledgeDocument(
          this.selectedDocument.id,
          this.currentUser()!.id,
        );
        this.messageService.add({
          severity: 'success',
          summary: 'Éxito',
          detail: 'Lectura confirmada correctamente',
          life: 4000,
        });
      } catch (error) {
        console.error('Error confirming document acknowledgement:', error);
      }
    }
    this.acknowledge.emit();
    await this.onDocumentAcknowledged();
  }

  /**
   * Closes the PDF viewer modal and resets the URL and acknowledgement state.
   */
  closePdfViewer(): void {
    this.isPdfViewerVisible = false;
    this.currentPdfUrl = null;
    this.selectedDocument = null;
    this.acknowledgementChecked = false;
    this.requiresAcknowledgement = false;
    this.cdr.markForCheck();
  }

  /**
   * Updates the reactive dashboard date range state when a valid range is emitted
   * and triggers a synchronized Admin metrics reload when the range actually changes.
   *
   * @param range - Validated start and end date boundaries.
   */
  onDateRangeChange(range: DashboardDateRange): void {
    if (
      range.startDate !== null &&
      range.endDate !== null &&
      range.startDate.getTime() > range.endDate.getTime()
    ) {
      this.isDateRangeInvalid.set(true);
      return;
    }

    const current = this.dateRange();
    const isSameRange =
      (current.startDate?.getTime() ?? null) === (range.startDate?.getTime() ?? null) &&
      (current.endDate?.getTime() ?? null) === (range.endDate?.getTime() ?? null);

    if (isSameRange) {
      this.isDateRangeInvalid.set(false);
      return;
    }

    this.isDateRangeInvalid.set(false);
    this.dateRange.set(range);

    if (this.isAdmin) {
      void this.loadMetrics(range);
    }
  }

  /**
   * Tracks whether the dashboard date filter currently reports an invalid range.
   *
   * @param invalid - True when startDate is after endDate.
   */
  onDateRangeInvalidChange(invalid: boolean): void {
    this.isDateRangeInvalid.set(invalid);
  }

  // Security event listeners for ISO 9001 compliance

  /**
   * Intercepts and blocks the context menu (right-click) exclusively while
   * the PDF viewer modal is open to comply with ISO 9001 security requirements.
   *
   * @param event - The native mouse event.
   */
  @HostListener('window:contextmenu', ['$event'])
  @HostListener('document:contextmenu', ['$event'])
  onWindowContextMenu(event: MouseEvent): void {
    if (this.isPdfViewerVisible) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    }
  }

  /**
   * Intercepts and blocks print (Ctrl+P / Cmd+P) and save (Ctrl+S / Cmd+S)
   * shortcuts exclusively while the PDF viewer modal is open.
   *
   * @param event - The native keyboard event.
   */
  @HostListener('window:keydown', ['$event'])
  @HostListener('document:keydown', ['$event'])
  onWindowKeyDown(event: KeyboardEvent): void {
    if (this.isPdfViewerVisible) {
      const key = event.key?.toLowerCase();
      const isShortcut =
        (event.ctrlKey || event.metaKey) &&
        (key === 'p' || key === 's' || event.code === 'KeyP' || event.code === 'KeyS');

      if (isShortcut) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
      }
    }
  }
}
