import { computed, Injectable, signal } from '@angular/core';
import { supabase } from '../supabase/supabase.client';
import type { Process, ProcessPayload, ProcessUsageCount } from '../models/process.model';

/**
 * ProcessService manages CRUD operations, status toggling, and usage verification
 * for the dynamic laboratory process catalog (`public.processes`).
 */
@Injectable({ providedIn: 'root' })
export class ProcessService {
  private readonly _processes = signal<Process[]>([]);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  /** Reactive read-only list of loaded laboratory processes. */
  readonly processes = this._processes.asReadonly();

  /** Reactive read-only list of active laboratory processes for creation selectors. */
  readonly activeProcesses = computed<Process[]>(() =>
    this._processes().filter((process) => process.is_active),
  );

  /** Reactive loading flag for process catalog requests. */
  readonly loading = this._loading.asReadonly();

  /** Reactive error message from the last failed catalog request, or null. */
  readonly error = this._error.asReadonly();

  /**
   * Loads processes from `public.processes` ordered alphabetically by name.
   *
   * @param includeInactive - When false, filters only active processes (`is_active = true`).
   */
  async getProcesses(includeInactive = true): Promise<Process[]> {
    this._loading.set(true);
    this._error.set(null);

    try {
      let query = supabase.from('processes').select('*').order('name', { ascending: true });

      if (!includeInactive) {
        query = query.eq('is_active', true);
      }

      const { data, error } = await query;

      if (error) {
        const message = this.formatMutationError(error, 'Error al cargar el catálogo de procesos.');
        this._error.set(message);
        throw new Error(message);
      }

      const list = (data as Process[]) ?? [];
      this._processes.set(list);
      return list;
    } finally {
      this._loading.set(false);
    }
  }

  /**
   * Creates a new laboratory process in `public.processes`.
   * The normalized `code` slug is automatically derived by the database trigger.
   */
  async createProcess(payload: { name: string; description?: string | null }): Promise<Process> {
    const trimmedName = payload.name.trim();
    const trimmedDescription = payload.description?.trim();

    const { data, error } = await supabase
      .from('processes')
      .insert({
        name: trimmedName,
        description: trimmedDescription ? trimmedDescription : null,
      })
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(this.formatMutationError(error, 'Error al crear el proceso.'));
    }

    const created = data as Process;
    this._processes.update((list) =>
      [...list, created].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    );
    return created;
  }

  /**
   * Updates an existing laboratory process by UUID.
   */
  async updateProcess(id: string, payload: ProcessPayload): Promise<Process> {
    const trimmedDescription = payload.description?.trim();
    const updatePayload: {
      name: string;
      description: string | null;
      is_active?: boolean;
    } = {
      name: payload.name.trim(),
      description: trimmedDescription ? trimmedDescription : null,
    };

    if (payload.is_active !== undefined) {
      updatePayload.is_active = payload.is_active;
    }

    const { data, error } = await supabase
      .from('processes')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(this.formatMutationError(error, 'Error al actualizar el proceso.'));
    }

    const updated = data as Process;
    this._processes.update((list) =>
      list
        .map((item) => (item.id === id ? updated : item))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    );
    return updated;
  }

  /**
   * Updates the active/inactive status of a process.
   */
  async toggleProcessStatus(id: string, isActive: boolean): Promise<Process> {
    const { data, error } = await supabase
      .from('processes')
      .update({ is_active: isActive })
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(
        this.formatMutationError(error, 'Error al actualizar el estado del proceso.'),
      );
    }

    const updated = data as Process;
    this._processes.update((list) => list.map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  /**
   * Checks how many documents and users reference a process code before deletion.
   */
  async getProcessUsageCount(code: string): Promise<ProcessUsageCount> {
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      return { documentsCount: 0, usersCount: 0 };
    }

    const escapedCode = trimmedCode.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const userFilter = `assigned_processes.cs.{"${escapedCode}"},process_area.eq."${escapedCode}"`;

    const [docsResult, usersResult] = await Promise.all([
      supabase
        .from('documents')
        .select('id', { count: 'exact', head: true })
        .eq('process_area', trimmedCode),
      supabase.from('users').select('id', { count: 'exact', head: true }).or(userFilter),
    ]);

    if (docsResult.error || usersResult.error) {
      throw new Error('No se pudo verificar si el proceso tiene documentos o usuarios asociados.');
    }

    return {
      documentsCount: docsResult.count ?? 0,
      usersCount: usersResult.count ?? 0,
    };
  }

  /**
   * Deletes an unused process from `public.processes`.
   * Rejects deletion with a Spanish message if any document or user is associated with it.
   */
  async deleteProcess(id: string, code: string): Promise<void> {
    const { documentsCount, usersCount } = await this.getProcessUsageCount(code);

    if (documentsCount > 0 || usersCount > 0) {
      const associations: string[] = [];
      if (documentsCount > 0) {
        associations.push(`${documentsCount} ${documentsCount === 1 ? 'documento' : 'documentos'}`);
      }
      if (usersCount > 0) {
        associations.push(`${usersCount} ${usersCount === 1 ? 'usuario' : 'usuarios'}`);
      }
      throw new Error(
        `No se puede eliminar este proceso porque tiene ${associations.join(' y ')} asociados. Solo puede inactivarlo.`,
      );
    }

    const { error } = await supabase.from('processes').delete().eq('id', id);

    if (error) {
      throw new Error(this.formatMutationError(error, 'Error al eliminar el proceso.'));
    }

    this._processes.update((list) => list.filter((item) => item.id !== id));
  }

  /**
   * Resolves a process `code` to its name, including fallback to the raw value when unknown or to `fallback` when empty.
   */
  getProcessLabel(code: string | null | undefined, fallback = 'N/A'): string {
    const trimmed = code?.trim();
    if (!trimmed) {
      return fallback;
    }

    const normalized = trimmed.toLowerCase();
    const match = this._processes().find(
      (process) =>
        process.code.toLowerCase() === normalized || process.name.toLowerCase() === normalized,
    );
    return match ? match.name : trimmed;
  }

  /**
   * Returns active processes merged with any inactive or legacy assigned process codes
   * so edit modals always render process names or fallback slugs instead of raw slugs or blank chips.
   */
  getSelectableProcesses(assignedCodes: readonly (string | null | undefined)[] = []): Process[] {
    const active = this.activeProcesses();
    const seenCodes = new Set(active.map((process) => process.code.toLowerCase()));
    const extras: Process[] = [];

    for (const rawCode of assignedCodes) {
      const code = rawCode?.trim();
      if (!code) {
        continue;
      }

      const normalized = code.toLowerCase();
      if (seenCodes.has(normalized)) {
        continue;
      }
      seenCodes.add(normalized);

      const catalogMatch = this._processes().find(
        (process) => process.code.toLowerCase() === normalized,
      );
      if (catalogMatch) {
        extras.push(catalogMatch);
      } else {
        extras.push({
          id: code,
          code,
          name: code,
          description: null,
          is_active: false,
          created_at: '',
          updated_at: '',
        });
      }
    }

    return extras.length > 0 ? [...active, ...extras] : active;
  }

  private formatMutationError(
    error: { code?: string; message?: string } | null | undefined,
    fallback: string,
  ): string {
    if (!error) {
      return fallback;
    }
    const rawMessage = (error.message ?? '').toLowerCase();
    if (error.code === '23505' || rawMessage.includes('duplicate key')) {
      return 'Ya existe un proceso con ese nombre.';
    }
    return error.message ? `${fallback} (${error.message})` : fallback;
  }
}
