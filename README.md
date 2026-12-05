# SGC-ISO9001 — Intranet del Sistema de Gestión de Calidad

Aplicación web progresiva (**PWA**) desarrollada para la gestión documental controlada bajo la norma **ISO 9001**, con control de ciclo de vida, trazabilidad de auditoría, acuses de lectura obligatoria, documentos externos, notificaciones en tiempo real y por correo electrónico, respaldo automático en Google Drive y diseño adaptable a escritorio, tablet y móvil.

---

## Descripción y Alcance

La plataforma centraliza el ciclo completo de la documentación controlada de la organización:

- **Repositorio Documental Interno:** Carga de PDFs con versionado automático incremental (`v00`, `v01`, ...), búsqueda por código o título, filtros por proceso, estado y rango de fechas, y exportación del Listado Maestro a **PDF** y **Excel**.
- **Ciclo de Vida ISO 9001 y RBAC Multi-Rol:** Flujo controlado con matriz de roles combinables (`ADMIN`, `EDITOR`, `REVIEWER`, `APPROVER`, `READER`) y alcance por área/proceso:
  - `Borrador (DRAFT)` → `Revisado (REVIEWED)` → `Aprobado (APPROVED)` → `Obsoleto (OBSOLETE)` / `Dado de baja (DISCONTINUED)`.
- **Descarga Segura con Marca de Agua:** Estampado en cliente mediante `pdf-lib` de la leyenda indeleble `"Copia no controlada, válida sólo para el día DD/MM/YYYY, destruir pasada esa fecha."` en fecha de Argentina (`America/Argentina/Cordoba`).
- **Acuses de Lectura Obligatoria:** Al aprobarse un documento, los usuarios con rol `READER` del proceso visualizan el documento pendiente en el Dashboard y registran su conformidad con huella criptográfica SHA-256 (`audit_acknowledgements_view`).
- **Documentos Externos:** Módulo independiente (`/documents/external`) para manuales de equipos, insertos de reactivos y documentos de origen externo con carga/edición/baja para `ADMIN` y `APPROVER` y consulta de vigentes para todos los roles.
- **Reportes de Auditoría y Trazabilidad:** Tablero de confirmaciones de lectura, historial global inmutable (`audit_logs`) y línea de tiempo por documento con exportación a PDF y Excel.
- **Dashboard Analítico:** Indicadores KPI, porcentaje de adherencia de lectura, gráficos interactivos (`Chart.js`) y filtro por rango temporal o presets (`Todo el historial`, `Último mes`, `Último trimestre`).
- **Cumplimiento, Onboarding y PWA:** Aceptación obligatoria de Términos y Condiciones con versionado inmutable, tutorial interactivo guiado por rol (`driver.js`), Preguntas Frecuentes (FAQ) filtradas por rol, cierre automático por inactividad e instalabilidad PWA.

---

## Arquitectura y Stack Tecnológico

| Capa | Tecnología / Librería | Propósito |
|---|---|---|
| **Frontend** | Angular 22 (`Standalone Components`, `Signals`, `@angular/service-worker`) | SPA/PWA reactiva con control de rutas y guards (`authGuard`, `roleGuard`) |
| **UI & Gráficos** | PrimeNG 22 + PrimeIcons + `Chart.js` 4 | Tablas, modales, popovers, acordeones y gráficos del Dashboard |
| **PDF & Reportes** | `ngx-extended-pdf-viewer`, `pdf-lib`, `jsPDF` + `jspdf-autotable`, `xlsx` + `file-saver` | Visor seguro, marca de agua PDF en cliente y exportación PDF/Excel |
| **Onboarding** | `driver.js` | Tour interactivo guiado con anclas `data-tour` dependientes del rol |
| **Backend & BD** | Supabase (`PostgreSQL`, `Auth`, `Storage`, `RLS`, `Realtime`, `pg_cron`, `pg_net`) | Autenticación, políticas RLS multi-rol, triggers de auditoría/notificaciones y almacenamiento `sgc-files` |
| **Edge Functions** | Deno / TypeScript (`send-email-notification`, `send-pending-reminders`, `sync-document-to-drive`) | Despacho de correos vía Resend, recordatorios > 3 días y respaldo automático en Google Drive |
| **Hosting** | Vercel (`frontend/vercel.json`) | Distribución HTTPS, cabeceras de seguridad y reglas de caché PWA |

