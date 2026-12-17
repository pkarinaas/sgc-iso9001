import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { Tag } from 'primeng/tag';
import type { TagSeverity } from 'primeng/types/tag';
import { Tooltip } from 'primeng/tooltip';
import type {
  Document,
  DocumentStatus,
  RelatedDocumentSummary,
} from '../../../core/models/document.model';

/**
 * Displays the nested child documents associated with an expanded parent row in
 * desktop subtable layout and compact stacked cards on mobile viewports (`<= 768px`),
 * resolving full `Document` instances so format badges and all 6 row actions match parent rows.
 */
@Component({
  selector: 'app-related-documents-subtable',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Tag, ButtonDirective, Tooltip],
  template: `
    <div class="related-subtable-container">
      <div class="related-subtable-header">
        Documentos asociados ({{ children().length }})
      </div>

      <!-- Desktop subtable -->
      <div class="related-subtable-desktop">
        <table class="related-subtable" aria-label="Documentos asociados">
          <thead>
            <tr>
              <th>Código</th>
              <th>Título</th>
              <th>Versión</th>
              <th>Estado</th>
              <th class="col-actions">Acciones</th>
            </tr>
          </thead>
          <tbody>
            @for (child of children(); track child.id) {
              <tr>
                <td>
                  <span class="related-code">{{ child.code || 'S/C' }}</span>
                </td>
                <td class="related-title">{{ child.title }}</td>
                <td>
                  <div class="related-version-stack">
                    <span class="related-version">{{ formatVersion(child.version) }}</span>
                    @if (getChildDisplayFormat(child) === 'DOCS') {
                      <span
                        [id]="'badge-child-format-' + child.id"
                        class="related-format-badge related-format-badge--docs"
                      >
                        <i class="pi pi-file-edit" aria-hidden="true"></i>
                        DOCS
                      </span>
                    } @else {
                      <span
                        [id]="'badge-child-format-' + child.id"
                        class="related-format-badge related-format-badge--pdf"
                      >
                        <i class="pi pi-file-pdf" aria-hidden="true"></i>
                        PDF
                      </span>
                    }
                  </div>
                </td>
                <td>
                  <p-tag
                    [value]="getStatusLabel(child.status)"
                    [severity]="getStatusSeverity(child.status)"
                    [rounded]="true"
                  />
                </td>
                <td class="col-actions">
                  <div class="related-actions-group">
                    @if (canEditChild(child)) {
                      <button
                        [id]="'btn-child-edit-' + child.id"
                        type="button"
                        pButton
                        class="p-button-rounded p-button-text p-button-sm"
                        pTooltip="Editar documento"
                        tooltipPosition="top"
                        [attr.aria-label]="'Editar documento ' + child.title"
                        (click)="editDocument.emit(child)"
                      >
                        <i class="pi pi-pencil" aria-hidden="true"></i>
                      </button>
                    }

                    <span
                      class="pdf-action-wrapper"
                      [pTooltip]="getChildDownloadTooltip(child)"
                      tooltipPosition="top"
                    >
                      <button
                        [id]="'btn-child-download-' + child.id"
                        type="button"
                        pButton
                        class="p-button-secondary p-button-text p-button-rounded p-button-sm"
                        [attr.aria-label]="getChildDownloadTooltip(child)"
                        [disabled]="!getEffectiveFileUrl(child) || isChildDownloading(child)"
                        (click)="downloadDocument.emit(child)"
                      >
                        <i
                          [class]="
                            isChildDownloading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-download'
                          "
                          aria-hidden="true"
                        ></i>
                      </button>
                    </span>

                    @if (canEditChildGoogleDoc(child)) {
                      <button
                        [id]="'btn-child-gdoc-' + child.id"
                        type="button"
                        pButton
                        class="p-button-text p-button-rounded p-button-sm related-gdoc-btn"
                        pTooltip="Editar borrador en Google Docs"
                        tooltipPosition="top"
                        aria-label="Editar borrador en Google Docs"
                        (click)="openGoogleDoc.emit(child)"
                      >
                        <i class="pi pi-file-edit" aria-hidden="true"></i>
                      </button>
                    } @else {
                      <span
                        class="pdf-action-wrapper"
                        [pTooltip]="
                          getEffectiveFileUrl(child) ? 'Ver documento' : 'Archivo PDF no disponible'
                        "
                        tooltipPosition="top"
                      >
                        <button
                          [id]="'btn-child-pdf-' + child.id"
                          type="button"
                          pButton
                          class="p-button-info p-button-text p-button-rounded p-button-sm"
                          [disabled]="!getEffectiveFileUrl(child) || isLoadingPdf()"
                          [attr.aria-label]="'Ver documento ' + child.title"
                          (click)="openPdf.emit(child)"
                        >
                          <i
                            [class]="isChildLoading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-eye'"
                            aria-hidden="true"
                          ></i>
                        </button>
                      </span>
                    }

                    @if (canChangeChildStatus(child)) {
                      <button
                        [id]="'btn-child-status-' + child.id"
                        type="button"
                        pButton
                        class="p-button-secondary p-button-text p-button-rounded p-button-sm"
                        pTooltip="Cambiar Estado"
                        tooltipPosition="top"
                        [attr.aria-label]="'Cambiar estado de ' + child.title"
                        (click)="changeStatus.emit(child)"
                      >
                        <i class="pi pi-sync" aria-hidden="true"></i>
                      </button>
                    }

                    @if (canViewAuditHistory()) {
                      <button
                        [id]="'btn-child-history-' + child.id"
                        type="button"
                        class="related-history-btn"
                        pTooltip="Ver historial de trazabilidad"
                        tooltipPosition="top"
                        aria-label="Ver historial de trazabilidad"
                        (click)="openHistory.emit(child)"
                      >
                        <i class="pi pi-history" aria-hidden="true"></i>
                      </button>
                    }

                    @if (canDeleteChild(child)) {
                      <button
                        [id]="'btn-child-delete-' + child.id"
                        type="button"
                        pButton
                        class="p-button-danger p-button-text p-button-rounded p-button-sm"
                        pTooltip="Eliminar documento"
                        tooltipPosition="top"
                        [attr.aria-label]="'Eliminar documento ' + child.title"
                        (click)="deleteDocument.emit(child)"
                      >
                        <i class="pi pi-trash" aria-hidden="true"></i>
                      </button>
                    }
                  </div>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <!-- Mobile stacked cards (<= 768px / 360px PWA view) -->
      <div class="related-subtable-mobile">
        @for (child of children(); track child.id) {
          <div class="related-mobile-card">
            <div class="related-mobile-meta">
              <span class="related-code">{{ child.code || 'S/C' }}</span>
              <span class="related-version">{{ formatVersion(child.version) }}</span>
              @if (getChildDisplayFormat(child) === 'DOCS') {
                <span
                  [id]="'badge-child-mobile-format-' + child.id"
                  class="related-format-badge related-format-badge--docs"
                >
                  <i class="pi pi-file-edit" aria-hidden="true"></i>
                  DOCS
                </span>
              } @else {
                <span
                  [id]="'badge-child-mobile-format-' + child.id"
                  class="related-format-badge related-format-badge--pdf"
                >
                  <i class="pi pi-file-pdf" aria-hidden="true"></i>
                  PDF
                </span>
              }
              <p-tag
                [value]="getStatusLabel(child.status)"
                [severity]="getStatusSeverity(child.status)"
                [rounded]="true"
              />
            </div>
            <div class="related-mobile-bottom">
              <span class="related-mobile-title">{{ child.title }}</span>
              <div class="related-mobile-actions">
                @if (canEditChild(child)) {
                  <button
                    [id]="'btn-child-mobile-edit-' + child.id"
                    type="button"
                    pButton
                    class="p-button-rounded p-button-text p-button-sm"
                    pTooltip="Editar documento"
                    tooltipPosition="top"
                    [attr.aria-label]="'Editar documento ' + child.title"
                    (click)="editDocument.emit(child)"
                  >
                    <i class="pi pi-pencil" aria-hidden="true"></i>
                  </button>
                }

                <span
                  class="pdf-action-wrapper"
                  [pTooltip]="getChildDownloadTooltip(child)"
                  tooltipPosition="top"
                >
                  <button
                    [id]="'btn-child-mobile-download-' + child.id"
                    type="button"
                    pButton
                    class="p-button-secondary p-button-text p-button-rounded p-button-sm"
                    [attr.aria-label]="getChildDownloadTooltip(child)"
                    [disabled]="!getEffectiveFileUrl(child) || isChildDownloading(child)"
                    (click)="downloadDocument.emit(child)"
                  >
                    <i
                      [class]="
                        isChildDownloading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-download'
                      "
                      aria-hidden="true"
                    ></i>
                  </button>
                </span>

                @if (canEditChildGoogleDoc(child)) {
                  <button
                    [id]="'btn-child-mobile-gdoc-' + child.id"
                    type="button"
                    pButton
                    class="p-button-text p-button-rounded p-button-sm related-gdoc-btn"
                    pTooltip="Editar borrador en Google Docs"
                    tooltipPosition="top"
                    aria-label="Editar borrador en Google Docs"
                    (click)="openGoogleDoc.emit(child)"
                  >
                    <i class="pi pi-file-edit" aria-hidden="true"></i>
                  </button>
                } @else {
                  <span
                    class="pdf-action-wrapper"
                    [pTooltip]="
                      getEffectiveFileUrl(child) ? 'Ver documento' : 'Archivo PDF no disponible'
                    "
                    tooltipPosition="top"
                  >
                    <button
                      [id]="'btn-child-mobile-pdf-' + child.id"
                      type="button"
                      pButton
                      class="p-button-info p-button-text p-button-rounded p-button-sm"
                      [disabled]="!getEffectiveFileUrl(child) || isLoadingPdf()"
                      [attr.aria-label]="'Ver documento ' + child.title"
                      (click)="openPdf.emit(child)"
                    >
                      <i
                        [class]="isChildLoading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-eye'"
                        aria-hidden="true"
                      ></i>
                    </button>
                  </span>
                }

                @if (canChangeChildStatus(child)) {
                  <button
                    [id]="'btn-child-mobile-status-' + child.id"
                    type="button"
                    pButton
                    class="p-button-secondary p-button-text p-button-rounded p-button-sm"
                    pTooltip="Cambiar Estado"
                    tooltipPosition="top"
                    [attr.aria-label]="'Cambiar estado de ' + child.title"
                    (click)="changeStatus.emit(child)"
                  >
                    <i class="pi pi-sync" aria-hidden="true"></i>
                  </button>
                }

                @if (canViewAuditHistory()) {
                  <button
                    [id]="'btn-child-mobile-history-' + child.id"
                    type="button"
                    class="related-history-btn"
                    pTooltip="Ver historial de trazabilidad"
                    tooltipPosition="top"
                    aria-label="Ver historial de trazabilidad"
                    (click)="openHistory.emit(child)"
                  >
                    <i class="pi pi-history" aria-hidden="true"></i>
                  </button>
                }

                @if (canDeleteChild(child)) {
                  <button
                    [id]="'btn-child-mobile-delete-' + child.id"
                    type="button"
                    pButton
                    class="p-button-danger p-button-text p-button-rounded p-button-sm"
                    pTooltip="Eliminar documento"
                    tooltipPosition="top"
                    [attr.aria-label]="'Eliminar documento ' + child.title"
                    (click)="deleteDocument.emit(child)"
                  >
                    <i class="pi pi-trash" aria-hidden="true"></i>
                  </button>
                }
              </div>
            </div>
          </div>
        }
      </div>
    </div>
  `,
  styles: [
    `
      .related-subtable-container {
        padding: 0.75rem 1rem 0.75rem 2.75rem;
        background: var(--p-surface-50, var(--p-content-hover-background, #f8fafc));
        border-left: 3px solid var(--p-primary-300, #fda4af);
        border-radius: 6px;
        box-sizing: border-box;
      }

      .related-subtable-header {
        font-size: 0.75rem;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--p-text-muted-color, #64748b);
        margin-bottom: 0.5rem;
      }

      .related-subtable {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.84rem;
      }

      .related-subtable th {
        text-align: left;
        padding: 0.4rem 0.65rem;
        font-size: 0.75rem;
        font-weight: 600;
        color: var(--p-text-muted-color, #64748b);
        border-bottom: 1px solid var(--p-content-border-color, #e2e8f0);
      }

      .related-subtable td {
        padding: 0.45rem 0.65rem;
        color: var(--p-text-color, #334155);
        border-bottom: 1px solid var(--p-content-border-color, #e2e8f0);
        vertical-align: middle;
      }

      .related-subtable tbody tr:last-child td {
        border-bottom: none;
      }

      .related-subtable th.col-actions,
      .related-subtable td.col-actions {
        text-align: center;
        white-space: nowrap;
      }

      .related-actions-group {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.35rem;
        white-space: nowrap;
      }

      .related-code {
        font-family: ui-monospace, 'Cascadia Code', 'Fira Code', monospace;
        font-size: 0.8rem;
        font-weight: 600;
        color: var(--p-text-color, #1e293b);
        white-space: nowrap;
      }

      .related-title {
        max-width: 24rem;
        word-break: break-word;
      }

      .related-version-stack {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.25rem;
      }

      .related-version {
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--p-text-muted-color, #475569);
        white-space: nowrap;
      }

      .related-format-badge {
        display: inline-flex;
        align-items: center;
        gap: 0.2rem;
        padding: 1px 6px;
        border-radius: 4px;
        font-size: 0.65rem;
        font-weight: 600;
        line-height: 1.3;
        letter-spacing: 0.02em;
      }

      .related-format-badge i {
        font-size: 0.6rem;
      }

      .related-format-badge--docs {
        background: #eff6ff;
        color: #1d4ed8;
        border: 1px solid #bfdbfe;
      }

      .related-format-badge--pdf {
        background: #f8fafc;
        color: #64748b;
        border: 1px solid #e2e8f0;
      }

      .related-gdoc-btn {
        color: #2563eb;
        --p-button-text-primary-hover-background: #eff6ff;
        --p-button-text-primary-active-background: #dbeafe;
      }

      .related-history-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2rem;
        height: 2rem;
        padding: 0;
        border: none;
        border-radius: 9999px;
        background: transparent;
        color: #475569;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
      }

      .related-history-btn:hover {
        background-color: #f1f5f9;
        color: #1e293b;
      }

      .pdf-action-wrapper {
        display: inline-flex;
      }

      .related-subtable-mobile {
        display: none;
      }

      @media (max-width: 768px) {
        .related-subtable-container {
          padding: 0.65rem 0.75rem;
          max-width: calc(100vw - 3rem);
        }

        .related-subtable-desktop {
          display: none;
        }

        .related-subtable-mobile {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
        }

        .related-mobile-card {
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
          padding: 0.5rem 0.6rem;
          background: var(--p-content-background, #ffffff);
          border: 1px solid var(--p-content-border-color, #e2e8f0);
          border-radius: 6px;
        }

        .related-mobile-meta {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.45rem;
        }

        .related-mobile-bottom {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: 0.35rem;
        }

        .related-mobile-title {
          font-size: 0.83rem;
          color: var(--p-text-color, #334155);
          word-break: break-word;
          min-width: 0;
        }

        .related-mobile-actions {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.2rem;
          justify-content: flex-end;
        }
      }
    `,
  ],
})
export class RelatedDocumentsSubtableComponent {
  /** Child documents associated with the parent row. */
  readonly children = input.required<RelatedDocumentSummary[]>();

