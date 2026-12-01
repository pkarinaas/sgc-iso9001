import { Component, computed, ElementRef, inject, OnInit, signal, ViewChild } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { TableModule } from 'primeng/table';
import { InputTextModule } from 'primeng/inputtext';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { Select } from 'primeng/select';
import { ButtonDirective } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';
import { Tooltip } from 'primeng/tooltip';
import { NgxExtendedPdfViewerModule } from 'ngx-extended-pdf-viewer';
import { AuthService } from '../../../core/services/auth.service';
import { ExternalDocumentService } from '../../../core/services/external-document.service';
import { ProcessService } from '../../../core/services/process.service';
import {
  MAX_EXTERNAL_PDF_SIZE_BYTES,
  type ExternalDocument,
  type ExternalDocumentStatus,
} from '../../../core/models/external-document.model';
import type { Process } from '../../../core/models/process.model';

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

function trimmedRequiredValidator(control: AbstractControl): ValidationErrors | null {
  const value = typeof control.value === 'string' ? control.value.trim() : '';
  return value.length > 0 ? null : { required: true };
}

/**
 * ExternalDocumentListComponent renders the External Documents repository (`/documents/external`),
 * supporting consultation for all active roles plus upload, editing, discontinuation, and
 * permanent deletion exclusively for active ADMIN and APPROVER users.
 */
