import { expect, test, type Page } from '@playwright/test';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test('song studio writes, auditions, nudges, restores and exports a song', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Arrangement' }).click();

  const studio = page.getByRole('region', { name: 'Song Studio' });
  await expect(studio.getByRole('heading', { name: 'Song Studio' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // Write a song from a quick musical chip.
  await studio.getByRole('button', { name: 'Monsoon Yaman Fusion' }).click();
  await expect(studio.getByRole('heading', { name: /Parts/i })).toBeVisible({ timeout: 30_000 });
  await expect(studio.getByRole('heading', { name: /Words/i })).toBeVisible();
  await expect(studio.getByRole('group', { name: 'Energy and clarity by bar' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // Live A/B audition while playing, then stop.
  await studio.getByRole('button', { name: 'Play the song' }).click();
  await expect(studio.getByRole('button', { name: 'Stop playback' })).toBeVisible();
  const lift = studio.getByRole('radio', { name: 'Suggested lift' });
  if (await lift.isEnabled()) {
    await lift.click();
    await page.waitForTimeout(700);
    await studio.getByRole('radio', { name: 'Current' }).click();
  }
  await studio.getByRole('button', { name: 'Stop playback' }).click();

  // Apply and undo a one-click musical nudge.
  const keep = studio.getByRole('button', { name: 'Keep this lift' });
  if (await keep.isVisible().catch(() => false)) {
    await keep.click();
    await studio.getByRole('button', { name: 'Undo the lift' }).click();
  }

  // URL hash round-trip.
  const hash = await page.evaluate(() => window.location.hash);
  expect(hash).toContain('song=');
  await page.reload();
  await page.getByRole('radio', { name: 'Arrangement' }).click();
  await expect(page.getByRole('region', { name: 'Song Studio' }).getByRole('heading', { name: /Parts/i })).toBeVisible();

  // MIDI export.
  const midiDownload = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'Export MIDI file' }).click();
  const midi = await midiDownload;
  expect(midi.suggestedFilename()).toMatch(/\.mid$/);

  // WAV export with a live progress indicator.
  const wavDownload = page.waitForEvent('download', { timeout: 150_000 });
  await studio.getByRole('button', { name: 'Export WAV audio' }).click();
  await expect(studio.getByRole('progressbar', { name: 'Rendering audio' })).toBeVisible();
  const wav = await wavDownload;
  expect(wav.suggestedFilename()).toMatch(/\.wav$/);

  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
