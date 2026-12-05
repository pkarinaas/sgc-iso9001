import { DOCUMENT } from '@angular/common';
import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { Router } from '@angular/router';
import { driver, type Config, type Driver, type DriveStep } from 'driver.js';
import { AuthService } from './auth.service';
import { extractRoleNames } from '../models/user.model';

export type { DriveStep } from 'driver.js';

/** Canonical route hosting the searchable document repository and reading actions. */
export const SGC_TOUR_ROUTE = '/documents/internal';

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

/** Options for launching the orchestrated SGC-ISO9001 interactive tour. */
export interface LaunchSgcTourOptions {
  /** Persist onboarding completion to the backend when the tour closes or finishes. */
  markCompletedOnExit?: boolean;
  /** Maximum milliseconds to wait for repository DOM anchors after navigation. */
  waitForDomTimeoutMs?: number;
}

/**
 * OnboardingService wraps `driver.js` behind a clean Angular Signal API so
 * feature components can launch and stop guided product tours without importing
 * the underlying library directly.
 */
@Injectable({ providedIn: 'root' })
export class OnboardingService {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly driverFactory = inject(DRIVER_FACTORY);

  private activeDriver: Driver | null = null;
  private isProgrammaticStop = false;
  private isLaunching = false;
  private launchToken = 0;

  private readonly _isTourActive = signal<boolean>(false);

  /** Public read-only Signal indicating whether an onboarding tour is currently active. */
  readonly isTourActive = this._isTourActive.asReadonly();

  /**
   * Navigates to the document repository if needed, waits briefly for DOM anchors,
   * and launches the role-aware SGC-ISO9001 onboarding tour (6–7 steps tailored by role).
   *
   * Concurrency invariant: Uses a monotonically increasing `launchToken` so calling
   * `stopTour()` while awaiting navigation or DOM anchors aborts any pending launch cleanly.
   *
   * @param options - Controls first-login persistence (`markCompletedOnExit`) and DOM wait timeout.
   */
  async launchSgcTour(options?: LaunchSgcTourOptions): Promise<void> {
    if (this._isTourActive() || this.isLaunching) {
      return;
    }

    this.isLaunching = true;
    const currentToken = ++this.launchToken;

    try {
      const currentPath = this.router.url.split('?')[0].split('#')[0];
      if (currentPath !== SGC_TOUR_ROUTE) {
        await this.router.navigate([SGC_TOUR_ROUTE]);
      }

      if (currentToken !== this.launchToken) {
        return;
      }

      await this.waitForRepositoryAnchors(options?.waitForDomTimeoutMs ?? 1500, currentToken);

      if (currentToken !== this.launchToken) {
        return;
      }

      const steps = this.buildSgcTourSteps();
      this.startTour(steps, {
        onCompleteOrDismiss: () => {
          if (
            options?.markCompletedOnExit === true &&
            typeof this.authService.hasCompletedOnboarding === 'function' &&
            !this.authService.hasCompletedOnboarding() &&
            typeof this.authService.completeOnboarding === 'function'
          ) {
            void this.authService.completeOnboarding();
          }
        },
      });
    } finally {
      this.isLaunching = false;
    }
  }

