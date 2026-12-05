import { inject, Injectable } from '@angular/core';
import { supabase } from '../supabase/supabase.client';
import { DocumentService } from './document.service';
import type { Document, DocumentAcknowledgement } from '../models/document.model';
import type { DashboardDateRange, DashboardMetrics } from '../models/dashboard.model';

/**
 * DashboardService provides data aggregation and analytics for the dashboard view.
 */
@Injectable({ providedIn: 'root' })
export class DashboardService {
  private readonly documentService = inject(DocumentService);

  /** Direct Supabase client instance reference for RPC and database queries. */
  readonly supabase = supabase;

  /**
   * Fetches aggregated metrics for the admin dashboard via the get_dashboard_metrics RPC,
   * optionally constrained by inclusive start/end date bounds normalized to local day boundaries.
   *
   * @param dateRange - Optional start and end dates; null/omitted returns full historical metrics.
   * @returns Aggregated metrics payload containing documentsByStatus, totalCompleted,
   *          totalPending, adherencePercentage, and pendingDetails.
   * @throws Error if the RPC execution fails.
   */
  async getDashboardMetrics(dateRange?: DashboardDateRange | null): Promise<DashboardMetrics> {
    const { data, error } = await this.supabase.rpc('get_dashboard_metrics', {
      p_start_date: this.toDayBoundaryIso(dateRange?.startDate, false),
      p_end_date: this.toDayBoundaryIso(dateRange?.endDate, true),
    });

    if (error) {
      console.error('Error fetching dashboard metrics via RPC:', error);
      throw new Error(`Error al obtener métricas del dashboard: ${error.message}`);
    }

    return data as DashboardMetrics;
  }

  private toDayBoundaryIso(date: Date | null | undefined, endOfDay: boolean): string | null {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      return null;
    }
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    ).toISOString();
  }

  /**
   * Retrieves all approved documents belonging to the user's assigned process areas
   * that have not yet been acknowledged by the user.
   *
   * @param userId - UUID of the user.
   * @param userAreas - Process area keys assigned to the user.
   * @returns Array of pending Document records.
   */
  async getPendingDocuments(
    userId: string,
    userAreas: string[],
    userRoles?: readonly string[],
  ): Promise<Document[]> {
    if (userRoles !== undefined) {
      return this.documentService.getPendingDocuments(userId, userAreas, userRoles);
    }
    return this.documentService.getPendingDocuments(userId, userAreas);
  }

  /**
   * Records a user's mandatory reading acknowledgement for a document.
   *
   * @param documentId - UUID or ID of the document.
   * @param userId - UUID of the user.
   * @returns Supabase response.
   */
  async acknowledgeDocument(
    documentId: string | number,
    userId: string,
  ): Promise<DocumentAcknowledgement[] | null> {
    return this.documentService.acknowledgeDocument(documentId, userId);
  }
}
