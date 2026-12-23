import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Terms that must never reach a musician's eyes. */
export const BANNED_UI_TERMS = [
  'Wasserstein',
  'Kantorovich',
  'Sinkhorn',
  'Dirichlet',
  'Eigenvalue',
  'Bark critical band',
  'ERB',
  'cents deviation',
  'Markov transition',
  'L2 norm',
  'cosine similarity',
  'FFT bin',
  'convolver impulse',
  'biquad transfer function',
  'harmonic phantom fundamental',
  'JSON schema',
  'power iteration',
  'tanh jet',
  'dispersion',
  'Parseval',
  'centroid',
  'circuit breaker',
  'schema clamping',
];

export async function expectNoAxeViolations(page: Page, selector?: string): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
  ]);
  if (selector) builder = builder.include(selector);
  const results = await builder.analyze();
  expect(
    results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.slice(0, 3).map((node) => node.target),
    })),
  ).toEqual([]);
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

export function jargonIn(text: string): string[] {
  const lower = text.toLowerCase();
  return BANNED_UI_TERMS.filter((term) =>
    new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower),
  );
}
