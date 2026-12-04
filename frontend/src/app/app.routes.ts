import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { roleGuard } from './core/guards/role.guard';
import { AppLayoutComponent } from './core/layout/app-layout/app-layout.component';
import { LoginComponent } from './features/auth/login/login';
import { UserListComponent } from './features/users/user-list/user-list';
import { DocumentListComponent } from './features/documents/document-list/document-list';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { AuditReportsComponent } from './features/reports/audit-reports/audit-reports.component';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent,
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./features/auth/forgot-password/forgot-password.component').then(
        (m) => m.ForgotPasswordComponent,
      ),
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./features/auth/reset-password/reset-password.component').then(
        (m) => m.ResetPasswordComponent,
      ),
  },
  {
    path: '',
    component: AppLayoutComponent,
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      {
        path: 'dashboard',
        component: DashboardComponent,
      },
      {
        path: 'users',
        component: UserListComponent,
      },
      {
        path: 'processes',
        canActivate: [authGuard, roleGuard],
        data: { roles: ['ADMIN'] },
        loadComponent: () =>
          import('./features/processes/process-list/process-list.component').then(
            (m) => m.ProcessListComponent,
          ),
      },
      {
        path: 'documents',
        children: [
          {
            path: '',
            loadComponent: () =>
              import('./features/documents/repository-hub/repository-hub.component').then(
                (m) => m.RepositoryHubComponent,
              ),
          },
          {
            path: 'internal',
            component: DocumentListComponent,
          },
          {
            path: 'external',
            loadComponent: () =>
              import(
                './features/documents/external-document-list/external-document-list.component'
              ).then((m) => m.ExternalDocumentListComponent),
          },
        ],
      },
      {
        path: 'reportes',
        canActivate: [authGuard, roleGuard],
        data: { roles: ['ADMIN'] },
        component: AuditReportsComponent,
      },
      {
        path: 'auditoria',
        redirectTo: 'reportes',
      },
      {
        path: '',
        redirectTo: 'dashboard',
        pathMatch: 'full',
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];