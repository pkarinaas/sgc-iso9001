import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, it, expect, beforeEach } from 'vitest';
import { RepositoryHubComponent } from './repository-hub.component';

@Component({ standalone: true, template: '<p>Internal Dummy</p>' })
class DummyInternalComponent {}

@Component({ standalone: true, template: '<p>External Dummy</p>' })
class DummyExternalComponent {}

describe('RepositoryHubComponent', () => {
  let fixture: ComponentFixture<RepositoryHubComponent>;
  let component: RepositoryHubComponent;
  let location: Location;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RepositoryHubComponent],
      providers: [
        provideRouter([
          { path: 'documents', component: RepositoryHubComponent },
          { path: 'documents/internal', component: DummyInternalComponent },
          { path: 'documents/external', component: DummyExternalComponent },
        ]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RepositoryHubComponent);
    component = fixture.componentInstance;
    location = TestBed.inject(Location);
    fixture.detectChanges();
  });

  it('should create and display the repository hub header and both section cards', () => {
    expect(component).toBeTruthy();

    const compiled = fixture.nativeElement as HTMLElement;
    const title = compiled.querySelector('.repository-hub-header__title');
    const subtitle = compiled.querySelector('.repository-hub-header__subtitle');
    expect(title?.textContent?.trim()).toBe('Repositorio Documental');
    expect(subtitle?.textContent?.trim()).toBe(
      'Seleccione la sección documental que desea consultar o gestionar',
    );

    const internalCard = compiled.querySelector('#card-internal-documents') as HTMLAnchorElement;
    const externalCard = compiled.querySelector('#card-external-documents') as HTMLAnchorElement;
    expect(internalCard).toBeTruthy();
    expect(internalCard.textContent).toContain('Documentos Internos');
    expect(internalCard.textContent).toContain('Ingresar');
    expect(internalCard.querySelector('.pi.pi-file-check')).toBeTruthy();

    expect(externalCard).toBeTruthy();
    expect(externalCard.textContent).toContain('Documentos Externos');
    expect(externalCard.textContent).toContain('Ingresar');
    expect(externalCard.querySelector('.pi.pi-globe')).toBeTruthy();
  });

  it('should navigate to /documents/internal when clicking the Documentos Internos card', async () => {
    const internalCard = fixture.nativeElement.querySelector(
      '#card-internal-documents',
    ) as HTMLAnchorElement;

    internalCard.click();
    await fixture.whenStable();

    expect(location.path()).toBe('/documents/internal');
  });

  it('should navigate to /documents/external when clicking the Documentos Externos card', async () => {
    const externalCard = fixture.nativeElement.querySelector(
      '#card-external-documents',
    ) as HTMLAnchorElement;

    externalCard.click();
    await fixture.whenStable();

    expect(location.path()).toBe('/documents/external');
  });
});
