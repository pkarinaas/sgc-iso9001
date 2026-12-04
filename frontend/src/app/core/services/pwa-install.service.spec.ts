import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type BeforeInstallPromptEvent, PwaInstallService } from './pwa-install.service';

describe('PwaInstallService', () => {
  let service: PwaInstallService;

  function createPromptEvent(
    outcome: 'accepted' | 'dismissed' = 'accepted',
    shouldReject = false,
  ): {
    event: BeforeInstallPromptEvent;
    preventDefaultSpy: ReturnType<typeof vi.fn>;
    promptSpy: ReturnType<typeof vi.fn>;
  } {
    const preventDefaultSpy = vi.fn();
    const promptSpy = shouldReject
      ? vi.fn().mockRejectedValue(new Error('Prompt failed'))
      : vi.fn().mockResolvedValue(undefined);

    const event = new Event('beforeinstallprompt', {
      cancelable: true,
    }) as unknown as BeforeInstallPromptEvent;

    Object.defineProperty(event, 'preventDefault', {
      value: preventDefaultSpy,
      configurable: true,
    });
    Object.defineProperty(event, 'platforms', {
      value: ['web'],
      configurable: true,
    });
    Object.defineProperty(event, 'prompt', {
      value: promptSpy,
      configurable: true,
    });
    Object.defineProperty(event, 'userChoice', {
      value: Promise.resolve({ outcome, platform: 'web' }),
      configurable: true,
    });

    return { event, preventDefaultSpy, promptSpy };
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [PwaInstallService],
    });
    service = TestBed.inject(PwaInstallService);
  });

  it('should initialize with canInstall false and return false from promptInstall when no prompt is cached', async () => {
    expect(service.canInstall()).toBe(false);
    await expect(service.promptInstall()).resolves.toBe(false);
  });

  it('should capture beforeinstallprompt, expose canInstall true, and return true when user accepts', async () => {
    const { event, preventDefaultSpy, promptSpy } = createPromptEvent('accepted');
    window.dispatchEvent(event);

    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
    expect(service.canInstall()).toBe(true);

    const accepted = await service.promptInstall();

    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(accepted).toBe(true);
    expect(service.canInstall()).toBe(false);
  });

  it('should return false when user dismisses or prompt throws, and clear cached prompt', async () => {
    const dismissed = createPromptEvent('dismissed');
    window.dispatchEvent(dismissed.event);
    expect(service.canInstall()).toBe(true);

    await expect(service.promptInstall()).resolves.toBe(false);
    expect(service.canInstall()).toBe(false);

    const failed = createPromptEvent('accepted', true);
    window.dispatchEvent(failed.event);
    expect(service.canInstall()).toBe(true);

    await expect(service.promptInstall()).resolves.toBe(false);
    expect(service.canInstall()).toBe(false);
  });

  it('should reset canInstall and clear deferred prompt when appinstalled event fires', async () => {
    const { event } = createPromptEvent('accepted');
    window.dispatchEvent(event);
    expect(service.canInstall()).toBe(true);

    window.dispatchEvent(new Event('appinstalled'));
    expect(service.canInstall()).toBe(false);
    await expect(service.promptInstall()).resolves.toBe(false);
  });
});
