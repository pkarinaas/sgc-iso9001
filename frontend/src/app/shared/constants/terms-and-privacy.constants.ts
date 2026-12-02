/**
 * Current canonical version of the SGC-ISO9001 Terms & Conditions and Privacy Policy.
 */
export const CURRENT_TERMS_VERSION = '1.0';

/**
 * Publication month and year displayed alongside the active legal version.
 */
export const TERMS_LAST_UPDATED = 'Diciembre 2026';

/**
 * Structured legal clause rendered inside a document block.
 */
export interface LegalSection {
  /** Ordinal clause number within its document group (1-based). */
  number: number;
  /** Visible Spanish clause heading. */
  title: string;
  /** Ordered paragraphs belonging to this legal clause. */
  paragraphs: readonly string[];
}

/**
 * Distinct legal document block rendered inside the TermsModal scrollable body.
 */
export interface LegalDocumentGroup {
  /** Stable identifier distinguishing Terms of Use from Privacy Policy. */
  id: 'terms-of-use' | 'privacy-policy';
  /** Visible Spanish document title. */
  title: string;
  /** Concise Spanish summary line displayed beneath the document title. */
  subtitle: string;
  /** Ordered legal clauses contained in this document. */
  sections: readonly LegalSection[];
}

/**
 * Structured Terms of Use and Privacy Policy document groups for the SGC-ISO9001
 * intranet of the clinical analysis laboratory under Argentine Law.
 */
export const LEGAL_DOCUMENT_GROUPS: readonly LegalDocumentGroup[] = [
  {
    id: 'terms-of-use',
    title: 'Términos y Condiciones de Uso',
    subtitle: 'Condiciones de acceso, uso responsable y validez probatoria en el SGC-ISO9001',
    sections: [
      {
        number: 1,
        title: 'Generalidades y Descripción del Servicio',
        paragraphs: [
          'Los presentes Términos de Uso y Política de Privacidad regulan el acceso y utilización de la plataforma intranet del Sistema de Gestión de la Calidad (SGC-ISO9001) del laboratorio de análisis clínicos.',
          'El sistema constituye una herramienta corporativa de uso exclusivamente interno para el personal autorizado, destinada al control documental, la gestión de procesos y el aseguramiento de la trazabilidad exigida por la norma ISO 9001 vigente.',
        ],
      },
      {
        number: 2,
        title: 'Operaciones Habilitadas',
        paragraphs: [
          'Dentro de la plataforma, cada usuario podrá ejecutar únicamente las operaciones habilitadas según el rol y los procesos asignados por el Administrador de la aplicación.',
          'Entre las funcionalidades contempladas se incluyen la consulta de documentación controlada interna y documentos externos, la gestión del ciclo de vida documental (carga de borradores, revisión, aprobación y baja), el registro de confirmaciones obligatorias de lectura y la emisión de reportes de auditoría y trazabilidad.',
        ],
      },
      {
        number: 3,
        title: 'Acceso y Uso Responsable (Secreto de Credenciales)',
        paragraphs: [
          'Las credenciales de acceso (correo electrónico institucional y contraseña) son estrictamente personales, confidenciales e intransferibles. Queda prohibido compartir claves de ingreso o permitir que terceros operen bajo la sesión de otro colaborador.',
          'Es obligación del usuario resguardar la confidencialidad de su contraseña, cerrar sesión manualmente al finalizar su jornada en equipos compartidos del laboratorio —en complemento con el cierre automático por inactividad implementado en la plataforma— y notificar de inmediato al Área de Calidad ante cualquier sospecha de acceso no autorizado.',
        ],
      },
      {
        number: 4,
        title: 'Vigencia y Modificaciones',
        paragraphs: [
          'Estos Términos de Uso y la Política de Privacidad entran en vigencia a partir del momento de su aceptación electrónica en el sistema y permanecerán aplicables durante toda la relación funcional del usuario con la plataforma.',
          'El laboratorio se reserva el derecho de actualizar, ampliar o modificar el contenido de este documento cuando medien cambios normativos, operativos o de calidad. Toda nueva versión será informada oportunamente y requerirá una nueva aceptación expresa para continuar utilizando el SGC.',
        ],
      },
      {
        number: 5,
        title: 'Validez Probatoria de Registros y Notificaciones',
        paragraphs: [
          'El usuario reconoce y acepta la plena validez probatoria e integridad de los registros electrónicos generados dentro del SGC-ISO9001 como evidencia objetiva ante auditorías internas y externas de certificación.',
          'Dichos registros comprenden, con carácter enunciativo, el consentimiento de estos términos, las confirmaciones obligatorias de lectura documental, los sellos de fecha y hora UTC generados por el servidor, el historial inmutable de cambios del ciclo documental y las notificaciones o recordatorios emitidos por la plataforma.',
        ],
      },
      {
        number: 6,
        title: 'Propiedad Intelectual (Ley 11.723)',
        paragraphs: [
          'Los procedimientos operativos estandarizados (POE), manuales de calidad, instructivos, formularios, registros técnicos, así como el diseño, estructura, bases de datos y código fuente del SGC-ISO9001 se encuentran protegidos por la Ley 11.723 de Régimen Legal de la Propiedad Intelectual de la República Argentina y normas concordantes.',
          'Queda terminantemente prohibida la reproducción total o parcial, extracción masiva, distribución o divulgación externa de la documentación controlada del laboratorio sin autorización previa y por escrito de la Dirección.',
        ],
      },
    ],
  },
  {
    id: 'privacy-policy',
    title: 'Política de Privacidad y Protección de Datos',
    subtitle: 'Tratamiento de datos personales del personal autorizado conforme a la Ley 25.326',
    sections: [
      {
        number: 1,
        title: 'Privacidad y Protección de Datos Personales (Ley 25.326)',
        paragraphs: [
          'El tratamiento de los datos personales del personal autorizado —incluyendo nombre completo, correo electrónico laboral/institucional, rol asignado, áreas o procesos vinculados y registros de actividad y lectura— se realiza con finalidad exclusivamente laboral, operativa y de cumplimiento normativo ISO 9001, en un todo conforme a la Ley 25.326 de Protección de los Datos Personales de la República Argentina.',
          'El laboratorio adopta medidas técnicas y organizativas de control de acceso, cifrado en tránsito y registro de auditoría orientadas a garantizar la confidencialidad, integridad y seguridad de la información tratada.',
        ],
      },
      {
        number: 2,
        title: 'Mecanismo para Solicitar la Baja o Eliminación de Datos Personales',
        paragraphs: [
          'El titular de los datos podrá ejercer en todo momento sus derechos de acceso, rectificación, actualización o supresión/baja conforme a la Ley 25.326 mediante solicitud formal dirigida al Área de Calidad o a la Administración del laboratorio por los canales internos habilitados.',
          'Al producirse la desvinculación laboral o el cese de funciones, se procederá a la desactivación de la cuenta y del acceso a la plataforma. No obstante, los registros electrónicos de auditoría, aprobaciones y confirmaciones de lectura exigidos por la normativa ISO 9001 y la regulación sanitaria vigente serán conservados de forma resguardada exclusivamente durante el plazo legal y regulatorio aplicable.',
        ],
      },
    ],
  },
];

/**
 * Flattened list of all 8 legal clauses preserved for backwards compatibility.
 */
export const TERMS_AND_PRIVACY_SECTIONS: readonly LegalSection[] = LEGAL_DOCUMENT_GROUPS.flatMap(
  (group) => group.sections,
);
