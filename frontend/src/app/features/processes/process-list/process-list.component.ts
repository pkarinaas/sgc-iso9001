import { Component, computed, inject, OnInit, signal, ViewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Table, TableModule } from 'primeng/table';
import { Select } from 'primeng/select';
import { ButtonDirective } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { Textarea } from 'primeng/textarea';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { DialogModule } from 'primeng/dialog';
import { ToastModule } from 'primeng/toast';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { Tooltip } from 'primeng/tooltip';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ProcessService } from '../../../core/services/process.service';
import type { Process } from '../../../core/models/process.model';

interface StatusFilterOption {
  label: string;
  value: boolean | null;
}

function nonWhitespaceRequiredValidator(control: AbstractControl): ValidationErrors | null {
  const value = typeof control.value === 'string' ? control.value : '';
  return value.trim().length > 0 ? null : { required: true };
}

/**
 * ProcessListComponent provides an Admin-only ABM screen for managing
 * the laboratory processes catalog (`public.processes`).
 */
@Component({
  selector: 'app-process-list',
  standalone: true,
  templateUrl: './process-list.component.html',
  styleUrl: './process-list.component.css',
  providers: [MessageService, ConfirmationService],
  imports: [
    DatePipe,
    FormsModule,
    ReactiveFormsModule,
    TableModule,
    Select,
    ButtonDirective,
    InputTextModule,
    Textarea,
    IconFieldModule,
    InputIconModule,
    DialogModule,
    ToastModule,
    ConfirmDialog,
    Tooltip,
  ],
})
export class ProcessListComponent implements OnInit {
  readonly processService = inject(ProcessService);
  private readonly fb = inject(FormBuilder);
  private readonly messageService = inject(MessageService);
  private readonly confirmationService = inject(ConfirmationService);

  /** Reference to the PrimeNG table instance. */
  @ViewChild('processesTable') processesTable!: Table;

  /** Controls Create/Edit dialog visibility. */
  isDialogVisible = signal(false);

  /** True when editing an existing process; false when creating a new process. */
  isEditMode = signal(false);

  /** UUID of the process currently being edited, or null in create mode. */
  selectedProcessId = signal<string | null>(null);

  /** True while save mutation is in flight. */
  isSaving = signal(false);

  /** Process ID currently checking dependencies before deletion. */
  checkingDeleteId = signal<string | null>(null);

  /** Reactive filter state for search text (name, code, description). */
  readonly searchQuery = signal<string>('');

  /** Two-way bound value for the search input. */
  globalFilterValue = '';

  /** Reactive status filter (null = all, true = active, false = inactive). */
  readonly selectedStatusFilter = signal<boolean | null>(true);

  /** Two-way bound model for the status dropdown. */
  selectedStatus: boolean | null = true;

  /** Available status filter options. */
  readonly statusOptions: StatusFilterOption[] = [
    { label: 'Todos los estados', value: null },
    { label: 'Activos', value: true },
    { label: 'Inactivos', value: false },
  ];

