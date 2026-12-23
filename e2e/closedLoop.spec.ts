import { expect, test } from '@playwright/test';
import { studioSongFromUrlHash } from '../src/lib/songStudio';
import { encodeWav } from '../src/lib/wav';
import {
  collectErrors,
  expectNoAxeViolations,
  horizontalOverflow,
  jargonIn,
} from './axe';

const offlineEnvelope = {
  schema: 'sonawave.copilot.v1',
  provider: 'local',
  model: 'sonawave.copilot.v1',
  latencyMs: 4,
  attempts: [{ provider: 'local', ok: true, latencyMs: 4 }],
  suggestions: [
    {
      id: 'e2e-warm-lift',
      kind: 'reharmonize',
      title: 'Warm lift',
      detail: 'Opens the chord spacing so the lead voice can breathe.',
      notes: [{ step: 0, midi: 60, length: 2, velocity: 80 }],
      chordPcs: [0, 4, 7],
      metrics: {
        tenneyDistance: 0,
        roughnessBefore: 0,
        roughnessAfter: 0,
        roughnessDelta: 0,
        sharedPivots: [],
        compatibility: 0.6,
      },
    },
  ],
  arrangementPatch: {
    headline: 'Evening pulse lift',
    actionSummary: 'Adds a warm chord bed and a steady eight-beat pulse.',
    suggestedVoicings: [
      { symbol: 'Warm lift', midiNotes: [55, 59, 62, 65] },
      { symbol: 'Open cadence', midiNotes: [57, 60, 64, 67] },
    ],
    rhythmPattern: {
      tala: 'keherwa',
      avartanBeats: 8,
      layakariMultiplier: 1,
      pallaSubdivisions: 2,
      gapSubdivisions: 1,
      totalSubdivisions: 8,
      onsetGrid: [1, 0, 0.7, 0, 0.9, 0, 0.7, 0],
    },
    corpusInspirationNote: 'Inspired by an evening raga phrase.',
  },
};

test('co-pilot arrangement applies and undoes through the Song Studio hash', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('/');

  await page.getByRole('radio', { name: 'Arrangement' }).click();
  const studio = page.getByRole('region', { name: 'Song Studio' });
  await studio.getByRole('button', { name: 'Monsoon Yaman Fusion' }).click();
  await expect(studio.getByRole('heading', { name: /Parts/i })).toBeVisible({ timeout: 30_000 });
  const originalHash = await page.evaluate(() => window.location.hash);
  expect(originalHash).toContain('song=');

  await page.route('**/api/copilot', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(offlineEnvelope),
    });
  });

  await page.getByRole('radio', { name: 'Instruments' }).click();
  const copilot = page.locator('.copilot-card');
  await copilot.scrollIntoViewIfNeeded();
  await copilot.getByRole('button', { name: /generate/i }).click();

  const idea = copilot.getByRole('group', { name: 'Arrangement idea' });
  await expect(idea).toBeVisible();
  await idea.getByRole('button', { name: 'Apply arrangement' }).click();

  const appliedHash = await page.evaluate(() => window.location.hash);
  expect(appliedHash).not.toBe(originalHash);
  const originalSong = studioSongFromUrlHash(originalHash);
  const appliedSong = studioSongFromUrlHash(appliedHash);
  expect(appliedSong?.tracks.length).toBe((originalSong?.tracks.length ?? 0) + 2);

  const undo = idea.getByRole('button', { name: 'Undo change' });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect
    .poll(() => page.evaluate(() => window.location.hash))
    .not.toBe(appliedHash);
  const undoneHash = await page.evaluate(() => window.location.hash);
  expect(
    studioSongFromUrlHash(undoneHash)?.tracks.length,
  ).toBe(originalSong?.tracks.length);

  await expectNoAxeViolations(page, '[aria-labelledby="copilot-title"]');

  await page.getByRole('radio', { name: 'Arrangement' }).click();
  const coach = page.getByRole('region', { name: 'Groove and hook coach' });
  await coach.scrollIntoViewIfNeeded();
  await expect(coach).toBeVisible();
  expect(jargonIn(await coach.innerText())).toEqual([]);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  const carveAction = coach.getByRole('button', { name: 'Carve space automatically' });
  if (await carveAction.isEnabled()) {
    await carveAction.click();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
  }

  await expectNoAxeViolations(page, '[aria-labelledby="groove-coach-heading"]');
  expect(errors).toEqual([]);
});

test('music check balances speakers and compares before and after', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Music Check' }).click();
  await expect(page.getByRole('heading', { name: /Music Check & Studio IT/i })).toBeVisible();

  const balance = page.getByRole('region', { name: 'Balance across speakers' });
  await balance.scrollIntoViewIfNeeded();
  await expect(balance).toBeVisible();

  const phone = balance.getByRole('radio', { name: /phone speaker/i });
  await phone.click();
  await expect(phone).toBeChecked();

  const quiet = balance.getByRole('radio', { name: /quiet late-night level/i });
  await quiet.click();
  await expect(quiet).toBeChecked();

  const shine = balance.getByRole('button', {
    name: /make it shine|balance and carve|refresh balance|balanced for all speakers/i,
  });
  await shine.click();
  await expect(shine).toHaveAttribute('aria-pressed', 'true');

  const playMix = balance.getByRole('button', { name: 'Play the mix' });
  await playMix.click();
  const stopMix = balance.getByRole('button', { name: 'Stop playback' });
  await expect(stopMix).toBeVisible();
  await stopMix.click();
  await expect(balance.getByRole('button', { name: 'Play the mix' })).toBeVisible();

  const before = balance.getByRole('radio', { name: 'Before' });
  await before.click();
  await expect(before).toBeChecked();
  const after = balance.getByRole('radio', { name: 'After' });
  await after.click();
  await expect(after).toBeChecked();

  // Import a real reference WAV and switch back to the studio arrangement.
  const reference = page.getByRole('region', { name: 'Test your own song or mix' });
  const samples = new Float32Array(22_050);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.35 * Math.sin((2 * Math.PI * 440 * i) / 44_100);
  }
  const wav = encodeWav([samples], 44_100);
  await reference.getByLabel('Choose a song file').setInputFiles({
    name: 'reference-take.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from(new Uint8Array(wav)),
  });
  await expect(reference.getByText('reference-take.wav')).toBeVisible();
  await expect(
    reference.getByRole('img', { name: /balance and masking arc/i }),
  ).toBeVisible();
  await reference.getByRole('button', { name: /back to studio arrangement/i }).click();

  // Take the work out of the browser.
  const wavDownload = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Export audio file' }).click();
  expect((await wavDownload).suggestedFilename()).toMatch(/\.wav$/);

  const midiDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export MIDI draft' }).click();
  expect((await midiDownload).suggestedFilename()).toMatch(/\.mid$/);

  expect(jargonIn(await balance.innerText())).toEqual([]);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAxeViolations(page, '[aria-labelledby="music-check-balance-heading"]');
  expect(errors).toEqual([]);
});

test('shows no raw level units in any studio mode', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');

  for (const mode of ['Arrangement', 'Instruments', 'Music Check', 'Sequencer']) {
    await page.getByRole('radio', { name: mode }).click();
    await page.waitForTimeout(300);
    const bodyText = await page.locator('body').innerText();
    const matches = bodyText.match(/\b(dB\w*|Hz|kHz|LUFS|RMS|ms)\b/g) ?? [];
    expect(matches, `${mode} leaks a raw unit`).toEqual([]);
  }

  expect(errors).toEqual([]);
});