---

## Estructura del Repositorio

```text
sgc-iso9001/
├── frontend/
│   ├── angular.json                  # Configuración de build, lint, Vitest y Service Worker
│   ├── ngsw-config.json              # Estrategia de caché segura del Service Worker (sin cachear API/Auth)
│   ├── vercel.json                   # Redirección HTTP→HTTPS, HSTS, rewrites SPA y headers PWA
│   ├── public/                       # Manifest Web App, favicon SVG/ICO e íconos PWA
│   └── src/
│       ├── environments/             # Configuración pública de Supabase (URL + anon key)
│       └── app/
│           ├── core/                 # Guards, layout (sidebar/bottom-nav/topbar), modelos, servicios y utilidades
│           ├── features/             # Vistas funcionales: auth, dashboard, documents, processes, reports, users
│           └── shared/               # Componentes compartidos (pdf-viewer, terms-modal, faq-modal) y constantes
└── supabase/
    ├── config.toml                   # Configuración JWT de Edge Functions (`verify_jwt = false` para webhooks/cron)
    ├── functions/
    │   ├── deno.json                 # Import map compartido para Edge Functions
    │   ├── send-email-notification/  # Webhook Resend HTML/texto + email-template.ts + email-template.test.ts
    │   ├── send-pending-reminders/   # Cron diario 08:00 ART para documentos pendientes > 3 días
    │   └── sync-document-to-drive/   # Webhook OAuth 2.0 de respaldo PDF en Google Drive v3
    └── migrations/                   # Esquema SQL completo, funciones RPC, triggers, RLS y pg_cron
```

---

## Variables de Entorno y Secretos

> **Nota de seguridad:** No almacene claves privadas, tokens OAuth, API keys reales ni correos personales en el repositorio.

### Frontend (`frontend/src/environments/environment.ts` / Vercel)

| Clave | Descripción | Ejemplo / Placeholder |
|---|---|---|
| `production` | Bandera de entorno productivo | `false` / `true` |
| `supabase.url` | URL del proyecto Supabase | `https://<PROJECT_REF>.supabase.co` |
| `supabase.anonKey` | Clave pública `anon` (protegida por RLS en PostgreSQL) | `<SUPABASE_ANON_KEY>` |

### Supabase Edge Functions (`Dashboard → Edge Functions → Secrets`)

