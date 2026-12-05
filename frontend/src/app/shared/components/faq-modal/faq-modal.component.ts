import {
  ChangeDetectorRef,
  Component,
  computed,
  EventEmitter,
  inject,
  Input,
  OnDestroy,
  Output,
  signal,
} from '@angular/core';
import {
  Accordion,
  AccordionContent,
  AccordionHeader,
  AccordionPanel,
  type AccordionValue,
} from 'primeng/accordion';
import { ButtonDirective } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { extractRoleNames } from '../../../core/models/user.model';
import { AuthService } from '../../../core/services/auth.service';
import {
  CONTACT_PANEL_ID,
  FAQ_ITEMS,
  SUPPORT_CONTACT_EMAIL,
  SUPPORT_MAILTO_HREF,
  type FaqItem,
} from '../../constants/faq.constants';

/**
 * Standalone modal displaying role-filtered Frequently Asked Questions inside a
 * PrimeNG Accordion alongside a dedicated Contact / Support panel.
 */
@Component({
  selector: 'app-faq-modal',
  standalone: true,
  imports: [
    DialogModule,
    ButtonDirective,
    Accordion,
    AccordionPanel,
    AccordionHeader,
    AccordionContent,
  ],
  templateUrl: './faq-modal.component.html',
  styleUrl: './faq-modal.component.css',
})
export class FaqModalComponent implements OnDestroy {
  private readonly authService = inject(AuthService);
  private readonly cdr = inject(ChangeDetectorRef);

  /** Panel value reserved for the Contact / Support section. */
  readonly contactPanelId = CONTACT_PANEL_ID;

  /** Support email displayed in the Contact panel. */
  readonly supportEmail = SUPPORT_CONTACT_EMAIL;

  /** Prefilled mailto href for opening the user's email client. */
  readonly supportMailtoHref = SUPPORT_MAILTO_HREF;

  /** Tracks the currently expanded accordion panel value. */
  readonly activePanel = signal<AccordionValue>(undefined);

  /** Tracks transient clipboard feedback after copying the support email address. */
  readonly copiedEmail = signal<boolean>(false);

  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  private _visible = false;

  /** Controls modal visibility and resets expanded accordion state on open/close. */
  @Input()
  get visible(): boolean {
    return this._visible;
  }
  set visible(value: boolean) {
    if (this._visible !== value) {
      this._visible = value;
      this.activePanel.set(undefined);
      this.clearCopyResetTimer();
      this.copiedEmail.set(false);
      this.cdr.markForCheck();
    }
  }

  /** Two-way visibility binding emitter. */
  @Output() readonly visibleChange = new EventEmitter<boolean>();

  /** Emitted when the modal closes. */
  @Output() readonly closed = new EventEmitter<void>();

  /** Normalized uppercase roles belonging to the current authenticated user. */
  readonly currentUserRoles = computed<string[]>(() => {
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
  });

  /** FAQ entries filtered reactively to match the authenticated user's roles. */
  readonly visibleFaqItems = computed<readonly FaqItem[]>(() => {
    const userRoles = this.currentUserRoles();
    return FAQ_ITEMS.filter((item) => {
      if (!item.allowedRoles || item.allowedRoles.length === 0) {
        return true;
      }
      return item.allowedRoles.some((allowedRole) => userRoles.includes(allowedRole));
    });
  });

  /** Copies the support email address to the clipboard and shows transient confirmation. */
  async copySupportEmail(): Promise<void> {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
      return;
    }

    try {
      await navigator.clipboard.writeText(this.supportEmail);
      this.copiedEmail.set(true);
      this.clearCopyResetTimer();
      this.copyResetTimer = setTimeout(() => {
        this.copiedEmail.set(false);
        this.copyResetTimer = null;
      }, 2500);
    } catch {
      this.clearCopyResetTimer();
      this.copiedEmail.set(false);
    }
  }

  /** Synchronizes PrimeNG dialog close actions with component outputs. */
  onDialogVisibleChange(nextVisible: boolean): void {
    if (!nextVisible) {
      this.onClose();
    }
  }

  /** Closes the FAQ modal and emits closing outputs. */
  onClose(): void {
    this._visible = false;
    this.activePanel.set(undefined);
    this.clearCopyResetTimer();
    this.copiedEmail.set(false);
    this.visibleChange.emit(false);
    this.closed.emit();
  }

  ngOnDestroy(): void {
    this.clearCopyResetTimer();
  }

  private clearCopyResetTimer(): void {
    if (this.copyResetTimer !== null) {
      clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }
}
