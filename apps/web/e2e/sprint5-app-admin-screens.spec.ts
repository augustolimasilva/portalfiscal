import { test } from '@playwright/test';

import {
  ADMIN_SHELL_SCREENS,
  APP_SHELL_SCREENS,
  THEMES,
  VIEWPORTS,
  assertCrcVisibleWithoutOverlap,
  assertNoHorizontalOverflow,
  openHarness,
  type HarnessScreen,
} from './helpers';

const SCREENS: HarnessScreen[] = [
  'plano',
  'api-keys',
  'admin',
  'relatorios',
  'apuracao',
  'base-legal',
];

test.describe('Sprint 5 — telas UX (#72 / #71)', () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const screen of SCREENS) {
        test(`${screen} @ ${viewport.name}/${theme}: sem overflow horizontal`, async ({
          page,
        }) => {
          await page.setViewportSize({
            width: viewport.width,
            height: viewport.height,
          });
          await openHarness(page, screen, theme);
          await assertNoHorizontalOverflow(page);
        });

        if (APP_SHELL_SCREENS.includes(screen)) {
          test(`${screen} @ ${viewport.name}/${theme}: CRC visível (painel fechado)`, async ({
            page,
          }) => {
            await page.setViewportSize({
              width: viewport.width,
              height: viewport.height,
            });
            await openHarness(page, screen, theme);
            // Overlay 360px com painel aberto: ux-viewport-check.mjs (#99).
            await assertCrcVisibleWithoutOverlap(page, 'app');
          });
        }

        if (ADMIN_SHELL_SCREENS.includes(screen)) {
          test(`${screen} @ ${viewport.name}/${theme}: CRC visível no AdminShell`, async ({
            page,
          }) => {
            await page.setViewportSize({
              width: viewport.width,
              height: viewport.height,
            });
            await openHarness(page, screen, theme);
            await assertCrcVisibleWithoutOverlap(page, 'admin');
          });
        }
      }
    }
  }
});
