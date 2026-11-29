import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProcessService } from './process.service';
import { supabase } from '../supabase/supabase.client';
import type { Process } from '../models/process.model';

describe('ProcessService', () => {
  let service: ProcessService;

  const mockProcesses: Process[] = [
    {
      id: 'proc-1',
      code: 'bacteriologia',
      name: 'Bacteriología',
      description: 'Microbiología clínica',
      is_active: true,
      created_at: '2026-11-24T10:00:00Z',
      updated_at: '2026-11-24T10:00:00Z',
    },
    {
      id: 'proc-2',
      code: 'hematologia',
      name: 'Hematología',
      description: null,
      is_active: false,
      created_at: '2026-11-24T11:00:00Z',
      updated_at: '2026-11-24T11:00:00Z',
    },
  ];

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ProcessService);
  });

  it('should load all processes ordered by name when includeInactive is true', async () => {
    const orderSpy = vi.fn().mockResolvedValue({ data: mockProcesses, error: null });
    const selectSpy = vi.fn().mockReturnValue({ order: orderSpy });
    vi.spyOn(supabase, 'from').mockReturnValue({ select: selectSpy } as never);

    const result = await service.getProcesses(true);

    expect(supabase.from).toHaveBeenCalledWith('processes');
    expect(selectSpy).toHaveBeenCalledWith('*');
    expect(orderSpy).toHaveBeenCalledWith('name', { ascending: true });
    expect(result).toHaveLength(2);
    expect(service.processes()).toEqual(mockProcesses);
    expect(service.loading()).toBe(false);
    expect(service.error()).toBeNull();
  });

  it('should filter active processes when includeInactive is false', async () => {
    const eqSpy = vi.fn().mockResolvedValue({ data: [mockProcesses[0]], error: null });
    const orderSpy = vi.fn().mockReturnValue({ eq: eqSpy });
    const selectSpy = vi.fn().mockReturnValue({ order: orderSpy });
    vi.spyOn(supabase, 'from').mockReturnValue({ select: selectSpy } as never);

    const result = await service.getProcesses(false);

    expect(eqSpy).toHaveBeenCalledWith('is_active', true);
    expect(result).toEqual([mockProcesses[0]]);
  });

  it('should create a process, trim fields, and translate duplicate name error', async () => {
    const created: Process = {
      id: 'proc-3',
      code: 'inmunologia',
      name: 'Inmunología',
      description: 'Serología',
      is_active: true,
      created_at: '2026-11-25T10:00:00Z',
      updated_at: '2026-11-25T10:00:00Z',
    };

    const singleSpy = vi.fn().mockResolvedValue({ data: created, error: null });
    const selectSpy = vi.fn().mockReturnValue({ single: singleSpy });
    const insertSpy = vi.fn().mockReturnValue({ select: selectSpy });
    vi.spyOn(supabase, 'from').mockReturnValue({ insert: insertSpy } as never);

    const res = await service.createProcess({
      name: '  Inmunología  ',
      description: '  Serología  ',
    });

    expect(insertSpy).toHaveBeenCalledWith({
      name: 'Inmunología',
      description: 'Serología',
    });
    expect(res).toEqual(created);
    expect(service.processes()).toContainEqual(created);

    const dupSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    vi.spyOn(supabase, 'from').mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single: dupSingle }),
      }),
    } as never);

    await expect(service.createProcess({ name: 'Inmunología' })).rejects.toThrow(
      'Ya existe un proceso con ese nombre.',
    );
  });

  it('should update process details and toggle process status', async () => {
    const initialSingle = vi.fn().mockResolvedValue({ data: mockProcesses[0], error: null });
    vi.spyOn(supabase, 'from').mockReturnValue({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: [mockProcesses[0]], error: null }),
      }),
    } as never);
    await service.getProcesses(true);

    const updatedProcess: Process = {
      ...mockProcesses[0],
      name: 'Bacteriología Clínica',
      description: null,
    };
    const updateSingle = vi.fn().mockResolvedValue({ data: updatedProcess, error: null });
    const updateEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ single: updateSingle }),
    });
    const updateSpy = vi.fn().mockReturnValue({ eq: updateEq });
    vi.spyOn(supabase, 'from').mockReturnValue({ update: updateSpy } as never);

    const updated = await service.updateProcess('proc-1', {
      name: ' Bacteriología Clínica ',
      description: '   ',
    });
    expect(updateSpy).toHaveBeenCalledWith({ name: 'Bacteriología Clínica', description: null });
    expect(updated.name).toBe('Bacteriología Clínica');

    const toggledProcess: Process = { ...updatedProcess, is_active: false };
    const toggleSingle = vi.fn().mockResolvedValue({ data: toggledProcess, error: null });
    const toggleUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single: toggleSingle }),
      }),
    });
    vi.spyOn(supabase, 'from').mockReturnValue({ update: toggleUpdate } as never);

    const toggled = await service.toggleProcessStatus('proc-1', false);
    expect(toggleUpdate).toHaveBeenCalledWith({ is_active: false });
    expect(toggled.is_active).toBe(false);
    expect(initialSingle).not.toHaveBeenCalled();
  });

  it('should block deleteProcess when documents or users are associated and delete when unused', async () => {
    const deleteSpy = vi.fn();

    vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'documents') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ count: 2, error: null }),
          }),
        } as never;
      }
      if (table === 'users') {
        return {
          select: vi.fn().mockReturnValue({
            or: vi.fn().mockResolvedValue({ count: 1, error: null }),
          }),
        } as never;
      }
      if (table === 'processes') {
        return { delete: deleteSpy } as never;
      }
      return {} as never;
    });

    await expect(service.deleteProcess('proc-1', 'bacteriologia')).rejects.toThrow(
      'No se puede eliminar este proceso porque tiene 2 documentos y 1 usuario asociados. Solo puede inactivarlo.',
    );
    expect(deleteSpy).not.toHaveBeenCalled();

    const deleteEqSpy = vi.fn().mockResolvedValue({ error: null });
    deleteSpy.mockReturnValue({ eq: deleteEqSpy });
    vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'documents') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
          }),
        } as never;
      }
      if (table === 'users') {
        return {
          select: vi.fn().mockReturnValue({
            or: vi.fn().mockResolvedValue({ count: 0, error: null }),
          }),
        } as never;
      }
      if (table === 'processes') {
        return { delete: deleteSpy } as never;
      }
      return {} as never;
    });

    await service.deleteProcess('proc-2', 'hematologia');
    expect(deleteEqSpy).toHaveBeenCalledWith('id', 'proc-2');
  });

  it('should expose activeProcesses, resolve labels, and merge inactive/legacy assigned codes', async () => {
    vi.spyOn(supabase, 'from').mockReturnValue({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: mockProcesses, error: null }),
      }),
    } as never);

    await service.getProcesses(true);

    expect(service.activeProcesses()).toEqual([mockProcesses[0]]);
    expect(service.getProcessLabel('bacteriologia')).toBe('Bacteriología');
    expect(service.getProcessLabel('hematologia')).toBe('Hematología');
    expect(service.getProcessLabel('legacy_area')).toBe('legacy_area');
    expect(service.getProcessLabel(null)).toBe('N/A');

    expect(service.getSelectableProcesses()).toEqual([mockProcesses[0]]);

    const merged = service.getSelectableProcesses(['bacteriologia', 'hematologia', 'legacy_area']);
    expect(merged.map((p) => p.code)).toEqual(['bacteriologia', 'hematologia', 'legacy_area']);
    expect(merged.find((p) => p.code === 'hematologia')?.name).toBe('Hematología');
    expect(merged.find((p) => p.code === 'legacy_area')?.name).toBe('legacy_area');
  });
});