| Secreto | Función(es) | Descripción | Auto-inyectado |
|---|---|---|---|
| `SUPABASE_URL` | Todas | URL del proyecto Supabase | Sí |
| `SUPABASE_SERVICE_ROLE_KEY` | Todas | Clave `service_role` para consultas administrativas | Sí |
| `RESEND_API_KEY` | `send-email-notification` | API key de [Resend](https://resend.com) para envío transaccional | No |
| `EMAIL_FROM` | `send-email-notification` | Remitente de dominio verificado (ej. `SGC ISO 9001 <noreply@tu-dominio.com>`) | No |
| `APP_URL` | `send-email-notification` | URL pública HTTPS de la aplicación en Vercel (usada en el botón CTA del correo) | No |
| `CRON_SECRET` | `send-pending-reminders` | Token Bearer/header opcional para invocaciones `pg_cron` (si no se define, usa `SUPABASE_SERVICE_ROLE_KEY`) | No |
| `SKIP_DIRECT_EMAIL_INVOKE` | `send-pending-reminders` | `"true"` únicamente si el webhook de `INSERT` en `notifications` ya despacha correos para evitar doble invocación | No |
| `GOOGLE_CLIENT_ID` | `sync-document-to-drive` | Client ID OAuth 2.0 de Google Cloud | No |
| `GOOGLE_CLIENT_SECRET` | `sync-document-to-drive` | Client Secret OAuth 2.0 de Google Cloud | No |
| `GOOGLE_REFRESH_TOKEN` | `sync-document-to-drive` | Refresh Token autorizado sobre Drive API v3 | No |
| `GOOGLE_DRIVE_FOLDER_ID` | `sync-document-to-drive` | ID de la carpeta destino en Google Drive | No |

### Supabase Vault (`pg_cron` para `send-pending-reminders`)

Al configurar el cron en PostgreSQL (`supabase/migrations/20261129160000_setup_pending_reminders_cron.sql`), registre los secretos en Vault mediante el SQL Editor:

- `project_url`: `https://<PROJECT_REF>.supabase.co`
- `cron_secret` (o `service_role_key`): `<CRON_SECRET_OR_SERVICE_ROLE_KEY>`

---

## Instalación y Ejecución Local

### Requisitos previos

- **Node.js** `>= 22` y **npm** `>= 11`
- **Deno** (para ejecutar pruebas unitarias de Edge Functions)
- **Supabase CLI** (vía `npx supabase`) para vincular proyecto, aplicar migraciones y desplegar Edge Functions

### Frontend (`frontend/`)

```bash
cd frontend
npm install

# Servidor de desarrollo local (http://localhost:4200)
npm start

# Verificación estática (ESLint / Angular ESLint)
npm run lint

# Suite completa de pruebas unitarias (Vitest)
npm test -- --watch=false

# Build de producción con Service Worker PWA (dist/frontend)
npm run build
```

Desde la raíz del repositorio también se pueden ejecutar con `--prefix frontend` (`npm --prefix frontend run lint`, `npm --prefix frontend test -- --watch=false`, `npm --prefix frontend run build`).

### Supabase (`supabase/`)

```bash
# Vincular el entorno remoto
npx supabase link --project-ref <PROJECT_REF>

# Aplicar todas las migraciones SQL al proyecto vinculado
npx supabase db push

# Configurar secretos requeridos en Edge Functions
npx supabase secrets set RESEND_API_KEY=<RESEND_API_KEY> EMAIL_FROM="SGC <noreply@tu-dominio.com>" APP_URL=https://<tu-app>.vercel.app

# Desplegar Edge Functions
npx supabase functions deploy send-email-notification --no-verify-jwt
npx supabase functions deploy send-pending-reminders --no-verify-jwt
npx supabase functions deploy sync-document-to-drive --no-verify-jwt

# Ejecutar pruebas unitarias offline de plantillas de correo en Deno
deno test supabase/functions/send-email-notification/email-template.test.ts
```

---

## Despliegue y Seguridad

### Vercel (`frontend/vercel.json`)

- **HTTPS obligatorio:** Redirección permanente (`308`) de `http://` a `https://` evaluando `x-forwarded-proto`.
- **Cabeceras HTTP de seguridad:** `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` y `X-Frame-Options: SAMEORIGIN`.
- **Actualizaciones inmediatas de PWA:** `Cache-Control: public, max-age=0, must-revalidate` en `/ngsw-worker.js`, `/ngsw.json` y `/manifest.webmanifest`. En `frontend/ngsw-config.json`, los endpoints de Supabase y URLs firmadas quedan excluidos del caché (`dataGroups: []`) para no servir tokens o PDFs obsoletos.

### Webhooks y Tareas Programadas en Supabase

Para habilitar la automatización completa en producción, asegúrese de configurar en **Supabase Dashboard → Database → Webhooks**:

1. **`on_notification_insert`** sobre tabla `public.notifications` (evento `INSERT`) → Edge Function `send-email-notification`.
2. **Webhook de respaldo Drive** sobre tabla `public.documents` (eventos `INSERT` / `UPDATE`) → Edge Function `sync-document-to-drive`.
3. **Cron diario de recordatorios:** Configurado automáticamente vía `pg_cron` (`sgc-send-pending-reminders-daily`, `0 11 * * *` UTC = `08:00` `America/Argentina/Cordoba`) ejecutando `public.trigger_pending_document_reminders()`.

### Política de Ramas (Git Flow)

- `main`: Rama estable de producción. Solo recibe merges validados desde `develop` (o hotfixes críticos) tras superar `lint`, pruebas unitarias y `build`.
- `develop`: Rama principal de integración previa a UAT y release.
- `feat/*` y `fix/*`: Ramas de trabajo por ticket (`SCRUM-*`), integradas mediante Pull Request hacia `develop`.
