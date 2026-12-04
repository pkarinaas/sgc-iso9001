import { Component, computed, effect, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { AsyncPipe, DOCUMENT } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { DialogModule } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { Subscription } from 'rxjs';
import { TopbarComponent } from '../topbar/topbar.component';
import { AuthService } from '../../services/auth.service';
import { InactivityService } from '../../services/inactivity.service';
import { OnboardingService } from '../../services/onboarding.service';
import { extractRoleNames } from '../../models/user.model';
import { TermsModalComponent } from '../../../shared/components/terms-modal/terms-modal.component';

/**
 * AppLayoutComponent serves as the primary application layout for authenticated views.
 * It provides a collapsible lateral sidebar on desktop viewports, a fixed mobile bottom
 * navigation bar on narrow viewports (<= 768px), a global Topbar hosting user profile info
 * and header actions, a dynamic main content area hosting the routed views via RouterOutlet,
 * and an inactivity warning modal dialog to prevent unexpected session terminations.
 */
const MOBILE_BREAKPOINT_PX = 768;

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [
    AsyncPipe,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    DialogModule,
    ButtonDirective,
    TopbarComponent,
    TermsModalComponent,
  ],
  templateUrl: './app-layout.component.html',
  styleUrl: './app-layout.component.css',
})
export class AppLayoutComponent implements OnInit, OnDestroy {
  readonly authService = inject(AuthService);
  private readonly inactivityService = inject(InactivityService);
  private readonly onboardingService = inject(OnboardingService);
  private readonly document = inject(DOCUMENT);

  /** Prevents re-triggering the first-login onboarding tour within the same shell session. */
  private hasAutoTriggeredOnboarding = false;

  /** Subscription to the inactivity warning visibility observable. */
  private warningSubscription?: Subscription;

  /** Window resize handler keeping navigation mode synchronized with viewport width. */
  private resizeListener?: () => void;

  /** Observable stream indicating whether the inactivity warning modal is visible. */
  readonly isWarningVisible$ = this.inactivityService.isWarningVisible$;

  /** True when the viewport is at or below the mobile bottom-navigation breakpoint (`768px`). */
  readonly isMobileViewport = signal<boolean>(this.detectMobileViewport());

  /** Controls whether the left sidebar is visible or collapsed. */
  readonly isSidebarVisible = signal(!this.isMobileViewport());

  /** Signal reflecting whether the warning dialog is currently visible. */
  readonly isWarningVisible = signal(false);

  /** Signal holding all active role codes assigned to the current user. */
  readonly userRoles = signal<string[]>([]);

  /** Indicates whether the active user must accept Terms & Conditions before operating the SGC. */
  readonly requiresTermsAcceptance = computed<boolean>(() =>
    typeof this.authService.requiresTermsAcceptance === 'function'
      ? this.authService.requiresTermsAcceptance()
      : false,
  );

  /** Tracks in-flight RPC persistence while submitting mandatory terms consent. */
  readonly isAcceptingTerms = signal<boolean>(false);

  /** Holds any Spanish error returned if persisting mandatory terms consent fails. */
  readonly termsErrorMessage = signal<string | null>(null);

  /** Indicates whether the authenticated user has already completed or dismissed onboarding. */
  readonly hasCompletedOnboarding = computed<boolean>(() =>
    typeof this.authService.hasCompletedOnboarding === 'function'
      ? this.authService.hasCompletedOnboarding()
      : true,
  );

  constructor() {
    effect(() => {
      const currentUser =
        typeof this.authService.currentUser === 'function' ? this.authService.currentUser() : null;
      const requiresTerms = this.requiresTermsAcceptance();
      const completedOnboarding = this.hasCompletedOnboarding();

      if (this.hasAutoTriggeredOnboarding || !currentUser || requiresTerms || completedOnboarding) {
        return;
      }

      this.hasAutoTriggeredOnboarding = true;
      if (!this.isMobileViewport()) {
        this.isSidebarVisible.set(true);
      }
      void this.onboardingService.launchSgcTour({ markCompletedOnExit: true });
    });
  }

