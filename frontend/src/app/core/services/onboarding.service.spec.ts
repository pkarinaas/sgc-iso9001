import { TestBed } from '@angular/core/testing';
import type { Config, Driver, DriveStep } from 'driver.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DRIVER_FACTORY, OnboardingService } from './onboarding.service';

describe('OnboardingService', () => {
  let service: OnboardingService;
  let capturedConfig: Config | undefined;
  let mockDriver: { drive: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
  let driverFactorySpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = '';
    capturedConfig = undefined;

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
        OnboardingService,
        { provide: DRIVER_FACTORY, useValue: driverFactorySpy },
      ],
    });

    service = TestBed.inject(OnboardingService);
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
});