@Component({
  selector: 'app-external-document-list',
  standalone: true,
  imports: [
    RouterLink,
    FormsModule,
    ReactiveFormsModule,
    TableModule,
    InputTextModule,
    IconFieldModule,
    InputIconModule,
    Select,
    ButtonDirective,
    DialogModule,
    ConfirmDialog,
    ToastModule,
    Tooltip,
    NgxExtendedPdfViewerModule,
  ],
  providers: [MessageService, ConfirmationService],
  templateUrl: './external-document-list.component.html',
  styleUrl: './external-document-list.component.css',
})
export class ExternalDocumentListComponent implements OnInit {
  readonly externalDocumentService = inject(ExternalDocumentService);
  readonly processService = inject(ProcessService);
  private readonly authService = inject(AuthService);
  private readonly messageService = inject(MessageService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly fb = inject(FormBuilder);

  @ViewChild('pdfFileInput') pdfFileInput?: ElementRef<HTMLInputElement>;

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

  /** Management roles (`ADMIN` and `APPROVER`) may inspect all statuses and manage external docs. */
  readonly canManageExternalDocs = computed(() => {
    const roles = this.currentUserRoles;
    return roles.includes('ADMIN') || roles.includes('APPROVER');
  });

  /** Alias preserved for status filter visibility checks. */
  readonly canFilterByStatus = this.canManageExternalDocs;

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

  /** Selectable processes inside the Create/Edit modal (active catalog + current document process if inactive). */
  readonly formProcessOptions = computed<Process[]>(() => {
    this.processService.processes();
    const editingDoc = this.editingDocument();
    const assigned = editingDoc?.process_area ? [editingDoc.process_area] : [];
    return this.processService.getSelectableProcesses(assigned);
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
  readonly actionInProgressDocId = signal<string | null>(null);

  /** Create / Edit modal state & reactive form. */
  readonly isFormModalVisible = signal<boolean>(false);
  readonly editingDocument = signal<ExternalDocument | null>(null);
  readonly isEditMode = computed(() => this.editingDocument() !== null);
  readonly isSubmittingForm = signal<boolean>(false);
  readonly selectedFile = signal<File | null>(null);
  readonly fileError = signal<string | null>(null);
  readonly fileTouched = signal<boolean>(false);
  readonly isDragOver = signal<boolean>(false);

  readonly documentForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, trimmedRequiredValidator]],
    provider: ['', [Validators.required, trimmedRequiredValidator]],
    process_area: ['', [Validators.required, trimmedRequiredValidator]],
  });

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

  formatFileSize(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  // Create / Edit modal actions

  openCreateModal(): void {
    if (!this.canManageExternalDocs()) {
      return;
    }
    this.editingDocument.set(null);
    this.resetFormState();
    this.isFormModalVisible.set(true);
  }

  openEditModal(doc: ExternalDocument): void {
    if (!this.canManageExternalDocs() || doc.status !== 'ACTIVE') {
      return;
    }
    this.editingDocument.set(doc);
    this.resetFormState();
    this.documentForm.reset({
      title: doc.title,
      provider: doc.provider,
      process_area: doc.process_area,
    });
    this.isFormModalVisible.set(true);
  }

  closeFormModal(): void {
    if (this.isSubmittingForm()) {
      return;
    }
    this.isFormModalVisible.set(false);
    this.editingDocument.set(null);
    this.resetFormState();
  }

  triggerFilePicker(): void {
    this.pdfFileInput?.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0] ?? null;
    if (file) {
      this.applySelectedFile(file);
    }
    if (input) {
      input.value = '';
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);
  }

  onFileDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);

    const file = event.dataTransfer?.files?.[0] ?? null;
    if (file) {
      this.applySelectedFile(file);
    }
  }

  clearSelectedFile(): void {
    this.selectedFile.set(null);
    this.fileError.set(
      this.isEditMode() ? null : 'Debe adjuntar el archivo PDF del documento externo.',
    );
    this.fileTouched.set(true);
    if (this.pdfFileInput?.nativeElement) {
      this.pdfFileInput.nativeElement.value = '';
    }
  }

  async submitForm(): Promise<void> {
    if (this.isSubmittingForm() || !this.canManageExternalDocs()) {
      return;
    }

    this.documentForm.markAllAsTouched();
    this.fileTouched.set(true);

    const file = this.selectedFile();
    if (!this.isEditMode() && !file) {
      this.fileError.set('Debe adjuntar el archivo PDF del documento externo.');
    }

    if (this.documentForm.invalid || this.fileError() || (!this.isEditMode() && !file)) {
      return;
    }

    const { title, provider, process_area } = this.documentForm.getRawValue();
    const editingDoc = this.editingDocument();

    this.isSubmittingForm.set(true);
    try {
      if (editingDoc) {
        await this.externalDocumentService.updateExternalDocument(
          editingDoc.id,
          { title, provider, process_area },
          file,
          editingDoc.file_path,
        );
        this.messageService.add({
          severity: 'success',
          summary: 'Documento actualizado',
          detail: 'Los datos del documento externo se actualizaron correctamente.',
          life: 4000,
        });
      } else if (file) {
        await this.externalDocumentService.createExternalDocument(
          { title, provider, process_area },
          file,
        );
        this.messageService.add({
          severity: 'success',
          summary: 'Documento cargado',
          detail: 'El documento externo se registró correctamente como vigente.',
          life: 4000,
        });
      }

      this.isFormModalVisible.set(false);
      this.editingDocument.set(null);
      this.resetFormState();
      await this.externalDocumentService.getExternalDocuments().catch(() => []);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'Error al guardar el documento externo.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al guardar',
        detail,
        life: 6000,
      });
    } finally {
      this.isSubmittingForm.set(false);
    }
  }

  // Discontinue & Delete actions with confirmation dialogs

  confirmDiscontinue(doc: ExternalDocument): void {
    if (!this.canManageExternalDocs() || doc.status !== 'ACTIVE' || this.actionInProgressDocId()) {
      return;
    }

    this.confirmationService.confirm({
      header: 'Confirmar Baja de Documento',
      message: `¿Desea dar de baja el documento "${doc.title}"? Pasará a estado Dado de baja y dejará de figurar como vigente.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, dar de baja',
      rejectLabel: 'Cancelar',
      rejectButtonProps: {
        severity: 'secondary',
        text: true,
      },
      acceptButtonProps: {
        severity: 'warn',
      },
      rejectButtonStyleClass: 'btn-confirm-cancel',
      acceptButtonStyleClass: 'btn-confirm-accept',
      accept: () => {
        void this.executeDiscontinue(doc);
      },
    });
  }

  confirmDelete(doc: ExternalDocument): void {
    if (!this.canManageExternalDocs() || this.actionInProgressDocId()) {
      return;
    }

    this.confirmationService.confirm({
      header: 'Confirmar Eliminación',
      message: `¿Está seguro de eliminar permanentemente el documento "${doc.title}"? Esta acción no se puede deshacer y eliminará también el archivo PDF asociado.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, eliminar',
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
      accept: () => {
        void this.executeDelete(doc);
      },
    });
  }

  private async executeDiscontinue(doc: ExternalDocument): Promise<void> {
    this.actionInProgressDocId.set(doc.id);
    try {
      await this.externalDocumentService.discontinueExternalDocument(doc.id);
      this.messageService.add({
        severity: 'success',
        summary: 'Documento dado de baja',
        detail: `El documento "${doc.title}" pasó a estado Dado de baja.`,
        life: 4000,
      });
      await this.externalDocumentService.getExternalDocuments().catch(() => []);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'No se pudo dar de baja el documento externo.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al dar de baja',
        detail,
        life: 6000,
      });
    } finally {
      this.actionInProgressDocId.set(null);
    }
  }

  private async executeDelete(doc: ExternalDocument): Promise<void> {
    this.actionInProgressDocId.set(doc.id);
    try {
      await this.externalDocumentService.deleteExternalDocument(doc);
      this.messageService.add({
        severity: 'success',
        summary: 'Documento eliminado',
        detail: `El documento "${doc.title}" se eliminó correctamente.`,
        life: 4000,
      });
      await this.externalDocumentService.getExternalDocuments().catch(() => []);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'No se pudo eliminar el documento externo.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error al eliminar',
        detail,
        life: 6000,
      });
    } finally {
      this.actionInProgressDocId.set(null);
    }
  }

  // PDF viewer & download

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

  private resetFormState(): void {
    this.documentForm.reset({
      title: '',
      provider: '',
      process_area: '',
    });
    this.selectedFile.set(null);
    this.fileError.set(null);
    this.fileTouched.set(false);
    this.isDragOver.set(false);
    if (this.pdfFileInput?.nativeElement) {
      this.pdfFileInput.nativeElement.value = '';
    }
  }

  private applySelectedFile(file: File): void {
    this.fileTouched.set(true);

    const isPdfMime = file.type.trim().toLowerCase() === 'application/pdf';
    const isPdfExt = file.name.trim().toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !isPdfExt) {
      this.selectedFile.set(null);
      this.fileError.set('Solo se permiten archivos en formato PDF (.pdf).');
      return;
    }

    if (file.size <= 0) {
      this.selectedFile.set(null);
      this.fileError.set('El archivo PDF seleccionado está vacío.');
      return;
    }

    if (file.size > MAX_EXTERNAL_PDF_SIZE_BYTES) {
      this.selectedFile.set(null);
      this.fileError.set('El archivo PDF supera el límite máximo permitido de 10 MB.');
      return;
    }

    this.selectedFile.set(file);
    this.fileError.set(null);
  }
}
