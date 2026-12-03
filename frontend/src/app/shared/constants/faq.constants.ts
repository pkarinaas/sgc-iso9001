import type { Role } from '../../core/models/user.model';

/** Canonical SGC user role codes. */
export type UserRole = Role['name'];

/** Functional categories grouping FAQ items. */
export type FaqCategory = 'general' | 'documents' | 'workflow' | 'administration';

/** Support inbox displayed in the Contact section of the FAQ modal. */
export const SUPPORT_CONTACT_EMAIL = 'calidad@laboratorio-sgc.com';

/** Default prefilled subject when opening the user's email client. */
export const SUPPORT_MAILTO_SUBJECT = 'Consulta SGC-ISO9001';

/** Mailto URI targeting the SGC quality & support team. */
export const SUPPORT_MAILTO_HREF = `mailto:${SUPPORT_CONTACT_EMAIL}?subject=${encodeURIComponent(SUPPORT_MAILTO_SUBJECT)}`;

/** Stable Accordion panel identifier for the Contact section. */
export const CONTACT_PANEL_ID = 'contact-support';

/** Structured FAQ entry optionally scoped to specific user roles. */
export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: FaqCategory;
  /** When omitted or empty, the question is visible to all authenticated users. */
  allowedRoles?: readonly UserRole[];
}

/**
 * Role-aware Frequently Asked Questions for the SGC-ISO9001 platform.
 */
export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: 'search-documents',
    question: '¿Cómo busco y filtro documentos internos o externos?',
    answer:
      'Ingresá al módulo Repositorio desde el menú lateral y elegí Documentos Internos o Documentos Externos. Podés escribir un código o título en el buscador superior y combinar los filtros de proceso, estado documental y rango de fechas (Desde / Hasta) para ubicar rápidamente el registro deseado.',
    category: 'general',
  },
  {
    id: 'reading-acknowledgement',
    question: '¿Cómo firmo mi confirmación (acuse) de lectura obligatoria?',
    answer:
      'Hacé clic en el botón con el ícono del ojo en la fila del documento o desde tus lecturas pendientes del Dashboard. Al abrir el visor, revisá el contenido completo, marcá la casilla de confirmación y presioná el botón para registrar tu acuse trazable con fecha y hora para auditorías ISO 9001.',
    category: 'general',
  },
  {
    id: 'notifications',
    question: '¿Cómo funcionan las notificaciones del sistema?',
    answer:
      'El ícono de la campanita en la barra superior te avisa en tiempo real sobre novedades vinculadas a tus roles y procesos: documentos aprobados disponibles para consulta, lecturas obligatorias pendientes y, para perfiles operativos, documentos que aguardan revisión o aprobación.',
    category: 'general',
  },
  {
    id: 'password-recovery',
    question: '¿Cómo recupero mi contraseña si la olvidé?',
    answer:
      'En la pantalla de inicio de sesión hacé clic en "¿Olvidaste tu contraseña?" e ingresá tu correo institucional. Recibirás un enlace de un solo uso por correo electrónico para definir una nueva contraseña segura sin intervención manual del administrador.',
    category: 'general',
  },
  {
    id: 'cloud-backup-session-security',
    question: '¿Cómo funciona el respaldo en la nube y la seguridad de mi sesión?',
    answer:
      'Cada documento aprobado cuenta con respaldo automático en la nube y un indicador visible de su estado de sincronización en el Listado Maestro. Además, para proteger la información en equipos compartidos del laboratorio, el sistema emite un aviso previo y cierra automáticamente la sesión tras un período de inactividad.',
    category: 'general',
  },
  {
    id: 'upload-version-documents',
    question: '¿Cómo subo un nuevo documento o cargo una nueva versión?',
    answer:
      'En Documentos Internos del Repositorio hacé clic en el botón "Subir Documento", completá los metadatos, asigná el proceso correspondiente y adjuntá el archivo PDF controlado. Los documentos nuevos ingresan en estado Borrador y, al actualizar un documento existente, el sistema conserva el historial de versiones anteriores.',
    category: 'documents',
    allowedRoles: ['ADMIN', 'EDITOR'],
  },
  {
    id: 'review-approval-workflow',
    question: '¿Cómo funciona el flujo de revisión, aprobación y baja de documentos?',
    answer:
      'El ciclo de vida documental sigue la secuencia Borrador → En Revisión → Aprobado → Obsoleto (o Discontinuado). Desde el Listado Maestro podés filtrar por estado, evaluar el archivo y avanzar la transición correspondiente o registrar observaciones de trazabilidad antes de otorgar su vigencia.',
    category: 'workflow',
    allowedRoles: ['ADMIN', 'REVIEWER', 'APPROVER'],
  },
  {
    id: 'admin-management-reports',
    question: '¿Cómo gestiono usuarios, procesos y reportes de auditoría?',
    answer:
      'Desde la sección Usuarios podés crear cuentas, asignar uno o varios roles, vincular procesos y desactivar accesos sin perder la trazabilidad histórica. En Procesos administrás las áreas activas del SGC, y en Reportes podés consultar y exportar listados consolidados para auditorías internas y externas.',
    category: 'administration',
    allowedRoles: ['ADMIN'],
  },
];
