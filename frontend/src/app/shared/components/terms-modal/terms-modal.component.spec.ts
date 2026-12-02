import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Dialog } from 'primeng/dialog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_TERMS_VERSION,
  LEGAL_DOCUMENT_GROUPS,
  TERMS_AND_PRIVACY_SECTIONS,
} from '../../constants/terms-and-privacy.constants';
import { TermsModalComponent, type TermsModalMode } from './terms-modal.component';

describe('TermsModalComponent', () => {
  let fixture: ComponentFixture<TermsModalComponent>;
  let component: TermsModalComponent;

  interface SetupOptions {
    visible?: boolean;
    mode?: TermsModalMode;
    submitting?: boolean;
    errorMessage?: string | null;
    acceptedAt?: string | null;
    acceptedVersion?: string | null;
  }

  async function setupComponent(options: SetupOptions = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [TermsModalComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(TermsModalComponent);
    component = fixture.componentInstance;

    component.mode = options.mode ?? 'readonly';
    component.submitting = options.submitting ?? false;
    component.errorMessage = options.errorMessage ?? null;
    component.acceptedAt = options.acceptedAt ?? null;
    component.acceptedVersion = options.acceptedVersion ?? null;
    component.visible = options.visible ?? true;

    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    fixture?.destroy();
  });

  it('should render the updated header title, version pill, two separated document blocks, and all 8 clauses', async () => {
    await setupComponent({ visible: true, mode: 'readonly' });

    const titleEl = document.body.querySelector('#terms-modal-title');
    const versionEl = document.body.querySelector('#terms-modal-version');
    const bodyEl = document.body.querySelector('#terms-modal-body');

    expect(titleEl?.textContent?.trim()).toBe('Términos de Uso y Privacidad');
    expect(versionEl?.textContent).toContain(`Versión ${CURRENT_TERMS_VERSION}`);
    expect(LEGAL_DOCUMENT_GROUPS).toHaveLength(2);
    expect(TERMS_AND_PRIVACY_SECTIONS).toHaveLength(8);

    const termsGroup = document.body.querySelector('#terms-group-terms-of-use');
    const privacyGroup = document.body.querySelector('#terms-group-privacy-policy');
    expect(termsGroup?.textContent).toContain('Términos y Condiciones de Uso');
    expect(privacyGroup?.textContent).toContain('Política de Privacidad y Protección de Datos');

    for (const group of LEGAL_DOCUMENT_GROUPS) {
      for (const section of group.sections) {
        const sectionEl = document.body.querySelector(
          `#terms-section-${group.id}-${section.number}`,
        );
        expect(sectionEl).toBeTruthy();
        expect(sectionEl?.textContent).toContain(section.title);
      }
    }

    expect(bodyEl?.textContent).toContain('Ley 11.723');
    expect(bodyEl?.textContent).toContain('Ley 25.326');
  });

  it('should configure blocking mode as non-closable, gate Accept on consent checkbox, and emit events', async () => {
    await setupComponent({ visible: true, mode: 'blocking' });

    const dialogInstance = fixture.debugElement.query(By.directive(Dialog))
      .componentInstance as Dialog;
    expect(dialogInstance.closable()).toBe(false);
    expect(dialogInstance.closeOnEscape()).toBe(false);
    expect(dialogInstance.dismissableMask()).toBe(false);

    const acceptSpy = vi.fn();
    const declineSpy = vi.fn();
    component.accepted.subscribe(acceptSpy);
    component.declinedLogout.subscribe(declineSpy);

    const acceptBtn = document.body.querySelector('#btn-terms-accept') as HTMLButtonElement | null;
    const declineBtn = document.body.querySelector(
      '#btn-terms-decline-logout',
    ) as HTMLButtonElement | null;
    const checkboxInput = document.body.querySelector(
      '#terms-consent-checkbox',
    ) as HTMLInputElement | null;

    expect(checkboxInput).toBeTruthy();
    expect(acceptBtn?.disabled).toBe(true);
    expect(declineBtn?.disabled).toBe(false);

    // Attempt direct click while unchecked must not emit
    component.onAccept();
    expect(acceptSpy).not.toHaveBeenCalled();

    // Check consent checkbox and accept
    component.consentChecked.set(true);
    fixture.detectChanges();

    expect(acceptBtn?.disabled).toBe(false);
    acceptBtn?.click();
    expect(acceptSpy).toHaveBeenCalledOnce();

    // Blocking dismissal via PrimeNG dialog visibleChange(false) must be ignored
    const visibleSpy = vi.fn();
    component.visibleChange.subscribe(visibleSpy);
    component.onDialogVisibleChange(false);
    expect(visibleSpy).not.toHaveBeenCalled();
    expect(component.visible).toBe(true);

    // Decline / sign out button emits declinedLogout
    declineBtn?.click();
    expect(declineSpy).toHaveBeenCalledOnce();
  });

  it('should disable actions while submitting, display errorMessage, and reset checkbox on reopen', async () => {
    await setupComponent({
      visible: true,
      mode: 'blocking',
      submitting: true,
      errorMessage: 'No pudimos registrar tu aceptación.',
    });

    const errorEl = document.body.querySelector('#terms-modal-error');
    const acceptBtn = document.body.querySelector('#btn-terms-accept') as HTMLButtonElement;
    const declineBtn = document.body.querySelector(
      '#btn-terms-decline-logout',
    ) as HTMLButtonElement;

    expect(errorEl?.textContent).toContain('No pudimos registrar tu aceptación.');
    expect(acceptBtn.disabled).toBe(true);
    expect(declineBtn.disabled).toBe(true);

    // Check checkbox, toggle visible off and back on, and verify checkbox resets to false
    component.consentChecked.set(true);
    component.visible = false;
    fixture.detectChanges();
    component.visible = true;
    fixture.detectChanges();

    expect(component.consentChecked()).toBe(false);
  });

  it('should render readonly mode as closable without checkbox and emit closed on Cerrar', async () => {
    await setupComponent({
      visible: true,
      mode: 'readonly',
      acceptedAt: '2026-12-01T15:30:00.000Z',
      acceptedVersion: '1.0',
    });

    const dialogInstance = fixture.debugElement.query(By.directive(Dialog))
      .componentInstance as Dialog;
    expect(dialogInstance.closable()).toBe(true);
    expect(dialogInstance.closeOnEscape()).toBe(true);
    expect(dialogInstance.dismissableMask()).toBe(true);

    expect(document.body.querySelector('#terms-consent-checkbox')).toBeNull();
    expect(document.body.querySelector('#btn-terms-accept')).toBeNull();
    expect(document.body.querySelector('#btn-terms-decline-logout')).toBeNull();

    const badge = document.body.querySelector('#terms-accepted-badge');
    expect(badge).toBeTruthy();
    expect(badge?.textContent).toContain('Aceptado el 01/12/2026 · Versión 1.0');

    const visibleSpy = vi.fn();
    const closedSpy = vi.fn();
    component.visibleChange.subscribe(visibleSpy);
    component.closed.subscribe(closedSpy);

    const closeBtn = document.body.querySelector('#btn-terms-close') as HTMLButtonElement;
    closeBtn.click();
    fixture.detectChanges();

    expect(visibleSpy).toHaveBeenCalledWith(false);
    expect(closedSpy).toHaveBeenCalledOnce();
    expect(component.visible).toBe(false);
  });

  it('should omit the accepted badge in readonly mode when acceptedAt is null or invalid', async () => {
    await setupComponent({
      visible: true,
      mode: 'readonly',
      acceptedAt: null,
    });

    expect(document.body.querySelector('#terms-accepted-badge')).toBeNull();

    component.acceptedAt = 'invalid-date';
    fixture.detectChanges();
    expect(component.formattedAcceptedDate).toBeNull();
  });
});
