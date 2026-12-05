/**
 * Domain models for laboratory processes (`public.processes` catalog table).
 */

/** Represents a row in the `public.processes` table. */
export interface Process {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** Payload for creating or updating a laboratory process. */
export interface ProcessPayload {
  name: string;
  description?: string | null;
  is_active?: boolean;
}

/** Usage counts of a process across documents and users before deletion. */
export interface ProcessUsageCount {
  documentsCount: number;
  usersCount: number;
}
