import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { TableModule } from 'primeng/table';
import { InputTextModule } from 'primeng/inputtext';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { Select } from 'primeng/select';
import { ButtonDirective } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { ToastModule } from 'primeng/toast';
import { Tooltip } from 'primeng/tooltip';
import { NgxExtendedPdfViewerModule } from 'ngx-extended-pdf-viewer';
import { AuthService } from '../../../core/services/auth.service';
import { ExternalDocumentService } from '../../../core/services/external-document.service';
import { ProcessService } from '../../../core/services/process.service';
import type {
  ExternalDocument,
  ExternalDocumentStatus,
} from '../../../core/models/external-document.model';

export interface ExternalProviderOption {
  label: string;
  value: string | null;
}

export interface ExternalProcessFilterOption {
  name: string;
  code: string | null;
}

export interface ExternalStatusOption {
  label: string;
  value: ExternalDocumentStatus | null;
}

/**
 * ExternalDocumentListComponent renders the read/consultation repository for
 * controlled external documents (`/documents/external`), including multi-criteria
 * filtering, PDF preview without read-acknowledgement, and direct PDF download.
 */
@Component({
  selector: 'app-external-document-list',
  standalone: true,
  imports: [
    RouterLink,
    FormsModule,
    TableModule,
    InputTextModule,
    IconFieldModule,
    InputIconModule,
    Select,
    ButtonDirective,
    DialogModule,
    ToastModule,
    Tooltip,
    NgxExtendedPdfViewerModule,
  ],
  providers: [MessageService],
  templateUrl: './external-document-list.component.html',
  styleUrl: './external-document-list.component.css',
})
export class ExternalDocumentListComponent implements OnInit {
  readonly externalDocumentService = inject(ExternalDocumentService);
  readonly processService = inject(ProcessService);
  private readonly authService = inject(AuthService);
  private readonly messageService = inject(MessageService);

  private readonly _overrideUserRoles = signal<string[] | null>(null);
  private readonly _loadedUserRoles = signal<string[]>([]);

  /** Allows unit tests or host bindings to override active user roles. */
  get currentUserRoles(): string[] {
    const overridden = this._overrideUserRoles();
    if (overridden !== null) {
      return overridden;
    }
    if (typeof this.authService.userRoles === 'function' && this.authService.userRoles().length > 0) {
      return this.authService.userRoles();
    }
    return this._loadedUserRoles();
  }

  set currentUserRoles(roles: readonly string[]) {
    this._overrideUserRoles.set(
      Array.from(
        new Set(roles.map((role) => role.trim().toUpperCase()).filter((role) => role.length > 0)),
      ),
    );
  }

  /** Filter state signals. */
  readonly searchQuery = signal<string>('');
  readonly selectedProvider = signal<string | null>(null);
  readonly selectedProcess = signal<string | null>(null);
  readonly selectedStatus = signal<ExternalDocumentStatus | null>('ACTIVE');

  /** Management roles (`ADMIN` and `APPROVER`) may inspect both ACTIVE and DISCONTINUED external documents. */
  readonly canFilterByStatus = computed(() => {
    const roles = this.currentUserRoles;
    return roles.includes('ADMIN') || roles.includes('APPROVER');
  });

