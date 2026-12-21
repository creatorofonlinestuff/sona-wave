/**
 * Captures the new Scenario Studio and Psychoacoustic Listening Room at the
 * two reference viewports and fails if any console error or page exception is
 * raised. Requires a built preview server:
 *
 *   npm run build
 *   npm run preview -- --port 4173
 *   node scripts/console-audit.mjs
 */
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const edge =
  process.env.BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const output = 'docs/visual-audit';
const base = process.env.STUDIO_URL ?? 'http://localhost:4173/';

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: edge, headless: true });
const captured = [];
const problems = [];

async function audit(viewport, label, action) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  if (action) await action(page);
  await page.waitForTimeout(500);
  const file = `${output}/${label}-${viewport.width}x${viewport.height}.png`;
  await page.screenshot({ path: file });
  captured.push(file);
  if (errors.length > 0) {
    problems.push(`${label} @ ${viewport.width}x${viewport.height}: ${errors.join(' | ')}`);
  }
  await page.close();
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  await audit(viewport, 'scenario-studio-console', async (page) => {
    await page.getByRole('radio', { name: 'Arrangement' }).click();
    await page.getByRole('button', { name: 'Imagine scenario' }).click();
    await page.getByText('Musical brief', { exact: true }).scrollIntoViewIfNeeded();
  });
  await audit(viewport, 'psychoacoustic-console', async (page) => {
    await page.getByRole('radio', { name: 'Music Check' }).click();
    await page
      .getByRole('heading', { name: 'Psychoacoustic Listening Room' })
      .scrollIntoViewIfNeeded();
  });
}

await browser.close();
console.log(captured.join('\n'));
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('ZERO CONSOLE ERRORS');
