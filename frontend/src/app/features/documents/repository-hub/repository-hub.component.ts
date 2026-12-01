import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Describes a top-level documentary repository section card displayed in the hub. */
export interface RepositorySectionCard {
  id: string;
  title: string;
  description: string;
  icon: string;
  route: string;
  ctaLabel: string;
}

/**
 * RepositoryHubComponent serves as the landing view for `/documents`.
 * Presents the two primary repository sections (Internal Documents and External Documents)
 * to all active authenticated users.
 */
@Component({
  selector: 'app-repository-hub',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './repository-hub.component.html',
  styleUrl: './repository-hub.component.css',
})
export class RepositoryHubComponent {
  readonly sections: readonly RepositorySectionCard[] = [
    {
      id: 'card-internal-documents',
      title: 'Documentos Internos',
      description:
        'Procedimientos, instructivos, registros y documentos controlados bajo flujo de aprobación ISO 9001.',
      icon: 'pi pi-file-check',
      route: '/documents/internal',
      ctaLabel: 'Ingresar',
    },
    {
      id: 'card-external-documents',
      title: 'Documentos Externos',
      description:
        'Manuales de equipos, insertos de reactivos e indicaciones de laboratorios externos vigentes.',
      icon: 'pi pi-globe',
      route: '/documents/external',
      ctaLabel: 'Ingresar',
    },
  ];
}