  /**
   * Indicates whether the currently authenticated user holds the Administrator role.
   * Restricts sensitive navigation elements such as the "Reportes", "Usuarios", and "Procesos" views.
   */
  get isAdmin(): boolean {
    if (this.userRoles().length > 0) {
      return this.userRoles().includes('ADMIN');
    }

    if (typeof this.authService.hasRole === 'function') {
      return this.authService.hasRole('ADMIN');
    }

    const current =
      typeof this.authService.currentUser === 'function' ? this.authService.currentUser() : null;
    return extractRoleNames(current).includes('ADMIN');
  }

  async ngOnInit(): Promise<void> {
    const win = this.document.defaultView;
    if (win) {
      let wasMobile = this.isMobileViewport();
      if (wasMobile) {
        this.isSidebarVisible.set(false);
      }

      this.resizeListener = () => {
        const isNowMobile = this.detectMobileViewport();
        this.isMobileViewport.set(isNowMobile);
        if (isNowMobile !== wasMobile) {
          this.isSidebarVisible.set(!isNowMobile);
          wasMobile = isNowMobile;
        }
      };
      win.addEventListener('resize', this.resizeListener);
    }

    this.inactivityService.startMonitoring();

    this.warningSubscription = this.inactivityService.isWarningVisible$.subscribe((visible) => {
      this.isWarningVisible.set(visible);
    });

    await this.loadUserRole();

    if (
      typeof this.authService.currentUser === 'function' &&
      !this.authService.currentUser() &&
      typeof this.authService.getCurrentUserProfile === 'function'
    ) {
      await this.authService.getCurrentUserProfile();
    }
  }

  /**
   * Retrieves the current user's roles from AuthService.
   */
  async loadUserRole(): Promise<void> {
    if (
      typeof this.authService.userRoles === 'function' &&
      this.authService.userRoles().length > 0
    ) {
      this.userRoles.set(this.authService.userRoles());
      return;
    }

    if (typeof this.authService.getUserRoles === 'function') {
      try {
        const roles = await this.authService.getUserRoles();
        if (roles.length > 0) {
          this.userRoles.set(roles);
        }
      } catch (error) {
        console.error('Error fetching user roles in AppLayoutComponent:', error);
      }
      return;
    }

    if (typeof this.authService.getUserRole === 'function') {
      try {
        const role = await this.authService.getUserRole();
        if (role) {
          this.userRoles.set([role]);
        }
      } catch (error) {
        console.error('Error fetching user role in AppLayoutComponent:', error);
      }
    }
  }

  ngOnDestroy(): void {
    this.warningSubscription?.unsubscribe();
    if (this.resizeListener && this.document.defaultView) {
      this.document.defaultView.removeEventListener('resize', this.resizeListener);
    }
    this.inactivityService.stopMonitoring();
    this.onboardingService.stopTour();
  }

  private detectMobileViewport(): boolean {
    const win = this.document.defaultView;
    return win ? win.innerWidth <= MOBILE_BREAKPOINT_PX : false;
  }

  /**
   * Toggles the left sidebar visibility on desktop viewports.
   */
  toggleSidebar(): void {
    if (this.isMobileViewport()) {
      return;
    }
    this.isSidebarVisible.update((visible) => !visible);
  }

  /**
   * Extends the session and dismisses the warning modal when the user clicks continue.
   */
  extendSession(): void {
    this.inactivityService.extendSession();
  }

  /**
   * Alias for extendSession for backward compatibility.
   */
  onExtendSession(): void {
    this.extendSession();
  }

  /**
   * Signs the current user out and redirects to the login view.
   */
  async onLogout(): Promise<void> {
    this.onboardingService.stopTour();
    this.inactivityService.stopMonitoring();
    await this.authService.signOut();
  }

  /**
   * Persists the user's acceptance of the active Terms & Conditions version.
   */
  async onAcceptTerms(): Promise<void> {
    if (this.isAcceptingTerms()) {
      return;
    }

    this.isAcceptingTerms.set(true);
    this.termsErrorMessage.set(null);

    try {
      await this.authService.acceptTermsAndConditions();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la aceptación de los Términos y Condiciones. Intentá nuevamente.';
      this.termsErrorMessage.set(message);
    } finally {
      this.isAcceptingTerms.set(false);
    }
  }

  /**
   * Signs out immediately when the user declines Terms & Conditions in blocking mode.
   */
  async onDeclineTermsLogout(): Promise<void> {
    await this.onLogout();
  }
}
