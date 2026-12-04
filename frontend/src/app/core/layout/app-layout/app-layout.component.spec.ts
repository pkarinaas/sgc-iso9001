import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { AppLayoutComponent } from './app-layout.component';
import { AuthService } from '../../services/auth.service';
import { InactivityService } from '../../services/inactivity.service';
import { OnboardingService } from '../../services/onboarding.service';
import type { User } from '../../models/user.model';

describe('AppLayoutComponent', () => {
  let fixture: ComponentFixture<AppLayoutComponent>;
  let component: AppLayoutComponent;
  let authServiceMock: {
    signOut: ReturnType<typeof vi.fn>;
    acceptTermsAndConditions: ReturnType<typeof vi.fn>;
    getCurrentUserProfile: ReturnType<typeof vi.fn>;
    getUserRoles: ReturnType<typeof vi.fn>;
    getUserRole: ReturnType<typeof vi.fn>;
    hasRole: ReturnType<typeof vi.fn>;
    requiresTermsAcceptance: ReturnType<typeof signal<boolean>>;
    hasCompletedOnboarding: ReturnType<typeof signal<boolean>>;
    userRoles: ReturnType<typeof signal<string[]>>;
    userRole: ReturnType<typeof signal<string | null>>;
    currentUser: ReturnType<typeof signal<Partial<User> | null>>;
  };
  let onboardingServiceMock: {
    isTourActive: ReturnType<typeof signal<boolean>>;
    launchSgcTour: ReturnType<typeof vi.fn>;
    stopTour: ReturnType<typeof vi.fn>;
  };
  let warningSubject: BehaviorSubject<boolean>;
  let inactivityServiceMock: {
    isWarningVisible$: BehaviorSubject<boolean>;
    startMonitoring: ReturnType<typeof vi.fn>;
    stopMonitoring: ReturnType<typeof vi.fn>;
    extendSession: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    warningSubject = new BehaviorSubject<boolean>(false);

    const userRolesSignal = signal<string[]>(['ADMIN']);
    const requiresTermsSignal = signal<boolean>(false);
    const hasCompletedOnboardingSignal = signal<boolean>(true);
    authServiceMock = {
      signOut: vi.fn().mockResolvedValue(undefined),
      acceptTermsAndConditions: vi.fn().mockImplementation(async () => {
        requiresTermsSignal.set(false);
      }),
      getUserRoles: vi.fn().mockResolvedValue(['ADMIN']),
      getUserRole: vi.fn().mockResolvedValue('ADMIN'),
      hasRole: vi.fn((role: string) => userRolesSignal().includes(role.toUpperCase())),
      requiresTermsAcceptance: requiresTermsSignal,
      hasCompletedOnboarding: hasCompletedOnboardingSignal,
      getCurrentUserProfile: vi.fn().mockResolvedValue({
        id: 'usr-123',
        full_name: 'Juan Pérez',
        email: 'juan@empresa.com',
        role_id: 1,
        roles: { id: 1, name: 'ADMIN', description: 'Administrador', created_at: '' },
        user_roles: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
        roleNames: ['ADMIN'],
      }),
      userRoles: userRolesSignal,
      userRole: signal('ADMIN'),
      currentUser: signal({
        id: 'usr-123',
        full_name: 'Juan Pérez',
        email: 'juan@empresa.com',
        role_id: 1,
        roles: { id: 1, name: 'ADMIN', description: 'Administrador', created_at: '' },
        user_roles: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
        roleNames: ['ADMIN'],
      }),
    };

    inactivityServiceMock = {
      isWarningVisible$: warningSubject,
      startMonitoring: vi.fn(),
      stopMonitoring: vi.fn(),
      extendSession: vi.fn(),
    };

    onboardingServiceMock = {
      isTourActive: signal<boolean>(false),
      launchSgcTour: vi.fn().mockResolvedValue(undefined),
      stopTour: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [AppLayoutComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: AuthService,
          useValue: authServiceMock,
        },
        {
          provide: InactivityService,
          useValue: inactivityServiceMock,
        },
        {
          provide: OnboardingService,
          useValue: onboardingServiceMock,
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppLayoutComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture?.destroy();
  });

  // Test 1: Verify component renders properly and brand text "SGC-ISO9001" exists in DOM
  it('should render the layout component and display brand logo text "SGC-ISO9001"', () => {
    expect(component).toBeTruthy();
    const compiled = fixture.nativeElement as HTMLElement;
    const headerTitle = compiled.querySelector('aside .text-2xl');
    expect(headerTitle?.textContent?.trim()).toBe('SGC-ISO9001');
  });

  // Test 2: Verify that when isWarningVisible$ is true, dialog is shown with warning text
  it('should display warning dialog containing "Tu sesión está a punto de cerrarse" when isWarningVisible$ emits true', () => {
    warningSubject.next(true);
    fixture.detectChanges();

    const dialogEl =
      document.querySelector('p-dialog') || fixture.nativeElement.querySelector('p-dialog');
    expect(dialogEl).toBeTruthy();
    expect(dialogEl?.textContent).toContain('Tu sesión está a punto de cerrarse');
  });

  // Test 3: Verify that clicking "Continuar Conectado" calls extendSession() on component and service
  it('should call extendSession() on component and service when clicking "Continuar Conectado"', () => {
    const componentExtendSpy = vi.spyOn(component, 'extendSession');

    warningSubject.next(true);
    fixture.detectChanges();

    const button = (document.querySelector('#btn-extend-session') ||
      fixture.nativeElement.querySelector('#btn-extend-session')) as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button?.textContent).toMatch(/Continuar Conectado|Extender Sesión/);

    button.click();
    fixture.detectChanges();

    expect(componentExtendSpy).toHaveBeenCalledOnce();
    expect(inactivityServiceMock.extendSession).toHaveBeenCalledOnce();
  });

  it('should start inactivity monitoring on ngOnInit', () => {
    expect(inactivityServiceMock.startMonitoring).toHaveBeenCalledOnce();
  });

  it('should stop inactivity monitoring and unsubscribe on ngOnDestroy', () => {
    component.ngOnDestroy();
    expect(inactivityServiceMock.stopMonitoring).toHaveBeenCalledOnce();
  });

  it('should update isWarningVisible signal when isWarningVisible$ emits', () => {
    expect(component.isWarningVisible()).toBe(false);

    warningSubject.next(true);
    fixture.detectChanges();

    expect(component.isWarningVisible()).toBe(true);
  });

  it('should render navigation links for dashboard, users, processes, documents and reports', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const links = compiled.querySelectorAll('aside nav a');
    expect(links.length).toBe(5);

    const dashboardLink = Array.from(links).find(
      (link) => link.getAttribute('routerLink') === '/dashboard',
    );
    const userLink = Array.from(links).find((link) => link.getAttribute('routerLink') === '/users');
    const processLink = Array.from(links).find(
      (link) => link.getAttribute('routerLink') === '/processes',
    );
    const docLink = Array.from(links).find(
      (link) => link.getAttribute('routerLink') === '/documents',
    );
    const reportsLink = Array.from(links).find(
      (link) => link.getAttribute('routerLink') === '/reportes',
    );

    expect(dashboardLink).toBeTruthy();
    expect(dashboardLink?.textContent).toContain('Dashboard');
    expect(dashboardLink?.querySelector('.pi.pi-home')).toBeTruthy();

    expect(userLink).toBeTruthy();
    expect(userLink?.textContent).toContain('Usuarios');
    expect(userLink?.querySelector('.pi.pi-users')).toBeTruthy();

    expect(processLink).toBeTruthy();
    expect(processLink?.textContent).toContain('Procesos');
    expect(processLink?.querySelector('.pi.pi-sitemap')).toBeTruthy();

    expect(docLink).toBeTruthy();
    expect(docLink?.textContent).toContain('Repositorio');
    expect(docLink?.querySelector('.pi.pi-folder')).toBeTruthy();

    expect(reportsLink).toBeTruthy();
    expect(reportsLink?.textContent).toContain('Reportes');
    expect(reportsLink?.querySelector('.pi.pi-file-check')).toBeTruthy();
  });

  it('should call authService.signOut() and stop monitoring when clicking logout button', async () => {
    const logoutBtn = fixture.nativeElement.querySelector('#btn-logout') as HTMLButtonElement;
    expect(logoutBtn).toBeTruthy();

    logoutBtn.click();
    await fixture.whenStable();

    expect(inactivityServiceMock.stopMonitoring).toHaveBeenCalled();
    expect(authServiceMock.signOut).toHaveBeenCalledOnce();
  });

  it('should render router-outlet inside main container', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const mainEl = compiled.querySelector('main');
    expect(mainEl).toBeTruthy();
    expect(mainEl?.querySelector('router-outlet')).toBeTruthy();
  });

  it('should render TopbarComponent inside the layout container', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const topbarEl = compiled.querySelector('app-topbar');
    expect(topbarEl).toBeTruthy();
  });

  it('should toggle sidebar visibility when toggle button is clicked', () => {
    expect(component.isSidebarVisible()).toBe(true);

    const toggleBtn = fixture.nativeElement.querySelector('#btn-toggle-sidebar') as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();

    toggleBtn.click();
    fixture.detectChanges();

    expect(component.isSidebarVisible()).toBe(false);
    const aside = fixture.nativeElement.querySelector('aside');
    expect(aside.classList.contains('sidebar--hidden')).toBe(true);

    const openBtn = fixture.nativeElement.querySelector('#btn-open-sidebar') as HTMLButtonElement;
    expect(openBtn).toBeTruthy();

    openBtn.click();
    fixture.detectChanges();

    expect(component.isSidebarVisible()).toBe(true);
    expect(aside.classList.contains('sidebar--hidden')).toBe(false);
  });

  describe('Role-based navigation visibility (Admin only for Reportes, Usuarios and Procesos)', () => {
    it('should display "Reportes", "Usuarios" and "Procesos" in exact order when the user has the ADMIN role', () => {
      expect(component.isAdmin).toBe(true);
      const compiled = fixture.nativeElement as HTMLElement;
      const links = Array.from(compiled.querySelectorAll('aside nav a'));
      expect(links.map((l) => l.getAttribute('routerLink'))).toEqual([
        '/dashboard',
        '/documents',
        '/reportes',
        '/users',
        '/processes',
      ]);

      const reportsLink = compiled.querySelector('aside nav a[routerLink="/reportes"]');
      const userLink = compiled.querySelector('aside nav a[routerLink="/users"]');
      const processLink = compiled.querySelector('aside nav a[routerLink="/processes"]');
      expect(reportsLink).toBeTruthy();
      expect(reportsLink?.textContent).toContain('Reportes');
      expect(userLink).toBeTruthy();
      expect(userLink?.textContent).toContain('Usuarios');
      expect(processLink).toBeTruthy();
      expect(processLink?.textContent).toContain('Procesos');
    });

    it('should hide "Reportes", "Usuarios" and "Procesos" for non-ADMIN roles (EDITOR, REVIEWER, APPROVER, READER)', () => {
      const nonAdminRoles = ['EDITOR', 'REVIEWER', 'APPROVER', 'READER'] as const;

      for (const role of nonAdminRoles) {
        authServiceMock.userRoles.set([role]);
        authServiceMock.userRole.set(role);
        authServiceMock.currentUser.set({
          id: 'usr-999',
          full_name: `Usuario ${role}`,
          email: `${role.toLowerCase()}@empresa.com`,
          role_id: 5,
          roles: { id: 5, name: role, description: role, created_at: '' },
          roleNames: [role],
        });
        component.userRoles.set([role]);
        fixture.detectChanges();

        expect(component.isAdmin).toBe(false);

        const compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.querySelector('aside nav a[routerLink="/reportes"]')).toBeNull();
        expect(compiled.querySelector('aside nav a[routerLink="/users"]')).toBeNull();
        expect(compiled.querySelector('aside nav a[routerLink="/processes"]')).toBeNull();

        const links = Array.from(compiled.querySelectorAll('aside nav a'));
        expect(links.length).toBe(2);
        expect(links.map((l) => l.getAttribute('routerLink'))).toEqual([
          '/dashboard',
          '/documents',
        ]);
      }
    });

    it('should show "Reportes", "Usuarios" and "Procesos" for multi-role user containing ADMIN and hide them for non-ADMIN multi-role user', () => {
      component.userRoles.set(['REVIEWER', 'ADMIN']);
      fixture.detectChanges();
      expect(component.isAdmin).toBe(true);
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/reportes"]')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/users"]')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/processes"]')).toBeTruthy();

      component.userRoles.set(['REVIEWER', 'APPROVER']);
      fixture.detectChanges();
      expect(component.isAdmin).toBe(false);
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/reportes"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/users"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('aside nav a[routerLink="/processes"]')).toBeNull();
    });
  });

  describe('Mandatory Terms & Conditions acceptance enforcement', () => {
    it('should render blocking TermsModalComponent, set inert on shell, and accept terms cleanly', async () => {
      authServiceMock.requiresTermsAcceptance.set(true);
      fixture.detectChanges();

      const shellWrapper = fixture.nativeElement.querySelector('div.flex.h-screen') as HTMLElement;
      expect(shellWrapper.hasAttribute('inert')).toBe(true);
      expect(document.body.querySelector('#terms-modal-body')).toBeTruthy();
      expect(document.body.querySelector('#terms-consent-checkbox')).toBeTruthy();

      await component.onAcceptTerms();
      fixture.detectChanges();

      expect(authServiceMock.acceptTermsAndConditions).toHaveBeenCalledOnce();
      expect(component.requiresTermsAcceptance()).toBe(false);
      expect(shellWrapper.hasAttribute('inert')).toBe(false);
      expect(document.body.querySelector('#terms-modal-body')).toBeNull();
    });

    it('should show inline error when acceptTermsAndConditions fails and sign out on declinedLogout', async () => {
      authServiceMock.requiresTermsAcceptance.set(true);
      authServiceMock.acceptTermsAndConditions.mockRejectedValueOnce(
        new Error('Error al registrar aceptación'),
      );
      fixture.detectChanges();

      await component.onAcceptTerms();
      fixture.detectChanges();

      expect(component.termsErrorMessage()).toBe('Error al registrar aceptación');
      expect(document.body.querySelector('#terms-modal-error')?.textContent).toContain(
        'Error al registrar aceptación',
      );
      expect(component.requiresTermsAcceptance()).toBe(true);

      await component.onDeclineTermsLogout();
      expect(inactivityServiceMock.stopMonitoring).toHaveBeenCalled();
      expect(authServiceMock.signOut).toHaveBeenCalledOnce();
    });
  });

  describe('Automatic First-Login Onboarding Tour Trigger', () => {
    it('should attach data-tour="sidebar-nav" on the sidebar navigation container', () => {
      const navEl = fixture.nativeElement.querySelector('aside nav[data-tour="sidebar-nav"]');
      expect(navEl).toBeTruthy();
    });

    it('should not auto-trigger the tour when hasCompletedOnboarding is true', () => {
      expect(onboardingServiceMock.launchSgcTour).not.toHaveBeenCalled();
    });

    it('should wait until requiresTermsAcceptance becomes false before auto-triggering the tour once', async () => {
      fixture.destroy();
      authServiceMock.requiresTermsAcceptance.set(true);
      authServiceMock.hasCompletedOnboarding.set(false);
      onboardingServiceMock.launchSgcTour.mockClear();

      fixture = TestBed.createComponent(AppLayoutComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();

      // Blocked while Terms & Conditions modal is active
      expect(onboardingServiceMock.launchSgcTour).not.toHaveBeenCalled();

      // Accepting Terms clears requiresTermsAcceptance -> tour launches once
      await component.onAcceptTerms();
      fixture.detectChanges();

      expect(onboardingServiceMock.launchSgcTour).toHaveBeenCalledTimes(1);
      expect(onboardingServiceMock.launchSgcTour).toHaveBeenCalledWith({
        markCompletedOnExit: true,
      });

      // Subsequent signal changes in the same session do not re-trigger automatically
      authServiceMock.currentUser.set({
        ...authServiceMock.currentUser()!,
        full_name: 'Updated Name',
      });
      fixture.detectChanges();
      expect(onboardingServiceMock.launchSgcTour).toHaveBeenCalledTimes(1);
    });

    it('should stop any active onboarding tour on ngOnDestroy and logout', async () => {
      component.ngOnDestroy();
      expect(onboardingServiceMock.stopTour).toHaveBeenCalled();

      onboardingServiceMock.stopTour.mockClear();
      await component.onLogout();
      expect(onboardingServiceMock.stopTour).toHaveBeenCalledOnce();
    });
  });

  describe('Responsive Mobile Bottom Navigation Bar', () => {
    it('should render role-filtered fixed bottom navigation bar on mobile (360px) and keep desktop sidebar (> 768px)', async () => {
      const originalInnerWidth = window.innerWidth;

      try {
        // Desktop (> 768px): aside visible, mobile bottom nav absent
        Object.defineProperty(window, 'innerWidth', {
          value: 1024,
          configurable: true,
          writable: true,
        });
        fixture.destroy();
        fixture = TestBed.createComponent(AppLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();

        expect(component.isMobileViewport()).toBe(false);
        expect(component.isSidebarVisible()).toBe(true);
        const desktopAside = fixture.nativeElement.querySelector('aside') as HTMLElement;
        expect(desktopAside.classList.contains('sidebar--hidden')).toBe(false);
        expect(fixture.nativeElement.querySelector('#mobile-bottom-nav')).toBeNull();

        // Mobile (360px) as ADMIN: aside hidden, no drawer backdrop, no hamburger button, all 5 bottom nav tabs visible
        Object.defineProperty(window, 'innerWidth', {
          value: 360,
          configurable: true,
          writable: true,
        });
        fixture.destroy();
        fixture = TestBed.createComponent(AppLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();

        expect(component.isMobileViewport()).toBe(true);
        expect(component.isSidebarVisible()).toBe(false);
        expect(fixture.nativeElement.querySelector('#sidebar-backdrop')).toBeNull();
        expect(fixture.nativeElement.querySelector('#btn-open-sidebar')).toBeNull();
        const mobileAside = fixture.nativeElement.querySelector('aside') as HTMLElement;
        expect(mobileAside.classList.contains('sidebar--hidden')).toBe(true);

        const adminBottomNav = fixture.nativeElement.querySelector('#mobile-bottom-nav') as HTMLElement | null;
        expect(adminBottomNav).toBeTruthy();
        expect(adminBottomNav?.querySelector('#mobile-nav-dashboard')).toBeTruthy();
        expect(adminBottomNav?.querySelector('#mobile-nav-documents')).toBeTruthy();
        expect(adminBottomNav?.querySelector('#mobile-nav-reports')).toBeTruthy();
        expect(adminBottomNav?.querySelector('#mobile-nav-users')).toBeTruthy();
        expect(adminBottomNav?.querySelector('#mobile-nav-processes')).toBeTruthy();

        // Mobile (360px) as READER: only Dashboard and Repositorio shown in bottom nav
        authServiceMock.userRoles.set(['READER']);
        authServiceMock.userRole.set('READER');
        authServiceMock.getUserRoles.mockResolvedValue(['READER']);
        authServiceMock.getUserRole.mockResolvedValue('READER');
        fixture.destroy();
        fixture = TestBed.createComponent(AppLayoutComponent);
        component = fixture.componentInstance;
        await component.loadUserRole();
        fixture.detectChanges();

        const readerBottomNav = fixture.nativeElement.querySelector('#mobile-bottom-nav') as HTMLElement | null;
        expect(readerBottomNav).toBeTruthy();
        expect(readerBottomNav?.querySelector('#mobile-nav-dashboard')).toBeTruthy();
        expect(readerBottomNav?.querySelector('#mobile-nav-documents')).toBeTruthy();
        expect(readerBottomNav?.querySelector('#mobile-nav-reports')).toBeNull();
        expect(readerBottomNav?.querySelector('#mobile-nav-users')).toBeNull();
        expect(readerBottomNav?.querySelector('#mobile-nav-processes')).toBeNull();
      } finally {
        Object.defineProperty(window, 'innerWidth', {
          value: originalInnerWidth,
          configurable: true,
          writable: true,
        });
      }
    });
  });
});