  /** Full loaded repository documents used to resolve permissions and Google Docs links. */
  readonly resolvedDocuments = input<readonly Document[]>([]);

  /** Active user roles passed from parent to guarantee OnPush re-evaluation on role changes. */
  readonly userRoles = input<readonly string[]>([]);

  /** ID of the document currently loading a signed PDF URL, if any. */
  readonly loadingPdfId = input<number | string | null>(null);

  /** Disables concurrent PDF opens while a URL request is in flight. */
  readonly isLoadingPdf = input<boolean>(false);

  /** ID of the document currently generating a watermarked PDF download, if any. */
  readonly downloadingDocId = input<number | string | null>(null);

  /** Parent-supplied role/state predicates resolved against full `Document` instances. */
  readonly canEditFn = input<((doc: Document) => boolean) | null>(null);
  readonly canEditGoogleDocFn = input<((doc: Document) => boolean) | null>(null);
  readonly canChangeStatusFn = input<((doc: Document) => boolean) | null>(null);
  readonly canViewAuditHistory = input<boolean>(false);
  readonly canDeleteFn = input<((doc: Document) => boolean) | null>(null);
  readonly getDisplayFormatFn = input<((doc: Document) => 'DOCS' | 'PDF') | null>(null);
  readonly getDownloadTooltipFn = input<((doc: Document) => string) | null>(null);

