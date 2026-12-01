import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DashboardService } from './dashboard.service';
import { DocumentService } from './document.service';
import type { DashboardMetrics } from '../models/dashboard.model';
import type { Document } from '../models/document.model';

describe('DashboardService', () => {
  let service: DashboardService;
  let mockDocumentService: {
    getPendingDocuments: ReturnType<typeof vi.fn>;
    acknowledgeDocument: ReturnType<typeof vi.fn>;
  };

  const mockMetrics: DashboardMetrics = {
    documentsByStatus: {
      DRAFT: 3,
      REVIEWED: 2,
      APPROVED: 8,
      OBSOLETE: 1,
    },
    totalCompleted: 42,
    totalPending: 8,
    adherencePercentage: 84.0,
    pendingDetails: [
      {
        documentTitle: 'Manual de Calidad ISO 9001:2015',
        processArea: 'calidad',
        pendingUsers: ['Ana Pérez', 'Carlos Gómez'],
        documentId: 'doc-1',
        code: 'MC-01',
      },
    ],
    totalAcknowledgements: 42,
    documents_by_status: {
      DRAFT: 3,
      REVIEWED: 2,
      APPROVED: 8,
      OBSOLETE: 1,
    },
    total_completed: 42,
    total_pending: 8,
    adherence_percentage: 84.0,
    pending_details: [
      {
        documentTitle: 'Manual de Calidad ISO 9001:2015',
        processArea: 'calidad',
        pendingUsers: ['Ana Pérez', 'Carlos Gómez'],
        documentId: 'doc-1',
        code: 'MC-01',
      },
    ],
    total_acknowledgements: 42,
  };

  beforeEach(() => {
    mockDocumentService = {
      getPendingDocuments: vi.fn().mockResolvedValue([]),
      acknowledgeDocument: vi.fn().mockResolvedValue({ id: 'ack-1' }),
    };

    TestBed.configureTestingModule({
      providers: [DashboardService, { provide: DocumentService, useValue: mockDocumentService }],
    });

    service = TestBed.inject(DashboardService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
    expect(service.supabase).toBeDefined();
  });

  describe('getDashboardMetrics RPC', () => {
    it('should call supabase.rpc("get_dashboard_metrics") and return metrics data', async () => {
      const rpcSpy = vi.spyOn(service.supabase, 'rpc').mockResolvedValueOnce({
        data: mockMetrics,
        error: null,
      } as unknown as Awaited<ReturnType<typeof service.supabase.rpc>>);

      const result = await service.getDashboardMetrics();

      expect(rpcSpy).toHaveBeenCalledWith('get_dashboard_metrics', {
        p_start_date: null,
        p_end_date: null,
      });
      expect(result).toEqual(mockMetrics);
      expect(result.documentsByStatus).toBeDefined();
      expect(result.totalCompleted).toBe(42);
      expect(result.totalPending).toBe(8);
      expect(result.adherencePercentage).toBe(84.0);
      expect(result.pendingDetails.length).toBe(1);
      expect(result.pendingDetails[0].pendingUsers).toEqual(['Ana Pérez', 'Carlos Gómez']);
    });

    it('should normalize startDate to 00:00:00.000 and endDate to 23:59:59.999 local day bounds in ISO format', async () => {
      const rpcSpy = vi.spyOn(service.supabase, 'rpc').mockResolvedValueOnce({
        data: mockMetrics,
        error: null,
      } as unknown as Awaited<ReturnType<typeof service.supabase.rpc>>);

      const start = new Date(2026, 9, 1, 15, 22, 10, 500);
      const end = new Date(2026, 9, 31, 8, 5, 0, 0);

      await service.getDashboardMetrics({ startDate: start, endDate: end });

      const expectedStart = new Date(2026, 9, 1, 0, 0, 0, 0).toISOString();
      const expectedEnd = new Date(2026, 9, 31, 23, 59, 59, 999).toISOString();

      expect(rpcSpy).toHaveBeenCalledWith('get_dashboard_metrics', {
        p_start_date: expectedStart,
        p_end_date: expectedEnd,
      });
    });

    it('should handle partial date bounds (startDate only or endDate only)', async () => {
      const rpcSpy = vi
        .spyOn(service.supabase, 'rpc')
        .mockResolvedValue({
          data: mockMetrics,
          error: null,
        } as unknown as Awaited<ReturnType<typeof service.supabase.rpc>>);

      const start = new Date(2026, 8, 15, 11, 30);
      await service.getDashboardMetrics({ startDate: start, endDate: null });

      expect(rpcSpy).toHaveBeenNthCalledWith(1, 'get_dashboard_metrics', {
        p_start_date: new Date(2026, 8, 15, 0, 0, 0, 0).toISOString(),
        p_end_date: null,
      });

      const end = new Date(2026, 8, 30, 10, 0);
      await service.getDashboardMetrics({ startDate: null, endDate: end });

      expect(rpcSpy).toHaveBeenNthCalledWith(2, 'get_dashboard_metrics', {
        p_start_date: null,
        p_end_date: new Date(2026, 8, 30, 23, 59, 59, 999).toISOString(),
      });
    });

    it('should fallback safely to null bounds when provided invalid Date instances', async () => {
      const rpcSpy = vi.spyOn(service.supabase, 'rpc').mockResolvedValueOnce({
        data: mockMetrics,
        error: null,
      } as unknown as Awaited<ReturnType<typeof service.supabase.rpc>>);

      await service.getDashboardMetrics({
        startDate: new Date('invalid'),
        endDate: new Date('invalid'),
      });

      expect(rpcSpy).toHaveBeenCalledWith('get_dashboard_metrics', {
        p_start_date: null,
        p_end_date: null,
      });
    });

    it('should throw an error when supabase.rpc returns an error object', async () => {
      vi.spyOn(service.supabase, 'rpc').mockResolvedValueOnce({
        data: null,
        error: { message: 'function get_dashboard_metrics() does not exist' },
      } as unknown as Awaited<ReturnType<typeof service.supabase.rpc>>);

      await expect(service.getDashboardMetrics()).rejects.toThrow(
        'Error al obtener métricas del dashboard: function get_dashboard_metrics() does not exist',
      );
    });
  });

  describe('Delegated document methods', () => {
    it('should delegate getPendingDocuments to DocumentService', async () => {
      const pendingDocs = [{ id: 'doc-1', title: 'Test Document' }] as unknown as Document[];
      mockDocumentService.getPendingDocuments.mockResolvedValueOnce(pendingDocs);

      const result = await service.getPendingDocuments('usr-1', ['quality', 'operations']);

      expect(mockDocumentService.getPendingDocuments).toHaveBeenCalledWith('usr-1', [
        'quality',
        'operations',
      ]);
      expect(result).toEqual(pendingDocs);
    });

    it('should delegate acknowledgeDocument to DocumentService', async () => {
      const ackResult = { id: 'ack-99', document_id: 'doc-1', user_id: 'usr-1' };
      mockDocumentService.acknowledgeDocument.mockResolvedValueOnce(ackResult);

      const result = await service.acknowledgeDocument('doc-1', 'usr-1');

      expect(mockDocumentService.acknowledgeDocument).toHaveBeenCalledWith('doc-1', 'usr-1');
      expect(result).toEqual(ackResult);
    });
  });
});
