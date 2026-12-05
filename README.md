# SGC-ISO9001 — Quality Management System Intranet (PWA)

Controlled ISO 9001 document management intranet with role-based approval workflows, cryptographic reading acknowledgements, dynamic PDF watermarking, real-time notifications, and mobile-first PWA support.

[![Angular](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)](https://angular.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PrimeNG](https://img.shields.io/badge/PrimeNG-22-06B6D4)](https://primeng.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%7C%20RLS%20%7C%20Edge%20Functions-3ECF8E?logo=supabase&logoColor=white)](https://supabase.com)
[![PWA](https://img.shields.io/badge/PWA-Installable-5A0FC8)](https://web.dev/progressive-web-apps/)
[![Vercel](https://img.shields.io/badge/Vercel-HTTPS%20%2B%20HSTS-000000?logo=vercel&logoColor=white)](https://vercel.com)

> **Live Demo:** [`https://your-deployment-url.vercel.app`](https://your-deployment-url.vercel.app) *(Authentication is enforced via Supabase Auth and role-scoped RLS; demo account access is available upon request.)*

---

## Overview & Problem Solved

Organizations operating under **ISO 9001** often struggle with uncontrolled PDF copies circulating on shared drives, untracked revisions, and manual spreadsheets used to prove staff read updated procedures. **SGC-ISO9001** solves this by centralizing controlled internal procedures and external supplier documents in an auditable, role-enforced intranet PWA:

- **Controlled ISO 9001 Lifecycle & Multi-Role RBAC:** Enforces `DRAFT → REVIEWED → APPROVED → OBSOLETE / DISCONTINUED` state transitions across combinable roles (`ADMIN`, `EDITOR`, `REVIEWER`, `APPROVER`, `READER`) scoped to assigned process areas.
- **Cryptographic Mandatory Reading Acknowledgements:** Upon approval, assigned `READER` users see pending documents on their Dashboard and submit reading confirmations hashed with SHA-256 (`audit_acknowledgements_view`).
- **Dynamic Client-Side PDF Watermarking:** Controlled PDF downloads are stamped across every page in the browser via `pdf-lib` (`"Copia no controlada, válida sólo para el día DD/MM/YYYY, destruir pasada esa fecha."`) normalized to `America/Argentina/Cordoba` (`UTC-3`) so printed copies never shift dates or clip margins.
- **Automated Real-Time & Email Notifications:** In-app Realtime alerts, transactional emails via Resend, and daily `pg_cron` reminders for documents stalled over 3 days.
- **External Documents & Audit Reporting:** Dedicated external-document repository (`/documents/external`) plus filterable audit acknowledgement and immutable `audit_logs` tables exportable to PDF and Excel.
- **Mobile-First Installable PWA:** Native-style mobile bottom navigation (`<= 768px`), role-aware interactive onboarding (`driver.js`), role-filtered FAQ, immutable Terms & Conditions consent, and automatic inactivity logout.

---

## Screenshots

| Analytics Dashboard & Pending Reads | Controlled Document Repository |
| :---: | :---: |
| ![SGC-ISO9001 Analytics Dashboard](docs/screenshots/dashboard.png) | ![SGC-ISO9001 Document Repository](docs/screenshots/repository.png) |
| *Role-aware Dashboard with KPI cards, Chart.js analytics, date presets, and pending reading queue.* | *Master Document List with automated versioning, process/status/date filters, Drive sync badges, and PDF/Excel export.* |

<p align="center">
  <img src="docs/screenshots/mobile-pwa.png" alt="SGC-ISO9001 Mobile PWA View" width="320" />
  <br />
  <em>Responsive mobile PWA layout (&lt;= 768px) with fixed bottom navigation bar and account popover.</em>
</p>

---

## Tech Stack

| Category | Technologies |
| :--- | :--- |
| **Frontend** | Angular 22 (Standalone Components, Signals, `@angular/service-worker` PWA), TypeScript 6.0, RxJS |
| **UI & Data Visualization** | PrimeNG 22, PrimeIcons, Chart.js 4, `driver.js` (role-aware interactive onboarding) |
| **PDF & Export Tooling** | `ngx-extended-pdf-viewer`, `pdf-lib` (client-side PDF watermarking), `jsPDF` + `jspdf-autotable`, `xlsx` + `file-saver` |
| **Backend / BaaS** | Supabase (PostgreSQL, Auth, Storage `sgc-files`, Row Level Security, Triggers, Realtime, `pg_cron`, `pg_net`, Vault) |
| **Notifications & Integrations** | Deno Edge Functions (`send-email-notification`, `send-pending-reminders`, `sync-document-to-drive`), Resend API, Google Drive API v3 (OAuth 2.0) |
| **Testing & Quality** | Vitest (`@angular/build:unit-test`), Deno Test (offline Edge Function template suite), Angular ESLint (`typescript-eslint`) |
| **Deployment & Security** | Vercel (`frontend/vercel.json` HTTP→HTTPS redirects, HSTS, security & PWA cache headers), Git Flow |

---

## Key Engineering Highlights

- **Defense-in-Depth RBAC & Row Level Security (RLS):** Frontend route guards (`authGuard`, `roleGuard`) and UI capabilities mirror PostgreSQL RLS policies across a `Role × Process` matrix, evaluating `is_active = TRUE` fail-closed on every session check and query.
- **Server-Driven Transactional Email Pipeline:** Document writes fire a PostgreSQL trigger (`on_document_workflow_update`) that inserts deduplicated notification rows exclusively for active, process-assigned recipients (excluding the acting user). A Supabase Database Webhook (`on_notification_insert`) invokes the `send-email-notification` Deno Edge Function, which dispatches HTML + `text/plain` emails through Resend using `Idempotency-Key: notification-<id>` and always returns HTTP `200` on permanent failures to avoid webhook retry storms.
- **Dynamic Client-Side Watermarking & Automated Drive Backup:** `DocumentService` computes exact rotated bounding-box typography in `pdf-lib` so 3-line diagonal watermarks center cleanly on both portrait and landscape pages, while approved documents automatically queue asynchronous OAuth 2.0 backups to Google Drive via `sync-document-to-drive` with bounded UI polling.
- **PWA Safety & Edge Security:** `frontend/ngsw-config.json` keeps `dataGroups: []` so Supabase auth tokens, live API queries, and short-lived signed PDF URLs are never cached offline, while `frontend/vercel.json` enforces permanent `308` HTTP → HTTPS redirection, `Strict-Transport-Security`, and `max-age=0, must-revalidate` headers on `ngsw-worker.js`, `ngsw.json`, and `manifest.webmanifest`.

---

## Local Setup & Running the Project

### Prerequisites

- **Node.js** `>= 22` and **npm** `>= 11`
- **Deno** (for Edge Function unit tests)
- **Supabase CLI** (`npx supabase`) for database migrations and Edge Function deployment

### 1. Clone & Configure Frontend

```bash
git clone https://github.com/pkarinaas/sgc-iso9001.git
cd sgc-iso9001/frontend
npm install
```

Set your Supabase project URL and public `anon` key in `frontend/src/environments/environment.ts` before starting or building.

### 2. Frontend Commands

```bash
# Start local dev server (http://localhost:4200)
npm start

# Run ESLint (0 errors, 0 warnings enforced)
npm run lint

# Run Vitest unit test suite
npm test -- --watch=false

# Build production bundle + Angular Service Worker (dist/frontend)
npm run build
```

*(You can also run these from the repository root via `npm --prefix frontend run <script>`.)*

### 3. Supabase Database & Edge Functions

```bash
# Link to your target Supabase project
npx supabase link --project-ref <PROJECT_REF>

# Push SQL migrations (tables, RPCs, triggers, RLS, pg_cron)
npx supabase db push

# Configure Edge Function secrets
npx supabase secrets set RESEND_API_KEY=<RESEND_API_KEY> EMAIL_FROM="SGC <noreply@your-domain.com>" APP_URL=https://<your-app>.vercel.app

# Deploy Edge Functions
npx supabase functions deploy send-email-notification --no-verify-jwt
npx supabase functions deploy send-pending-reminders --no-verify-jwt
npx supabase functions deploy sync-document-to-drive --no-verify-jwt

# Run offline Edge Function template & validation tests
deno test supabase/functions/send-email-notification/email-template.test.ts
```

### Environment Variables & Secrets

> **Security note:** Never commit real API keys, OAuth tokens, passwords, or private emails to version control.

#### Frontend (`frontend/src/environments/environment.ts`)

| Key | Description | Placeholder |
| :--- | :--- | :--- |
| `production` | Production build flag | `false` / `true` |
| `supabase.url` | Supabase project REST URL | `https://<PROJECT_REF>.supabase.co` |
| `supabase.anonKey` | Public Supabase `anon` key (protected by PostgreSQL RLS) | `<SUPABASE_ANON_KEY>` |

#### Supabase Edge Functions (`Dashboard → Edge Functions → Secrets`)

| Secret | Used By | Description | Auto-Injected |
| :--- | :--- | :--- | :--- |
| `SUPABASE_URL` | All functions | Supabase project URL | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | All functions | Service-role key for admin lookups | Yes |
| `RESEND_API_KEY` | `send-email-notification` | Resend transactional email API key | No |
| `EMAIL_FROM` | `send-email-notification` | Verified sender address (`SGC <noreply@your-domain.com>`) | No |
| `APP_URL` | `send-email-notification` | Public HTTPS Vercel URL used for the email CTA button | No |
| `CRON_SECRET` | `send-pending-reminders` | Optional bearer/`x-cron-secret` token for `pg_cron` invocations | No |
| `SKIP_DIRECT_EMAIL_INVOKE` | `send-pending-reminders` | Set to `"true"` if Database Webhooks already handle `INSERT` events | No |
| `GOOGLE_CLIENT_ID` | `sync-document-to-drive` | Google Cloud OAuth 2.0 Client ID | No |
| `GOOGLE_CLIENT_SECRET` | `sync-document-to-drive` | Google Cloud OAuth 2.0 Client Secret | No |
| `GOOGLE_REFRESH_TOKEN` | `sync-document-to-drive` | Long-lived Google Drive API v3 OAuth refresh token | No |
| `GOOGLE_DRIVE_FOLDER_ID` | `sync-document-to-drive` | Destination Google Drive folder ID | No |

#### Supabase Vault (`pg_cron` for `send-pending-reminders`)

Register `project_url` (`https://<PROJECT_REF>.supabase.co`) and `cron_secret` (or `service_role_key`) in Supabase Vault (`SELECT vault.create_secret(...)`) to enable the daily `08:00 America/Argentina/Cordoba` (`11:00 UTC`) reminder job.

---

## Repository Structure & Deployment

```text
sgc-iso9001/
├── docs/
│   └── screenshots/                  # README visual assets (dashboard, repository, mobile PWA)
├── frontend/
│   ├── angular.json                  # Angular CLI build, ESLint, Vitest, and PWA configuration
│   ├── ngsw-config.json              # Service Worker asset/cache rules (API & auth excluded)
│   ├── vercel.json                   # HTTP→HTTPS redirect, HSTS, security & PWA headers, SPA rewrites
│   ├── public/                       # Manifest Web App, SVG/ICO favicons, and PWA icon set
│   └── src/app/
│       ├── core/                     # Guards, shell layout (sidebar/bottom-nav/topbar), models, services, utils
│       ├── features/                 # Auth, dashboard, internal & external documents, processes, audit reports, users
│       └── shared/                   # PDF viewer modal, immutable Terms modal, role-aware FAQ modal
└── supabase/
    ├── config.toml                   # Edge Function runtime settings (`verify_jwt = false` for hooks/cron)
    ├── functions/                    # `send-email-notification`, `send-pending-reminders`, `sync-document-to-drive`
    └── migrations/                   # SQL schema, RPCs, triggers, RLS policies, and `pg_cron` setup
```

### Deployment & Git Flow

- **Vercel Hosting (`frontend/vercel.json`):** Enforces permanent HTTP → HTTPS redirects (`308`), security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`), SPA fallback rewrites, and zero-cache revalidation headers for PWA Service Worker updates.
- **Supabase Database Webhooks:** Configure `on_notification_insert` (`INSERT` on `public.notifications` → `send-email-notification`) and the Drive sync webhook (`INSERT`/`UPDATE` on `public.documents` → `sync-document-to-drive`) in the Supabase Dashboard.
- **Branching Strategy (Git Flow):** `main` tracks production releases; `develop` integrates verified features and UAT fixes from `feat/*` and `fix/*` branches via Pull Requests passing lint, unit tests, and production build checks.
