import {
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  HostListener,
  inject,
  OnInit,
  signal,
  ViewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  FormsModule,
  ReactiveFormsModule,
  FormBuilder,
  Validators,
  AbstractControl,
  ValidationErrors,
} from '@angular/forms';
import {
  MessageService,
  FilterService,
  ConfirmationService,
  SharedModule,
  MenuItem,
} from 'primeng/api';
import { Table, TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ButtonDirective } from 'primeng/button';
import { Ripple } from 'primeng/ripple';
import { MenuModule } from 'primeng/menu';
import { InputTextModule } from 'primeng/inputtext';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { DatePicker } from 'primeng/datepicker';
import { Select } from 'primeng/select';
import { DialogModule } from 'primeng/dialog';
import { FileUpload, FileUploadModule } from 'primeng/fileupload';
import { ProgressBar } from 'primeng/progressbar';
import { PrimeNG } from 'primeng/config';
import { ToastModule } from 'primeng/toast';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { Tooltip } from 'primeng/tooltip';
import { NgxExtendedPdfViewerModule } from 'ngx-extended-pdf-viewer';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import { AuthService } from '../../../core/services/auth.service';
import {
  detectDocumentSourceFormat,
  DocumentService,
} from '../../../core/services/document.service';
import { ProcessService } from '../../../core/services/process.service';
import { DocumentHistoryDrawerComponent } from '../document-history-drawer/document-history-drawer.component';
import { RelatedDocumentsSubtableComponent } from './related-documents-subtable.component';
import {
  buildPdfTreeRows,
  formatAssociatedDocumentCodes,
} from './document-export.utils';
import type {
  Document,
  DocumentSourceFormat,
  DocumentStatus,
  DriveSyncSnapshot,
  RelatedDocumentSummary,
} from '../../../core/models/document.model';
import type { Process } from '../../../core/models/process.model';

interface DateRangeFilter {
  start: Date | null;
  end: Date | null;
}

export interface DocumentDateSource {
  status?: DocumentStatus | string | null;
  approved_at?: string | Date | null;
  approvedAt?: string | Date | null;
  updated_at?: string | Date | null;
  updatedAt?: string | Date | null;
}

export interface FileSelectionEvent {
  files?: File[] | FileList;
  currentFiles?: File[];
}

export interface ProcessFilterOption {
  name: string;
  code: string | null;
}

export interface RelatedDocumentOption {
  id: number;
  code: string;
  title: string;
  version: number;
  status: DocumentStatus;
  versionLabel: string;
  statusLabel: string;
  chipLabel: string;
}

/**
 * DocumentListComponent displays a filterable, paginated table of controlled
 * documents sourced from `public.documents` via `DocumentService`.
 *
 * Filter capabilities:
 *  - Global text search on `title` and `code`.
 *  - Process dropdown filter.
 *  - Status dropdown filter.
 *  - Start and end date filters on `updated_at`.
 */
@Component({
  selector: 'app-document-list',
  templateUrl: './document-list.html',
  styleUrl: './document-list.css',
  imports: [
    RouterLink,
    FormsModule,
    ReactiveFormsModule,
    TableModule,
    TagModule,
    ButtonDirective,
    Ripple,
    MenuModule,
    InputTextModule,
    IconFieldModule,
    InputIconModule,
    DatePicker,
    Select,
    DialogModule,
    FileUploadModule,
    ProgressBar,
    ToastModule,
    ConfirmDialog,
    Tooltip,
    SharedModule,
    NgxExtendedPdfViewerModule,
    DocumentHistoryDrawerComponent,
    RelatedDocumentsSubtableComponent,
  ],
  providers: [MessageService, ConfirmationService],
})
export class DocumentListComponent implements OnInit {
  readonly authService = inject(AuthService);
  readonly documentService = inject(DocumentService);
  readonly processService = inject(ProcessService);

  private readonly _currentUserRoles = signal<string[] | null>(null);

  /** All active role names assigned to the authenticated user. */
  get currentUserRoles(): string[] {
    const local = this._currentUserRoles();
    if (local !== null) {
      return local;
    }
    if (typeof this.authService.userRoles === 'function') {
      return this.authService.userRoles();
    }
    return [];
  }

  set currentUserRoles(value: string[]) {
    this._currentUserRoles.set(
      value.map((role) => role.trim().toUpperCase()).filter((role) => role.length > 0),
    );
  }

  /** Highest-priority role of the authenticated user (backward compatibility). */
  get currentUserRole(): string | null {
    return this.currentUserRoles[0] ?? null;
  }

