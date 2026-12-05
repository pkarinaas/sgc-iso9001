import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  inject,
  Input,
  Output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonDirective } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import {
  CURRENT_TERMS_VERSION,
  LEGAL_DOCUMENT_GROUPS,
  TERMS_AND_PRIVACY_SECTIONS,
  TERMS_LAST_UPDATED,
  type LegalDocumentGroup,
  type LegalSection,
} from '../../constants/terms-and-privacy.constants';

export type TermsModalMode = 'blocking' | 'readonly';

/**
 * Reusable modal displaying the SGC-ISO9001 Terms & Conditions and Privacy Policy
 * in either mandatory blocking consent mode or read-only consultation mode.
 */
@Component({
  selector: 'app-terms-modal',
  standalone: true,
  imports: [FormsModule, DialogModule, Checkbox, ButtonDirective],
  templateUrl: './terms-modal.component.html',
  styleUrl: './terms-modal.component.css',
})
export class TermsModalComponent {
  private readonly cdr = inject(ChangeDetectorRef);

  /** Current legal version exposed to template. */
  readonly termsVersion: string = CURRENT_TERMS_VERSION;

  /** Last updated label exposed to template. */
  readonly lastUpdated: string = TERMS_LAST_UPDATED;

  /** Structured document groups separating Terms of Use from Privacy Policy. */
  readonly documentGroups: readonly LegalDocumentGroup[] = LEGAL_DOCUMENT_GROUPS;

  /** Flattened list of legal clauses exposed for compatibility. */
  readonly sections: readonly LegalSection[] = TERMS_AND_PRIVACY_SECTIONS;

  /** Tracks explicit user checkbox confirmation while in blocking mode. */
  readonly consentChecked = signal<boolean>(false);

  private _visible = false;

  /** Controls dialog visibility and resets checkbox state on each visibility transition. */
  @Input()
  get visible(): boolean {
    return this._visible;
  }
  set visible(value: boolean) {
    if (this._visible !== value) {
      this._visible = value;
      this.consentChecked.set(false);
      this.cdr.markForCheck();
    }
  }

  /** Selects mandatory first-access blocking mode vs. read-only consultation mode. */
  @Input() mode: TermsModalMode = 'readonly';

  /** Indicates whether acceptance persistence is in flight (`blocking` mode). */
  @Input() submitting = false;

  /** Optional inline Spanish error shown in `blocking` mode if consent persistence fails. */
  @Input() errorMessage: string | null = null;

  /** Optional ISO timestamp showing when the user accepted the terms (`readonly` mode). */
  @Input() acceptedAt: string | null = null;

  /** Optional accepted version string displayed alongside `acceptedAt` (`readonly` mode). */
  @Input() acceptedVersion: string | null = null;

  /** Two-way visibility binding emitter. */
  @Output() readonly visibleChange = new EventEmitter<boolean>();

  /** Emitted when the user checks the consent checkbox and clicks Accept in blocking mode. */
  @Output() readonly accepted = new EventEmitter<void>();

  /** Emitted when the user clicks Log Out instead of accepting in blocking mode. */
  @Output() readonly declinedLogout = new EventEmitter<void>();

  /** Emitted when the dialog closes in read-only mode. */
  @Output() readonly closed = new EventEmitter<void>();

  /** True when the modal enforces mandatory consent before dismissal. */
  get isBlocking(): boolean {
    return this.mode === 'blocking';
  }

  /** Formats `acceptedAt` as `dd/mm/yyyy`, returning `null` if absent or invalid. */
  get formattedAcceptedDate(): string | null {
    if (!this.acceptedAt) {
      return null;
    }
    const parsed = new Date(this.acceptedAt);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = String(parsed.getFullYear());
    return `${day}/${month}/${year}`;
  }

  /** Resolves the accepted version label for the read-only footer badge. */
  get displayAcceptedVersion(): string {
    return this.acceptedVersion?.trim() || this.termsVersion;
  }

  /**
   * Synchronizes PrimeNG dialog visibility changes while preventing dismissal in blocking mode.
   */
  onDialogVisibleChange(nextVisible: boolean): void {
    if (this.isBlocking && !nextVisible) {
      return;
    }
    if (!nextVisible) {
      this.onCloseReadonly();
    }
  }

  /**
   * Closes the dialog in read-only mode and resets local checkbox state.
   */
  onCloseReadonly(): void {
    if (this.isBlocking) {
      return;
    }
    this._visible = false;
    this.consentChecked.set(false);
    this.visibleChange.emit(false);
    this.closed.emit();
  }

  /**
   * Emits the acceptance event once the user has checked the mandatory checkbox.
   */
  onAccept(): void {
    if (!this.isBlocking || !this.consentChecked() || this.submitting) {
      return;
    }
    this.accepted.emit();
  }

  /**
   * Emits the sign-out request event when a user declines acceptance in blocking mode.
   */
  onDeclineLogout(): void {
    if (!this.isBlocking || this.submitting) {
      return;
    }
    this.declinedLogout.emit();
  }
}
