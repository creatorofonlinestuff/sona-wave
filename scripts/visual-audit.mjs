import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const edge =
  process.env.BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const output = 'docs/visual-audit';
const base = process.env.STUDIO_URL ?? 'http://localhost:4173/';

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: edge, headless: true });
const captured = [];

async function capture(viewport, label, action, fullPage = false) {
  const page = await browser.newPage({ viewport });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  if (action) await action(page);
  await page.waitForTimeout(500);
  const file = `${output}/${label}-${viewport.width}x${viewport.height}.png`;
  await page.screenshot({ path: file, fullPage });
  captured.push(file);
  await page.close();
}

const viewports = [
  { width: 1440, height: 900, suffix: 'desktop' },
  { width: 390, height: 844, suffix: 'mobile' },
];

for (const { width, height, suffix } of viewports) {
  const viewport = { width, height };
  await capture(viewport, `sketch-${suffix}`);
  await capture(viewport, `instruments-${suffix}`, (page) =>
    page.getByRole('radio', { name: 'Instruments' }).click(),
  );
  await capture(viewport, `mastering-${suffix}`, (page) =>
    page.getByRole('radio', { name: 'Music Check' }).click(),
  );
  await capture(viewport, `palette-${suffix}`, (page) =>
    page.getByRole('button', { name: 'Open palette studio' }).click(),
  );
  await capture(viewport, `sketch-dark-${suffix}`, (page) =>
    page.getByRole('button', { name: 'Switch to velvet midnight theme' }).click(),
  );
  await capture(viewport, `instruments-dark-${suffix}`, async (page) => {
    await page.getByRole('button', { name: 'Switch to velvet midnight theme' }).click();
    await page.getByRole('radio', { name: 'Instruments' }).click();
  });
}

const desktop = { width: 1440, height: 900 };

await capture(
  desktop,
  'instruments-desktop-full',
  (page) => page.getByRole('radio', { name: 'Instruments' }).click(),
  true,
);
await capture(
  desktop,
  'mastering-desktop-full',
  (page) => page.getByRole('radio', { name: 'Music Check' }).click(),
  true,
);

console.log(captured.join('\n'));
await browser.close();

