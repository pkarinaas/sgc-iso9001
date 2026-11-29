import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ProcessListComponent } from './process-list.component';
import { ProcessService } from '../../../core/services/process.service';
import type { Process } from '../../../core/models/process.model';

describe('ProcessListComponent', () => {
  let component: ProcessListComponent;
  let fixture: ComponentFixture<ProcessListComponent>;

  const mockProcesses: Process[] = [
    {
      id: 'proc-1',
      code: 'quimica_clinica',
      name: 'Química Clínica',
      description: 'Análisis bioquímicos de rutina',
      is_active: true,
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
    },
    {
      id: 'proc-2',
      code: 'hematologia',
      name: 'Hematología',
      description: 'Estudios hematológicos',
      is_active: false,
      created_at: '2026-11-21T10:00:00Z',
      updated_at: '2026-11-21T10:00:00Z',
    },
  ];

  let mockProcessService: {
    processes: ReturnType<typeof signal<Process[]>>;
    loading: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    getProcesses: ReturnType<typeof vi.fn>;
    createProcess: ReturnType<typeof vi.fn>;
    updateProcess: ReturnType<typeof vi.fn>;
    toggleProcessStatus: ReturnType<typeof vi.fn>;
    getProcessUsageCount: ReturnType<typeof vi.fn>;
    deleteProcess: ReturnType<typeof vi.fn>;
  };

  let mockMessageService: MessageService;
  let mockConfirmationService: ConfirmationService;

  beforeEach(async () => {
    mockProcessService = {
      processes: signal<Process[]>([...mockProcesses]),
      loading: signal<boolean>(false),
      error: signal<string | null>(null),
      getProcesses: vi.fn().mockResolvedValue([...mockProcesses]),
      createProcess: vi.fn().mockResolvedValue(mockProcesses[0]),
      updateProcess: vi.fn().mockResolvedValue(mockProcesses[0]),
      toggleProcessStatus: vi.fn().mockResolvedValue(mockProcesses[0]),
      getProcessUsageCount: vi.fn().mockResolvedValue({ documentsCount: 0, usersCount: 0 }),
      deleteProcess: vi.fn().mockResolvedValue(undefined),
    };

    mockMessageService = new MessageService();
    vi.spyOn(mockMessageService, 'add');

    mockConfirmationService = new ConfirmationService();
    vi.spyOn(mockConfirmationService, 'confirm').mockImplementation((config) => {
      config.accept?.();
      return mockConfirmationService;
    });

    await TestBed.configureTestingModule({
      imports: [ProcessListComponent],
      providers: [
        provideNoopAnimations(),
        { provide: ProcessService, useValue: mockProcessService },
        { provide: MessageService, useValue: mockMessageService },
        { provide: ConfirmationService, useValue: mockConfirmationService },
      ],
    })
      .overrideComponent(ProcessListComponent, {
        set: {
          providers: [
            { provide: MessageService, useValue: mockMessageService },
            { provide: ConfirmationService, useValue: mockConfirmationService },
          ],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ProcessListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('should create, default status filter to active processes, and display headers', () => {
    expect(component).toBeTruthy();
    expect(mockProcessService.getProcesses).toHaveBeenCalledWith(true);
    expect(component.selectedStatus).toBe(true);
    expect(component.selectedStatusFilter()).toBe(true);

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('Gestión de Procesos');
    expect(el.querySelector('#btn-new-process')?.textContent).toContain('Nuevo Proceso');
    expect(el.querySelector('#select-process-status-filter')?.textContent).toContain('Activos');

    const headers = Array.from(el.querySelectorAll('th')).map((th) => th.textContent?.trim());
    expect(headers.some((h) => h?.includes('Nombre'))).toBe(true);
    expect(headers.some((h) => h?.includes('Código'))).toBe(true);
    expect(headers.some((h) => h?.includes('Descripción'))).toBe(true);
    expect(headers.some((h) => h?.includes('Estado'))).toBe(true);
    expect(headers.some((h) => h?.includes('Fecha de Creación'))).toBe(true);
    expect(headers.some((h) => h?.includes('Acciones'))).toBe(true);

    const rows = el.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Química Clínica');
    expect(rows[0].textContent).toContain('quimica_clinica');
    expect(rows[0].textContent).toContain('Activo');
    expect(el.querySelector('tbody')?.textContent).not.toContain('Hematología');
  });

  it('should filter processes reactively by search text and status and display empty state', () => {
    const el = fixture.nativeElement as HTMLElement;
    const searchInput = el.querySelector('#input-process-search') as HTMLInputElement;

    searchInput.value = 'bioquímicos';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.filteredProcesses()).toHaveLength(1);
    expect(component.filteredProcesses()[0].id).toBe('proc-1');

    searchInput.value = '';
    searchInput.dispatchEvent(new Event('input'));
    component.onStatusFilterChange(false);
    fixture.detectChanges();

    expect(component.filteredProcesses()).toHaveLength(1);
    expect(component.filteredProcesses()[0].id).toBe('proc-2');
    const inactiveRows = el.querySelectorAll('tbody tr');
    expect(inactiveRows).toHaveLength(1);
    expect(inactiveRows[0].textContent).toContain('Hematología');
    expect(inactiveRows[0].textContent).toContain('Inactivo');

    component.onStatusFilterChange(null);
    fixture.detectChanges();

    expect(component.filteredProcesses()).toHaveLength(2);
    const allRows = el.querySelectorAll('tbody tr');
    expect(allRows).toHaveLength(2);
    expect(allRows[0].textContent).toContain('Química Clínica');
    expect(allRows[1].textContent).toContain('Hematología');

    searchInput.value = 'Inexistente';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.filteredProcesses()).toHaveLength(0);
    expect(el.querySelector('.process-list-empty .pi-inbox')).toBeTruthy();
    expect(el.querySelector('.process-list-empty')?.textContent).toContain(
      'No se encontraron procesos registrados con los filtros seleccionados.',
    );
  });

  it('should validate required and whitespace-only process name and call createProcess/updateProcess', async () => {
    component.openCreateDialog();
    fixture.detectChanges();

    const saveBtn = document.querySelector('#btn-process-save') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    component.processForm.patchValue({ name: '   ', description: 'Desc' });
    component.processForm.controls.name.markAsTouched();
    fixture.detectChanges();

    expect(component.processForm.invalid).toBe(true);
    expect(saveBtn.disabled).toBe(true);
    expect(document.querySelector('.process-form-error')?.textContent).toContain(
      'El nombre del proceso es obligatorio.',
    );

    component.processForm.patchValue({
      name: '  Microbiología  ',
      description: '  Sector de cultivos  ',
    });
    fixture.detectChanges();
    expect(saveBtn.disabled).toBe(false);

    await component.saveProcess();
    expect(mockProcessService.createProcess).toHaveBeenCalledWith({
      name: 'Microbiología',
      description: 'Sector de cultivos',
    });

    component.openEditDialog(mockProcesses[0]);
    component.processForm.patchValue({ name: 'Química Clínica II', description: '' });
    await component.saveProcess();
    expect(mockProcessService.updateProcess).toHaveBeenCalledWith('proc-1', {
      name: 'Química Clínica II',
      description: null,
    });
  });

  it('should toggle process active status via confirmation dialog', async () => {
    component.onToggleStatus(mockProcesses[0]);
    await fixture.whenStable();

    expect(mockConfirmationService.confirm).toHaveBeenCalled();
    expect(mockProcessService.toggleProcessStatus).toHaveBeenCalledWith('proc-1', false);
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'success', detail: 'Proceso inactivado correctamente.' }),
    );
  });

  it('should block deletion and show warning toast when process has associated documents or users', async () => {
    mockProcessService.getProcessUsageCount.mockResolvedValueOnce({
      documentsCount: 3,
      usersCount: 2,
    });

    await component.onDeleteProcess(mockProcesses[0]);

    expect(mockConfirmationService.confirm).not.toHaveBeenCalled();
    expect(mockProcessService.deleteProcess).not.toHaveBeenCalled();
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'warn',
        summary: 'No se puede eliminar',
        detail:
          'El proceso "Química Clínica" tiene 3 documentos y 2 usuarios asociados y no puede eliminarse. Solo puede inactivarlo.',
      }),
    );
  });

  it('should confirm and delete process when there are no associated documents or users', async () => {
    mockProcessService.getProcessUsageCount.mockResolvedValueOnce({
      documentsCount: 0,
      usersCount: 0,
    });

    await component.onDeleteProcess(mockProcesses[1]);
    await fixture.whenStable();

    expect(mockConfirmationService.confirm).toHaveBeenCalled();
    expect(mockProcessService.deleteProcess).toHaveBeenCalledWith('proc-2', 'hematologia');
    expect(mockMessageService.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        detail: 'Proceso eliminado correctamente.',
      }),
    );
  });
});
