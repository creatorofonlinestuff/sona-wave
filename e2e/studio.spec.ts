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
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test('renders every studio mode without console errors or horizontal overflow', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Scale & Progression Studio/i })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  for (const mode of ['Arrangement', 'Instruments', 'Music Check', 'Sequencer']) {
    await page.getByRole('radio', { name: mode }).click();
    await page.waitForTimeout(350);
    expect(await horizontalOverflow(page), `${mode} horizontal overflow`).toBeLessThanOrEqual(0);
  }

  expect(errors).toEqual([]);
});

test('plays piano and guitar notes, then runs Music Check diagnostics', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Instruments' }).click();

  const key = page
    .getByRole('group', { name: 'Two octave playable keyboard' })
    .getByRole('button', { name: /^Play C4/ });
  await key.scrollIntoViewIfNeeded();
  const box = await key.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await expect(key).toHaveClass(/is-active/);
  await page.mouse.up();

  const fret = page.getByRole('button', { name: /Play E2 on E2 fret 0/i }).first();
  await fret.click();
  await expect(page.locator('.strum-readout')).toContainText(/E2/);

  await expect(page.getByRole('heading', { name: /Raga × Roman Lattice/i })).toBeVisible();
  await page.getByRole('button', { name: /Send tabla pattern/i }).click();

  await page.getByRole('radio', { name: 'Music Check' }).click();
  await expect(page.getByRole('heading', { name: /Music Check & Studio IT/i })).toBeVisible();
  await expect(page.getByText(/Integrated/i).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('persists the active palette across a reload', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Open palette studio/i }).click();
  await page.getByRole('button', { name: /Midnight Studio Ink/i }).click();
  const before = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim(),
  );
  expect(before).toBeTruthy();

  await page.reload();
  await expect(page.getByRole('heading', { name: /Scale & Progression Studio/i })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim(),
      ),
    )
    .toBe(before);
  expect(errors).toEqual([]);
});
