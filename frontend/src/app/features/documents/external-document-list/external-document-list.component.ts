import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * ExternalDocumentListComponent serves as the lightweight route shell for `/documents/external`.
 */
@Component({
  selector: 'app-external-document-list',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './external-document-list.component.html',
  styleUrl: './external-document-list.component.css',
})
export class ExternalDocumentListComponent {}
