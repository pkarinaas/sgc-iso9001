import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthService } from '../services/auth.service';

/**
 * Functional guard that protects routes requiring an active Supabase session
 * and an active `public.users` record (`is_active === true`).
 * Redirects unauthenticated users to `/login` and deactivated accounts to
 * `/login?reason=inactive` after terminating the session.
 *
 * The guard awaits `waitForInitialization()` before evaluating `isAuthenticated()`
 * to prevent the race condition that occurs when the page is reloaded (F5) and
 * the Supabase `getSession()` promise has not yet resolved.
 *
 * Usage in route config:
 *   { path: 'dashboard', canActivate: [authGuard], ... }
 *
 * @returns `true` when both an active Auth session and an active `public.users` profile exist;
 *          otherwise a `UrlTree` redirecting to `/login` (or `/login?reason=inactive` after
 *          terminating any deactivated user session).
 */
export const authGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  // Wait for the initial session hydration to complete (no-op when already done).
  await authService.waitForInitialization();

  if (!authService.isAuthenticated()) {
    return router.createUrlTree(['/login']);
  }

  const profile = await authService.getCurrentUserProfile(true);
  if (!profile || profile.is_active !== true) {
    await authService.terminateSession();
    return router.createUrlTree(['/login'], { queryParams: { reason: 'inactive' } });
  }

  return true;
};
