import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { Tag } from 'primeng/tag';
import type { TagSeverity } from 'primeng/types/tag';
import { Tooltip } from 'primeng/tooltip';
import type { DocumentStatus, RelatedDocumentSummary } from '../../../core/models/document.model';

/**
 * Displays the nested child documents associated with an expanded parent row in
 * desktop subtable layout and compact stacked cards on mobile viewports (`<= 768px`).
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
              <th class="col-pdf">Acción</th>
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
                  <span class="related-version">{{ formatVersion(child.version) }}</span>
                </td>
                <td>
                  <p-tag
                    [value]="getStatusLabel(child.status)"
                    [severity]="getStatusSeverity(child.status)"
                    [rounded]="true"
                  />
                </td>
                <td class="col-pdf">
                  <span
                    class="pdf-action-wrapper"
                    [pTooltip]="
                      child.file_url ? 'Ver documento' : 'Archivo PDF no disponible'
                    "
                    tooltipPosition="top"
                  >
                    <button
                      [id]="'btn-child-pdf-' + child.id"
                      type="button"
                      pButton
                      class="p-button-info p-button-text p-button-rounded p-button-sm"
                      [disabled]="!child.file_url || isLoadingPdf()"
                      [attr.aria-label]="'Ver documento ' + child.title"
                      (click)="openPdf.emit(child)"
                    >
                      <i
                        [class]="isChildLoading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-eye'"
                      ></i>
                    </button>
                  </span>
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
              <p-tag
                [value]="getStatusLabel(child.status)"
                [severity]="getStatusSeverity(child.status)"
                [rounded]="true"
              />
            </div>
            <div class="related-mobile-bottom">
              <span class="related-mobile-title">{{ child.title }}</span>
              <span
                class="pdf-action-wrapper"
                [pTooltip]="
                  child.file_url ? 'Ver documento' : 'Archivo PDF no disponible'
                "
                tooltipPosition="top"
              >
                <button
                  [id]="'btn-child-mobile-pdf-' + child.id"
                  type="button"
                  pButton
                  class="p-button-info p-button-text p-button-rounded p-button-sm"
                  [disabled]="!child.file_url || isLoadingPdf()"
                  [attr.aria-label]="'Ver documento ' + child.title"
                  (click)="openPdf.emit(child)"
                >
                  <i
                    [class]="isChildLoading(child) ? 'pi pi-spin pi-spinner' : 'pi pi-eye'"
                  ></i>
                </button>
              </span>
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

      .related-subtable .col-pdf {
        width: 4.5rem;
        text-align: center;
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

      .related-version {
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--p-text-muted-color, #475569);
        white-space: nowrap;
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
          align-items: center;
          justify-content: space-between;
          gap: 0.5rem;
        }

        .related-mobile-title {
          font-size: 0.83rem;
          color: var(--p-text-color, #334155);
          word-break: break-word;
          min-width: 0;
          flex: 1;
        }
      }
    `,
  ],
})
export class RelatedDocumentsSubtableComponent {
  /** Child documents associated with the parent row. */
  readonly children = input.required<RelatedDocumentSummary[]>();

  /** ID of the document currently loading a signed PDF URL, if any. */
  readonly loadingPdfId = input<number | string | null>(null);

  /** Disables concurrent PDF opens while a URL request is in flight. */
  readonly isLoadingPdf = input<boolean>(false);

  /** Emitted when the user clicks the PDF view button on a child row. */
  readonly openPdf = output<RelatedDocumentSummary>();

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
    return loadingId !== null && String(loadingId) === String(child.id);
  }
}