  set currentUserRole(value: string | null) {
    const normalized = value?.trim().toUpperCase();
    this._currentUserRoles.set(normalized ? [normalized] : []);
  }
  private readonly filterService = inject(FilterService);
  private readonly messageService = inject(MessageService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly fb = inject(FormBuilder);
  private readonly primeNG = inject(PrimeNG);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  /** Polling interval (ms) for checking asynchronous Google Drive backup status. */
  static readonly DRIVE_SYNC_POLL_INTERVAL_MS = 2000;

  /** Maximum number of polling attempts per document (15 * 2s = 30s). */
  static readonly DRIVE_SYNC_POLL_MAX_ATTEMPTS = 15;

  /** Active per-document polling timers keyed by stringified document ID. */
  private readonly activeDriveSyncPollers = new Map<string, ReturnType<typeof setTimeout> | null>();

  /** Set to true once the component is destroyed so async callbacks exit safely. */
  private isDestroyed = false;

  constructor() {
    const codeChangesSub = this.documentForm.controls.code.valueChanges.subscribe((rawCode) => {
      this.syncUploadInheritedRelationsForCode(rawCode);
    });

    this.destroyRef.onDestroy(() => {
      this.isDestroyed = true;
      codeChangesSub.unsubscribe();
      this.clearAllDriveSyncPollers();
    });
  }

  /** Reference to the p-table instance for programmatic filter resets. */
  @ViewChild('dt') documentsTable!: Table;

  /** Reference to the file upload component to reset its file state. */
  @ViewChild('fileUpload') fileUpload?: FileUpload;

  /** Reference to the status filter p-select component. */
  @ViewChild('statusSelect') statusSelect?: Select;

  /** Reference to the process filter p-select component. */
  @ViewChild('processSelect') processSelect?: Select;

  // Dialog state

  /** Controls the visibility of the upload document dialog modal. */
  isDialogVisible = false;

  /** True while the upload/save operation is in-flight. */
  isSubmitting = false;

  // Edit document dialog state

  /** Controls the visibility of the edit document dialog modal. */
  isEditModalVisible = false;

  /** Alias getter/setter for compatibility. */
  get isEditDocumentModalVisible(): boolean {
    return this.isEditModalVisible;
  }
  set isEditDocumentModalVisible(value: boolean) {
    this.isEditModalVisible = value;
  }

  /** True while the edit document operation is in-flight. */
  isSubmittingEdit = false;

  /** Document currently selected for editing. */
  editingDocument: Document | null = null;

  // PDF viewer modal state

  /** Controls the visibility of the PDF viewer dialog modal. */
  isPdfViewerVisible = false;

  /** Map of expanded parent document IDs (`dataKey="id"`) in the repository table. */
  expandedRows: Record<string, boolean> = {};

  /** True while the temporary signed URL is being generated. */
  isLoadingPdf = false;

  /** ID of the document currently loading its PDF signed URL. */
  loadingPdfId: number | string | null = null;

  /** ID of the document currently being watermarked and downloaded. */
  downloadingDocId: number | string | null = null;

  /** URL of the PDF document currently loaded in the viewer. */
  currentPdfUrl: string | null = null;

  /** Shortcuts to ignore in ngx-extended-pdf-viewer to prevent download/print. */
  readonly pdfViewerIgnoreKeys: string[] = [
    'ctrl+s',
    'cmd+s',
    'meta+s',
    'ctrl+p',
    'cmd+p',
    'meta+p',
  ];

  // Status change modal state

  /** Controls the visibility of the change status dialog modal. */
  isStatusModalVisible = false;

  /** Document currently selected for status update. */
  documentToChange: Document | null = null;

  /** New status selected in the dropdown. */
  selectedNewStatus: DocumentStatus | null = null;

  /** Available lifecycle state transitions for the selected document. */
  availableStates: { label: string; value: DocumentStatus }[] = [];

  /** True while the status update request is in-flight. */
  isUpdatingStatus = false;

  /** True while an editable Google Docs draft is being exported, locked, and approved. */
  readonly isApprovingGoogleDoc = signal<boolean>(false);

  /** Step indicator shown inside the status modal while `approve-google-doc` runs. */
  readonly approvalProgressMessage = signal<string>('');

  /** Allowed status transitions according to ISO 9001 workflow. */
  readonly allowedTransitions: Record<DocumentStatus, { label: string; value: DocumentStatus }[]> =
    {
      DRAFT: [{ label: 'Revisado', value: 'REVIEWED' }],
      REVIEWED: [
        { label: 'Aprobado', value: 'APPROVED' },
        { label: 'Borrador', value: 'DRAFT' },
      ],
      APPROVED: [
        { label: 'Obsoleto', value: 'OBSOLETE' },
        { label: 'Dado de baja', value: 'DISCONTINUED' },
      ],
      OBSOLETE: [],
      DISCONTINUED: [],
    };

  // Form constants

  /** Maximum allowed document file size in bytes (10 MB). */
  static readonly MAX_FILE_SIZE_BYTES = 10_485_760;

  /** Detected source format (`'PDF'` or `'DOCX'`) of the currently selected upload file. */
  readonly selectedUploadFormat = signal<DocumentSourceFormat | null>(null);

  /** Client-side validation error message shown inline below the file picker. */
  readonly fileValidationError = signal<string | null>(null);

  /** Active step message displayed alongside the progress indicator while submitting. */
  readonly uploadProgressStep = signal<string>('');

  /** Process code of the document currently opened in the edit modal. */
  private readonly editingDocumentProcess = signal<string | null>(null);

  /** Reactive reference to the document currently opened in the edit modal. */
  private readonly editingDocumentSignal = signal<Document | null>(null);

  /** Child IDs pre-populated for the upload modal (preserved across status filters). */
  private readonly uploadPreselectedChildIds = signal<number[]>([]);

  /** Positive ID of the prior version matched by the upload modal's `code` field, if any. */
  private matchedPreviousVersionId: number | null = null;

  /** True once the user manually edits child associations in the upload modal. */
  private hasManuallyEditedUploadRelations = false;

  /** Active processes available when uploading a new document. */
  readonly uploadProcessOptions = computed<Process[]>(() => this.processService.activeProcesses());

  /** Process options available when editing an existing document (preserving inactive assignments). */
  readonly editProcessOptions = computed<Process[]>(() => {
    const currentCode = this.editingDocumentProcess();
    return this.processService.getSelectableProcesses(currentCode ? [currentCode] : []);
  });

  /** Candidate child documents available in the Upload / New Version modal. */
  readonly uploadChildDocumentOptions = computed<RelatedDocumentOption[]>(() =>
    this.buildChildDocumentOptions(null, this.uploadPreselectedChildIds()),
  );

  /** Candidate child documents available in the Edit Document modal (excluding self and cycles). */
  readonly editChildDocumentOptions = computed<RelatedDocumentOption[]>(() => {
    const editingDoc = this.editingDocumentSignal();
    const editingId = editingDoc ? this.toPositiveInt(editingDoc.id) : null;
    const linkedIds = this.normalizeChildIds((editingDoc?.child_documents ?? []).map((c) => c.id));
    return this.buildChildDocumentOptions(editingId, linkedIds);
  });

  // Reactive form for uploading new document

  readonly documentForm = this.fb.group({
    title: ['', [Validators.required]],
    code: [''],
    process_area: ['', [Validators.required]],
    childDocumentIds: [[] as number[]],
    file: [
      null as File | null,
      [
        Validators.required,
        DocumentListComponent.fileFormatValidator,
        DocumentListComponent.fileSizeValidator,
      ],
    ],
  });

  // Reactive form for editing existing document metadata

  readonly editDocumentForm = this.fb.group({
    title: ['', [Validators.required]],
    code: [''],
    process_area: ['', [Validators.required]],
    childDocumentIds: [[] as number[]],
  });

  /**
   * Synchronous validator that rejects files whose extension/MIME type is neither PDF nor Word (`.docx`).
   *
   * @param control - The reactive form control holding the `File` object.
   * @returns `{ invalidFormat: true }` when the file format is unsupported, or `null`.
   */
  static fileFormatValidator(control: AbstractControl): ValidationErrors | null {
    const file = control.value as File | null;
    if (!file || !(file instanceof File)) return null;
    return detectDocumentSourceFormat(file) !== null ? null : { invalidFormat: true };
  }

  /**
   * Synchronous validator that rejects files exceeding `MAX_FILE_SIZE_BYTES`.
   *
   * @param control - The reactive form control holding the `File` object.
   * @returns `{ maxSize: { actual: number; max: number } }` when the file is too large, or `null`.
   */
  static fileSizeValidator(control: AbstractControl): ValidationErrors | null {
    const file = control.value as File | null;
    if (!file || !(file instanceof File)) return null;
    return file.size > DocumentListComponent.MAX_FILE_SIZE_BYTES
      ? { maxSize: { actual: file.size, max: DocumentListComponent.MAX_FILE_SIZE_BYTES } }
      : null;
  }

  /** Current value of the global text search input. */
  globalFilterValue = signal('');

  private readonly _selectedStatus = signal<DocumentStatus | null>(null);

  /** Currently selected status filter option (null = show all except OBSOLETE). */
  get selectedStatus(): DocumentStatus | null {
    return this._selectedStatus();
  }

  set selectedStatus(value: DocumentStatus | null) {
    this._selectedStatus.set(value);
    this.pruneExpandedRows();
  }

  private readonly _selectedProcess = signal<string | null>(null);

  /** Currently selected process filter code (null = all processes). */
  get selectedProcess(): string | null {
    return this._selectedProcess();
  }

  set selectedProcess(value: string | null) {
    this._selectedProcess.set(value);
  }

  /** Dynamic process options for the Master List toolbar filter. */
  readonly processFilterOptions = computed<ProcessFilterOption[]>(() => {
    this.processService.processes();
    const uniqueDocumentCodes = Array.from(
      new Set(
        this.documentService
          .documents()
          .map((doc) => doc.process_area?.trim() ?? '')
          .filter((code) => code.length > 0),
      ),
    );
    const selectableProcesses = this.processService.getSelectableProcesses(uniqueDocumentCodes);
    return [
      { name: 'Todos los procesos', code: null },
      ...selectableProcesses.map((process) => ({
        name: process.name,
        code: process.code,
      })),
    ];
  });

  private readonly _displayedDocuments = computed(() => {
    const all = this.documentService.documents();
    const readerOnly = this.isReaderOnly();
    const status = readerOnly ? null : this._selectedStatus();
    const selectedProcess = this._selectedProcess()?.trim().toLowerCase() ?? null;

    return all.filter((doc) => {
      if (readerOnly && doc.status !== 'APPROVED') {
        return false;
      }
      if (!readerOnly) {
        if (status !== 'OBSOLETE' && doc.status === 'OBSOLETE') {
          return false;
        }
        if (status !== 'DISCONTINUED' && doc.status === 'DISCONTINUED') {
          return false;
        }
      }
      if (selectedProcess) {
        return (doc.process_area ?? '').trim().toLowerCase() === selectedProcess;
      }
      return true;
    });
  });

  /**
   * Computed list of documents to display in the table.
   * By default ('Todos los estados' or null), documents with status 'OBSOLETE' or 'DISCONTINUED' are hidden.
   * They are displayed only when explicitly selected in the status dropdown filter.
   */
  get displayedDocuments(): Document[] {
    return this._displayedDocuments();
  }

  /** Options for the status filter dropdown. */
  readonly statusOptions: { label: string; value: DocumentStatus | null }[] = [
    { label: 'Todos los estados', value: null },
    { label: 'Borrador', value: 'DRAFT' },
    { label: 'Revisado', value: 'REVIEWED' },
    { label: 'Aprobado', value: 'APPROVED' },
    { label: 'Obsoleto', value: 'OBSOLETE' },
    { label: 'Dado de baja', value: 'DISCONTINUED' },
  ];

  private readonly _startDate = signal<Date | null>(null);
  private readonly _endDate = signal<Date | null>(null);

  /** Date range filter values. */
  get startDate(): Date | null {
    return this._startDate();
  }
  set startDate(value: Date | null) {
    this._startDate.set(value);
  }

  get endDate(): Date | null {
    return this._endDate();
  }
  set endDate(value: Date | null) {
    this._endDate.set(value);
  }

  readonly datePickerInputStyle = { height: '42px' };

  /**
   * Full flat filtered document list (search, process, status, date range, and READER isolation).
   * Preserved as the flat source for Master List PDF and Excel exports.
   */
  readonly filteredDocuments = computed<Document[]>(() => {
    const base = this._displayedDocuments();
    const readerOnly = this.isReaderOnly();
    const activeStatus = readerOnly ? null : this._selectedStatus();
    const searchQuery = this.globalFilterValue().trim().toLowerCase();
    const start = this._startDate();
    const end = this._endDate();

    return base.filter((doc) => {
      if (activeStatus !== null && doc.status !== activeStatus) {
        return false;
      }

      if (searchQuery) {
        const matchesCode = (doc.code ?? '').toLowerCase().includes(searchQuery);
        const matchesTitle = (doc.title ?? '').toLowerCase().includes(searchQuery);
        if (!matchesCode && !matchesTitle) {
          return false;
        }
      }

      if (start || end) {
        if (!doc.updated_at) {
          return false;
        }
        const rowDate = new Date(doc.updated_at);
        if (Number.isNaN(rowDate.getTime())) {
          return false;
        }
        rowDate.setHours(0, 0, 0, 0);

        if (start) {
          const minDate = new Date(start);
          minDate.setHours(0, 0, 0, 0);
          if (rowDate < minDate) {
            return false;
          }
        }

        if (end) {
          const maxDate = new Date(end);
          maxDate.setHours(23, 59, 59, 999);
          if (rowDate > maxDate) {
            return false;
          }
        }
      }

      return true;
    });
  });

  /**
   * Root-level rows bound to the repository `<p-table>`.
   * Excludes child documents whenever at least one of their parent documents is also visible in
   * `filteredDocuments()`, preventing duplicate top-level rows while automatically promoting
   * children to root level whenever active filters (or READER visibility) exclude their parents.
   */
  readonly rootFilteredDocuments = computed<Document[]>(() => {
    const filtered = this.filteredDocuments();
    const visibleIds = new Set(filtered.map((doc) => String(doc.id)));

    return filtered.filter((doc) => {
      const parentIds = doc.parent_document_ids;
      if (!Array.isArray(parentIds) || parentIds.length === 0) {
        return true;
      }
      const docId = String(doc.id);
      const hasVisibleParent = parentIds.some((parentId) => {
        const parentIdStr = String(parentId);
        return parentIdStr !== docId && visibleIds.has(parentIdStr);
      });
      return !hasVisibleParent;
    });
  });

  /**
   * Dynamic PrimeNG paginator report template distinguishing root rows from total
   * visible documents when child documents are nested under visible parents.
   */
  readonly paginatorReportTemplate = computed<string>(() => {
    const totalCount = this.filteredDocuments().length;
    const rootCount = this.rootFilteredDocuments().length;

    if (totalCount > rootCount) {
      return `Mostrando {first} a {last} de {totalRecords} principales (${totalCount} documentos en total)`;
    }

    return 'Mostrando {first} a {last} de {totalRecords} documentos';
  });

  /** Bound predicate helpers forwarded to `RelatedDocumentsSubtableComponent`. */
  readonly childCanEdit = (doc: Document): boolean => this.canEdit(doc);
  readonly childCanEditGoogleDoc = (doc: Document): boolean => this.canEditGoogleDoc(doc);
  readonly childCanChangeStatus = (doc: Document): boolean => this.canChangeStatus(doc);
  readonly childCanDelete = (doc: Document): boolean => this.canDelete(doc);
  readonly childGetDisplayFormat = (doc: Document): 'DOCS' | 'PDF' => this.getDisplayFormat(doc);
  readonly childGetDownloadTooltip = (doc: Document): string => this.getDownloadTooltip(doc);

  /** Menu items for the export dropdown popup menu. */
  exportMenuItems: MenuItem[] = [];

  // Lifecycle

  async ngOnInit(): Promise<void> {
    this.exportMenuItems = [
      { label: 'Exportar a PDF', icon: 'pi pi-file-pdf', command: () => this.exportPdf() },
      { label: 'Exportar a Excel', icon: 'pi pi-file-excel', command: () => this.exportExcel() },
    ];
    this.filterService.register(
      'dateRangeCustom',
      (value: string | Date | null | undefined, filter: DateRangeFilter | null): boolean => {
        if (!filter || (!filter.start && !filter.end)) return true;
        if (!value) return false;

        const rowDate = new Date(value);
        if (Number.isNaN(rowDate.getTime())) return false;
        rowDate.setHours(0, 0, 0, 0);

        if (filter.start) {
          const start = new Date(filter.start);
          start.setHours(0, 0, 0, 0);
          if (rowDate < start) return false;
        }

        if (filter.end) {
          const end = new Date(filter.end);
          end.setHours(23, 59, 59, 999);
          if (rowDate > end) return false;
        }

        return true;
      },
    );
    this.filterService.register(
      'processEquals',
      (value: string | null | undefined, filter: string | null | undefined): boolean => {
        const normalizedFilter = filter?.trim().toLowerCase();
        if (!normalizedFilter) return true;
        if (!value) return false;
        return value.trim().toLowerCase() === normalizedFilter;
      },
    );
    this.primeNG.setTranslation({
      noFileChosenMessage: 'Ningún archivo seleccionado',
      fileChosenMessage: '{0} archivos seleccionados',
      fileSizeTypes: ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'],
    });
    if (typeof this.authService.getUserRoles === 'function') {
      this.currentUserRoles = await this.authService.getUserRoles();
    } else {
      const legacyRole = await this.authService.getUserRole();
      this.currentUserRoles = legacyRole ? [legacyRole] : [];
    }
    if (this.isReaderOnly()) {
      this.selectedStatus = null;
    }
    await Promise.all([
      this.documentService.loadDocuments(),
      this.processService.getProcesses(true).catch(() => []),
    ]);
    this.resumePendingDriveSyncPolling();
  }

  // Filter helpers

  /** Propagates the global text search value to the p-table's built-in filter. */
  onGlobalFilter(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.globalFilterValue.set(input.value);
    this.documentsTable.filterGlobal(input.value, 'contains');
  }

  /** Handles changes to the status filter dropdown and ensures the dropdown closes. */
  onStatusChange(event: { value: DocumentStatus | null }, dt: Table, statusSelect?: Select): void {
    this.selectedStatus = event.value;
    dt.filter(event.value, 'status', 'equals');
    (statusSelect ?? this.statusSelect)?.hide();
  }

  /** Handles changes to the process filter dropdown and ensures the dropdown closes. */
  onProcessChange(event: { value: string | null }, dt?: Table, processSelect?: Select): void {
    this.selectedProcess = event.value;
    (dt ?? this.documentsTable)?.filter(event.value, 'process_area', 'processEquals');
    (processSelect ?? this.processSelect)?.hide();
  }

  /** Handles changes to the date range filters. */
  onDateFilterChange(dt: Table): void {
    dt.filter({ start: this.startDate, end: this.endDate }, 'updated_at', 'dateRangeCustom');
  }

  // Display helpers

  /**
   * Maps database status codes to their Spanish UI labels.
   *
   * @param status - The raw status value from the database.
   * @returns A Spanish label.
   */
  getStatusLabel(status: DocumentStatus | string): string {
    const labels: Record<string, string> = {
      DRAFT: 'Borrador',
      REVIEWED: 'Revisado',
      APPROVED: 'Aprobado',
      OBSOLETE: 'Obsoleto',
      DISCONTINUED: 'Dado de baja',
    };
    return labels[status] ?? status;
  }

  /**
   * Formats a version number or string prefixed with 'v'.
   * For example, `'00'` becomes `'v00'`, `1` becomes `'v01'`.
   *
   * @param version - The version string or number.
   * @returns A formatted version string, e.g. 'v00', 'v01'.
   */
  formatVersion(version: number | string): string {
    if (typeof version === 'string') {
      return version.startsWith('v') ? version : `v${version}`;
    }
    return typeof version === 'number' && !Number.isInteger(version)
      ? `v${version.toFixed(1)}`
      : `v${String(version).padStart(2, '0')}`;
  }

  /**
   * Formats a process area identifier into its human-readable label.
   *
   * @param area - Key or name of the process area.
   * @returns Formatted label.
   */
  getProcessAreaLabel(area: string | null | undefined): string {
    return this.processService.getProcessLabel(area, 'N/A');
  }

  /**
   * Formats the relevant document date according to ISO 9001 requirements.
   * - If status is 'APPROVED', returns the Approval Date (e.g. approved_at / approvedAt or fallback).
   * - Otherwise, returns the Last Modification Date (updated_at / updatedAt).
   * Format: MM/YYYY (e.g. '11/2026').
   *
   * @param doc - The document object.
   * @returns Formatted date string in 'MM/YYYY' format or '-' if date is unavailable.
   */
  getFormattedDocumentDate(doc: DocumentDateSource | null | undefined): string {
    if (!doc) return '-';
    const rawDate =
      doc.status === 'APPROVED'
        ? (doc.approved_at ?? doc.approvedAt ?? doc.updated_at ?? doc.updatedAt)
        : (doc.updated_at ?? doc.updatedAt);

    if (!rawDate) return '-';
    const date = new Date(rawDate);
    if (Number.isNaN(date.getTime())) return '-';

    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${month}/${year}`;
  }

  /**
   * Retrieves the current flat filtered document set for Master List PDF and Excel exports.
   * Preserves both root and associated child documents so tree/flat exports stay complete.
   *
   * @returns Array of documents to export.
   */
  getDocumentsToExport(): Document[] {
    return this.filteredDocuments();
  }

  /**
   * Exports the currently displayed document list into a tree-structured PDF document
   * using jsPDF and jspdf-autotable, nesting associated child documents under their root parent.
   */
  exportPdf(): void {
    const docs = this.getDocumentsToExport();
    const doc = new jsPDF();
    const activeProcess = this.selectedProcess?.trim() || null;
    const readerOnly = this.isReaderOnly();
    const treeRows = buildPdfTreeRows(docs, { readerOnly });

    // Header title and metadata
    doc.setFontSize(16);
    doc.setTextColor(136, 19, 55); // #881337
    doc.text('Listado Maestro de Documentos - SGC', 14, 18);

    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Fecha de exportación: ${new Date().toLocaleDateString('es-ES')}`, 14, 25);
    doc.text(`Total de documentos: ${docs.length}`, 14, 30);
    if (activeProcess) {
      doc.text(`Proceso: ${this.getProcessAreaLabel(activeProcess)}`, 14, 35);
    }

    const head = [['Código', 'Título', 'Proceso', 'Versión', 'Estado', 'Fecha']];
    const body = treeRows.map((row) =>
      row.isChild
        ? [
            `- ${row.code || 'S/C'}`,
            row.title || '',
            row.processArea?.trim() ? this.getProcessAreaLabel(row.processArea) : '-',
            this.formatVersion(row.version),
            this.getStatusLabel(row.status),
            this.getFormattedDocumentDate(row.dateSource),
          ]
        : [
            row.code || 'S/C',
            row.title || '',
            this.getProcessAreaLabel(row.processArea),
            this.formatVersion(row.version),
            this.getStatusLabel(row.status),
            this.getFormattedDocumentDate(row.dateSource),
          ],
    );

    autoTable(doc, {
      head,
      body,
      startY: activeProcess ? 40 : 35,
      rowPageBreak: 'avoid',
      styles: {
        fontSize: 9,
        textColor: [30, 41, 59],
        cellPadding: 3,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [136, 19, 55],
        textColor: 255,
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [255, 255, 255],
      },
      didParseCell: (hookData) => {
        if (hookData.section !== 'body') {
          return;
        }
        const treeRow = treeRows[hookData.row.index];
        if (!treeRow?.isChild) {
          return;
        }
        hookData.cell.styles.fillColor = [248, 250, 252];
        hookData.cell.styles.fontSize = 8;
        hookData.cell.styles.textColor = [71, 85, 105];
        if (hookData.column.index === 0) {
          hookData.cell.styles.cellPadding = {
            top: 2.5,
            right: 3,
            bottom: 2.5,
            left: 3 + Math.min(treeRow.depth, 3) * 6,
          };
        }
      },
      didDrawCell: (hookData) => {
        if (hookData.section !== 'body' || hookData.column.index !== 0) {
          return;
        }
        const treeRow = treeRows[hookData.row.index];
        if (!treeRow?.isChild) {
          return;
        }
        const lineX = hookData.cell.x + 2.5 + Math.min(treeRow.depth - 1, 2) * 4;
        doc.setDrawColor(159, 18, 57); // #9f1239
        doc.setLineWidth(0.6);
        doc.line(
          lineX,
          hookData.cell.y + 1,
          lineX,
          hookData.cell.y + hookData.cell.height - 1,
        );
      },
    });

    doc.save('listado_maestro_sgc.pdf');
  }

