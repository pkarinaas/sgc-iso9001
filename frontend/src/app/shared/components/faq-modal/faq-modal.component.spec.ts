import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import type { User } from '../../../core/models/user.model';
import {
  FAQ_ITEMS,
  SUPPORT_CONTACT_EMAIL,
  SUPPORT_MAILTO_HREF,
} from '../../constants/faq.constants';
import { FaqModalComponent } from './faq-modal.component';

describe('FaqModalComponent', () => {
  let fixture: ComponentFixture<FaqModalComponent>;
  let component: FaqModalComponent;
  let authServiceMock: {
    userRoles: ReturnType<typeof signal<string[]>>;
    userRole: ReturnType<typeof signal<string | null>>;
    currentUser: ReturnType<typeof signal<Partial<User> | null>>;
  };

  beforeEach(async () => {
    authServiceMock = {
      userRoles: signal<string[]>(['READER']),
      userRole: signal<string | null>('READER'),
      currentUser: signal<Partial<User> | null>({
        id: 'usr-1',
        full_name: 'Lector SGC',
        email: 'lector@empresa.com',
        roleNames: ['READER'],
      }),
    };

    await TestBed.configureTestingModule({
      imports: [FaqModalComponent],
      providers: [provideNoopAnimations(), { provide: AuthService, useValue: authServiceMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(FaqModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fixture?.destroy();
    document.body.querySelectorAll('.faq-modal-dialog').forEach((el) => el.remove());
  });

  it('should show only the 5 general FAQ items plus Contactanos panel for READER', () => {
    expect(component.visibleFaqItems().map((item) => item.id)).toEqual([
      'search-documents',
      'reading-acknowledgement',
      'notifications',
      'password-recovery',
      'cloud-backup-session-security',
    ]);

    expect(document.body.querySelector('#faq-modal-title')?.textContent?.trim()).toBe(
      'Preguntas Frecuentes',
    );
    expect(document.body.querySelector('#faq-panel-upload-version-documents')).toBeNull();
    expect(document.body.querySelector('#faq-panel-review-approval-workflow')).toBeNull();
    expect(document.body.querySelector('#faq-panel-admin-management-reports')).toBeNull();
    expect(document.body.querySelector('#faq-panel-contact')).toBeTruthy();
  });

  it('should show general items plus upload item for EDITOR and exclude workflow/admin items', () => {
    authServiceMock.userRoles.set(['EDITOR']);
    authServiceMock.userRole.set('EDITOR');
    fixture.detectChanges();

    const ids = component.visibleFaqItems().map((item) => item.id);
    expect(ids).toHaveLength(6);
    expect(ids).toContain('upload-version-documents');
    expect(ids).not.toContain('review-approval-workflow');
    expect(ids).not.toContain('admin-management-reports');
  });

  it('should show general items plus review/approval item for REVIEWER and APPROVER without upload/admin items', () => {
    for (const role of ['REVIEWER', 'APPROVER']) {
      authServiceMock.userRoles.set([role]);
      authServiceMock.userRole.set(role);
      fixture.detectChanges();

      const ids = component.visibleFaqItems().map((item) => item.id);
      expect(ids).toHaveLength(6);
      expect(ids).toContain('review-approval-workflow');
      expect(ids).not.toContain('upload-version-documents');
      expect(ids).not.toContain('admin-management-reports');
    }
  });

  it('should show all 8 FAQ items plus Contactanos panel for ADMIN', () => {
    authServiceMock.userRoles.set(['ADMIN']);
    authServiceMock.userRole.set('ADMIN');
    fixture.detectChanges();

    expect(component.visibleFaqItems()).toHaveLength(FAQ_ITEMS.length);
    for (const item of FAQ_ITEMS) {
      expect(document.body.querySelector(`#faq-panel-${item.id}`)).toBeTruthy();
    }
    expect(document.body.querySelector('#faq-panel-contact')).toBeTruthy();
  });

  it('should render the Contactanos panel with a mailto link and support reasons', () => {
    const contactPanel = document.body.querySelector('#faq-panel-contact');
    expect(contactPanel?.textContent).toContain('Contáctanos — Soporte y Calidad');
    expect(contactPanel?.textContent).toContain('dudas');
    expect(contactPanel?.textContent).toContain('sugerencias');
    expect(contactPanel?.textContent).toContain('reclamos');
    expect(contactPanel?.textContent).toContain('desbloqueo de tu usuario');

    const mailtoLink = document.body.querySelector(
      '#faq-contact-email-link',
    ) as HTMLAnchorElement | null;
    expect(mailtoLink).toBeTruthy();
    expect(mailtoLink?.getAttribute('href')).toBe(SUPPORT_MAILTO_HREF);
    expect(mailtoLink?.textContent).toContain(SUPPORT_CONTACT_EMAIL);
  });

  it('should emit visibleChange(false) and closed when clicking Cerrar', () => {
    const visibleSpy = vi.spyOn(component.visibleChange, 'emit');
    const closedSpy = vi.spyOn(component.closed, 'emit');

    const closeBtn = document.body.querySelector('#btn-faq-close') as HTMLButtonElement | null;
    expect(closeBtn).toBeTruthy();
    closeBtn?.click();

    expect(visibleSpy).toHaveBeenCalledWith(false);
    expect(closedSpy).toHaveBeenCalledTimes(1);
  });

  describe('Clipboard copy support email', () => {
    it('should copy support email, show "Correo copiado" feedback, and revert after 2500ms', async () => {
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });

      try {
        const copyBtn = document.body.querySelector(
          '#btn-faq-copy-email',
        ) as HTMLButtonElement | null;
        expect(copyBtn).toBeTruthy();
        expect(copyBtn?.textContent).toContain('Copiar correo');
        expect(copyBtn?.querySelector('.pi-copy')).toBeTruthy();

        vi.useFakeTimers();
        copyBtn?.click();
        await Promise.resolve();
        fixture.detectChanges();

        expect(writeTextSpy).toHaveBeenCalledWith(SUPPORT_CONTACT_EMAIL);
        expect(component.copiedEmail()).toBe(true);
        expect(copyBtn?.textContent).toContain('Correo copiado');
        expect(copyBtn?.classList.contains('faq-modal__copy-btn--copied')).toBe(true);
        expect(copyBtn?.querySelector('.pi-check')).toBeTruthy();

        vi.advanceTimersByTime(2500);
        fixture.detectChanges();

        expect(component.copiedEmail()).toBe(false);
        expect(copyBtn?.textContent).toContain('Copiar correo');
        expect(copyBtn?.querySelector('.pi-copy')).toBeTruthy();
      } finally {
        vi.useRealTimers();
        if (originalClipboard) {
          Object.defineProperty(navigator, 'clipboard', originalClipboard);
        }
      }
    });

    it('should reset copiedEmail when closing the modal and handle clipboard errors gracefully', async () => {
      const writeTextSpy = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Clipboard blocked'));
      const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });

      try {
        await component.copySupportEmail();
        fixture.detectChanges();
        expect(component.copiedEmail()).toBe(true);

        component.onClose();
        fixture.detectChanges();
        expect(component.copiedEmail()).toBe(false);

        await expect(component.copySupportEmail()).resolves.toBeUndefined();
        expect(component.copiedEmail()).toBe(false);
      } finally {
        if (originalClipboard) {
          Object.defineProperty(navigator, 'clipboard', originalClipboard);
        }
      }
    });
  });
});
