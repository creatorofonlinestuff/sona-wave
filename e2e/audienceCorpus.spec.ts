import { expect, test } from '@playwright/test';
import {
  collectErrors,
  expectNoAxeViolations,
  horizontalOverflow,
  jargonIn,
} from './axe';

const AUDIENCE_LABELS = ['Songwriter', 'Classical', 'Producer', 'Student'];
const DEVICE_LABELS = [
  'Phone speaker',
  'Commuter earbuds',
  'Laptop speakers',
  'Car cabin',
  'Studio reference',
];

test('audience modes reshape Song Studio and the analyzer with clean copy and no axe violations', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Arrangement' }).click();
  const studio = page.getByRole('region', { name: 'Song Studio' });
  await expect(studio.getByRole('heading', { name: 'Song Studio' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await studio.getByRole('button', { name: 'Monsoon Yaman Fusion' }).click();
  await expect(studio.getByRole('heading', { name: /Parts/i })).toBeVisible({ timeout: 30_000 });

  let previousCoach = '';
  for (const label of AUDIENCE_LABELS) {
    const option = studio.getByRole('radio', { name: label });
    await option.click();
    await expect(option).toHaveAttribute('aria-checked', 'true');
    const coach = studio.locator('.audience-coach').first();
    await expect(coach).toBeVisible();
    const text = (await coach.innerText()).trim();
    expect(text.length).toBeGreaterThan(10);
    expect(text).not.toBe(previousCoach);
    previousCoach = text;
    expect(jargonIn(await studio.innerText())).toEqual([]);
    await expectNoAxeViolations(page, 'main');
  }

  // Device preview: every real-world speaker is selectable and the one-tap
  // warmth fix produces a plain-English result.
  for (const label of DEVICE_LABELS) {
    const option = studio.getByRole('radio', { name: label });
    await option.click();
    await expect(option).toHaveAttribute('aria-checked', 'true');
  }
  await studio.getByRole('button', { name: /Make It Shine on Phone & Earbuds/i }).click();
  await expect(studio.locator('.device-fix .hint')).toBeVisible();

  // The Analyzer shares the same four modes and the reference comparison.
  await page.getByRole('radio', { name: 'Music Check' }).click();
  const analyzer = page.getByRole('region', { name: /Music Check/i });
  await expect(analyzer.getByText('Compared against open references')).toBeVisible();
  for (const label of AUDIENCE_LABELS) {
    await analyzer.getByRole('radio', { name: label }).click();
    await expect(analyzer.getByRole('radio', { name: label })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(jargonIn(await analyzer.innerText())).toEqual([]);
  }
  await expectNoAxeViolations(page, 'main');
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('imports and auditions an open reference record without console errors', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Arrangement' }).click();
  const studio = page.getByRole('region', { name: 'Song Studio' });
  await studio.getByRole('button', { name: 'Monsoon Yaman Fusion' }).click();
  await expect(studio.getByRole('heading', { name: /Parts/i })).toBeVisible({ timeout: 30_000 });

  await studio.locator('#reference-library summary').click();
  const library = studio.locator('.reference-library');
  await expect(library).toBeVisible();
  await expect(library.locator('.reference-item').first()).toBeVisible();

  // Audition a bundled reference through the built-in voices.
  await library.getByRole('button', { name: /^Play / }).first().click();
  await page.waitForTimeout(800);
  const stopReference = studio.getByRole('button', { name: 'Stop the reference' });
  if (await stopReference.isVisible().catch(() => false)) await stopReference.click();

  // Import a Hooktheory-shaped open record and compare it.
  const imported = JSON.stringify({
    title: 'Imported monsoon theory tab',
    artist: 'Open test record',
    key: 'C',
    mode: 'major',
    bpm: 102,
    chords: [
      { root: 'C', duration: 4 },
      { root: 'G', duration: 4 },
      { root: 'A', duration: 2 },
      { root: 'F', duration: 2 },
    ],
  });
  await library.locator('#reference-json-input').fill(imported);
  await library.getByRole('button', { name: 'Compare this record' }).click();
  await expect(
    library.locator('.reference-item-head strong').filter({ hasText: 'Imported monsoon theory tab' }),
  ).toBeVisible();
  await expect(library.locator('.reference-insights')).toBeVisible();
  await expect(library.locator('.reference-issues')).toHaveCount(0);

  await expectNoAxeViolations(page, 'main');
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('every studio mode fits the viewport without horizontal overflow', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Scale & Progression Studio/i })).toBeVisible();
  for (const mode of ['Arrangement', 'Instruments', 'Music Check', 'Sequencer']) {
    await page.getByRole('radio', { name: mode }).click();
    await page.waitForTimeout(300);
    expect(await horizontalOverflow(page), `${mode} overflow`).toBeLessThanOrEqual(0);
  }
  await expectNoAxeViolations(page);
  expect(errors).toEqual([]);
});