  /**
   * Exports the currently displayed document list into a flat Excel workbook (.xlsx)
   * with a `Documentos Asociados` column preserving native filtering and sorting.
   */
  exportExcel(): void {
    const docs = this.getDocumentsToExport();
    const readerOnly = this.isReaderOnly();
    const visibleIds = new Set(docs.map((d) => String(d.id)));
    const data = docs.map((d) => ({
      Código: d.code || 'S/C',
      Título: d.title || '',
      'Documentos Asociados': formatAssociatedDocumentCodes(
        d.child_documents,
        readerOnly,
        visibleIds,
      ),
      Proceso: this.getProcessAreaLabel(d.process_area),
      Versión: this.formatVersion(d.version),
      Estado: this.getStatusLabel(d.status),
      Fecha: this.getFormattedDocumentDate(d),
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    worksheet['!cols'] = [
      { wch: 16 },
      { wch: 46 },
      { wch: 32 },
      { wch: 24 },
      { wch: 10 },
      { wch: 16 },
      { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Listado Maestro');

    const excelBuffer: ArrayBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8',
    });
    saveAs(blob, 'listado_maestro_sgc.xlsx');
  }

  // PDF viewer modal methods

  /**
   * Opens the PDF viewer dialog modal for the given document by retrieving
   * a temporary signed URL from Supabase storage.
   *
   * @param doc - The document whose PDF is to be viewed.
   */
  async openPdfViewer(doc: Document): Promise<void> {
    if (this.isLoadingPdf || !doc.file_url) {
      return;
    }

    this.isLoadingPdf = true;
    this.loadingPdfId = doc.id;
    this.cdr.markForCheck();

    try {
      const signedUrl = await this.documentService.getSignedDocumentUrl(doc.file_url);

      if (!signedUrl) {
        this.messageService.add({
          severity: 'error',
          summary: 'Error',
          detail: 'Error al cargar el documento seguro',
          life: 5000,
        });
        return;
      }

      // Close other modals defensively so only the PDF viewer is displayed
      this.isStatusModalVisible = false;
      this.isDialogVisible = false;

      this.currentPdfUrl = signedUrl;
      this.isPdfViewerVisible = true;
      this.cdr.detectChanges();
    } catch {
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail: 'Error al cargar el documento seguro',
        life: 5000,
      });
    } finally {
      this.isLoadingPdf = false;
      this.loadingPdfId = null;
      this.cdr.markForCheck();
    }
  }

  /**
   * Closes the PDF viewer dialog modal and resets the URL.
   */
  closePdfViewer(): void {
    this.isPdfViewerVisible = false;
    this.currentPdfUrl = null;
    this.cdr.markForCheck();
  }

  /**
   * Returns child documents visible to the active user:
   * - `READER`-only users see strictly `'APPROVED'` children.
   * - When an explicit status filter is active, only children matching that status are returned.
   * - Otherwise (`Todos los estados`), excludes `'OBSOLETE'` and `'DISCONTINUED'` children.
   */
  getVisibleChildDocuments(doc: Document): RelatedDocumentSummary[] {
    const children = doc.child_documents ?? [];
    if (this.isReaderOnly()) {
      return children.filter((child) => child.status === 'APPROVED');
    }
    const activeStatus = this._selectedStatus();
    if (activeStatus !== null) {
      return children.filter((child) => child.status === activeStatus);
    }
    return children.filter(
      (child) => child.status !== 'OBSOLETE' && child.status !== 'DISCONTINUED',
    );
  }

  /**
   * Collapses any currently expanded rows whose visible child count has dropped to `0`
   * after a status filter change.
   */
  private pruneExpandedRows(): void {
    const tableKeys = this.documentsTable?.expandedRowKeys ?? {};
    const mergedKeys = { ...this.expandedRows, ...tableKeys };
    const activeKeys = Object.keys(mergedKeys).filter((key) => mergedKeys[key]);
    if (activeKeys.length === 0) {
      return;
    }

    const docsById = new Map(
      this.documentService.documents().map((doc) => [String(doc.id), doc]),
    );
    const nextExpanded: Record<string, boolean> = {};
    for (const key of activeKeys) {
      const doc = docsById.get(key);
      if (doc && this.getVisibleChildDocuments(doc).length > 0) {
        nextExpanded[key] = true;
      }
    }

    this.expandedRows = nextExpanded;
    if (this.documentsTable) {
      this.documentsTable.expandedRowKeys = { ...nextExpanded };
    }
  }

  /** Returns the number of child documents linked to a parent document row. */
  getChildCount(doc: Document): number {
    return this.getVisibleChildDocuments(doc).length;
  }

  /** Builds a localized Spanish tooltip and ARIA label for row expansion toggles. */
  getExpandTooltip(doc: Document): string {
    const count = this.getChildCount(doc);
    return count === 1 ? 'Ver 1 documento asociado' : `Ver ${count} documentos asociados`;
  }

  /**
   * Resolves a full `Document` entry for an expanded child row, notifying cleanly if unavailable.
   */
  private resolveChildDocument(child: RelatedDocumentSummary): Document | null {
    const fullDoc = this.documentService
      .documents()
      .find((doc) => String(doc.id) === String(child.id));

    if (!fullDoc) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Documento no disponible',
        detail:
          'No se encontró el documento asociado en el repositorio actual o no tienes permisos para abrirlo.',
        life: 5000,
      });
      return null;
    }

    return fullDoc;
  }

  /**
   * Opens the secure PDF viewer for an expanded child document by resolving
   * its full `Document` entry from `documentService.documents()`.
   *
   * @param child - Summary entry from the expanded subtable.
   */
  async openRelatedDocumentPdf(child: RelatedDocumentSummary): Promise<void> {
    const fullDoc = this.resolveChildDocument(child);
    if (!fullDoc) {
      return;
    }

    if (!fullDoc.file_url) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Archivo no disponible',
        detail: 'El documento asociado no tiene un archivo PDF disponible para visualizar.',
        life: 5000,
      });
      return;
    }

    await this.openPdfViewer(fullDoc);
  }

  /** Opens the edit metadata modal for an expanded child document. */
  onChildEdit(child: RelatedDocumentSummary): void {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc && this.canEdit(fullDoc)) {
      this.openEditDocumentModal(fullDoc);
    }
  }

  /** Downloads a watermarked PDF copy for an expanded child document. */
  async onChildDownload(child: RelatedDocumentSummary): Promise<void> {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc) {
      await this.onDownload(fullDoc);
    }
  }

  /** Opens the editable Google Docs draft for an expanded child document. */
  onChildOpenGoogleDoc(child: RelatedDocumentSummary): void {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc) {
      this.openGoogleDoc(fullDoc);
    }
  }

  /** Opens the lifecycle status transition modal for an expanded child document. */
  onChildChangeStatus(child: RelatedDocumentSummary): void {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc && this.canChangeStatus(fullDoc)) {
      this.openStatusModal(fullDoc);
    }
  }

  /** Opens the ISO 9001 traceability drawer for an expanded child document. */
  onChildOpenHistory(child: RelatedDocumentSummary): void {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc && this.canViewAuditHistory()) {
      this.openHistoryDrawer(fullDoc);
    }
  }

  /** Opens delete confirmation for an expanded child document. */
  onChildDelete(child: RelatedDocumentSummary): void {
    const fullDoc = this.resolveChildDocument(child);
    if (fullDoc && this.canDelete(fullDoc)) {
      this.confirmDelete(fullDoc);
    }
  }

  // PDF Viewer security event listeners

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
        (key === 'p' ||
          key === 's' ||
          event.code === 'KeyP' ||
          event.code === 'KeyS' ||
          event.keyCode === 80 ||
          event.keyCode === 83);

      if (isShortcut) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
      }
    }
  }

  // Document download with watermark

  /**
   * Intercepts the download action, stamps an indelible "COPIA NO CONTROLADA"
   * watermark with the current date across all pages via DocumentService,
   * and triggers the browser download of the watermarked file.
   *
   * @param doc - The document to download.
   */
  async onDownload(doc: Document): Promise<void> {
    if (this.downloadingDocId === doc.id || !doc.file_url) {
      return;
    }

    this.downloadingDocId = doc.id;
    this.cdr.markForCheck();

    this.messageService.add({
      severity: 'info',
      summary: 'Descarga',
      detail: 'Preparando documento seguro...',
      life: 3000,
    });

    try {
      await this.documentService.downloadWatermarkedDocument(doc.file_url, doc.code, doc.title);

      this.messageService.add({
        severity: 'success',
        summary: 'Éxito',
        detail: 'Documento descargado con marca de agua.',
        life: 4000,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al generar la descarga del documento.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al descargar',
        detail: this.formatErrorMessage(message),
        life: 5000,
      });
    } finally {
      this.downloadingDocId = null;
      this.cdr.markForCheck();
    }
  }

  // Dialog & File upload methods

  /**
   * Opens the upload document modal dialog after resetting the form.
   */
  openUploadDialog(): void {
    this.matchedPreviousVersionId = null;
    this.hasManuallyEditedUploadRelations = false;
    this.uploadPreselectedChildIds.set([]);
    this.selectedUploadFormat.set(null);
    this.fileValidationError.set(null);
    this.uploadProgressStep.set('');
    this.documentForm.reset({
      title: '',
      code: '',
      process_area: '',
      childDocumentIds: [],
      file: null,
    });
    this.fileUpload?.clear();
    this.isDialogVisible = true;
  }

  /**
   * Closes the upload document modal dialog unless an upload/conversion is in flight.
   */
  closeUploadDialog(): void {
    if (this.isSubmitting) {
      return;
    }
    this.isDialogVisible = false;
    this.selectedUploadFormat.set(null);
    this.fileValidationError.set(null);
    this.uploadProgressStep.set('');
  }

  /**
   * Marks upload child associations as user-edited so subsequent `code` changes
   * do not overwrite explicit selections.
   */
  onUploadChildDocumentsChange(): void {
    this.hasManuallyEditedUploadRelations = true;
  }

  /**
   * Resolves selected child document IDs to concise chip labels for `<p-select [multiple]="true">`.
   */
  getSelectedChildLabels(
    selectedIds: readonly number[] | null | undefined,
    options: readonly RelatedDocumentOption[],
  ): string[] {
    if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
      return [];
    }
    const labelById = new Map<number, string>();
    for (const option of options) {
      labelById.set(option.id, option.chipLabel);
    }
    return selectedIds
      .map((id) => labelById.get(id) ?? String(id))
      .filter((label) => label.length > 0);
  }

  /**
   * Validates and captures the selected PDF or `.docx` file from PrimeNG FileUpload,
   * clearing invalid selections and surfacing inline Spanish validation feedback.
   *
   * @param event - The selection event emitted by p-fileupload.
   */
  onFileSelect(event: FileSelectionEvent | File | null | undefined): void {
    const file =
      event instanceof File ? event : (event?.files?.[0] ?? event?.currentFiles?.[0] ?? null);

    if (!file) {
      return;
    }

    const format = detectDocumentSourceFormat(file);
    const fileControl = this.documentForm.get('file');

    if (format === null) {
      this.fileUpload?.clear();
      this.selectedUploadFormat.set(null);
      this.fileValidationError.set(
        'Formato no permitido. Seleccioná un archivo PDF (.pdf) o Word (.docx).',
      );
      this.documentForm.patchValue({ file: null });
      fileControl?.markAsTouched();
      fileControl?.updateValueAndValidity();
      return;
    }

    if (file.size <= 0) {
      this.fileUpload?.clear();
      this.selectedUploadFormat.set(null);
      this.fileValidationError.set('El archivo seleccionado está vacío.');
      this.documentForm.patchValue({ file: null });
      fileControl?.markAsTouched();
      fileControl?.updateValueAndValidity();
      return;
    }

    if (file.size > DocumentListComponent.MAX_FILE_SIZE_BYTES) {
      this.fileUpload?.clear();
      this.selectedUploadFormat.set(null);
      this.fileValidationError.set('El archivo supera el límite máximo permitido de 10 MB.');
      this.documentForm.patchValue({ file: null });
      fileControl?.markAsTouched();
      fileControl?.updateValueAndValidity();
      return;
    }

    this.fileValidationError.set(null);
    this.selectedUploadFormat.set(format);
    this.documentForm.patchValue({ file });
    fileControl?.markAsDirty();
    fileControl?.updateValueAndValidity();
  }

  /**
   * Handles document form submission: uploads a `.pdf` to Storage or imports a `.docx`
   * draft into Google Docs via `DocumentService.createDocument()`, then synchronizes
   * selected child document relations.
   *
   * On success, shows a toast notification (plus any non-fatal permission warnings),
   * closes the modal, resets the form, and refreshes the documents table.
   * On failure, keeps the modal open with preserved inputs and displays a localized error toast.
   */
  async saveDocument(): Promise<void> {
    if (this.documentForm.invalid || this.isSubmitting) {
      this.documentForm.markAllAsTouched();
      return;
    }

    const { file, title, code, process_area, childDocumentIds } = this.documentForm.value;
    const selectedChildIds = this.normalizeChildIds(childDocumentIds);
    const hadMatchedPreviousVersion = this.matchedPreviousVersionId !== null;
    const uploadFormat = file ? detectDocumentSourceFormat(file) : null;
    let importWarnings: string[] = [];

    this.isSubmitting = true;
    this.uploadProgressStep.set(
      uploadFormat === 'DOCX'
        ? 'Convirtiendo borrador .docx a Google Docs...'
        : 'Subiendo documento PDF...',
    );

    try {
      const newDocumentId = await this.documentService.createDocument(
        file!,
        {
          title: title!,
          code: code ?? '',
          process_area: process_area ?? '',
        },
        {
          onProgressStep: (stepMessage) => {
            this.uploadProgressStep.set(stepMessage);
            this.cdr.markForCheck();
          },
          onImportWarnings: (warnings) => {
            importWarnings = warnings;
          },
        },
      );

      if (newDocumentId !== null && (selectedChildIds.length > 0 || hadMatchedPreviousVersion)) {
        await this.documentService.syncDocumentRelations(newDocumentId, selectedChildIds);
      }

      this.messageService.add({
        severity: 'success',
        summary: 'Documento guardado',
        detail:
          uploadFormat === 'DOCX'
            ? 'Borrador .docx importado a Google Docs correctamente.'
            : 'El documento se subió correctamente.',
        life: 4000,
      });

      if (importWarnings.length > 0) {
        this.messageService.add({
          severity: 'warn',
          summary: 'Advertencia de permisos en Google Docs',
          detail: importWarnings.join(' '),
          life: 7000,
        });
      }

      this.isDialogVisible = false;
      this.matchedPreviousVersionId = null;
      this.hasManuallyEditedUploadRelations = false;
      this.uploadPreselectedChildIds.set([]);
      this.selectedUploadFormat.set(null);
      this.fileValidationError.set(null);
      this.uploadProgressStep.set('');
      this.documentForm.reset({
        title: '',
        code: '',
        process_area: '',
        childDocumentIds: [],
        file: null,
      });
      this.fileUpload?.clear();
      await this.documentService.loadDocuments();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al guardar el documento.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al guardar',
        detail: this.formatErrorMessage(message),
        life: 6000,
      });
    } finally {
      this.isSubmitting = false;
      this.uploadProgressStep.set('');
      this.cdr.markForCheck();
    }
  }

  // Edit document methods

  /**
   * Opens the edit document modal dialog pre-populated with the selected document's data.
   *
   * @param doc - The document to edit.
   */
  openEditDocumentModal(doc: Document): void {
    if (doc.status === 'DISCONTINUED') {
      return;
    }
    this.editingDocument = doc;
    this.editingDocumentSignal.set(doc);
    this.editingDocumentProcess.set(doc.process_area ?? null);
    const linkedChildIds = this.normalizeChildIds((doc.child_documents ?? []).map((c) => c.id));
    this.editDocumentForm.reset({
      title: '',
      code: '',
      process_area: '',
      childDocumentIds: [],
    });
    this.editDocumentForm.patchValue({
      title: doc.title,
      code: doc.code ?? '',
      process_area: doc.process_area ?? '',
      childDocumentIds: linkedChildIds,
    });
    this.isEditModalVisible = true;
  }

  /**
   * Closes the edit document modal dialog and resets state.
   */
  closeEditDocumentModal(): void {
    this.isEditModalVisible = false;
    this.editingDocument = null;
    this.editingDocumentSignal.set(null);
    this.editingDocumentProcess.set(null);
    this.editDocumentForm.reset({
      title: '',
      code: '',
      process_area: '',
      childDocumentIds: [],
    });
  }

  /**
   * Submits updated document metadata and synchronizes associated child document relations.
   */
  async saveEditDocument(): Promise<void> {
    if (this.editDocumentForm.invalid || this.isSubmittingEdit) {
      this.editDocumentForm.markAllAsTouched();
      return;
    }

    if (!this.editingDocument) {
      return;
    }

    const { title, code, process_area, childDocumentIds } = this.editDocumentForm.value;
    const editingDocId = this.toPositiveInt(this.editingDocument.id);
    const selectedChildIds = this.normalizeChildIds(childDocumentIds);
    this.isSubmittingEdit = true;

    try {
      await this.documentService.updateDocument(this.editingDocument.id, {
        title: title!,
        code: code ?? '',
        process_area: process_area ?? '',
      });

      if (editingDocId !== null) {
        await this.documentService.syncDocumentRelations(editingDocId, selectedChildIds);
      }

      this.messageService.add({
        severity: 'success',
        summary: 'Documento actualizado',
        detail: 'El documento se actualizó correctamente.',
        life: 4000,
      });

      this.isEditModalVisible = false;
      this.editingDocument = null;
      this.editingDocumentSignal.set(null);
      this.editingDocumentProcess.set(null);
      this.editDocumentForm.reset({
        title: '',
        code: '',
        process_area: '',
        childDocumentIds: [],
      });
      await this.documentService.loadDocuments();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al actualizar el documento.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al actualizar',
        detail: this.formatErrorMessage(message),
        life: 6000,
      });
    } finally {
      this.isSubmittingEdit = false;
    }
  }

  // Status modal methods

  /**
   * Opens the change status dialog modal for a selected document,
   * filtering available states strictly by current document status and active user roles.
   *
   * @param doc - The document whose status is to be modified.
   */
  openStatusModal(doc: Document): void {
    // Ensure PDF viewer modal is not concurrently visible
    this.isPdfViewerVisible = false;
    this.documentToChange = doc;
    this.availableStates = this.getAvailableTransitions(doc);
    this.selectedNewStatus = this.availableStates.length > 0 ? this.availableStates[0].value : null;
    this.isStatusModalVisible = true;
    this.cdr.markForCheck();
  }

  /**
   * Returns `true` when the active status dialog targets approving a `REVIEWED` Google Docs draft.
   */
  get isGoogleDocApprovalSelected(): boolean {
    const doc = this.documentToChange;
    return (
      doc !== null &&
      doc.status === 'REVIEWED' &&
      this.selectedNewStatus === 'APPROVED' &&
      doc.source_format === 'DOCX' &&
      Boolean(doc.google_doc_id?.trim())
    );
  }

  /**
   * Closes the change status dialog modal and resets transient state unless an
   * approval/status update is currently in progress.
   */
  closeStatusModal(force = false): void {
    if (!force && (this.isUpdatingStatus || this.isApprovingGoogleDoc())) {
      return;
    }
    this.isStatusModalVisible = false;
    this.documentToChange = null;
    this.selectedNewStatus = null;
    this.availableStates = [];
    this.isApprovingGoogleDoc.set(false);
    this.approvalProgressMessage.set('');
  }

  /**
   * Saves the newly selected status via DocumentService.
   * Discontinuation ('DISCONTINUED') requires explicit irreversible confirmation first.
   * Approving a Google Docs (`DOCX`) draft invokes the `approve-google-doc` Edge Function.
   */
  async saveStatus(): Promise<void> {
    if (
      !this.documentToChange ||
      !this.selectedNewStatus ||
      this.isUpdatingStatus ||
      this.isApprovingGoogleDoc()
    ) {
      return;
    }

    const targetDocumentId = this.documentToChange.id;
    const targetStatus = this.selectedNewStatus;

    if (this.isGoogleDocApprovalSelected) {
      await this.executeGoogleDocApproval(targetDocumentId);
      return;
    }

    if (targetStatus === 'DISCONTINUED') {
      if (!this.canDiscontinue(this.documentToChange)) {
        return;
      }

      this.confirmationService.confirm({
        header: 'Confirmar Baja de Documento',
        message:
          '¿Está seguro de dar de baja este documento? Esta acción es irreversible y el documento dejará de estar vigente.',
        icon: 'pi pi-exclamation-triangle',
        acceptLabel: 'Sí, dar de baja',
        rejectLabel: 'Cancelar',
        rejectButtonProps: {
          severity: 'secondary',
          text: true,
        },
        acceptButtonProps: {
          severity: 'danger',
        },
        rejectButtonStyleClass: 'btn-confirm-cancel',
        acceptButtonStyleClass: 'btn-confirm-accept',
        accept: async () => {
          await this.executeStatusUpdate(targetDocumentId, targetStatus);
        },
      });
      return;
    }

    await this.executeStatusUpdate(targetDocumentId, targetStatus);
  }

  /**
   * Executes the status update in Supabase, shows feedback toast, closes the modal,
   * reloads the repository, and kicks off Drive sync polling when approving.
   */
  private async executeStatusUpdate(
    targetDocumentId: number | string,
    targetStatus: DocumentStatus,
  ): Promise<void> {
    this.isUpdatingStatus = true;
    try {
      await this.documentService.updateDocumentStatus(targetDocumentId, targetStatus);

      this.messageService.add(
        targetStatus === 'DISCONTINUED'
          ? {
              severity: 'success',
              summary: 'Documento dado de baja',
              detail: 'El documento fue dado de baja correctamente.',
              life: 4000,
            }
          : {
              severity: 'success',
              summary: 'Éxito',
              detail: 'Estado actualizado',
              life: 4000,
            },
      );

      this.closeStatusModal(true);
      await this.documentService.loadDocuments();

      if (targetStatus === 'APPROVED') {
        const refreshedDoc = this.documentService
          .documents()
          .find((doc) => String(doc.id) === String(targetDocumentId));

        if (refreshedDoc?.drive_sync_status === 'SYNCED') {
          this.messageService.add({
            severity: 'success',
            summary: 'Respaldo completado',
            detail: 'El documento se respaldó correctamente en Google Drive.',
            life: 5000,
          });
        } else if (refreshedDoc?.drive_sync_status === 'ERROR') {
          this.messageService.add({
            severity: 'error',
            summary: 'Error de respaldo',
            detail: this.getDriveErrorToastDetail(refreshedDoc.drive_sync_error),
            life: 6000,
          });
        } else {
          this.messageService.add({
            severity: 'info',
            summary: 'Respaldo',
            detail: 'Iniciando respaldo en Google Drive...',
            life: 4000,
          });
          this.startDriveSyncPolling(targetDocumentId);
        }
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al actualizar el estado del documento.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail: this.formatErrorMessage(message),
        life: 6000,
      });
    } finally {
      this.isUpdatingStatus = false;
    }
  }

  /**
   * Executes Google Docs approval via `approve-google-doc`, displaying live progress,
   * refreshing repository state on completion, and keeping the dialog open on error.
   */
  private async executeGoogleDocApproval(targetDocumentId: number | string): Promise<void> {
    this.isUpdatingStatus = true;
    this.isApprovingGoogleDoc.set(true);
    this.approvalProgressMessage.set(
      'Generando PDF oficial, bloqueando Google Doc y respaldando en Drive...',
    );
    this.cdr.markForCheck();

    try {
      const result = await this.documentService.approveGoogleDoc(targetDocumentId);

      this.messageService.add({
        severity: 'success',
        summary: 'Documento aprobado',
        detail:
          'Documento aprobado, convertido a PDF oficial y respaldado en Drive correctamente.',
        life: 5000,
      });

      if (result.warnings.length > 0) {
        this.messageService.add({
          severity: 'warn',
          summary: 'Advertencia al bloquear Google Docs',
          detail: result.warnings.join(' '),
          life: 7000,
        });
      }

      this.closeStatusModal(true);
      await this.documentService.loadDocuments();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'No se pudo aprobar el borrador de Google Docs. El documento permanece en estado Revisado.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al aprobar',
        detail: this.formatErrorMessage(message),
        life: 7000,
      });

      void this.documentService.loadDocuments().catch(() => undefined);
    } finally {
      this.isUpdatingStatus = false;
      this.isApprovingGoogleDoc.set(false);
      this.approvalProgressMessage.set('');
      this.cdr.markForCheck();
    }
  }

  // Role-based action helpers

  private resolveRoles(role?: string | readonly string[]): string[] {
    if (Array.isArray(role)) {
      return role.map((item) => item.trim().toUpperCase()).filter((item) => item.length > 0);
    }
    if (typeof role === 'string') {
      const normalized = role.trim().toUpperCase();
      if (normalized) {
        return [normalized];
      }
    }
    return this.currentUserRoles;
  }

  private hasAnyActiveRole(
    allowedRoles: readonly string[],
    role?: string | readonly string[],
  ): boolean {
    const roles = this.resolveRoles(role);
    return allowedRoles.some((allowed) => roles.includes(allowed));
  }

  /**
   * Returns `true` when roles are loaded and the user holds `READER` without any
   * elevated management/workflow role (`ADMIN`, `EDITOR`, `REVIEWER`, `APPROVER`).
   */
  isReaderOnly(role?: string | readonly string[]): boolean {
    const roles = this.resolveRoles(role);
    return (
      roles.length > 0 &&
      roles.includes('READER') &&
      !this.hasAnyActiveRole(['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'], roles)
    );
  }

  /**
   * Indicates whether the currently authenticated user holds the 'ADMIN' role.
   */
  get isAdmin(): boolean {
    return this.hasAnyActiveRole(['ADMIN']);
  }

  /**
   * Determines whether management actions should be visible for the given role(s).
   * Returns true if at least one active role is ADMIN, EDITOR, REVIEWER, or APPROVER.
   */
  canViewActions(role?: string | readonly string[]): boolean {
    return this.hasAnyActiveRole(['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'], role);
  }

  /** Controls visibility of the per-document ISO 9001 traceability drawer. */
  isHistoryDrawerVisible = false;

  /** Document currently displayed inside the traceability drawer. */
  selectedHistoryDocument: Document | null = null;

  /**
   * Determines whether the active role(s) can view document traceability history.
   * Matches RLS `audit_logs_select_policy` ('ADMIN' and 'APPROVER').
   */
  canViewAuditHistory(role?: string | readonly string[]): boolean {
    return this.hasAnyActiveRole(['ADMIN', 'APPROVER'], role);
  }

  /** Opens the traceability history drawer for the selected document. */
  openHistoryDrawer(doc: Document): void {
    this.selectedHistoryDocument = doc;
    this.isHistoryDrawerVisible = true;
    this.cdr.markForCheck();
  }

  /** Syncs drawer visibility state and clears the active document when closed. */
  onHistoryDrawerVisibleChange(visible: boolean): void {
    this.isHistoryDrawerVisible = visible;
    if (!visible) {
      this.selectedHistoryDocument = null;
    }
    this.cdr.markForCheck();
  }

  /**
   * Determines whether the given document can be edited by an active ADMIN.
   * Discontinued documents are terminal and cannot be modified.
   */
  canEdit(doc: Document, role?: string | readonly string[]): boolean {
    if (doc.status === 'DISCONTINUED') {
      return false;
    }
    return this.hasAnyActiveRole(['ADMIN'], role);
  }

  /**
   * Determines whether the given document can be deleted.
   * Business rule: only 'DRAFT' and 'REVIEWED' documents can be deleted,
   * and at least one role other than 'READER' must be present.
   */
  canDelete(doc: Document, role?: string | readonly string[]): boolean {
    if (doc.status !== 'DRAFT' && doc.status !== 'REVIEWED') {
      return false;
    }
    return this.hasAnyActiveRole(['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'], role);
  }

  /**
   * Resolves the allowed target status options for a document based on its current status
   * and the union of active user roles, matching Supabase RLS and DB transition rules:
   *  - 'ADMIN': All allowed transitions for 'DRAFT', 'REVIEWED', and 'APPROVED'.
   *  - 'EDITOR': Cannot change document lifecycle status (DRAFT metadata edits only).
   *  - 'REVIEWER': Can transition 'DRAFT' -> 'REVIEWED' and 'REVIEWED' -> 'DRAFT'.
   *  - 'APPROVER': Can transition 'REVIEWED' -> 'APPROVED' / 'DRAFT', and 'APPROVED' -> 'OBSOLETE' / 'DISCONTINUED'.
   *  - 'READER': Cannot transition any document.
   *  - 'OBSOLETE' and 'DISCONTINUED' are terminal states with no transitions.
   */
  getAvailableTransitions(
    doc: Document,
    role?: string | readonly string[],
  ): { label: string; value: DocumentStatus }[] {
    const roles = this.resolveRoles(role);
    if (roles.length === 0 || doc.status === 'OBSOLETE' || doc.status === 'DISCONTINUED') {
      return [];
    }

    const baseTransitions = this.allowedTransitions[doc.status] ?? [];
    if (roles.includes('ADMIN')) {
      return [...baseTransitions];
    }

    const allowedTargets = new Set<DocumentStatus>();
    if (doc.status === 'DRAFT' && roles.includes('REVIEWER')) {
      allowedTargets.add('REVIEWED');
    } else if (doc.status === 'REVIEWED') {
      if (roles.includes('REVIEWER')) {
        allowedTargets.add('DRAFT');
      }
      if (roles.includes('APPROVER')) {
        allowedTargets.add('APPROVED');
        allowedTargets.add('DRAFT');
      }
    } else if (doc.status === 'APPROVED' && roles.includes('APPROVER')) {
      allowedTargets.add('OBSOLETE');
      allowedTargets.add('DISCONTINUED');
    }

    return baseTransitions.filter((option) => allowedTargets.has(option.value));
  }

  /**
   * Determines whether the user has permissions to transition a document's status,
   * evaluating the union of all assigned roles against Supabase RLS.
   */
  canChangeStatus(doc: Document, role?: string | readonly string[]): boolean {
    return this.getAvailableTransitions(doc, role).length > 0;
  }

  /**
   * Determines whether the active user can manually discontinue an 'APPROVED' document.
   * Restricted exclusively to active ADMIN and APPROVER roles.
   */
  canDiscontinue(doc: Document, role?: string | readonly string[]): boolean {
    return doc.status === 'APPROVED' && this.hasAnyActiveRole(['ADMIN', 'APPROVER'], role);
  }

  /**
   * Determines whether the active user can open and edit an editable Google Docs draft.
   * Requires `source_format === 'DOCX'`, a non-empty `google_doc_url`, status `'DRAFT'` or
   * `'REVIEWED'`, and at least one management/workflow role (strictly excluding `READER`-only users).
   */
  canEditGoogleDoc(doc: Document, role?: string | readonly string[]): boolean {
    if (doc.source_format !== 'DOCX') {
      return false;
    }
    if (!doc.google_doc_url?.trim()) {
      return false;
    }
    if (doc.status !== 'DRAFT' && doc.status !== 'REVIEWED') {
      return false;
    }
    if (this.isReaderOnly(role)) {
      return false;
    }
    return this.hasAnyActiveRole(['ADMIN', 'EDITOR', 'REVIEWER', 'APPROVER'], role);
  }

  /**
   * Opens an editable `.docx` Google Docs draft in a new secure tab (`noopener,noreferrer`)
   * after re-validating role, workflow state, and Google Docs URL origin.
   *
   * @param doc - The controlled document row selected in the repository table.
   */
  openGoogleDoc(doc: Document): void {
    if (!this.canEditGoogleDoc(doc)) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Acceso no disponible',
        detail: 'No tienes permisos para editar este borrador en Google Docs.',
        life: 5000,
      });
      return;
    }

    const url = doc.google_doc_url?.trim() ?? '';
    if (!url.startsWith('https://docs.google.com/')) {
      this.messageService.add({
        severity: 'warn',
        summary: 'Enlace no disponible',
        detail: 'El enlace de Google Docs no es válido o no está disponible.',
        life: 5000,
      });
      return;
    }

    try {
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      this.messageService.add({
        severity: 'error',
        summary: 'Error al abrir Google Docs',
        detail: 'No se pudo abrir el borrador en Google Docs. Verificá las ventanas emergentes.',
        life: 5000,
      });
    }
  }

  /**
   * Returns the contextual tooltip for the repository PDF download action button.
   */
  getDownloadTooltip(doc: Document): string {
    return doc.source_format === 'DOCX' && !doc.file_url
      ? 'Descarga PDF disponible al aprobar el documento'
      : 'Descargar documento';
  }

  /**
   * Returns the visual format badge (`'DOCS'` or `'PDF'`) for a repository row.
   * Active `.docx` drafts without a frozen official PDF render `'DOCS'`; once approved
   * with a populated `file_url` (or for native PDF documents), `'PDF'` is rendered
   * while preserving `source_format = 'DOCX'` in the database for ISO 9001 provenance.
   */
  getDisplayFormat(doc: Document): 'DOCS' | 'PDF' {
    return doc.source_format === 'DOCX' && !doc.file_url?.trim() ? 'DOCS' : 'PDF';
  }

  // Google Drive backup status & retry helpers

  /**
   * Determines whether the active role(s) can trigger a manual Google Drive sync retry
   * on approved documents (matching Supabase RLS `documents_update_policy`).
   */
  canRetryDriveSync(role?: string | readonly string[]): boolean {
    return this.hasAnyActiveRole(['ADMIN', 'APPROVER'], role);
  }

  /**
   * Formats an ISO timestamp into `dd/MM/yyyy HH:mm` for Google Drive backup tooltips.
   *
   * @param isoDate - The ISO timestamp from `drive_synced_at`.
   * @returns Formatted date/time string or empty string if missing/invalid.
   */
  formatDriveSyncedDate(isoDate: string | null | undefined): string {
    if (!isoDate) {
      return '';
    }
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) {
      return '';
    }
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    const hours = String(parsed.getHours()).padStart(2, '0');
    const minutes = String(parsed.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  }

  /**
   * Builds the tooltip shown when a document is synced to Google Drive.
   *
   * @param doc - The synced document record.
   * @returns Localized Spanish tooltip including sync timestamp if available.
   */
  getDriveSyncedTooltip(doc: Document): string {
    const formatted = this.formatDriveSyncedDate(doc.drive_synced_at);
    return formatted ? `Respaldado el ${formatted}` : 'Respaldado en Google Drive';
  }

  /**
   * Builds the tooltip shown when Google Drive synchronization failed.
   * Falls back to a concise Spanish message if `drive_sync_error` is missing
   * or still holds a legacy raw English/URL technical error.
   *
   * @param doc - The document record in error state.
   * @returns Localized Spanish error tooltip.
   */
  getDriveErrorTooltip(doc: Document): string {
    const fallbackMessage = 'Error al sincronizar con Google Drive. Hacé clic en reintentar.';
    const rawError = doc.drive_sync_error?.trim();
    if (!rawError || this.isLegacyTechnicalDriveError(rawError)) {
      return fallbackMessage;
    }
    return rawError;
  }

  /**
   * Detects legacy raw English technical errors or URLs stored before Spanish mapping.
   */
  private isLegacyTechnicalDriveError(message: string): boolean {
    if (message.length > 160 || /https?:\/\/|\berror:/i.test(message)) {
      return true;
    }
    return /\b(failed|quota|exceeded|storage|service account|oauth|token|invalid|missing|unexpected|unable|timeout|network|forbidden|unauthorized|not found|http\s*\d{3}|google drive upload|supabase|status code|exception|stack|permission denied)\b/i.test(
      message,
    );
  }

  /**
   * Builds the external Google Drive viewer URL for a backed-up document.
   *
   * @param fileId - The Google Drive file ID.
   * @returns Direct Google Drive file URL.
   */
  getDriveFileUrl(fileId: string): string {
    return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
  }

  /**
   * Triggers a manual Google Drive backup or retry for the specified document,
   * displays context-specific PrimeNG Toast feedback, and starts status polling.
   *
   * @param doc - The approved document to sync.
   */
  async onRetryDriveSync(doc: Document): Promise<void> {
    if (!this.canRetryDriveSync() || doc.drive_sync_status === 'PENDING') {
      return;
    }

    const isRetry = doc.drive_sync_status === 'ERROR';

    try {
      await this.documentService.retryDriveSync(doc.id);
      this.messageService.add({
        severity: 'info',
        summary: 'Respaldo',
        detail: isRetry
          ? 'Reintentando respaldo en Google Drive...'
          : 'Iniciando respaldo en Google Drive...',
        life: 4000,
      });
      this.startDriveSyncPolling(doc.id);
    } catch {
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail: isRetry
          ? 'No se pudo iniciar el reintento de respaldo.'
          : 'No se pudo iniciar el respaldo en Google Drive.',
        life: 6000,
      });
    } finally {
      this.cdr.markForCheck();
    }
  }

  /**
   * Starts bounded polling for any approved document already in `'PENDING'` sync state
   * when the repository initially loads.
   */
  private resumePendingDriveSyncPolling(): void {
    for (const doc of this.documentService.documents()) {
      if (doc.status === 'APPROVED' && doc.drive_sync_status === 'PENDING') {
        this.startDriveSyncPolling(doc.id);
      }
    }
  }

  /**
   * Polls `public.documents` every 2 seconds (up to 15 attempts / 30 seconds) for a document
   * in `'PENDING'` Drive sync state, updating the row and displaying a completion Toast
   * as soon as the state transitions out of `'PENDING'`.
   *
   * Deduplicates active pollers per `documentId` and exits safely on component destroy.
   *
   * @param documentId - The ID of the document to monitor.
   */
  startDriveSyncPolling(documentId: number | string): void {
    const key = String(documentId);
    if (this.isDestroyed || this.activeDriveSyncPollers.has(key)) {
      return;
    }

    let attempts = 0;

    const scheduleNext = (): void => {
      if (this.isDestroyed || !this.activeDriveSyncPollers.has(key)) {
        return;
      }
      const timerId = setTimeout(() => {
        void runCheck();
      }, DocumentListComponent.DRIVE_SYNC_POLL_INTERVAL_MS);
      this.activeDriveSyncPollers.set(key, timerId);
    };

    const runCheck = async (): Promise<void> => {
      if (this.isDestroyed || !this.activeDriveSyncPollers.has(key)) {
        return;
      }

      this.activeDriveSyncPollers.set(key, null);
      attempts += 1;

      let snapshot: DriveSyncSnapshot | null = null;
      try {
        snapshot = await this.documentService.getDriveSyncStatus(documentId);
      } catch (err) {
        console.error('Unexpected error polling Google Drive sync status:', err);
      }

      if (this.isDestroyed || !this.activeDriveSyncPollers.has(key)) {
        return;
      }

      if (snapshot && snapshot.drive_sync_status !== 'PENDING') {
        this.stopDriveSyncPolling(documentId);
        this.documentService.updateLocalDriveSyncState(documentId, snapshot);

        if (snapshot.drive_sync_status === 'SYNCED') {
          this.messageService.add({
            severity: 'success',
            summary: 'Respaldo completado',
            detail: 'El documento se respaldó correctamente en Google Drive.',
            life: 5000,
          });
        } else if (snapshot.drive_sync_status === 'ERROR') {
          this.messageService.add({
            severity: 'error',
            summary: 'Error de respaldo',
            detail: this.getDriveErrorToastDetail(snapshot.drive_sync_error),
            life: 6000,
          });
        }

        this.cdr.markForCheck();
        return;
      }

      if (attempts >= DocumentListComponent.DRIVE_SYNC_POLL_MAX_ATTEMPTS) {
        this.stopDriveSyncPolling(documentId);
        return;
      }

      scheduleNext();
    };

    this.activeDriveSyncPollers.set(key, null);
    scheduleNext();
  }

  /**
   * Stops an active Google Drive polling loop for the given document ID, if present.
   *
   * @param documentId - The ID of the document whose poller should be cleared.
   */
  stopDriveSyncPolling(documentId: number | string): void {
    const key = String(documentId);
    const timerId = this.activeDriveSyncPollers.get(key);
    if (timerId !== null && timerId !== undefined) {
      clearTimeout(timerId);
    }
    this.activeDriveSyncPollers.delete(key);
  }

  /**
   * Clears all active Google Drive sync polling timers on component destruction.
   */
  private clearAllDriveSyncPollers(): void {
    for (const timerId of this.activeDriveSyncPollers.values()) {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    }
    this.activeDriveSyncPollers.clear();
  }

  /**
   * Builds a clean Spanish error Toast detail from `drive_sync_error`, falling back
   * if missing or if it contains legacy raw technical text/URLs.
   */
  private getDriveErrorToastDetail(driveSyncError: string | null | undefined): string {
    const trimmed = driveSyncError?.trim();
    if (!trimmed || this.isLegacyTechnicalDriveError(trimmed)) {
      return 'No se pudo completar el respaldo en Google Drive.';
    }
    return trimmed;
  }

  /**
   * Displays a confirmation dialog before deleting a document.
   * If accepted, calls `DocumentService.deleteDocument()`, shows a success toast,
   * and refreshes the document repository list.
   *
   * @param doc - The document to be deleted.
   */
  confirmDelete(doc: Document): void {
    this.confirmationService.confirm({
      header: 'Confirmar Eliminación',
      message: '¿Estás seguro de que deseas eliminar este documento?',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, eliminar',
      rejectLabel: 'Cancelar',
      rejectButtonProps: {
        severity: 'secondary',
        text: true,
      },
      acceptButtonProps: {
        severity: 'primary',
      },
      rejectButtonStyleClass: 'btn-confirm-cancel',
      acceptButtonStyleClass: 'btn-confirm-accept',
      accept: async () => {
        try {
          await this.documentService.deleteDocument(doc.id);
          this.messageService.add({
            severity: 'success',
            summary: 'Éxito',
            detail: 'Documento eliminado correctamente',
            life: 4000,
          });
          await this.documentService.loadDocuments();
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'No se pudo eliminar el documento. Intenta nuevamente.';
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            detail: this.formatErrorMessage(message),
            life: 6000,
          });
        }
      },
    });
  }

  /**
   * Pre-populates upload child relations from the latest prior version when `code` matches an existing document.
   */
  private syncUploadInheritedRelationsForCode(rawCode: string | null): void {
    const cleanCode = (rawCode ?? '').trim();
    if (!cleanCode) {
      this.matchedPreviousVersionId = null;
      if (!this.hasManuallyEditedUploadRelations) {
        this.uploadPreselectedChildIds.set([]);
        this.documentForm.controls.childDocumentIds.setValue([], { emitEvent: false });
      }
      return;
    }

    const matchingDocs = this.documentService
      .documents()
      .filter((doc) => (doc.code ?? '').trim() === cleanCode);

    if (matchingDocs.length === 0) {
      this.matchedPreviousVersionId = null;
      if (!this.hasManuallyEditedUploadRelations) {
        this.uploadPreselectedChildIds.set([]);
        this.documentForm.controls.childDocumentIds.setValue([], { emitEvent: false });
      }
      return;
    }

    const [latestDoc] = [...matchingDocs].sort((a, b) => {
      const versionDiff = Number(b.version) - Number(a.version);
      if (versionDiff !== 0) {
        return versionDiff;
      }
      return (this.toPositiveInt(b.id) ?? 0) - (this.toPositiveInt(a.id) ?? 0);
    });

    this.matchedPreviousVersionId = this.toPositiveInt(latestDoc.id);
    if (!this.hasManuallyEditedUploadRelations) {
      const inheritedIds = this.normalizeChildIds(
        (latestDoc.child_documents ?? []).map((child) => child.id),
      );
      this.uploadPreselectedChildIds.set(inheritedIds);
      this.documentForm.controls.childDocumentIds.setValue(inheritedIds, { emitEvent: false });
    }
  }

  /**
   * Filters and sorts selectable child document options, excluding obsolete/discontinued rows
   * (unless already linked), the document itself, and any candidates that would create a cycle.
   */
  private buildChildDocumentOptions(
    currentDocumentId: number | null,
    preservedIds: number[],
  ): RelatedDocumentOption[] {
    const allDocuments = this.documentService.documents();
    const preservedSet = new Set(preservedIds);

    return allDocuments
      .reduce<RelatedDocumentOption[]>((acc, doc) => {
        const candidateId = this.toPositiveInt(doc.id);
        if (candidateId === null) {
          return acc;
        }
        if (currentDocumentId !== null && candidateId === currentDocumentId) {
          return acc;
        }
        if (
          (doc.status === 'OBSOLETE' || doc.status === 'DISCONTINUED') &&
          !preservedSet.has(candidateId)
        ) {
          return acc;
        }
        if (
          currentDocumentId !== null &&
          this.documentService.wouldCreateCycle(currentDocumentId, candidateId, allDocuments)
        ) {
          return acc;
        }

        const code = (doc.code ?? '').trim();
        const numericVersion = Number(doc.version);
        acc.push({
          id: candidateId,
          code,
          title: doc.title,
          version: Number.isFinite(numericVersion) ? numericVersion : 0,
          status: doc.status,
          versionLabel: this.formatVersion(doc.version),
          statusLabel: this.getStatusLabel(doc.status),
          chipLabel: code || doc.title,
        });
        return acc;
      }, [])
      .sort((a, b) => {
        const codeDiff = a.code.localeCompare(b.code, 'es', {
          numeric: true,
          sensitivity: 'base',
        });
        if (codeDiff !== 0) {
          return codeDiff;
        }
        if (b.version !== a.version) {
          return b.version - a.version;
        }
        return a.id - b.id;
      });
  }

  /**
   * Converts an unknown ID value into a positive integer, or returns `null`.
   */
  private toPositiveInt(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  /**
   * Deduplicates and filters a form array of IDs to valid positive integers.
   */
  private normalizeChildIds(ids: unknown): number[] {
    if (!Array.isArray(ids)) {
      return [];
    }
    const seen = new Set<number>();
    const result: number[] = [];
    for (const rawId of ids) {
      const id = this.toPositiveInt(rawId);
      if (id !== null && !seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    return result;
  }

  /**
   * Formats error messages ensuring any technical English string is shown in Spanish.
   */
  private formatErrorMessage(message: string): string {
    const lower = message.toLowerCase();
    if (
      lower.includes('row-level security') ||
      lower.includes('violates row-level security policy')
    ) {
      return 'No tienes permisos suficientes para realizar esta acción (política de seguridad).';
    }
    if (lower.includes('permission denied')) {
      return 'No tienes permisos para eliminar este documento.';
    }
    if (
      lower.includes('only draft or reviewed') ||
      lower.includes('control violation') ||
      lower.includes('cannot be deleted')
    ) {
      return 'Solo se pueden eliminar documentos en estado Borrador o Revisado.';
    }
    if (
      lower.includes('audit_logs') ||
      lower.includes('immutable') ||
      lower.includes('audit violation')
    ) {
      return 'No se puede eliminar este documento porque tiene registros de auditoría o referencias protegidas.';
    }
    if (lower.includes('failed to fetch') || lower.includes('network')) {
      return 'Error de conexión con el servidor. Verifica tu conexión a internet.';
    }
    return message;
  }
}