  /** Emitted when the user triggers row actions on an associated child document. */
  readonly editDocument = output<RelatedDocumentSummary>();
  readonly downloadDocument = output<RelatedDocumentSummary>();
  readonly openPdf = output<RelatedDocumentSummary>();
  readonly openGoogleDoc = output<RelatedDocumentSummary>();
  readonly changeStatus = output<RelatedDocumentSummary>();
  readonly openHistory = output<RelatedDocumentSummary>();
  readonly deleteDocument = output<RelatedDocumentSummary>();

  private readonly documentsById = computed(
    () => new Map(this.resolvedDocuments().map((doc) => [String(doc.id), doc])),
  );

  /** Resolves the full `Document` record for a summary child row when loaded. */
  resolveFullDocument(child: RelatedDocumentSummary): Document | null {
    return this.documentsById().get(String(child.id)) ?? null;
  }

  /** Returns the effective `file_url` from the resolved `Document` or falls back to summary. */
  getEffectiveFileUrl(child: RelatedDocumentSummary): string | null {
    const fullDoc = this.resolveFullDocument(child);
    return fullDoc ? fullDoc.file_url : child.file_url;
  }

  /** Resolves `'DOCS'` vs `'PDF'` micro-badge using parent `getDisplayFormat()` when available. */
  getChildDisplayFormat(child: RelatedDocumentSummary): 'DOCS' | 'PDF' {
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.getDisplayFormatFn();
    if (fullDoc && fn) {
      return fn(fullDoc);
    }
    return 'PDF';
  }

