import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, vi } from 'vitest';
import { RelatedDocumentsSubtableComponent } from './related-documents-subtable.component';
import type { Document, RelatedDocumentSummary } from '../../../core/models/document.model';

describe('RelatedDocumentsSubtableComponent', () => {
  const sampleChildren: RelatedDocumentSummary[] = [
    {
      id: 201,
      code: 'INS-QUI-01',
      title: 'Calibración Diaria',
      version: 1,
      status: 'APPROVED',
      file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
      process_area: 'quimica_clinica',
      relation_type: 'CHILD_DOCUMENT',
    },
    {
      id: 202,
      code: 'INS-QUI-02',
      title: 'Limpieza sin PDF',
      version: 0,
      status: 'DRAFT',
      file_url: null,
      process_area: 'quimica_clinica',
      relation_type: 'CHILD_DOCUMENT',
    },
  ];

  async function setupComponent(
    children: RelatedDocumentSummary[] = sampleChildren,
    loadingPdfId: number | string | null = null,
    isLoadingPdf = false,
  ): Promise<{
    fixture: ComponentFixture<RelatedDocumentsSubtableComponent>;
    component: RelatedDocumentsSubtableComponent;
  }> {
    await TestBed.configureTestingModule({
      imports: [RelatedDocumentsSubtableComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    const fixture = TestBed.createComponent(RelatedDocumentsSubtableComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('children', children);
    fixture.componentRef.setInput('loadingPdfId', loadingPdfId);
    fixture.componentRef.setInput('isLoadingPdf', isLoadingPdf);
    fixture.detectChanges();

    return { fixture, component };
  }

  it('should render headers, formatted child rows, status tags, and blue pi-eye button', async () => {
    const { fixture } = await setupComponent();
    const host = fixture.nativeElement as HTMLElement;

    const headers = Array.from(host.querySelectorAll('.related-subtable th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(['Código', 'Título', 'Versión', 'Estado', 'Acciones']);

    const rows = host.querySelectorAll('.related-subtable tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('INS-QUI-01');
    expect(rows[0].textContent).toContain('Calibración Diaria');
    expect(rows[0].textContent).toContain('v01');
    expect(rows[0].textContent).toContain('Aprobado');

    const eyeBtn = host.querySelector('#btn-child-pdf-201') as HTMLButtonElement;
    expect(eyeBtn).not.toBeNull();
    expect(eyeBtn.classList.contains('p-button-info')).toBe(true);
    expect(eyeBtn.querySelector('.pi-eye')).not.toBeNull();
  });

  it('should emit openPdf on click and display spinner while matching loadingPdfId', async () => {
    const { fixture, component } = await setupComponent(sampleChildren, 201, true);
    const emitSpy = vi.spyOn(component.openPdf, 'emit');
    const host = fixture.nativeElement as HTMLElement;

    const loadingBtn = host.querySelector('#btn-child-pdf-201') as HTMLButtonElement;
    expect(loadingBtn.disabled).toBe(true);
    expect(loadingBtn.querySelector('.pi-spinner')).not.toBeNull();

    fixture.componentRef.setInput('loadingPdfId', null);
    fixture.componentRef.setInput('isLoadingPdf', false);
    fixture.detectChanges();

    const desktopBtn = host.querySelector('#btn-child-pdf-201') as HTMLButtonElement;
    desktopBtn.click();
    expect(emitSpy).toHaveBeenCalledWith(sampleChildren[0]);

    const mobileBtn = host.querySelector('#btn-child-mobile-pdf-201') as HTMLButtonElement;
    mobileBtn.click();
    expect(emitSpy).toHaveBeenCalledTimes(2);
  });

  it('should disable the view button when child file_url is absent', async () => {
    const { fixture } = await setupComponent();
    const host = fixture.nativeElement as HTMLElement;

    const noFileDesktopBtn = host.querySelector('#btn-child-pdf-202') as HTMLButtonElement;
    const noFileMobileBtn = host.querySelector('#btn-child-mobile-pdf-202') as HTMLButtonElement;

    expect(noFileDesktopBtn.disabled).toBe(true);
    expect(noFileMobileBtn.disabled).toBe(true);
  });

  it('should render DOCS/PDF micro-badges and full 6-slot actions with outputs when predicates permit', async () => {
    const resolvedDocs: Document[] = [
      {
        id: '201',
        code: 'INS-QUI-01',
        title: 'Calibración Diaria',
        version: 1,
        status: 'APPROVED',
        process_area: 'quimica_clinica',
        file_url: 'https://storage.supabase.com/sgc-files/ins01.pdf',
        source_format: 'PDF',
        google_doc_id: null,
        google_doc_url: null,
        creator_id: 'u-1',
        created_at: '',
        updated_at: '',
      },
      {
        id: '202',
        code: 'INS-QUI-02',
        title: 'Limpieza sin PDF',
        version: 0,
        status: 'DRAFT',
        process_area: 'quimica_clinica',
        file_url: null,
        source_format: 'DOCX',
        google_doc_id: 'gdoc-202',
        google_doc_url: 'https://docs.google.com/document/d/gdoc-202/edit',
        creator_id: 'u-1',
        created_at: '',
        updated_at: '',
      },
    ];

    const { fixture, component } = await setupComponent();
    fixture.componentRef.setInput('resolvedDocuments', resolvedDocs);
    fixture.componentRef.setInput('userRoles', ['ADMIN']);
    fixture.componentRef.setInput('canEditFn', () => true);
    fixture.componentRef.setInput(
      'canEditGoogleDocFn',
      (doc: Document) => doc.source_format === 'DOCX' && doc.status === 'DRAFT',
    );
    fixture.componentRef.setInput('canChangeStatusFn', () => true);
    fixture.componentRef.setInput('canViewAuditHistory', true);
    fixture.componentRef.setInput('canDeleteFn', (doc: Document) => doc.status === 'DRAFT');
    fixture.componentRef.setInput('getDisplayFormatFn', (doc: Document) =>
      doc.source_format === 'DOCX' && !doc.file_url ? 'DOCS' : 'PDF',
    );
    fixture.componentRef.setInput('getDownloadTooltipFn', (doc: Document) =>
      doc.source_format === 'DOCX' && !doc.file_url
        ? 'Descarga PDF disponible al aprobar el documento'
        : 'Descargar documento',
    );
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('#badge-child-format-201')?.textContent?.trim()).toBe('PDF');
    expect(host.querySelector('#badge-child-format-201 .pi-file-pdf')).not.toBeNull();
    expect(host.querySelector('#badge-child-format-202')?.textContent?.trim()).toBe('DOCS');
    expect(host.querySelector('#badge-child-format-202 .pi-file-edit')).not.toBeNull();

    // DOCX draft replaces eye button with blue Google Docs edit button
    expect(host.querySelector('#btn-child-pdf-202')).toBeNull();
    expect(host.querySelector('#btn-child-gdoc-202')).not.toBeNull();

    const editSpy = vi.spyOn(component.editDocument, 'emit');
    const downloadSpy = vi.spyOn(component.downloadDocument, 'emit');
    const gdocSpy = vi.spyOn(component.openGoogleDoc, 'emit');
    const statusSpy = vi.spyOn(component.changeStatus, 'emit');
    const historySpy = vi.spyOn(component.openHistory, 'emit');
    const deleteSpy = vi.spyOn(component.deleteDocument, 'emit');

    (host.querySelector('#btn-child-edit-202') as HTMLButtonElement).click();
    (host.querySelector('#btn-child-download-201') as HTMLButtonElement).click();
    (host.querySelector('#btn-child-gdoc-202') as HTMLButtonElement).click();
    (host.querySelector('#btn-child-status-202') as HTMLButtonElement).click();
    (host.querySelector('#btn-child-history-201') as HTMLButtonElement).click();
    (host.querySelector('#btn-child-delete-202') as HTMLButtonElement).click();

    expect(editSpy).toHaveBeenCalledWith(sampleChildren[1]);
    expect(downloadSpy).toHaveBeenCalledWith(sampleChildren[0]);
    expect(gdocSpy).toHaveBeenCalledWith(sampleChildren[1]);
    expect(statusSpy).toHaveBeenCalledWith(sampleChildren[1]);
    expect(historySpy).toHaveBeenCalledWith(sampleChildren[0]);
    expect(deleteSpy).toHaveBeenCalledWith(sampleChildren[1]);
  });
});
