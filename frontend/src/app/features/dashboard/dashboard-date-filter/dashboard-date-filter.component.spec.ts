import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, vi } from 'vitest';

import type { DashboardDateRange } from '../../../core/models/dashboard.model';
import { DashboardDateFilterComponent } from './dashboard-date-filter.component';

describe('DashboardDateFilterComponent', () => {
  let component: DashboardDateFilterComponent;
  let fixture: ComponentFixture<DashboardDateFilterComponent>;

  async function setupComponent(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [DashboardDateFilterComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardDateFilterComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('should initialize with "Todo el historial" active, null dates, and disabled clear button', async () => {
    await setupComponent();

    expect(component.activePreset()).toBe('ALL');
    expect(component.startDate()).toBeNull();
    expect(component.endDate()).toBeNull();
    expect(component.hasActiveDateFilter()).toBe(false);
    expect(component.isDateRangeInvalid()).toBe(false);

    const host = fixture.nativeElement as HTMLElement;
    const allButton = host.querySelector('#btn-preset-ALL') as HTMLButtonElement | null;
    const clearButton = host.querySelector('#btn-clear-date-filter') as HTMLButtonElement | null;
    const startInput = host.querySelector('#datepicker-dashboard-start') as HTMLInputElement | null;
    const endInput = host.querySelector('#datepicker-dashboard-end') as HTMLInputElement | null;

    expect(allButton?.classList.contains('preset-pill-active')).toBe(true);
    expect(allButton?.getAttribute('aria-pressed')).toBe('true');
    expect(startInput?.getAttribute('placeholder')).toBe('Desde');
    expect(startInput?.getAttribute('aria-label')).toBe('Fecha desde');
    expect(endInput?.getAttribute('placeholder')).toBe('Hasta');
    expect(endInput?.getAttribute('aria-label')).toBe('Fecha hasta');
    expect(clearButton?.disabled).toBe(true);
    expect(clearButton?.querySelector('.pi-refresh')).not.toBeNull();
    expect(clearButton?.textContent).toContain('Limpiar');
    expect(host.querySelector('#badge-preset-custom')).toBeNull();
    expect(host.querySelector('#dashboard-date-filter-error')).toBeNull();
  });

  it('should apply LAST_30_DAYS, LAST_QUARTER, CURRENT_YEAR, and ALL presets and emit ranges', async () => {
    await setupComponent();

    const emittedRanges: DashboardDateRange[] = [];
    const emittedInvalidStates: boolean[] = [];
    component.dateRangeChange.subscribe((range) => emittedRanges.push(range));
    component.invalidStateChange.subscribe((invalid) => emittedInvalidStates.push(invalid));

    const host = fixture.nativeElement as HTMLElement;
    const expectedToday = component.today;

    (host.querySelector('#btn-preset-LAST_30_DAYS') as HTMLButtonElement).click();
    fixture.detectChanges();

    const expected30DaysStart = new Date(
      expectedToday.getFullYear(),
      expectedToday.getMonth(),
      expectedToday.getDate() - 30,
    );
    expect(component.activePreset()).toBe('LAST_30_DAYS');
    expect(component.hasActiveDateFilter()).toBe(true);
    expect(component.startDate()?.getTime()).toBe(expected30DaysStart.getTime());
    expect(component.endDate()?.getTime()).toBe(expectedToday.getTime());
    expect((host.querySelector('#btn-clear-date-filter') as HTMLButtonElement).disabled).toBe(false);

    (host.querySelector('#btn-preset-LAST_QUARTER') as HTMLButtonElement).click();
    fixture.detectChanges();

    const expectedQuarterStart = new Date(
      expectedToday.getFullYear(),
      expectedToday.getMonth() - 3,
      expectedToday.getDate(),
    );
    expect(component.activePreset()).toBe('LAST_QUARTER');
    expect(component.startDate()?.getTime()).toBe(expectedQuarterStart.getTime());
    expect(component.endDate()?.getTime()).toBe(expectedToday.getTime());

    (host.querySelector('#btn-preset-CURRENT_YEAR') as HTMLButtonElement).click();
    fixture.detectChanges();

    const expectedYearStart = new Date(expectedToday.getFullYear(), 0, 1);
    expect(component.activePreset()).toBe('CURRENT_YEAR');
    expect(component.startDate()?.getTime()).toBe(expectedYearStart.getTime());
    expect(component.endDate()?.getTime()).toBe(expectedToday.getTime());

    (host.querySelector('#btn-preset-ALL') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(component.activePreset()).toBe('ALL');
    expect(component.hasActiveDateFilter()).toBe(false);
    expect(component.dateRange()).toEqual({ startDate: null, endDate: null });
    expect(emittedRanges).toHaveLength(4);
    expect(emittedRanges[3]).toEqual({ startDate: null, endDate: null });
    expect(emittedInvalidStates).toEqual([false, false, false, false]);
  });

  it('should switch to CUSTOM preset on manual dates and revert to ALL when cleared', async () => {
    await setupComponent();

    const emitSpy = vi.fn();
    component.dateRangeChange.subscribe(emitSpy);

    const start = new Date(
      component.today.getFullYear(),
      component.today.getMonth(),
      component.today.getDate() - 10,
      14,
      30,
    );
    const end = new Date(
      component.today.getFullYear(),
      component.today.getMonth(),
      component.today.getDate() - 2,
      9,
      15,
    );

    component.onStartDateChange(start);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(component.activePreset()).toBe('CUSTOM');
    expect(host.querySelector('#badge-preset-custom')?.textContent?.trim()).toBe('Personalizado');
    expect(component.endMinDate()?.getTime()).toBe(
      new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime(),
    );

    component.onEndDateChange(end);
    fixture.detectChanges();

    expect(component.startMaxDate().getTime()).toBe(
      new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime(),
    );
    expect(emitSpy).toHaveBeenCalledTimes(2);

    component.onStartDateChange(null);
    component.onEndDateChange(null);
    fixture.detectChanges();

    expect(component.activePreset()).toBe('ALL');
    expect(component.hasActiveDateFilter()).toBe(false);
    expect(host.querySelector('#badge-preset-custom')).toBeNull();
  });

  it('should show validation error and block dateRangeChange when startDate is after endDate', async () => {
    await setupComponent();

    const rangeSpy = vi.fn();
    const invalidSpy = vi.fn();
    component.dateRangeChange.subscribe(rangeSpy);
    component.invalidStateChange.subscribe(invalidSpy);

    const earlier = new Date(2025, 0, 5);
    const later = new Date(2025, 0, 20);

    component.onEndDateChange(earlier);
    fixture.detectChanges();
    expect(rangeSpy).toHaveBeenCalledTimes(1);

    component.onStartDateChange(later);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const errorEl = host.querySelector('#dashboard-date-filter-error');

    expect(component.isDateRangeInvalid()).toBe(true);
    expect(errorEl).not.toBeNull();
    expect(errorEl?.textContent).toContain(
      'La fecha "Desde" no puede ser posterior a la fecha "Hasta".',
    );
    expect(rangeSpy).toHaveBeenCalledTimes(1);
    expect(invalidSpy).toHaveBeenLastCalledWith(true);

    // Fix range and verify emission resumes
    component.onEndDateChange(new Date(2025, 0, 25));
    fixture.detectChanges();

    expect(component.isDateRangeInvalid()).toBe(false);
    expect(host.querySelector('#dashboard-date-filter-error')).toBeNull();
    expect(rangeSpy).toHaveBeenCalledTimes(2);
    expect(invalidSpy).toHaveBeenLastCalledWith(false);
  });

  it('should reset filter state when clicking the Limpiar button', async () => {
    await setupComponent();

    const rangeSpy = vi.fn();
    component.dateRangeChange.subscribe(rangeSpy);

    component.selectPreset('LAST_30_DAYS');
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const clearButton = host.querySelector('#btn-clear-date-filter') as HTMLButtonElement;
    expect(clearButton.disabled).toBe(false);

    clearButton.click();
    fixture.detectChanges();

    expect(component.activePreset()).toBe('ALL');
    expect(component.startDate()).toBeNull();
    expect(component.endDate()).toBeNull();
    expect(component.hasActiveDateFilter()).toBe(false);
    expect(clearButton.disabled).toBe(true);
    expect(rangeSpy).toHaveBeenLastCalledWith({ startDate: null, endDate: null });
  });
});
