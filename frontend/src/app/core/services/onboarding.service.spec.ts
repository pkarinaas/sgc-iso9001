import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Config, Driver, DriveStep } from 'driver.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { DRIVER_FACTORY, OnboardingService, SGC_TOUR_ROUTE } from './onboarding.service';

describe('OnboardingService', () => {
  let service: OnboardingService;
  let router: Router;
  let capturedConfig: Config | undefined;
  let mockDriver: { drive: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
  let driverFactorySpy: ReturnType<typeof vi.fn>;
  let authServiceMock: {
    hasCompletedOnboarding: ReturnType<typeof signal<boolean>>;
    userRoles: ReturnType<typeof signal<string[]>>;
    completeOnboarding: ReturnType<typeof vi.fn>;
  };

  function appendTourAnchors(includeEye = true, includeTable = true, includeUpload = true): void {
    const sidebar = document.createElement('nav');
    sidebar.setAttribute('data-tour', 'sidebar-nav');
    document.body.appendChild(sidebar);

    const search = document.createElement('input');
    search.setAttribute('data-tour', 'repository-search');
    document.body.appendChild(search);

    if (includeUpload) {
      const uploadBtn = document.createElement('button');
      uploadBtn.setAttribute('data-tour', 'repository-upload-btn');
      document.body.appendChild(uploadBtn);
    }

    if (includeTable) {
      const table = document.createElement('div');
      table.setAttribute('data-tour', 'repository-table');
      if (includeEye) {
        const eyeBtn = document.createElement('button');
        eyeBtn.setAttribute('data-tour', 'document-read-eye');
        table.appendChild(eyeBtn);
      }
      document.body.appendChild(table);
    }

    const notificationsBtn = document.createElement('button');
    notificationsBtn.setAttribute('data-tour', 'topbar-notifications');
    document.body.appendChild(notificationsBtn);

    const helpBtn = document.createElement('button');
    helpBtn.setAttribute('data-tour', 'topbar-help');
    document.body.appendChild(helpBtn);
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    capturedConfig = undefined;

    authServiceMock = {
      hasCompletedOnboarding: signal<boolean>(false),
      userRoles: signal<string[]>(['READER']),
      completeOnboarding: vi.fn().mockResolvedValue(undefined),
    };

    mockDriver = {
      drive: vi.fn(),
      destroy: vi.fn(() => {
        capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, {
          config: capturedConfig,
          state: {},
          driver: mockDriver as unknown as Driver,
          index: 0,
          reason: 'api',
        });
      }),
    };

    driverFactorySpy = vi.fn((config?: Config) => {
      capturedConfig = config;
      return mockDriver as unknown as Driver;
    });

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        OnboardingService,
        { provide: AuthService, useValue: authServiceMock },
        { provide: DRIVER_FACTORY, useValue: driverFactorySpy },
      ],
    });

    service = TestBed.inject(OnboardingService);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  it('should initialize with isTourActive set to false', () => {
    expect(service.isTourActive()).toBe(false);
  });

  it('should configure SGC Spanish defaults, activate signal, and drive the tour', () => {
    const target = document.createElement('div');
    target.id = 'tour-target';
    document.body.appendChild(target);

    const steps: DriveStep[] = [
      {
        element: '#tour-target',
        popover: { title: 'Bienvenido', description: 'Explorá el sistema' },
      },
    ];

    service.startTour(steps);

    expect(driverFactorySpy).toHaveBeenCalledTimes(1);
    expect(capturedConfig?.nextBtnText).toBe('Siguiente');
    expect(capturedConfig?.prevBtnText).toBe('Anterior');
    expect(capturedConfig?.doneBtnText).toBe('Finalizar');
    expect(capturedConfig?.showProgress).toBe(true);
    expect(capturedConfig?.progressText).toBe('Paso {{current}} de {{total}}');
    expect(capturedConfig?.allowClose).toBe(true);
    expect(capturedConfig?.animate).toBe(true);
    expect(capturedConfig?.overlayOpacity).toBe(0.55);
    expect(capturedConfig?.popoverClass).toBe('sgc-onboarding-popover');
    expect(capturedConfig?.steps).toEqual(steps);

    expect(mockDriver.drive).toHaveBeenCalledTimes(1);
    expect(service.isTourActive()).toBe(true);
  });

  it('should filter out missing DOM target steps and skip starting when no valid steps remain', () => {
    const existingEl = document.createElement('button');
    existingEl.id = 'existing-target';
    document.body.appendChild(existingEl);

    // All missing -> does not instantiate driver
    service.startTour([
      { element: '#non-existent-1', popover: { title: 'Missing' } },
      { element: '#non-existent-2', popover: { title: 'Missing 2' } },
    ]);
    expect(driverFactorySpy).not.toHaveBeenCalled();
    expect(service.isTourActive()).toBe(false);

    // Mixed existing, unanchored, and missing -> keeps only available steps
    const steps: DriveStep[] = [
      { popover: { title: 'Intro' } },
      { element: '#missing-step', popover: { title: 'Skip me' } },
      { element: '#existing-target', popover: { title: 'Valid' } },
    ];
    service.startTour(steps);

    expect(driverFactorySpy).toHaveBeenCalledTimes(1);
    expect(capturedConfig?.steps).toHaveLength(2);
    expect(capturedConfig?.steps?.map((s) => s.popover?.title)).toEqual(['Intro', 'Valid']);
  });

  it('should reset isTourActive and invoke onCompleteOrDismiss once when driver is destroyed', () => {
    const onCompleteOrDismiss = vi.fn();

    service.startTour([{ popover: { title: 'Bienvenida' } }], { onCompleteOrDismiss });
    expect(service.isTourActive()).toBe(true);

    const hookOpts = {
      config: capturedConfig ?? {},
      state: {},
      driver: mockDriver as unknown as Driver,
      index: 0,
      reason: 'done' as const,
    };

    capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, hookOpts);
    capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, hookOpts);

    expect(service.isTourActive()).toBe(false);
    expect(onCompleteOrDismiss).toHaveBeenCalledTimes(1);
  });

  it('should safely destroy an active tour on stopTour and handle calls when inactive', () => {
    // No-op when inactive
    expect(() => service.stopTour()).not.toThrow();
    expect(service.isTourActive()).toBe(false);

    const onCompleteOrDismiss = vi.fn();
    service.startTour([{ popover: { title: 'Bienvenida' } }], { onCompleteOrDismiss });
    expect(service.isTourActive()).toBe(true);

    service.stopTour();

    expect(mockDriver.destroy).toHaveBeenCalledTimes(1);
    expect(service.isTourActive()).toBe(false);
    expect(onCompleteOrDismiss).not.toHaveBeenCalled();
  });

  describe('launchSgcTour orchestration', () => {
    it('should build 6 role-tailored steps for READER including notifications and excluding upload/workflow steps', async () => {
      authServiceMock.userRoles.set(['READER']);
      appendTourAnchors(true, true, false);

      await service.launchSgcTour({ markCompletedOnExit: true, waitForDomTimeoutMs: 50 });

      expect(router.navigate).toHaveBeenCalledWith([SGC_TOUR_ROUTE]);
      expect(driverFactorySpy).toHaveBeenCalledTimes(1);

      const steps = capturedConfig?.steps ?? [];
      expect(steps).toHaveLength(6);
      expect(steps[0].element).toBeUndefined();
      expect(steps[0].popover?.title).toBe('Bienvenido al SGC-ISO9001');

      expect(steps[1].element).toBe('[data-tour="sidebar-nav"]');
      expect(steps[1].popover?.title).toBe('Menú de navegación');
      expect(steps[1].popover?.description).toContain('documentos vigentes de tus procesos');
      expect(steps[1].popover?.side).toBe('right');

      expect(steps[2].element).toBe('[data-tour="repository-search"]');
      expect(steps[2].popover?.title).toBe('Buscador y filtros');
      expect(steps[2].popover?.side).toBe('bottom');

      expect(steps[3].element).toBe('[data-tour="document-read-eye"]');
      expect(steps[3].popover?.title).toBe('Lectura y acuse de recibo');
      expect(steps[3].popover?.side).toBe('left');

      expect(steps[4].element).toBe('[data-tour="topbar-notifications"]');
      expect(steps[4].popover?.title).toBe('Notificaciones del SGC');
      expect(steps[4].popover?.description).toContain('nuevos documentos vigentes');
      expect(steps[4].popover?.side).toBe('bottom');
      expect(steps[4].popover?.align).toBe('end');

      expect(steps[5].element).toBe('[data-tour="topbar-help"]');
      expect(steps[5].popover?.title).toBe('Centro de ayuda');
      expect(steps[5].popover?.side).toBe('bottom');
      expect(steps[5].popover?.align).toBe('end');

      expect(steps.some((s) => s.element === '[data-tour="repository-upload-btn"]')).toBe(false);
      expect(steps.some((s) => s.popover?.title === 'Flujo de revisión y aprobación')).toBe(false);

      capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, {
        config: capturedConfig ?? {},
        state: {},
        driver: mockDriver as unknown as Driver,
        index: 5,
        reason: 'done',
      });

      expect(authServiceMock.completeOnboarding).toHaveBeenCalledTimes(1);
    });

    it('should build 7 steps including repository-upload-btn and notifications for ADMIN and EDITOR', async () => {
      for (const role of ['EDITOR', 'ADMIN']) {
        service.stopTour();
        driverFactorySpy.mockClear();
        authServiceMock.userRoles.set([role]);
        document.body.innerHTML = '';
        appendTourAnchors(true, true, true);

        await service.launchSgcTour({ markCompletedOnExit: false, waitForDomTimeoutMs: 50 });

        const steps = capturedConfig?.steps ?? [];
        expect(steps).toHaveLength(7);
        expect(steps[1].popover?.description).toContain('gestión del SGC');
        expect(steps[3].element).toBe('[data-tour="repository-upload-btn"]');
        expect(steps[3].popover?.title).toBe('Subir y versionar documentos');
        expect(steps[3].popover?.side).toBe('bottom');
        expect(steps[3].popover?.align).toBe('end');
        expect(steps[4].element).toBe('[data-tour="document-read-eye"]');
        expect(steps[5].element).toBe('[data-tour="topbar-notifications"]');
        expect(steps[5].popover?.description).toContain('pendientes de revisión o aprobación');
        expect(steps[6].element).toBe('[data-tour="topbar-help"]');
      }
    });

    it('should build 7 steps including review/approval workflow step without upload button for REVIEWER and APPROVER', async () => {
      for (const role of ['REVIEWER', 'APPROVER']) {
        service.stopTour();
        driverFactorySpy.mockClear();
        authServiceMock.userRoles.set([role]);
        document.body.innerHTML = '';
        appendTourAnchors(true, true, true);

        await service.launchSgcTour({ markCompletedOnExit: false, waitForDomTimeoutMs: 50 });

        const steps = capturedConfig?.steps ?? [];
        expect(steps).toHaveLength(7);
        expect(steps[3].element).toBe('[data-tour="repository-table"]');
        expect(steps[3].popover?.title).toBe('Flujo de revisión y aprobación');
        expect(steps[3].popover?.side).toBe('top');
        expect(steps[4].element).toBe('[data-tour="document-read-eye"]');
        expect(steps[5].element).toBe('[data-tour="topbar-notifications"]');
        expect(steps[5].popover?.description).toContain('pendientes de revisión o aprobación');
        expect(steps.some((s) => s.element === '[data-tour="repository-upload-btn"]')).toBe(false);
      }
    });

    it('should fall back reading step to [data-tour="repository-table"] or centered modal when no document rows exist', async () => {
      authServiceMock.userRoles.set(['READER']);

      // Fallback to repository-table when eye icon is absent
      appendTourAnchors(false, true, false);
      await service.launchSgcTour({ markCompletedOnExit: false, waitForDomTimeoutMs: 50 });

      expect(capturedConfig?.steps).toHaveLength(6);
      expect(capturedConfig?.steps?.[3].element).toBe('[data-tour="repository-table"]');
      expect(capturedConfig?.steps?.[3].popover?.side).toBe('top');
      expect(capturedConfig?.steps?.[3].popover?.title).toBe('Lectura y acuse de recibo');

      service.stopTour();
      document.body.innerHTML = '';

      // Fallback to centered step when table wrapper is also absent
      appendTourAnchors(false, false, false);
      await service.launchSgcTour({ markCompletedOnExit: false, waitForDomTimeoutMs: 50 });

      expect(capturedConfig?.steps).toHaveLength(6);
      expect(capturedConfig?.steps?.[3].element).toBeUndefined();
      expect(capturedConfig?.steps?.[3].popover?.title).toBe('Lectura y acuse de recibo');
    });

    it('should guard against double-launching and avoid calling completeOnboarding when markCompletedOnExit is false or already completed', async () => {
      appendTourAnchors(true, true, false);

      await service.launchSgcTour({ markCompletedOnExit: false, waitForDomTimeoutMs: 50 });
      expect(driverFactorySpy).toHaveBeenCalledTimes(1);

      // Second launch while active is ignored
      await service.launchSgcTour({ markCompletedOnExit: true, waitForDomTimeoutMs: 50 });
      expect(driverFactorySpy).toHaveBeenCalledTimes(1);

      capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, {
        config: capturedConfig ?? {},
        state: {},
        driver: mockDriver as unknown as Driver,
        index: 0,
        reason: 'close',
      });
      expect(authServiceMock.completeOnboarding).not.toHaveBeenCalled();

      // When already completed, exiting even with markCompletedOnExit: true does not re-call RPC
      authServiceMock.hasCompletedOnboarding.set(true);
      await service.launchSgcTour({ markCompletedOnExit: true, waitForDomTimeoutMs: 50 });
      capturedConfig?.onDestroyed?.(undefined, {} as DriveStep, {
        config: capturedConfig ?? {},
        state: {},
        driver: mockDriver as unknown as Driver,
        index: 5,
        reason: 'done',
      });
      expect(authServiceMock.completeOnboarding).not.toHaveBeenCalled();
    });
  });
});