  /** Processes filtered reactively by search text and status. */
  readonly filteredProcesses = computed<Process[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const statusFilter = this.selectedStatusFilter();

    return this.processService.processes().filter((process) => {
      if (statusFilter !== null && process.is_active !== statusFilter) {
        return false;
      }

      if (!query) {
        return true;
      }

      const matchesName = process.name.toLowerCase().includes(query);
      const matchesCode = process.code.toLowerCase().includes(query);
      const matchesDesc = (process.description ?? '').toLowerCase().includes(query);
      return matchesName || matchesCode || matchesDesc;
    });
  });

  /** Reactive form for creating or editing a laboratory process. */
  readonly processForm = this.fb.nonNullable.group({
    name: ['', [nonWhitespaceRequiredValidator, Validators.maxLength(100)]],
    description: ['', [Validators.maxLength(250)]],
  });

  async ngOnInit(): Promise<void> {
    await this.loadProcesses();
  }

  /** Fetches the full process catalog including inactive entries. */
  async loadProcesses(): Promise<void> {
    try {
      await this.processService.getProcesses(true);
    } catch (err: unknown) {
      const detail =
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo cargar el catálogo de procesos.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail,
        life: 5000,
      });
    }
  }

  /** Updates reactive text search query on input. */
  onSearchChange(event: Event): void {
    const value = (event.target as HTMLInputElement).value ?? '';
    this.globalFilterValue = value;
    this.searchQuery.set(value);
  }

  /** Updates reactive status filter when dropdown selection changes. */
  onStatusFilterChange(value: boolean | null): void {
    this.selectedStatus = value;
    this.selectedStatusFilter.set(value);
  }

  /** Opens the modal dialog in create mode. */
  openCreateDialog(): void {
    this.processForm.reset({
      name: '',
      description: '',
    });
    this.isEditMode.set(false);
    this.selectedProcessId.set(null);
    this.isDialogVisible.set(true);
  }

  /** Opens the modal dialog pre-populated for editing a process. */
  openEditDialog(process: Process): void {
    this.processForm.reset({
      name: process.name,
      description: process.description ?? '',
    });
    this.isEditMode.set(true);
    this.selectedProcessId.set(process.id);
    this.isDialogVisible.set(true);
  }

  /** Closes the modal dialog and resets transient form state. */
  closeDialog(): void {
    this.isDialogVisible.set(false);
    this.isEditMode.set(false);
    this.selectedProcessId.set(null);
    this.processForm.reset({
      name: '',
      description: '',
    });
  }

  /** Validates and persists the process form (create or update). */
  async saveProcess(): Promise<void> {
    if (this.processForm.invalid) {
      this.processForm.markAllAsTouched();
      return;
    }

    this.isSaving.set(true);
    const { name, description } = this.processForm.getRawValue();
    const trimmedDescription = description.trim();

    try {
      if (this.isEditMode() && this.selectedProcessId()) {
        await this.processService.updateProcess(this.selectedProcessId()!, {
          name: name.trim(),
          description: trimmedDescription || null,
        });
      } else {
        await this.processService.createProcess({
          name: name.trim(),
          description: trimmedDescription || null,
        });
      }

      this.messageService.add({
        severity: 'success',
        summary: 'Éxito',
        detail: this.isEditMode()
          ? 'Proceso actualizado correctamente.'
          : 'Proceso creado correctamente.',
        life: 4000,
      });
      this.closeDialog();
    } catch (err: unknown) {
      const detail =
        err instanceof Error && err.message ? err.message : 'No se pudo guardar el proceso.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail,
        life: 6000,
      });
    } finally {
      this.isSaving.set(false);
    }
  }

  /** Prompts confirmation and toggles active/inactive status for a process. */
  onToggleStatus(process: Process): void {
    const currentlyActive = process.is_active;

    this.confirmationService.confirm({
      header: currentlyActive ? 'Confirmar Inactivación' : 'Confirmar Activación',
      message: currentlyActive
        ? `¿Está seguro de que desea inactivar el proceso "${process.name}"? Ya no estará disponible para nuevas asignaciones.`
        : `¿Está seguro de que desea activar nuevamente el proceso "${process.name}"?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, continuar',
      rejectLabel: 'Cancelar',
      acceptButtonStyleClass: currentlyActive ? 'p-button-danger' : 'p-button-success',
      accept: async () => {
        try {
          await this.processService.toggleProcessStatus(process.id, !currentlyActive);
          this.messageService.add({
            severity: 'success',
            summary: 'Éxito',
            detail: currentlyActive
              ? 'Proceso inactivado correctamente.'
              : 'Proceso activado correctamente.',
            life: 4000,
          });
        } catch (err: unknown) {
          const detail =
            err instanceof Error && err.message
              ? err.message
              : 'No se pudo actualizar el estado del proceso.';
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            detail,
            life: 6000,
          });
        }
      },
    });
  }

  /**
   * Verifies whether the process has associated documents or users before confirming deletion.
   * Blocks deletion with a warning toast when references exist (process can only be inactivated).
   */
  async onDeleteProcess(process: Process): Promise<void> {
    this.checkingDeleteId.set(process.id);

    try {
      const { documentsCount, usersCount } = await this.processService.getProcessUsageCount(
        process.code,
      );

      if (documentsCount > 0 || usersCount > 0) {
        const associations: string[] = [];
        if (documentsCount > 0) {
          associations.push(
            `${documentsCount} ${documentsCount === 1 ? 'documento' : 'documentos'}`,
          );
        }
        if (usersCount > 0) {
          associations.push(`${usersCount} ${usersCount === 1 ? 'usuario' : 'usuarios'}`);
        }

        this.messageService.add({
          severity: 'warn',
          summary: 'No se puede eliminar',
          detail: `El proceso "${process.name}" tiene ${associations.join(' y ')} asociados y no puede eliminarse. Solo puede inactivarlo.`,
          life: 6000,
        });
        return;
      }
    } catch (err: unknown) {
      const detail =
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo verificar el uso del proceso.';
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        detail,
        life: 6000,
      });
      return;
    } finally {
      this.checkingDeleteId.set(null);
    }

    this.confirmationService.confirm({
      header: 'Confirmar Eliminación',
      message: `¿Está seguro de que desea eliminar el proceso "${process.name}"? Esta acción no se puede deshacer.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Sí, eliminar',
      rejectLabel: 'Cancelar',
      acceptButtonStyleClass: 'p-button-danger',
      accept: async () => {
        try {
          await this.processService.deleteProcess(process.id, process.code);
          this.messageService.add({
            severity: 'success',
            summary: 'Éxito',
            detail: 'Proceso eliminado correctamente.',
            life: 4000,
          });
        } catch (err: unknown) {
          const detail =
            err instanceof Error && err.message
              ? err.message
              : 'No se pudo eliminar el proceso.';
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            detail,
            life: 6000,
          });
        }
      },
    });
  }
}
