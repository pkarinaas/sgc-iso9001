import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  provideAppInitializer,
  inject,
  isDevMode,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { PrimeNG, PRIME_NG_CONFIG } from 'primeng/config';
import { MessageService } from 'primeng/api';
import Aura from '@primeng/themes/aura';
import { definePreset } from '@primeuix/themes';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';
import { PwaInstallService } from './core/services/pwa-install.service';

const SgcPreset = definePreset(Aura, {
  semantic: {
    primary: {
      50: '{rose.50}',
      100: '{rose.100}',
      200: '{rose.200}',
      300: '{rose.300}',
      400: '{rose.400}',
      500: '{rose.900}',
      600: '{rose.900}',
      700: '{rose.950}',
      800: '{rose.950}',
      900: '{rose.950}',
      950: '{rose.950}',
    },
  },
});

/** PrimeNG theme and options configuration. */
const primeNGConfig = {
  theme: {
    preset: SgcPreset,
    options: {
      // Force light mode globally — this intranet has no dark-mode toggle.
      darkModeSelector: false as const,
      cssLayer: {
        name: 'primeng',
        order: 'primeng, app-styles',
      },
    },
  },
};

export const appConfig: ApplicationConfig = {
  providers: [
    MessageService,
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideAnimationsAsync(),
    {
      provide: PRIME_NG_CONFIG,
      useValue: primeNGConfig,
    },
    provideAppInitializer(() => {
      // Instantiate AuthService eagerly so PASSWORD_RECOVERY events are captured before lazy routes mount.
      inject(AuthService);
      inject(PwaInstallService);
      const primeNG = inject(PrimeNG);
      primeNG.setConfig(primeNGConfig);
      primeNG.setTranslation({
        noFileChosenMessage: 'Ningún archivo seleccionado',
        fileChosenMessage: '{0} archivos seleccionados',
        // File size units used by p-fileupload when rendering size limits
        fileSizeTypes: ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'],
      });
    }),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
