import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, it, expect, beforeEach } from 'vitest';
import { ExternalDocumentListComponent } from './external-document-list.component';

@Component({ standalone: true, template: '<p>Hub Dummy</p>' })
class DummyHubComponent {}

describe('ExternalDocumentListComponent', () => {
  let fixture: ComponentFixture<ExternalDocumentListComponent>;
  let component: ExternalDocumentListComponent;
  let location: Location;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExternalDocumentListComponent],
      providers: [
        provideRouter([
          { path: 'documents', component: DummyHubComponent },
          { path: 'documents/external', component: ExternalDocumentListComponent },
        ]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExternalDocumentListComponent);
    component = fixture.componentInstance;
    location = TestBed.inject(Location);
    fixture.detectChanges();
  });

  it('should create and display Documentos Externos heading and placeholder card', () => {
    expect(component).toBeTruthy();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.external-doc-header__title')?.textContent?.trim()).toBe(
      'Documentos Externos',
    );
    expect(compiled.querySelector('.external-doc-placeholder-card')).toBeTruthy();
  });

  it('should navigate back to /documents when clicking Volver al Repositorio', async () => {
    const backLink = fixture.nativeElement.querySelector(
      '#link-back-to-repository',
    ) as HTMLAnchorElement;
    expect(backLink).toBeTruthy();
    expect(backLink.textContent).toContain('Volver al Repositorio');

    backLink.click();
    await fixture.whenStable();

    expect(location.path()).toBe('/documents');
  });
});
