import { CommonModule } from '@angular/common';
import { Component, computed, EventEmitter, Output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonDirective } from 'primeng/button';
import { DatePicker } from 'primeng/datepicker';

import type { DashboardDatePreset, DashboardDateRange } from '../../../core/models/dashboard.model';

/**
 * Configuration metadata for a predefined date range button.
 */
interface PresetOption {
  /** Preset identifier key. */
  key: Exclude<DashboardDatePreset, 'CUSTOM'>;
  /** Visible Spanish button label. */
  label: string;
}

/**
 * Reusable date range toolbar for filtering Dashboard analytics by predefined
 * periods or custom start/end dates with inline validation.
 */
@Component({
  selector: 'app-dashboard-date-filter',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePicker, ButtonDirective],
  templateUrl: './dashboard-date-filter.component.html',
  styleUrls: ['./dashboard-date-filter.component.css'],
})
export class DashboardDateFilterComponent {
  /** Predefined quick-select period options rendered in the filter bar. */
  readonly presets: readonly PresetOption[] = [
    { key: 'ALL', label: 'Todo el historial' },
    { key: 'LAST_30_DAYS', label: 'Últimos 30 días' },
    { key: 'LAST_QUARTER', label: 'Último trimestre' },
    { key: 'CURRENT_YEAR', label: 'Año actual' },
  ];

  /** Today's date normalized to local midnight to constrain upper date bounds. */
  readonly today: Date = this.getNormalizedToday();

  /** Currently active preset identifier, or CUSTOM when manually edited. */
  readonly activePreset = signal<DashboardDatePreset>('ALL');

  /** Selected lower date bound (inclusive), or null when unbounded. */
  readonly startDate = signal<Date | null>(null);

  /** Selected upper date bound (inclusive), or null when unbounded. */
  readonly endDate = signal<Date | null>(null);

  /** Whether the selected start date is strictly after the selected end date. */
  readonly isDateRangeInvalid = computed<boolean>(() => {
    const start = this.startDate();
    const end = this.endDate();
    return start !== null && end !== null && start.getTime() > end.getTime();
  });

  /** Whether any preset other than ALL or any custom date bound is currently active. */
  readonly hasActiveDateFilter = computed<boolean>(
    () =>
      this.activePreset() !== 'ALL' || this.startDate() !== null || this.endDate() !== null,
  );

  /** Upper selectable bound for the start date picker (min of endDate and today). */
  readonly startMaxDate = computed<Date>(() => {
    const end = this.endDate();
    if (end !== null && end.getTime() < this.today.getTime()) {
      return end;
    }
    return this.today;
  });

  /** Lower selectable bound for the end date picker matching startDate when set. */
  readonly endMinDate = computed<Date | null>(() => this.startDate());

  /** Current date range object derived from startDate and endDate signals. */
  readonly dateRange = computed<DashboardDateRange>(() => ({
    startDate: this.startDate(),
    endDate: this.endDate(),
  }));

  /** Emits the valid DashboardDateRange whenever the active filter changes. */
  @Output() readonly dateRangeChange = new EventEmitter<DashboardDateRange>();

  /** Emits whether the current date range is invalid (startDate > endDate). */
  @Output() readonly invalidStateChange = new EventEmitter<boolean>();

  /**
   * Applies a predefined date range preset and emits the updated range.
   *
   * @param preset - The selected predefined period key.
   */
  selectPreset(preset: Exclude<DashboardDatePreset, 'CUSTOM'>): void {
    const range = this.computePresetRange(preset);
    this.activePreset.set(preset);
    this.startDate.set(range.startDate);
    this.endDate.set(range.endDate);
    this.emitFilterState();
  }

  /**
   * Updates the custom start date from user input, switches preset state,
   * and emits validation / range updates accordingly.
   *
   * @param value - Newly selected start date or null when cleared.
   */
  onStartDateChange(value: Date | null): void {
    const normalized = this.normalizeDate(value);
    this.startDate.set(normalized);
    this.activePreset.set(normalized === null && this.endDate() === null ? 'ALL' : 'CUSTOM');
    this.emitFilterState();
  }

  /**
   * Updates the custom end date from user input, switches preset state,
   * and emits validation / range updates accordingly.
   *
   * @param value - Newly selected end date or null when cleared.
   */
  onEndDateChange(value: Date | null): void {
    const normalized = this.normalizeDate(value);
    this.endDate.set(normalized);
    this.activePreset.set(this.startDate() === null && normalized === null ? 'ALL' : 'CUSTOM');
    this.emitFilterState();
  }

  /**
   * Resets all date bounds back to the unfiltered default ("Todo el historial").
   */
  resetFilter(): void {
    this.selectPreset('ALL');
  }

  private emitFilterState(): void {
    const invalid = this.isDateRangeInvalid();
    this.invalidStateChange.emit(invalid);
    if (!invalid) {
      this.dateRangeChange.emit(this.dateRange());
    }
  }

  private computePresetRange(preset: Exclude<DashboardDatePreset, 'CUSTOM'>): DashboardDateRange {
    const current = this.today;
    switch (preset) {
      case 'ALL':
        return { startDate: null, endDate: null };
      case 'LAST_30_DAYS':
        return {
          startDate: new Date(current.getFullYear(), current.getMonth(), current.getDate() - 30),
          endDate: current,
        };
      case 'LAST_QUARTER':
        return {
          startDate: new Date(current.getFullYear(), current.getMonth() - 3, current.getDate()),
          endDate: current,
        };
      case 'CURRENT_YEAR':
        return {
          startDate: new Date(current.getFullYear(), 0, 1),
          endDate: current,
        };
    }
  }

  private getNormalizedToday(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  private normalizeDate(value: Date | null): Date | null {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      return null;
    }
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
}
