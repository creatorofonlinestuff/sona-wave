import { expect, test } from '@playwright/test';
import {
  collectErrors,
  expectNoAxeViolations,
  horizontalOverflow,
  jargonIn,
} from './axe';

test('acoustic body, glide and speaker balance stay accessible and jargon-free', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto('/');

  await page.getByRole('radio', { name: 'Arrangement' }).click();
  const studio = page.getByRole('region', { name: 'Song Studio' });
  await studio.getByRole('button', { name: 'Monsoon Yaman Fusion' }).click();
  await expect(studio.getByRole('heading', { name: /Parts/i })).toBeVisible({ timeout: 30_000 });

  const acoustic = studio.getByRole('region', {
    name: 'Instrument body and pitch movement',
  });
  await acoustic.scrollIntoViewIfNeeded();
  await expect(acoustic).toBeVisible();

  const guitar = acoustic.getByRole('radio', { name: 'Wooden acoustic body' });
  await guitar.click();
  await expect(guitar).toBeChecked();

  const vibrato = acoustic.getByRole('radio', { name: /vibrato/i });
  await vibrato.click();
  await expect(vibrato).toBeChecked();

  await expect(
    acoustic.getByRole('img', { name: /pitch movement contour/i }),
  ).toBeVisible();

  const carve = acoustic.getByRole('button', { name: /carve space|space carved/i });
  if (await carve.isEnabled()) {
    await carve.click();
    await expect(carve).toHaveAttribute('aria-pressed', 'true');
  }

  expect(jargonIn(await acoustic.innerText())).toEqual([]);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAxeViolations(page, '[aria-labelledby="studio-acoustic-heading"]');

  await page.getByRole('radio', { name: 'Music Check' }).click();
  await expect(
    page.getByRole('heading', { name: /Music Check & Studio IT/i }),
  ).toBeVisible();

  const balance = page.getByRole('region', { name: 'Balance across speakers' });
  await balance.scrollIntoViewIfNeeded();
  await expect(balance).toBeVisible();

  const quiet = balance.getByRole('radio', { name: /quiet late-night level/i });
  await quiet.click();
  await expect(quiet).toBeChecked();

  const phone = balance.getByRole('radio', { name: /phone speaker/i });
  await phone.click();
  await expect(phone).toBeChecked();

  const shine = balance.getByRole('button', {
    name: /make it shine|balance and carve|refresh balance|balanced for all speakers/i,
  });
  await shine.click();
  await expect(shine).toHaveAttribute('aria-pressed', 'true');

  expect(jargonIn(await balance.innerText())).toEqual([]);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAxeViolations(page, '[aria-labelledby="music-check-balance-heading"]');

  expect(errors).toEqual([]);
});
