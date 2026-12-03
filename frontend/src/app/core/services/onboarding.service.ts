import { DOCUMENT } from '@angular/common';
import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { driver, type Config, type Driver, type DriveStep } from 'driver.js';

export type { DriveStep } from 'driver.js';

/** Factory signature creating a configured `driver.js` instance. */
export type DriverFactory = (config?: Config) => Driver;

/** Injection token wrapping `driver.js` instantiation for testability. */
export const DRIVER_FACTORY = new InjectionToken<DriverFactory>('DRIVER_FACTORY', {
  providedIn: 'root',
  factory: () => driver,
});

/** Options controlling interactive onboarding tour lifecycle callbacks. */
export interface OnboardingTourOptions {
  /** Invoked once when the active tour completes or is dismissed by the user. */
  onCompleteOrDismiss?: () => void;
}

/**
 * OnboardingService wraps `driver.js` behind a clean Angular Signal API so
 * feature components can launch and stop guided product tours without importing
 * the underlying library directly.
 */
@Injectable({ providedIn: 'root' })
export class OnboardingService {
  private readonly document = inject(DOCUMENT);
  private readonly driverFactory = inject(DRIVER_FACTORY);

  private activeDriver: Driver | null = null;
  private isProgrammaticStop = false;

  private readonly _isTourActive = signal<boolean>(false);

  /** Public read-only Signal indicating whether an onboarding tour is currently active. */
  readonly isTourActive = this._isTourActive.asReadonly();

  /**
   * Starts an interactive guided tour over the subset of `steps` whose target
   * elements currently exist in the DOM (plus modal/unanchored steps).
   */
  startTour(steps: readonly DriveStep[], options?: OnboardingTourOptions): void {
    const validSteps = this.filterAvailableSteps(steps);
    if (validSteps.length === 0) {
      return;
    }

    this.stopTour();

    let settled = false;
    const config: Config = {
      steps: validSteps,
      nextBtnText: 'Siguiente',
      prevBtnText: 'Anterior',
      doneBtnText: 'Finalizar',
      showProgress: true,
      progressText: 'Paso {{current}} de {{total}}',
      allowClose: true,
      animate: true,
      overlayOpacity: 0.55,
      popoverClass: 'sgc-onboarding-popover',
      onDestroyed: () => {
        this.activeDriver = null;
        this._isTourActive.set(false);

        if (settled || this.isProgrammaticStop) {
          return;
        }
        settled = true;
        options?.onCompleteOrDismiss?.();
      },
    };

    const instance = this.driverFactory(config);
    this.activeDriver = instance;
    this._isTourActive.set(true);
    instance.drive();
  }

  /**
   * Safely destroys any active `driver.js` instance and resets `isTourActive`.
   */
  stopTour(): void {
    const instance = this.activeDriver;
    this.activeDriver = null;
    this._isTourActive.set(false);

    if (!instance) {
      return;
    }

    this.isProgrammaticStop = true;
    try {
      instance.destroy();
    } finally {
      this.isProgrammaticStop = false;
    }
  }

  private filterAvailableSteps(steps: readonly DriveStep[]): DriveStep[] {
    return steps.filter((step) => {
      const target = step.element;
      if (!target) {
        return true;
      }
      if (typeof target === 'string') {
        return this.document.querySelector(target) !== null;
      }
      if (typeof target === 'function') {
        return Boolean(target());
      }
      return target.isConnected;
    });
  }
}
