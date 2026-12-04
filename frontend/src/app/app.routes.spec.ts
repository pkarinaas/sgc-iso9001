import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Route, type Routes } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';

@Component({ standalone: true, template: '' })
class DummyRouteStubComponent {}

function cloneRoutesWithStubs(sourceRoutes: Routes): Routes {
  return sourceRoutes.map((route): Route => {
    const cloned: Route = {
      path: route.path,
      redirectTo: route.redirectTo,
      pathMatch: route.pathMatch,
      canActivate: route.canActivate,
      canActivateChild: route.canActivateChild,
      data: route.data,
    };

    if (route.component || route.loadComponent) {
      cloned.component = DummyRouteStubComponent;
    }

    if (route.children) {
      cloned.children = cloneRoutesWithStubs(route.children);
    }

    return cloned;
  });
}

describe('App Routes Wildcard (404) Handling', () => {
  let authServiceMock: {
    waitForInitialization: ReturnType<typeof vi.fn>;
    isAuthenticated: ReturnType<typeof vi.fn>;
    getCurrentUserProfile: ReturnType<typeof vi.fn>;
    terminateSession: ReturnType<typeof vi.fn>;
    hasRole: ReturnType<typeof vi.fn>;
    getUserRole: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    authServiceMock = {
      waitForInitialization: vi.fn().mockResolvedValue(undefined),
      isAuthenticated: vi.fn().mockReturnValue(true),
      getCurrentUserProfile: vi.fn().mockResolvedValue({ id: 'usr-1', is_active: true }),
      terminateSession: vi.fn().mockResolvedValue(undefined),
      hasRole: vi.fn().mockReturnValue(false),
      getUserRole: vi.fn().mockResolvedValue('READER'),
    };

    await TestBed.configureTestingModule({
      providers: [
        provideRouter(cloneRoutesWithStubs(routes)),
        { provide: AuthService, useValue: authServiceMock },
      ],
    }).compileComponents();
  });

  it('should define the wildcard route redirecting to dashboard', () => {
    const wildcardRoute = routes.find((route) => route.path === '**');
    expect(wildcardRoute).toBeDefined();
    expect(wildcardRoute?.redirectTo).toBe('dashboard');
  });

  it('should redirect authenticated users from non-existent URLs to /dashboard cleanly', async () => {
    const router = TestBed.inject(Router);
    authServiceMock.isAuthenticated.mockReturnValue(true);

    const firstSuccess = await router.navigateByUrl('/ruta-inexistente');
    expect(firstSuccess).toBe(true);
    expect(router.url).toBe('/dashboard');

    const secondSuccess = await router.navigateByUrl('/documents/999999');
    expect(secondSuccess).toBe(true);
    expect(router.url).toBe('/dashboard');
  });

  it('should redirect unauthenticated users from non-existent URLs to /login via authGuard', async () => {
    const router = TestBed.inject(Router);
    authServiceMock.isAuthenticated.mockReturnValue(false);

    const firstSuccess = await router.navigateByUrl('/ruta-inexistente');
    expect(firstSuccess).toBe(true);
    expect(router.url).toBe('/login');

    // Move to a public route first so redirecting back to /login triggers a fresh navigation
    await router.navigateByUrl('/forgot-password');
    expect(router.url).toBe('/forgot-password');

    const secondSuccess = await router.navigateByUrl('/documents/999999');
    expect(secondSuccess).toBe(true);
    expect(router.url).toBe('/login');
  });
});
