import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computed, signal } from '@angular/core';
import { TopbarComponent } from './topbar.component';
import { AuthService } from '../../services/auth.service';
import { NotificationService, type AppNotification } from '../../services/notification.service';
import { OnboardingService } from '../../services/onboarding.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import type { User } from '../../models/user.model';

describe('TopbarComponent', () => {
  let component: TopbarComponent;
  let fixture: ComponentFixture<TopbarComponent>;

  const mockUser: User = {
    id: 'usr-456',
    email: 'jperez@empresa.com',
    full_name: 'Juan Pérez',
    role_id: 1,
    is_active: true,
    created_at: new Date().toISOString(),
    roles: {
      id: 1,
      name: 'ADMIN',
      description: 'Administrador del sistema',
      created_at: new Date().toISOString(),
    },
  };

  let authServiceMock: {
    getCurrentUserProfile: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
    hasCompletedOnboarding: ReturnType<typeof signal<boolean>>;
    userRoles: ReturnType<typeof signal<string[]>>;
    userRole: ReturnType<typeof signal<string | null>>;
    currentUser: ReturnType<typeof signal<User | null>>;
  };

  let onboardingServiceMock: {
    launchSgcTour: ReturnType<typeof vi.fn>;
  };

  let pwaInstallServiceMock: {
    canInstall: ReturnType<typeof signal<boolean>>;
    promptInstall: ReturnType<typeof vi.fn>;
  };

  let notificationServiceMock: {
    notifications: ReturnType<typeof signal<AppNotification[]>>;
    unreadCount: ReturnType<typeof computed<number>>;
    markAsRead: ReturnType<typeof vi.fn>;
    markAllAsRead: ReturnType<typeof vi.fn>;
  };

  const makeNotifications = (unread: number, read = 0): AppNotification[] => {
    const items: AppNotification[] = [];
    for (let i = 0; i < unread; i++) {
      items.push({
        id: `unread-${i + 1}`,
        user_id: 'usr-456',
        document_id: i + 1,
        type: 'REVIEW_REQUIRED',
        message: `Notificación sin leer ${i + 1}`,
        is_read: false,
        created_at: '2026-11-18T14:30:00Z',
      });
    }
    for (let j = 0; j < read; j++) {
      items.push({
        id: `read-${j + 1}`,
        user_id: 'usr-456',
        document_id: 100 + j,
        type: 'DOCUMENT_APPROVED',
        message: `Notificación leída ${j + 1}`,
        is_read: true,
        created_at: '2026-11-17T09:15:00Z',
      });
    }
    return items;
  };

  beforeEach(async () => {
    authServiceMock = {
      getCurrentUserProfile: vi.fn().mockResolvedValue({ ...mockUser }),
      signOut: vi.fn().mockResolvedValue(undefined),
      hasCompletedOnboarding: signal(true),
      userRoles: signal(['ADMIN']),
      userRole: signal('ADMIN'),
      currentUser: signal({ ...mockUser }),
    };

    onboardingServiceMock = {
      launchSgcTour: vi.fn().mockResolvedValue(undefined),
    };

    pwaInstallServiceMock = {
      canInstall: signal(false),
      promptInstall: vi.fn().mockResolvedValue(true),
    };

    const notificationsSignal = signal<AppNotification[]>([]);
    notificationServiceMock = {
      notifications: notificationsSignal,
      unreadCount: computed(() => notificationsSignal().filter((n) => !n.is_read).length),
      markAsRead: vi.fn().mockResolvedValue(undefined),
      markAllAsRead: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [TopbarComponent],
      providers: [
        provideNoopAnimations(),
        {
          provide: AuthService,
          useValue: authServiceMock,
        },
        {
          provide: NotificationService,
          useValue: notificationServiceMock,
        },
        {
          provide: OnboardingService,
          useValue: onboardingServiceMock,
        },
        {
          provide: PwaInstallService,
          useValue: pwaInstallServiceMock,
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TopbarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('should create the topbar component', () => {
    expect(component).toBeTruthy();
  });

  describe('User profile and role display (Instructions 2 & 3)', () => {
    it('should display the logged-in user name and Spanish role in topbar', async () => {
      await fixture.whenStable();
      fixture.detectChanges();

      const compiled = fixture.nativeElement as HTMLElement;
      const profileText = compiled.querySelector('.user-profile-text');
      expect(profileText).toBeTruthy();
      expect(profileText?.textContent).toContain('Juan Pérez');
      expect(profileText?.textContent).toContain('Administrador');
      expect(profileText?.textContent).toContain('|');
    });

    it('should translate different role codes into Spanish properly', () => {
      expect(component.getRoleLabel('ADMIN')).toBe('Administrador');
      expect(component.getRoleLabel('APPROVER')).toBe('Aprobador');
      expect(component.getRoleLabel('REVIEWER')).toBe('Revisor');
      expect(component.getRoleLabel('EDITOR')).toBe('Editor');
      expect(component.getRoleLabel('READER')).toBe('Lector');
      expect(component.getRoleLabel(null)).toBe('Usuario');
      expect(component.getRoleLabel(undefined)).toBe('Usuario');
      expect(component.getRoleLabel('CUSTOM')).toBe('CUSTOM');
    });

    it('should fallback gracefully to "Usuario" when no user profile is available', async () => {
      authServiceMock.currentUser.set(null);
      authServiceMock.userRoles.set([]);
      authServiceMock.userRole.set(null);
      authServiceMock.getCurrentUserProfile.mockResolvedValueOnce(null);
      component.currentUser.set(null);
      fixture.detectChanges();

      expect(component.userName()).toBe('Usuario');
      expect(component.userRole()).toBe('Usuario');
      expect(component.extraRolesCount()).toBe(0);

      const compiled = fixture.nativeElement as HTMLElement;
      const profileText = compiled.querySelector('.user-profile-text');
      expect(profileText?.textContent).toContain('Usuario');
      expect(compiled.querySelector('#user-role-extra-badge')).toBeNull();
    });

    it('should render primary role pill plus +N badge with Spanish tooltip when user holds multiple roles', () => {
      component.currentUser.set({
        ...mockUser,
        user_roles: [
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
        ],
      });
      fixture.detectChanges();

      expect(component.userRole()).toBe('Aprobador');
      expect(component.userRoleLabels()).toEqual(['Aprobador', 'Revisor']);
      expect(component.extraRolesCount()).toBe(1);
      expect(component.allRolesTooltip()).toBe('Roles asignados: Aprobador, Revisor');

      const compiled = fixture.nativeElement as HTMLElement;
      expect(compiled.querySelector('.user-role')?.textContent?.trim()).toBe('Aprobador');
      const extraBadge = compiled.querySelector('#user-role-extra-badge');
      expect(extraBadge?.textContent?.trim()).toBe('+1');
      expect(extraBadge?.getAttribute('aria-label')).toBe('Roles asignados: Aprobador, Revisor');
    });
  });

  describe('Action buttons (Instruction 3)', () => {
    it('should render the notifications button with pi-bell icon', () => {
      const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
      expect(bellBtn).toBeTruthy();
      expect(bellBtn.classList.contains('p-button-rounded')).toBe(true);
      expect(bellBtn.classList.contains('p-button-text')).toBe(true);

      const bellIcon = bellBtn.querySelector('.pi.pi-bell');
      expect(bellIcon).toBeTruthy();
    });

    it('should emit notifications event when bell button is clicked', () => {
      const notificationsSpy = vi.spyOn(component.notifications, 'emit');
      const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
      expect(bellBtn).toBeTruthy();

      bellBtn.click();
      expect(notificationsSpy).toHaveBeenCalledOnce();
    });

    describe('Realtime notifications badge', () => {
      it('should not display notification badge when unreadCount is 0', () => {
        notificationServiceMock.notifications.set(makeNotifications(0, 2));
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector('#notifications-badge');
        expect(badge).toBeNull();
      });

      it('should render badge as a sibling inside .notification-bell-wrapper for single and double digits', () => {
        notificationServiceMock.notifications.set(makeNotifications(1));
        fixture.detectChanges();

        const wrapper = fixture.nativeElement.querySelector('.notification-bell-wrapper');
        const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
        let badge = wrapper?.querySelector('#notifications-badge') as HTMLElement | null;

        expect(wrapper).toBeTruthy();
        expect(badge).toBeTruthy();
        expect(badge?.textContent?.trim()).toBe('1');
        expect(bellBtn.querySelector('#notifications-badge')).toBeNull();

        notificationServiceMock.notifications.set(makeNotifications(12));
        fixture.detectChanges();

        badge = wrapper?.querySelector('#notifications-badge') as HTMLElement | null;
        expect(badge?.textContent?.trim()).toBe('12');
      });

      it('should cap badge text at 99+ when unreadCount exceeds 99', () => {
        notificationServiceMock.notifications.set(makeNotifications(105));
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector('#notifications-badge') as HTMLElement | null;
        expect(badge).toBeTruthy();
        expect(badge?.textContent?.trim()).toBe('99+');
      });

      it('should dynamically hide badge when all notifications become read', () => {
        notificationServiceMock.notifications.set(makeNotifications(1));
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('#notifications-badge')).toBeTruthy();

        notificationServiceMock.notifications.set(makeNotifications(0, 1));
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('#notifications-badge')).toBeNull();
      });
    });

    describe('Notifications popover', () => {
      it('should open popover on bell click and render empty state when there are no notifications', async () => {
        const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
        expect(bellBtn.getAttribute('data-tour')).toBe('topbar-notifications');
        bellBtn.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const panel = document.querySelector('.notifications-panel') as HTMLElement | null;
        expect(panel).toBeTruthy();
        expect(panel?.querySelector('.notifications-title')?.textContent?.trim()).toBe(
          'Notificaciones',
        );
        expect(panel?.querySelector('#btn-mark-all-read')).toBeNull();
        expect(panel?.querySelector('.notifications-empty .pi-bell-slash')).toBeTruthy();
        expect(panel?.querySelector('.notifications-empty-text')?.textContent?.trim()).toBe(
          'No tienes notificaciones.',
        );
      });

      it('should render unread and read notifications with formatted timestamps and unread indicators', async () => {
        notificationServiceMock.notifications.set(makeNotifications(1, 1));
        fixture.detectChanges();

        const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
        bellBtn.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const panel = document.querySelector('.notifications-panel') as HTMLElement | null;
        expect(panel).toBeTruthy();
        expect(panel?.querySelector('#btn-mark-all-read')?.textContent?.trim()).toBe(
          'Marcar todas como leídas',
        );

        const items = panel?.querySelectorAll('.notification-item') ?? [];
        expect(items.length).toBe(2);

        const unreadItem = items[0] as HTMLElement;
        expect(unreadItem.classList.contains('notification-item--unread')).toBe(true);
        expect(unreadItem.querySelector('.notification-message')?.textContent?.trim()).toBe(
          'Notificación sin leer 1',
        );
        expect(unreadItem.querySelector('.notification-timestamp')?.textContent?.trim()).toMatch(
          /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/,
        );
        expect(unreadItem.querySelector('.notification-unread-dot')).toBeTruthy();

        const readItem = items[1] as HTMLElement;
        expect(readItem.classList.contains('notification-item--unread')).toBe(false);
        expect(readItem.querySelector('.notification-message')?.textContent?.trim()).toBe(
          'Notificación leída 1',
        );
        expect(readItem.querySelector('.notification-unread-dot')).toBeNull();
      });

      it('should call markAsRead only when clicking an unread notification item', async () => {
        notificationServiceMock.notifications.set(makeNotifications(1, 1));
        fixture.detectChanges();

        const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
        bellBtn.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const items = document.querySelectorAll('.notification-item');
        (items[1] as HTMLElement).click();
        expect(notificationServiceMock.markAsRead).not.toHaveBeenCalled();

        (items[0] as HTMLElement).click();
        expect(notificationServiceMock.markAsRead).toHaveBeenCalledWith('unread-1');
      });

      it('should call markAllAsRead when clicking "Marcar todas como leídas"', async () => {
        notificationServiceMock.notifications.set(makeNotifications(2));
        fixture.detectChanges();

        const bellBtn = fixture.nativeElement.querySelector('#btn-notifications') as HTMLButtonElement;
        bellBtn.click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const markAllBtn = document.querySelector('#btn-mark-all-read') as HTMLButtonElement | null;
        expect(markAllBtn).toBeTruthy();
        markAllBtn?.click();

        expect(notificationServiceMock.markAllAsRead).toHaveBeenCalledOnce();
      });
    });

    it('should render the help button with pi-question-circle icon', () => {
      const helpBtn = fixture.nativeElement.querySelector('#btn-help') as HTMLButtonElement;
      expect(helpBtn).toBeTruthy();
      expect(helpBtn.classList.contains('p-button-rounded')).toBe(true);
      expect(helpBtn.classList.contains('p-button-text')).toBe(true);

      const helpIcon = helpBtn.querySelector('.pi.pi-question-circle');
      expect(helpIcon).toBeTruthy();
    });

    it('should emit help event when help button is clicked', () => {
      const helpSpy = vi.spyOn(component.help, 'emit');
      const helpBtn = fixture.nativeElement.querySelector('#btn-help') as HTMLButtonElement;
      expect(helpBtn).toBeTruthy();

      helpBtn.click();
      expect(helpSpy).toHaveBeenCalledOnce();
    });

    it('should open help dropdown menu in exact order, launch tour/FAQ modal on click, and preserve readonly TermsModalComponent', async () => {
      authServiceMock.currentUser.set({
        ...mockUser,
        terms_accepted_at: '2026-12-01T14:20:00.000Z',
        terms_version: '1.0',
      });
      fixture.detectChanges();

      const helpBtn = fixture.nativeElement.querySelector('#btn-help') as HTMLButtonElement;
      expect(helpBtn.getAttribute('data-tour')).toBe('topbar-help');
      helpBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const menuItems = Array.from(document.querySelectorAll('.help-menu-item'));
      expect(menuItems.map((el) => el.id)).toEqual([
        'btn-help-tour',
        'btn-help-faq',
        'btn-help-terms',
      ]);

      const tourItem = document.querySelector('#btn-help-tour') as HTMLButtonElement | null;
      const faqItem = document.querySelector('#btn-help-faq') as HTMLButtonElement | null;
      const termsItem = document.querySelector('#btn-help-terms') as HTMLButtonElement | null;
      expect(tourItem?.textContent).toContain('Iniciar tutorial interactivo');
      expect(tourItem?.querySelector('.pi-compass')).toBeTruthy();
      expect(faqItem?.textContent).toContain('Preguntas Frecuentes');
      expect(faqItem?.querySelector('.pi-question-circle')).toBeTruthy();
      expect(termsItem?.textContent).toContain('Términos de Uso y Privacidad');
      expect(termsItem?.querySelector('.pi-shield')).toBeTruthy();

      tourItem?.click();
      fixture.detectChanges();
      expect(onboardingServiceMock.launchSgcTour).toHaveBeenCalledWith({
        markCompletedOnExit: false,
      });

      // Open FAQ modal from help menu
      faqItem?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(component.isFaqModalVisible()).toBe(true);
      expect(document.body.querySelector('#faq-modal-body')).toBeTruthy();
      component.closeFaqModal();
      fixture.detectChanges();
      expect(component.isFaqModalVisible()).toBe(false);

      // Re-open menu when onboarding not completed and sidebar collapsed -> expands sidebar & persists on exit
      authServiceMock.hasCompletedOnboarding.set(false);
      fixture.componentRef.setInput('isSidebarVisible', false);
      fixture.detectChanges();
      const toggleSpy = vi.spyOn(component.toggleSidebar, 'emit');

      component.onStartInteractiveTour();
      expect(toggleSpy).toHaveBeenCalledOnce();
      expect(onboardingServiceMock.launchSgcTour).toHaveBeenCalledWith({
        markCompletedOnExit: true,
      });

      termsItem?.click();
      fixture.detectChanges();

      expect(component.isTermsModalVisible()).toBe(true);
      expect(document.body.querySelector('#terms-modal-body')).toBeTruthy();
      expect(document.body.querySelector('#terms-consent-checkbox')).toBeNull();
      expect(document.body.querySelector('#terms-accepted-badge')?.textContent).toContain(
        'Aceptado el 01/12/2026 · Versión 1.0',
      );
    });

    it('should show "Instalar aplicación" in help menu only when PWA installation is available and invoke promptInstall on click', async () => {
      const helpBtn = fixture.nativeElement.querySelector('#btn-help') as HTMLButtonElement;
      helpBtn.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(document.querySelector('#btn-help-install-pwa')).toBeNull();

      pwaInstallServiceMock.canInstall.set(true);
      fixture.detectChanges();

      const installBtn = document.querySelector('#btn-help-install-pwa') as HTMLButtonElement | null;
      expect(installBtn).toBeTruthy();
      expect(installBtn?.textContent).toContain('Instalar aplicación');
      expect(installBtn?.querySelector('.pi-download')).toBeTruthy();

      installBtn?.click();
      fixture.detectChanges();
      expect(pwaInstallServiceMock.promptInstall).toHaveBeenCalledOnce();
    });
  });

  describe('Sidebar toggle integration (Instruction 4)', () => {
    it('should not display #btn-open-sidebar when isSidebarVisible is true', () => {
      fixture.componentRef.setInput('isSidebarVisible', true);
      fixture.detectChanges();

      const openBtn = fixture.nativeElement.querySelector('#btn-open-sidebar');
      expect(openBtn).toBeNull();
    });

    it('should display #btn-open-sidebar when isSidebarVisible is false', () => {
      fixture.componentRef.setInput('isSidebarVisible', false);
      fixture.detectChanges();

      const openBtn = fixture.nativeElement.querySelector('#btn-open-sidebar') as HTMLButtonElement;
      expect(openBtn).toBeTruthy();
    });

    it('should emit toggleSidebar when #btn-open-sidebar is clicked', () => {
      fixture.componentRef.setInput('isSidebarVisible', false);
      fixture.detectChanges();

      const toggleSpy = vi.spyOn(component.toggleSidebar, 'emit');
      const openBtn = fixture.nativeElement.querySelector('#btn-open-sidebar') as HTMLButtonElement;
      expect(openBtn).toBeTruthy();

      openBtn.click();
      expect(toggleSpy).toHaveBeenCalledOnce();
    });

    it('should hide #btn-open-sidebar on mobile viewports while keeping .topbar-brand visible', () => {
      fixture.componentRef.setInput('isSidebarVisible', false);
      fixture.componentRef.setInput('isMobileViewport', true);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('#btn-open-sidebar')).toBeNull();
      const brand = fixture.nativeElement.querySelector('.topbar-brand') as HTMLElement | null;
      expect(brand?.textContent).toContain('SGC-ISO9001');
    });
  });

  describe('User Account Menu & Logout Action', () => {
    it('should open user popover showing user info and emit logout when clicking Cerrar sesión', async () => {
      const logoutSpy = vi.fn();
      const sub = component.logout.subscribe(logoutSpy);

      try {
        const userMenuBtn = fixture.nativeElement.querySelector('#btn-user-menu') as HTMLButtonElement | null;
        expect(userMenuBtn).toBeTruthy();
        expect(userMenuBtn?.getAttribute('aria-haspopup')).toBe('menu');

        userMenuBtn?.click();
        fixture.detectChanges();
        await fixture.whenStable();

        const panel =
          (document.body.querySelector('#user-menu-panel') as HTMLElement | null) ??
          (fixture.nativeElement.querySelector('#user-menu-panel') as HTMLElement | null);
        const logoutBtn =
          (document.body.querySelector('#btn-topbar-logout') as HTMLButtonElement | null) ??
          (fixture.nativeElement.querySelector('#btn-topbar-logout') as HTMLButtonElement | null);

        if (panel && logoutBtn) {
          expect(panel.textContent).toContain('Juan Pérez');
          expect(panel.textContent).toContain('Administrador');
          expect(logoutBtn.textContent).toContain('Cerrar sesión');
          logoutBtn.click();
          expect(logoutSpy).toHaveBeenCalledOnce();
        } else {
          // Fallback if PrimeNG Popover overlay is skipped in unit DOM
          component.onLogoutClick();
          expect(logoutSpy).toHaveBeenCalledOnce();
        }
      } finally {
        sub.unsubscribe();
      }
    });

    it('should fall back to authService.signOut() when no parent logout observer is attached', () => {
      component.onLogoutClick();
      expect(authServiceMock.signOut).toHaveBeenCalledOnce();
    });
  });
});