import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';

/**
 * Browser `BeforeInstallPromptEvent` interface fired before displaying a
 * native PWA installation prompt on Chromium-based browsers.
 */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

/**
 * PwaInstallService captures the browser's `beforeinstallprompt` event so
 * the application can surface a subtle, on-demand install action once
 * installability criteria are met.
 *
 * Lifecycle invariants:
 * - Intercepts and retains only the latest `beforeinstallprompt` event.
 * - Clears state automatically upon `appinstalled` or single-use prompt consumption.
 * - Unregisters window listeners via `DestroyRef` to prevent leaks in tests and teardown.
 */
@Injectable({ providedIn: 'root' })
export class PwaInstallService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private readonly _canInstall = signal<boolean>(false);

  /** Public read-only Signal indicating whether an install prompt is ready to trigger. */
  readonly canInstall = this._canInstall.asReadonly();

  constructor() {
    const win = this.document.defaultView;
    if (!win) {
      return;
    }

    const handleBeforeInstallPrompt = (event: Event): void => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this._canInstall.set(true);
    };

    const handleAppInstalled = (): void => {
      this.deferredPrompt = null;
      this._canInstall.set(false);
    };

    win.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    win.addEventListener('appinstalled', handleAppInstalled);

    this.destroyRef.onDestroy(() => {
      win.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      win.removeEventListener('appinstalled', handleAppInstalled);
    });
  }

  /**
   * Triggers the deferred browser PWA install prompt when available.
   *
   * @returns `true` if the user accepted installation; `false` otherwise.
   */
  async promptInstall(): Promise<boolean> {
    const promptEvent = this.deferredPrompt;
    if (!promptEvent) {
      return false;
    }

    this.deferredPrompt = null;
    this._canInstall.set(false);

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      return choice.outcome === 'accepted';
    } catch {
      return false;
    }
  }
}
