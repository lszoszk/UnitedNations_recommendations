import { test, expect } from '@playwright/test';

/**
 * UI audit 2026-12 (Hick's law): fewer choices on the first screen.
 *
 *  - the rail shows four collapsed facets; groups, region, SDG and type sit
 *    behind "More filters", which opens by itself when one of them is in use;
 *  - ANY / ALL appears only once two or more values are picked;
 *  - the five ranked lists on Overview are one "Breakdown" panel, and its one
 *    CSV button follows the visible list;
 *  - the one search field lists suggestions as you type and runs nothing
 *    until Enter; leaving it shows the query that is actually running;
 *  - one click rule (W3): a click on a list row reads its records; filter
 *    and profile are two hover icons; no gesture captions under the lists.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('uhri-ga-consent', 'denied'); } catch (_) {} });
});

test('rail at rest: four collapsed facets, the rest behind "More filters"', async ({ page, viewport }) => {
  test.skip(!!viewport && viewport.width < 960, 'rail is off-canvas on phones');
  await page.goto('/dashboard.html');
  await page.waitForFunction(() => typeof (globalThis as any).syncFacetAutoExpand === 'function', null, { timeout: 10_000 });

  const visible = page.locator('#rail .facet:visible');
  await expect(visible).toHaveCount(4);
  for (const key of ['country', 'body', 'theme', 'year']) {
    await expect(page.locator(`.facet[data-facet="${key}"]`)).toHaveClass(/\bcollapsed\b/);
  }
  await expect(page.locator('#moreFilters')).toBeHidden();
  await expect(page.locator('.facet[data-facet="kw"]')).toHaveCount(0);

  // A filter behind "More filters" (from a shared link, the map, a list…)
  // opens the section and its facet.
  await page.evaluate("state.filters.group = new Set(['Children']); onFiltersChanged();");
  await expect(page.locator('#moreFilters')).toBeVisible();
  await expect(page.locator('.facet[data-facet="group"]')).not.toHaveClass(/\bcollapsed\b/);

  // ANY / ALL only with two or more values.
  await expect(page.locator('#groupMatch')).toBeHidden();
  await page.evaluate("state.filters.group.add('Women'); onFiltersChanged();");
  await expect(page.locator('#groupMatch')).toBeVisible();
});

test('Breakdown shows one list at a time and the CSV button follows it', async ({ page }) => {
  await page.goto('/dashboard.html#view=overview');
  await page.waitForFunction(() => typeof (globalThis as any).buildOverviewShell === 'function', null, { timeout: 10_000 });
  // No data offline: build the Overview shell directly (the panel's markup
  // and wiring do not depend on the API).
  await page.evaluate("const v = document.getElementById('view-overview'); delete v.dataset.built; v.classList.remove('hidden'); buildOverviewShell();");

  await expect(page.locator('#ovBreakdown .bd-pane:visible')).toHaveCount(1);
  await expect(page.locator('#bdExport')).toHaveAttribute('data-export', 'topCountries');

  await page.locator('.bd-tabs [data-bd="themes"]').click();
  await expect(page.locator('.bd-pane[data-bd="themes"]')).toBeVisible();
  await expect(page.locator('.bd-pane[data-bd="countries"]')).toBeHidden();
  await expect(page.locator('#bdExport')).toHaveAttribute('data-export', 'topThemes');
  await expect(page.locator('.bd-tabs [data-bd="themes"]')).toHaveAttribute('aria-selected', 'true');

  // Arrow keys move between the tabs.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#bdExport')).toHaveAttribute('data-export', 'topGroups');
});

test('the search field suggests while typing and filters only on Enter', async ({ page }) => {
  await page.goto('/dashboard.html');
  await page.waitForFunction(() => typeof (globalThis as any).bindMainSearch === 'function', null, { timeout: 10_000 });

  const field = page.locator('#mainSearchInput');
  await field.click();
  await expect(page.locator('#msSuggest')).toBeHidden();       // nothing before typing

  await field.pressSequentially('methodology');
  await expect(page.locator('#msSuggest .cmd-result').first()).toContainText('Search full text for "methodology"');
  expect(await page.evaluate('state.filters.kw')).toBe('');   // typing alone filters nothing

  await field.press('Escape');
  await expect(page.locator('#msSuggest')).toBeHidden();

  // Leaving the field shows the query that is actually running (none).
  await page.locator('#tabs').click();
  await expect(field).toHaveValue('');

  // Enter commits a full-text search.
  await field.click();
  await field.pressSequentially('forced labour');
  await field.press('Enter');
  await expect(page.locator('#view-search')).toBeVisible();
  expect(await page.evaluate('state.filters.kw')).toBe('forced labour');
  await expect(field).toHaveValue('forced labour');
});

test('one click rule: a row click reads, the hover icons filter and open the profile', async ({ page }) => {
  test.skip(!!(await page.evaluate(() => matchMedia('(hover: none)').matches)), 'hover icons are for mouse users');
  await page.goto('/dashboard.html#view=overview');
  await page.waitForFunction(() => typeof (globalThis as any).buildOverviewShell === 'function', null, { timeout: 10_000 });
  const ROWS = "[{key:'Children',label:'Children',v:20},{key:'Women',label:'Women',v:10}]";
  const render = `const v = document.getElementById('view-overview'); v.classList.remove('hidden');
    if (!v.dataset.built) buildOverviewShell();
    _showBreakdown(document, 'themes');
    renderRowList(document.getElementById('topThemes'), ${ROWS}, { facet: 'theme', noClip: true });`;
  await page.evaluate("delete document.getElementById('view-overview').dataset.built;");
  await page.evaluate(render);

  const list = page.locator('#topThemes');
  await expect(list.locator('.rl-row')).toHaveCount(2);
  await expect(list).not.toContainText('Shift');
  await expect(list.locator('.rl-acts').first()).toBeHidden();

  // Plain click: read the records (drawer list), no filter.
  await list.locator('.rl-row').nth(1).click();
  expect(await page.evaluate("state.drawerMode")).toBe('list');
  expect(await page.evaluate("state.filters.theme.size")).toBe(0);

  // Hover shows the two icons; the funnel toggles the filter, nothing else.
  await page.evaluate("state.drawerMode = null;");
  await page.evaluate(render);
  const row = list.locator('.rl-row').first();
  await row.hover();
  await expect(row.locator('.rl-act')).toHaveCount(2);
  await row.locator('.rl-act[data-act="filter"]').click();
  expect(await page.evaluate("state.filters.theme.has('Children')")).toBe(true);
  expect(await page.evaluate("state.drawerMode")).toBe(null);

  // The arrow opens the profile.
  await page.evaluate(render);
  await list.locator('.rl-row').first().hover();
  await list.locator('.rl-row').first().locator('.rl-act[data-act="profile"]').click();
  expect(await page.evaluate("state.focusTheme")).toBe('Children');
  await expect(page.locator('#view-theme')).toBeVisible();
});