  /**
   * Starts an interactive guided tour over the subset of `steps` whose target
   * elements currently exist in the DOM (plus modal/unanchored steps).
   *
   * @param steps - Ordered `driver.js` step definitions to filter and display.
   * @param options - Optional completion/dismissal callback invoked only on user close (never on `stopTour()`).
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
   * Safely destroys any active `driver.js` instance, invalidates pending async launches,
   * and resets `isTourActive` without firing user completion callbacks.
   */
  stopTour(): void {
    this.launchToken++;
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

  private getCurrentUserRoles(): string[] {
    const signalRoles =
      typeof this.authService.userRoles === 'function' ? this.authService.userRoles() : [];
    if (Array.isArray(signalRoles) && signalRoles.length > 0) {
      return signalRoles.map((role) => role.trim().toUpperCase()).filter(Boolean);
    }

    const currentUser =
      typeof this.authService.currentUser === 'function' ? this.authService.currentUser() : null;
    const extracted = extractRoleNames(currentUser);
    if (extracted.length > 0) {
      return extracted;
    }

    const legacyRole =
      typeof this.authService.userRole === 'function' ? this.authService.userRole() : null;
    return legacyRole?.trim() ? [legacyRole.trim().toUpperCase()] : [];
  }

  /**
   * Builds role-filtered onboarding steps (6 steps for standard readers/reviewers/approvers;
   * 7 steps when upload actions are enabled for ADMIN or EDITOR) with responsive DOM fallbacks.
   */
  private buildSgcTourSteps(): DriveStep[] {
    const roles = this.getCurrentUserRoles();
    const hasUploadRole = roles.includes('ADMIN') || roles.includes('EDITOR');
    const hasWorkflowOnlyRole =
      !hasUploadRole && (roles.includes('REVIEWER') || roles.includes('APPROVER'));
    const isReaderOnly = !hasUploadRole && !hasWorkflowOnlyRole;

    const readingEyeDescription =
      'Hacé clic en el ícono del ojo para visualizar el documento y registrar tu confirmación de lectura obligatoria cuando corresponda.';

    let readingStep: DriveStep;
    if (this.hasAvailableElement('[data-tour="document-read-eye"]')) {
      readingStep = {
        element: '[data-tour="document-read-eye"]',
        popover: {
          title: 'Lectura y acuse de recibo',
          description: readingEyeDescription,
          side: 'left',
        },
      };
    } else if (this.hasAvailableElement('[data-tour="repository-table"]')) {
      readingStep = {
        element: '[data-tour="repository-table"]',
        popover: {
          title: 'Lectura y acuse de recibo',
          description: readingEyeDescription,
          side: 'top',
        },
      };
    } else {
      readingStep = {
        popover: {
          title: 'Lectura y acuse de recibo',
          description: readingEyeDescription,
        },
      };
    }

    const steps: DriveStep[] = [
      {
        popover: {
          title: 'Bienvenido al SGC-ISO9001',
          description:
            'Este breve recorrido te mostrará las herramientas habilitadas para tu rol: navegación por módulos, búsqueda de documentación controlada, notificaciones y confirmaciones de lectura.',
        },
      },
      {
        element: '[data-tour="sidebar-nav"]',
        popover: {
          title: 'Menú de navegación',
          description: isReaderOnly
            ? 'Desde aquí accedés al Dashboard y al Repositorio Documental con los documentos vigentes de tus procesos.'
            : 'Desde aquí accedés a los módulos habilitados según tu rol: Dashboard, Repositorio Documental, Reportes y gestión del SGC.',
          side: 'right',
        },
      },
      {
        element: '[data-tour="repository-search"]',
        popover: {
          title: 'Buscador y filtros',
          description:
            'Buscá rápidamente por código o título y combiná filtros de proceso, estado o fecha para localizar la documentación controlada.',
          side: 'bottom',
        },
      },
    ];

    if (hasUploadRole) {
      const hasUploadButton = this.hasAvailableElement('[data-tour="repository-upload-btn"]');
      steps.push({
        ...(hasUploadButton ? { element: '[data-tour="repository-upload-btn"]' } : {}),
        popover: {
          title: 'Subir y versionar documentos',
          description:
            'Usá este botón para cargar nuevos documentos controlados en borrador e iniciar nuevas versiones dentro de los procesos asignados.',
          ...(hasUploadButton ? { side: 'bottom' as const, align: 'end' as const } : {}),
        },
      });
    } else if (hasWorkflowOnlyRole) {
      const hasTable = this.hasAvailableElement('[data-tour="repository-table"]');
      steps.push({
        ...(hasTable ? { element: '[data-tour="repository-table"]' } : {}),
        popover: {
          title: 'Flujo de revisión y aprobación',
          description:
            'Desde el Listado Maestro podés filtrar documentos pendientes de revisión o aprobación para evaluarlos, emitir observaciones o aprobar su vigencia.',
          ...(hasTable ? { side: 'top' as const } : {}),
        },
      });
    }

    steps.push(
      readingStep,
      {
        element: '[data-tour="topbar-notifications"]',
        popover: {
          title: 'Notificaciones del SGC',
          description: isReaderOnly
            ? 'La campanita te avisa cuando se publican nuevos documentos vigentes o tenés confirmaciones de lectura pendientes.'
            : 'La campanita te avisa en tiempo real sobre documentos pendientes de revisión o aprobación, cambios de estado y lecturas obligatorias.',
          side: 'bottom',
          align: 'end',
        },
      },
      {
        element: '[data-tour="topbar-help"]',
        popover: {
          title: 'Centro de ayuda',
          description:
            'Podés volver a iniciar este tutorial, consultar las Preguntas Frecuentes o revisar los Términos de Uso desde este menú.',
          side: 'bottom',
          align: 'end',
        },
      },
    );

    return steps;
  }

  private async waitForRepositoryAnchors(timeoutMs: number, token: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;

    while (token === this.launchToken) {
      const hasSearch = this.hasAvailableElement('[data-tour="repository-search"]');
      const hasEye = this.hasAvailableElement('[data-tour="document-read-eye"]');
      const isTableLoading =
        this.document.querySelector('[data-tour="repository-table"] .p-datatable-mask') !== null;

      if (hasSearch && (hasEye || !isTableLoading)) {
        return;
      }

      if (Date.now() >= deadline) {
        return;
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50);
      });
    }
  }

  private hasAvailableElement(selector: string): boolean {
    const element = this.document.querySelector(selector);
    return element !== null && element.closest('.sidebar--hidden') === null;
  }

  private filterAvailableSteps(steps: readonly DriveStep[]): DriveStep[] {
    return steps.filter((step) => {
      const target = step.element;
      if (!target) {
        return true;
      }
      if (typeof target === 'string') {
        return this.hasAvailableElement(target);
      }
      if (typeof target === 'function') {
        const resolved = target();
        return Boolean(resolved) && resolved.closest('.sidebar--hidden') === null;
      }
      return target.isConnected && target.closest('.sidebar--hidden') === null;
    });
  }
}