  /** Resolves contextual download tooltip for child rows. */
  getChildDownloadTooltip(child: RelatedDocumentSummary): string {
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.getDownloadTooltipFn();
    if (fullDoc && fn) {
      return fn(fullDoc);
    }
    return this.getEffectiveFileUrl(child)
      ? 'Descargar documento'
      : 'Archivo PDF no disponible';
  }

  canEditChild(child: RelatedDocumentSummary): boolean {
    this.userRoles();
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.canEditFn();
    return Boolean(fullDoc && fn && fn(fullDoc));
  }

  canEditChildGoogleDoc(child: RelatedDocumentSummary): boolean {
    this.userRoles();
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.canEditGoogleDocFn();
    return Boolean(fullDoc && fn && fn(fullDoc));
  }

  canChangeChildStatus(child: RelatedDocumentSummary): boolean {
    this.userRoles();
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.canChangeStatusFn();
    return Boolean(fullDoc && fn && fn(fullDoc));
  }

  canDeleteChild(child: RelatedDocumentSummary): boolean {
    this.userRoles();
    const fullDoc = this.resolveFullDocument(child);
    const fn = this.canDeleteFn();
    return Boolean(fullDoc && fn && fn(fullDoc));
  }

  /** Maps database status codes to their localized Spanish labels. */
  getStatusLabel(status: DocumentStatus | string): string {
    const labels: Record<string, string> = {
      DRAFT: 'Borrador',
      REVIEWED: 'Revisado',
      APPROVED: 'Aprobado',
      OBSOLETE: 'Obsoleto',
      DISCONTINUED: 'Dado de baja',
    };
    return labels[status] ?? status;
  }

