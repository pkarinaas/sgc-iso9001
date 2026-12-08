import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it, vi } from 'vitest';
import { RelatedDocumentsSubtableComponent } from './related-documents-subtable.component';
import type { RelatedDocumentSummary } from '../../../core/models/document.model';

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
    expect(headers).toEqual(['Código', 'Título', 'Versión', 'Estado', 'Acción']);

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
});