  /** Dynamic provider dropdown options sorted alphabetically from visible documents. */
  readonly providerOptions = computed<ExternalProviderOption[]>(() => {
    const canSeeDiscontinued = this.canFilterByStatus();
    const visibleDocs = this.externalDocumentService
      .documents()
      .filter((doc) => canSeeDiscontinued || doc.status === 'ACTIVE');

    const uniqueProviders = new Map<string, string>();
    for (const doc of visibleDocs) {
      const trimmed = doc.provider.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !uniqueProviders.has(key)) {
        uniqueProviders.set(key, trimmed);
      }
    }

    const sortedProviders = Array.from(uniqueProviders.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' }),
    );

    return [
      { label: 'Todos los proveedores', value: null },
      ...sortedProviders.map((provider) => ({ label: provider, value: provider })),
    ];
  });

  /** Dynamic process dropdown options synchronized with ProcessService. */
  readonly processFilterOptions = computed<ExternalProcessFilterOption[]>(() => {
    this.processService.processes();
    const uniqueDocumentCodes = Array.from(
      new Set(
        this.externalDocumentService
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

  /** Lifecycle status filter options shown to ADMIN and APPROVER roles. */
  readonly statusOptions: ExternalStatusOption[] = [
    { label: 'Todos los estados', value: null },
    { label: 'Vigente', value: 'ACTIVE' },
    { label: 'Dado de baja', value: 'DISCONTINUED' },
  ];

  /** Filtered external documents rendered inside the master table. */
  readonly filteredDocuments = computed<ExternalDocument[]>(() => {
    const allDocs = this.externalDocumentService.documents();
    const canManage = this.canFilterByStatus();
    const activeStatusFilter = canManage ? this.selectedStatus() : 'ACTIVE';
    const normalizedSearch = this.searchQuery().trim().toLowerCase();
    const normalizedProvider = this.selectedProvider()?.trim().toLowerCase() ?? null;
    const normalizedProcess = this.selectedProcess()?.trim().toLowerCase() ?? null;

    return allDocs.filter((doc) => {
      if (activeStatusFilter !== null && doc.status !== activeStatusFilter) {
        return false;
      }

      if (normalizedSearch) {
        const matchesTitle = doc.title.toLowerCase().includes(normalizedSearch);
        const matchesProvider = doc.provider.toLowerCase().includes(normalizedSearch);
        if (!matchesTitle && !matchesProvider) {
          return false;
        }
      }

      if (normalizedProvider && doc.provider.trim().toLowerCase() !== normalizedProvider) {
        return false;
      }

      if (normalizedProcess && doc.process_area.trim().toLowerCase() !== normalizedProcess) {
        return false;
      }

      return true;
    });
  });

  /** PDF viewer & download tracking signals. */
  readonly isPdfViewerVisible = signal<boolean>(false);
  readonly selectedDocument = signal<ExternalDocument | null>(null);
  readonly viewerPdfUrl = signal<string | null>(null);
  readonly loadingViewerDocId = signal<string | null>(null);
  readonly downloadingDocId = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    await Promise.all([
      this.hydrateUserRoles(),
      this.externalDocumentService.getExternalDocuments().catch(() => []),
      this.processService.getProcesses(true).catch(() => []),
    ]);
  }

  private async hydrateUserRoles(): Promise<void> {
    if (typeof this.authService.userRoles === 'function' && this.authService.userRoles().length > 0) {
      this._loadedUserRoles.set(this.authService.userRoles());
      return;
    }

    if (typeof this.authService.getUserRoles === 'function') {
      const roles = await this.authService.getUserRoles().catch(() => []);
      this._loadedUserRoles.set(roles);
      return;
    }

    if (typeof this.authService.getUserRole === 'function') {
      const role = await this.authService.getUserRole().catch(() => null);
      this._loadedUserRoles.set(role ? [role] : []);
    }
  }

  onSearchInput(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    this.searchQuery.set(input?.value ?? '');
  }

  onProviderChange(value: string | null): void {
    this.selectedProvider.set(value ?? null);
  }

  onProcessChange(value: string | null): void {
    this.selectedProcess.set(value ?? null);
  }

  onStatusChange(value: ExternalDocumentStatus | null): void {
    this.selectedStatus.set(value ?? null);
  }

  getProcessLabel(processCode: string | null | undefined): string {
    return this.processService.getProcessLabel(processCode, 'Sin proceso');
  }

  getStatusLabel(status: ExternalDocumentStatus): string {
    return status === 'DISCONTINUED' ? 'Dado de baja' : 'Vigente';
  }

  formatDate(isoDate: string | null | undefined): string {
    if (!isoDate) {
      return '—';
    }
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) {
      return '—';
    }
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    return `${day}/${month}/${year}`;
  }

  /**
   * Generates a signed PDF URL for the selected external document and opens the viewer dialog.
   */
  async openPdfViewer(doc: ExternalDocument): Promise<void> {
    if (this.loadingViewerDocId() !== null) {
      return;
    }

    this.loadingViewerDocId.set(doc.id);
    try {
      const signedUrl = await this.externalDocumentService.getPdfUrl(doc.file_path);
      if (!signedUrl) {
        this.messageService.add({
          severity: 'error',
          summary: 'Error',
          detail: 'No se pudo obtener la vista previa del documento externo.',
          life: 5000,
        });
        return;
      }

      this.selectedDocument.set(doc);
      this.viewerPdfUrl.set(signedUrl);
      this.isPdfViewerVisible.set(true);
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : 'No se pudo abrir la vista previa del documento externo.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail,
        life: 5000,
      });
    } finally {
      this.loadingViewerDocId.set(null);
    }
  }

  closePdfViewer(): void {
    this.isPdfViewerVisible.set(false);
    this.viewerPdfUrl.set(null);
    this.selectedDocument.set(null);
  }

  /**
   * Downloads the external PDF directly using its original filename (or sanitized title fallback).
   */
  async downloadDocument(doc: ExternalDocument): Promise<void> {
    if (this.downloadingDocId() === doc.id) {
      return;
    }

    this.downloadingDocId.set(doc.id);
    try {
      await this.externalDocumentService.downloadPdf(doc);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'No se pudo descargar el documento externo.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error de descarga',
        detail,
        life: 5000,
      });
    } finally {
      this.downloadingDocId.set(null);
    }
  }
}
