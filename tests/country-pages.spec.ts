import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Country pages — static HTML written by scripts/build_country_pages.py.
 * They are committed files, so the checks read them from disk.
 */
const DIR = join(__dirname, '..', 'country');
const slugs = readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const read = (slug: string) => readFileSync(join(DIR, slug, 'index.html'), 'utf8');

test('index, pages and sitemap list the same countries', () => {
  expect(slugs.length).toBeGreaterThanOrEqual(190);
  const listed = [...read('').matchAll(/<li><a href="([a-z-]+)\/"/g)].map((m) => m[1]);
  const map = [...readFileSync(join(DIR, '..', 'sitemap.xml'), 'utf8').matchAll(/\/country\/([a-z-]+)\/<\/loc>/g)].map((m) => m[1]);
  expect(listed.sort()).toEqual([...slugs].sort());
  expect(map.sort()).toEqual([...slugs].sort());
});

test('every page has its own title and address, and its numbers add up', () => {
  const titles = new Set<string>();
  const int = (s: string) => Number(s.replace(/,/g, ''));
  for (const slug of slugs) {
    const html = read(slug);
    titles.add(html.match(/<title>(.*?)<\/title>/)![1]);
    expect(html, slug).toContain(`rel="canonical" href="https://lszoszk.github.io/UnitedNations_recommendations/country/${slug}/"`);
    JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    const total = int(html.match(/holds ([\d,]+) recommendations/)![1]);
    const sum = (re: RegExp) => [...html.matchAll(re)].reduce((n, m) => n + int(m[1]), 0);
    expect(sum(/<dd>([\d,]+)<\/dd>/g), `${slug}: by mechanism`).toBe(total);
    expect(sum(/<td role="cell">([\d,]+)<\/td><\/tr>/g), `${slug}: by document`).toBe(total);
  }
  expect(titles.size).toBe(slugs.length);
  expect(existsSync(join(DIR, 'country.css'))).toBe(true);
});

for (const path of ['/country/', '/country/poland/']) {
  test(`${path} is accessible and fits a phone`, async ({ page }) => {
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  });
}