  /** Maps document status codes to PrimeNG `p-tag` severities. */
  getStatusSeverity(status: DocumentStatus | string): TagSeverity {
    const severities: Record<string, TagSeverity> = {
      DRAFT: 'warn',
      REVIEWED: 'info',
      APPROVED: 'success',
      OBSOLETE: 'secondary',
      DISCONTINUED: 'danger',
    };
    return severities[status] ?? 'secondary';
  }

  /** Formats numeric or string version numbers into `vXX`. */
  formatVersion(version: number | string): string {
    if (typeof version === 'string') {
      return version.startsWith('v') ? version : `v${version}`;
    }
    return typeof version === 'number' && !Number.isInteger(version)
      ? `v${version.toFixed(1)}`
      : `v${String(version).padStart(2, '0')}`;
  }

  /** Returns true when this specific child document's PDF is currently loading. */
  isChildLoading(child: RelatedDocumentSummary): boolean {
    const loadingId = this.loadingPdfId();
    return this.isLoadingPdf() && loadingId !== null && String(loadingId) === String(child.id);
  }

  /** Returns true when this specific child document's watermarked PDF download is in flight. */
  isChildDownloading(child: RelatedDocumentSummary): boolean {
    const downloadingId = this.downloadingDocId();
    return downloadingId !== null && String(downloadingId) === String(child.id);
  }
}
