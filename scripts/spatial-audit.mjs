import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const browserPath =
  process.env.BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const output = 'docs/visual-audit';
const base = process.env.STUDIO_URL ?? 'http://localhost:4173/';

await mkdir(output, { recursive: true });

// Deterministic mono WAV used for the drag/drop file path.
function wav(samples, sampleRate) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  }
  return buffer;
}

const sampleRate = 22050;
const tone = Float32Array.from(
  { length: sampleRate / 2 },
  (_, i) => 0.4 * Math.sin((2 * Math.PI * 330 * i) / sampleRate) * Math.exp(-i / (sampleRate * 0.3)),
);
const fixture = join(tmpdir(), `sonawave-audit-${Date.now()}.wav`);
await writeFile(fixture, wav(tone, sampleRate));

const browser = await chromium.launch({
  executablePath: browserPath,
  headless: true,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

const report = [];

async function capture(viewport, label, action, fullPage = false) {
  const page = await browser.newPage({ viewport, permissions: ['microphone'] });
  await page.context().grantPermissions(['microphone'], { origin: new URL(base).origin }).catch(() => undefined);
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  const record = { label, viewport, file: null, errors, overflow: null, fits: null, note: null };
  try {
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByRole('radio', { name: 'Music Check' }).click();
    await page.waitForTimeout(400);
    if (action) record.note = (await action(page)) ?? null;
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    record.overflow = overflow;
    record.fits = overflow.scrollWidth <= overflow.clientWidth;
    record.file = `${output}/${label}-${viewport.width}x${viewport.height}.png`;
    await page.screenshot({ path: record.file, fullPage });
  } catch (error) {
    record.errors.push(error instanceof Error ? error.message : String(error));
  }
  report.push(record);
  console.log(`${record.errors.length === 0 && record.fits !== false ? 'PASS' : 'FAIL'} ${label} ${viewport.width}x${viewport.height}${record.note ? ` · ${record.note}` : ''}`);
  await page.close();
}

const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

for (const viewport of viewports) {
  await capture(viewport, 'lab-spatial-room', async (page) => {
    await page.getByRole('tab', { name: 'Spatial', exact: true }).first().click();
    await page.locator('.lab-spatial').getByRole('tab', { name: 'Spatial' }).click();
    return 'HRTF + Schroeder room';
  });

  await capture(viewport, 'lab-mastering-eq', async (page) => {
    await page.getByRole('tab', { name: 'Spatial', exact: true }).first().click();
    await page.locator('.lab-spatial').getByRole('tab', { name: 'Mastering' }).click();
    return '6-band EQ curve + limiter';
  });

  await capture(viewport, 'lab-listen-along', async (page) => {
    await page.getByRole('tab', { name: 'Spatial', exact: true }).first().click();
    await page.locator('.lab-spatial').getByRole('tab', { name: 'Listen-along' }).click();
    await page.getByRole('button', { name: /Delta packet/ }).click();
    return 'clock lock + 16 B delta frame';
  });

  await capture(viewport, 'lab-live-mic', async (page) => {
    await page.getByRole('tab', { name: 'Scope', exact: true }).click();
    await page.getByRole('button', { name: /Live Mic/ }).click();
    const live = page.getByText('Live analyser').first();
    try {
      await live.waitFor({ timeout: 12000 });
    } catch {
      // The fake device can take a moment to attach; one retry.
      await page.getByRole('button', { name: /Live Mic/ }).click();
      await live.waitFor({ timeout: 12000 });
    }
    const status = await page.locator('.lab-scope .hint').first().innerText().catch(() => '');
    return `fake Chromium microphone → analyser · ${status.slice(0, 40)}`;
  });

  await capture(viewport, 'lab-demo-groove', async (page) => {
    await page.getByRole('tab', { name: 'Scope', exact: true }).click();
    await page.getByRole('button', { name: /Demo Groove/ }).click();
    await page.waitForTimeout(800);
    const live = await page.getByText('Live analyser').first().isVisible().catch(() => false);
    if (!live) throw new Error('Demo Groove did not reach the analyser path');
    return 'demo buffer → analyser';
  });

  await capture(viewport, 'lab-file-drop', async (page) => {
    await page.getByRole('tab', { name: 'Scope', exact: true }).click();
    await page.getByLabel('Load audio file').setInputFiles(fixture);
    await page.waitForTimeout(1200);
    const live = await page.getByText('Live analyser').first().isVisible().catch(() => false);
    if (!live) throw new Error('Dropped WAV did not reach the analyser path');
    return 'decoded WAV → analyser';
  });

  await capture(viewport, 'creator-song', async (page) => {
    await page.getByRole('radio', { name: 'Arrangement' }).click();
    await page.getByRole('heading', { name: 'Song Creator' }).waitFor();
    await page.getByRole('button', { name: 'Compose song' }).click();
    await page.locator('audio[aria-label="Composed song preview"]').waitFor({ timeout: 180000 });
    return 'composed WAV preview + analysis';
  });

  await capture(viewport, 'scenario-studio', async (page) => {
    await page.getByRole('radio', { name: 'Arrangement' }).click();
    await page.getByRole('heading', { name: 'Scenario Studio' }).waitFor();
    await page.getByRole('button', { name: 'Imagine scenario' }).click();
    await page.locator('.scenario-scene').waitFor();
    return 'case-study analysis + imagined scene';
  });
}

await writeFile(`${output}/spatial-audit.json`, JSON.stringify(report, null, 2));
const failures = report.filter((record) => record.errors.length > 0 || record.fits === false);
console.log(`\n${report.length - failures.length}/${report.length} captures clean`);
if (failures.length > 0) {
  for (const failure of failures) {
    console.log(`\n${failure.label}:`);
    for (const error of failure.errors) console.log(`  error: ${error}`);
    if (failure.fits === false) console.log(`  overflow: ${JSON.stringify(failure.overflow)}`);
  }
}
await browser.close();
process.exitCode = failures.length > 0 ? 1 : 0;
