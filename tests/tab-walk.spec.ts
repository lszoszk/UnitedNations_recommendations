/* Tab-walk smoke: load dashboard.html, walk every tab, fail on any JS
   console error.  Runs on top of the standard Playwright webServer.
   Complementary to the existing 21 scenarios (which each focus on one
   flow) — this one simply makes sure the 12 view dispatchers don't
   throw when visited back-to-back. */
import { test, expect, type ConsoleMessage, type Page } from '@playwright/test';

const TOLERATED: RegExp[] = [
  /Failed to load resource/i,
  /net::ERR_/i,
  /manifest\.webmanifest/i,
  /\/api\/data\//i,
  /\/uhri-api\//i,
  /Service Worker .* was intercepted/i,
  // Backend VM (150.254.115.204) is cross-origin + offline during tests.
  // The dashboard catches the fetch() rejection and emits a single
  // console.error("Phase 1 boot failed", err) — the app degrades
  // gracefully from there.  These are not JS bugs.
  /Phase 1 boot failed/i,
  /Failed to fetch/i,
  /Access-Control-Allow-Origin/i,       // WebKit's console-error CORS message
  /Cross-Origin Request Blocked/i,      // Firefox's CORS message
  /due to access control checks/i,      // WebKit's pageerror-channel CORS message
  /downloadable font: download failed/i, // Firefox font-network-error console message
  /fonts\.gstatic\.com/i,                // Firefox/WebKit fail-to-load when offline
  /A ServiceWorker passed a promise/i,   // Firefox's SW-fetch-rejected wrapper
  /\[freshness\] render failed/i,
  // Google Analytics requests are blocked by the test env's CSP /
  // network isolation — gtag.js loads with consent default=denied,
  // nothing is ever sent.  Don't fail tests on GA network noise.
  /googletagmanager\.com/i,
  /google-analytics\.com/i,
];

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (TOLERATED.some(p => p.test(text))) return;
    errors.push(text);
  });
  page.on('pageerror', (err) => {
    const text = err.message || String(err);
    // pageerror events also need TOLERATED filtering — WebKit
    // surfaces cross-origin VM fetches as pageerror "<URL> due to
    // access control checks." while Chromium logs them as
    // console.error. Without this filter, every WebKit run flags
    // the expected cross-origin VM block as a real bug.
    if (TOLERATED.some(p => p.test(text))) return;
    errors.push('pageerror: ' + text);
  });
  return errors;
}

const VIEWS = [
  'overview', 'country', 'compare', 'group', 'theme', 'sdg',
  'mechanism', 'search', 'bookmarks', 'labels', 'methodology', 'about',
];

test('walk every tab — no JS errors in any view dispatcher', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof (globalThis as any).navigate === 'function', null, { timeout: 5000 });

  for (const view of VIEWS) {
    await page.evaluate((v) => navigate(v), view);
    const visible = await page.locator(`#view-${view}`).isVisible();
    expect(visible, `view-${view} must become visible after navigate('${view}')`).toBe(true);
    // Let any async renderer settle before we move on — some dispatchers
    // await fetches that will reject in the test env; that's fine, we
    // already filter tolerated errors above. Give 50ms headroom.
    await page.waitForTimeout(60);
  }

  expect(errors, `JS errors while walking tabs:\n${errors.join('\n')}`).toEqual([]);
});

test('landing — index.html boots without JS errors', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto('/index.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => !!document.querySelector('#hexSvg'), null, { timeout: 5000 });
  await page.waitForTimeout(300); // let dot-field + hex map finish their initial paints
  expect(errors, `JS errors on landing page:\n${errors.join('\n')}`).toEqual([]);
});

test('density control defaults to Cozy and changes visible spacing', async ({ page, isMobile }) => {
  const errors = collectConsoleErrors(page);
  await page.addInitScript(() => localStorage.removeItem('uhri_v2_tw'));
  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof (globalThis as any).setDensity === 'function', null, { timeout: 5000 });

  await expect(page.locator('body')).toHaveAttribute('data-density', 'cozy');
  await expect(page.locator('#densitySel')).toHaveValue('cozy');

  const metrics = await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'density-fixture';
    host.style.cssText = 'position:absolute;left:-9999px;top:0;width:420px;visibility:hidden';
    host.innerHTML = `
      <div class="panel">
        <button class="mech-tile">Mechanism tile</button>
        <div class="opt"><span class="box"></span><span class="txt">Facet option</span><span class="n">1</span></div>
        <div class="rl-row"><span class="rnk">1</span><span class="nm"><span class="txt">Row</span></span><span class="v">10</span></div>
        <div class="se-item"><label class="se-check"><input type="checkbox"></label><div class="se-actions"></div></div>
      </div>`;
    document.body.appendChild(host);
    const panel = host.querySelector('.panel') as HTMLElement;
    const tile = host.querySelector('.mech-tile') as HTMLElement;
    const option = host.querySelector('.opt') as HTMLElement;
    const row = host.querySelector('.rl-row') as HTMLElement;
    const search = host.querySelector('.se-item') as HTMLElement;

    const read = () => ({
      density: document.body.dataset.density || '',
      panelPadTop: parseFloat(getComputedStyle(panel).paddingTop),
      tilePadTop: parseFloat(getComputedStyle(tile).paddingTop),
      optionHeight: option.getBoundingClientRect().height,
      rowHeight: row.getBoundingClientRect().height,
      searchPadTop: parseFloat(getComputedStyle(search).paddingTop),
    });

    (globalThis as any).setDensity('tight');
    const tight = read();
    (globalThis as any).setDensity('cozy');
    const cozy = read();
    (globalThis as any).setDensity('roomy');
    const roomy = read();
    host.remove();
    return { tight, cozy, roomy };
  });

  expect(metrics.cozy.panelPadTop).toBeGreaterThan(metrics.tight.panelPadTop);
  expect(metrics.roomy.panelPadTop).toBeGreaterThan(metrics.cozy.panelPadTop);
  expect(metrics.roomy.tilePadTop).toBeGreaterThan(metrics.tight.tilePadTop);
  /* Facet rows are the one metric density cannot move on a phone:
     dashboard.html:2014 pins `.opt` to a 44px min-height for touch targets,
     which is deliberate and outranks the density variable. The other five
     metrics below still respond, and are asserted on every viewport. */
  if (!isMobile) expect(metrics.cozy.optionHeight).toBeGreaterThan(metrics.tight.optionHeight);
  expect(metrics.roomy.rowHeight).toBeGreaterThan(metrics.cozy.rowHeight);
  expect(metrics.roomy.searchPadTop).toBeGreaterThan(metrics.tight.searchPadTop);
  expect(errors, `JS errors during density flow:\n${errors.join('\n')}`).toEqual([]);
});

test('rail facet heads toggle collapsed class — single listener, not N×', async ({ page, viewport }) => {
  /* Regression test for the duplicate-attach bug: buildRail() runs 2–3×
     during boot (SW cache / facets / analytics phases).  A previous
     implementation attached a fresh .facet-head click handler on each
     call, so clicks toggled .collapsed an even number of times on
     fresh visits — SDG and TYPE (which start collapsed) refused to
     expand.  The delegated handler in buildRail should fire exactly
     once per click no matter how many times buildRail ran.

     This test exercises the desktop rail layout.  On <960 px the rail
     is display:none until the user taps the hamburger button (mobile
     bottom-sheet pattern), so the .facet-head is unclickable in that
     state.  The duplicate-attach bug doesn't depend on viewport, so
     skipping on mobile loses no coverage. */
  if (viewport && viewport.width < 960) {
    test.skip();
    return;
  }

  const errors = collectConsoleErrors(page);
  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof (globalThis as any).buildRail === 'function', null, { timeout: 5000 });
  // Simulate the full boot chain running buildRail twice (as it does
  // on a cold visit: once from Phase-1 facets, once from Phase-2 analytics).
  await page.evaluate(() => {
    const stubFacets = { countries: [], bodies: [], regions: [], types: [], min_year: 2006, max_year: 2026 };
    const stubAnalytics = { themes: { theme_counts: [] }, text: { affected_person_counts: [], sdg_counts: [] }, trends: {} };
    (globalThis as any).buildRail(stubFacets, stubAnalytics);
    (globalThis as any).buildRail(stubFacets, stubAnalytics);
  });

  // SDG and TYPE sit behind "More filters" (UI audit 2026-12).
  await page.locator('#moreFiltersBtn').click();
  const sdg = page.locator('[data-facet="sdg"]');
  await expect(sdg).toHaveClass(/\bcollapsed\b/);  // starts collapsed
  await sdg.locator('.facet-head').click();
  await expect(sdg).not.toHaveClass(/\bcollapsed\b/);  // one click, one toggle
  await sdg.locator('.facet-head').click();
  await expect(sdg).toHaveClass(/\bcollapsed\b/);  // click-to-collapse still works

  const type = page.locator('[data-facet="type"]');
  await expect(type).toHaveClass(/\bcollapsed\b/);
  await type.locator('.facet-head').click();
  await expect(type).not.toHaveClass(/\bcollapsed\b/);

  expect(errors).toEqual([]);
});

test('drawer-list — single-record load does not duplicate (race fix)', async ({ page }) => {
  /* Regression test for the 2026-04-24 duplicate-card bug: openListDrawer
     awaited loadMoreListDrawer() for its first fetch, but simultaneously
     rendered the sentinel which fired the IntersectionObserver's own
     load call before the awaited one finished.  Two concurrent fetches,
     two pushes of the same record into ctx.records, 2 identical cards
     rendered from 1 API result.  Fixed by a ctx._loading reentrancy
     guard. */
  const errors = collectConsoleErrors(page);
  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof (globalThis as any).openListDrawer === 'function', null, { timeout: 5000 });

  // Stub fetch to guarantee a known response: 1 record, same ID on any
  // duplicate call.  If the race regressed, ctx.records would grow to 2.
  await page.evaluate(() => {
    const stubRec = {
      AnnotationId: 'test-uuid-0001',
      Text: 'stub',
      TextPlainCleaned: 'stub',
      Countries: ['Albania'],
      Themes: [], AffectedPersons: [], Sdgs: [], Body: 'Stub',
      PublicationDate: '2012-01-01',
    };
    const origFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('/api/data/records') && url.includes('countries=')) {
        return new Response(JSON.stringify({
          ok: true, total_records: 1, page: 1, page_size: 30,
          records: [stubRec], snippet: '',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(input, init);
    };
  });

  await page.evaluate(() => (globalThis as any).openListDrawer('country', 'Albania'));
  await page.waitForTimeout(1500);

  // Check the DOM (classic-script `state` const isn't exposed on
  // globalThis — DOM is the robust source of truth).  Header text
  // "1 matching records · showing 1" vs the regressed "… · showing 2"
  // is a reliable signal.
  const result = await page.evaluate(() => {
    const cards = document.querySelectorAll('.dr-list-card');
    const head = document.querySelector('.dr-list-head .n');
    return {
      domCardCount: cards.length,
      uniqueDomIds: new Set(Array.from(cards).map(c => (c as HTMLElement).dataset?.id)).size,
      headText: head?.textContent?.trim() || '',
    };
  });

  expect(result.headText, 'head text should show 1 matching / 1 shown').toContain('showing 1');
  expect(result.domCardCount, 'DOM cards == total (no race duplicates)').toBe(1);
  expect(result.uniqueDomIds, 'no duplicate cards with same id').toBe(1);
  expect(errors).toEqual([]);
});

test('overview mechanism tiles toggle family filters and active chips', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  const analyticsFixture = {
    ok: true,
    trends: {
      yearly_counts: [{ year: 2020, count: 6 }],
      yearly_body_counts: [
        { year: 2020, body: 'UPR', count: 3 },
        { year: 2020, body: 'CCPR', count: 2 },
        { year: 2020, body: 'CEDAW', count: 1 },
        { year: 2020, body: 'SR Torture', count: 1 },
      ],
    },
    themes: { theme_counts: [], yearly_theme_counts: [] },
    text: { affected_person_counts: [], sdg_counts: [] },
  };

  await page.route('**/uhri-api/api/data/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { ok: true };
    if (path.endsWith('/facets')) {
      body = {
        ok: true,
        countries: ['Poland'],
        bodies: ['UPR', 'CCPR', 'CEDAW', 'SR Torture'],
        regions: [],
        types: ['Recommendations'],
        min_year: 2006,
        max_year: 2026,
        total_records: 7,
      };
    } else if (path.endsWith('/analytics')) {
      body = analyticsFixture;
    } else if (path.endsWith('/map')) {
      body = { ok: true, country_counts: [{ country: 'Poland', count: 7 }] };
    } else if (path.endsWith('/records')) {
      body = { ok: true, total_records: 3, page: 1, page_size: 1, records: [] };
    } else if (path.endsWith('/summary')) {
      body = { ok: true, total_records: 7, yearly_counts: [] };
    }
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  const treatyTile = page.locator('#ovMechTiles .mech-tile[data-family="treaty"]');
  await expect(treatyTile).toBeVisible({ timeout: 5000 });

  await treatyTile.click();
  await expect(treatyTile).toHaveClass(/\bon\b/);
  await expect(page.locator('#activeFilters')).toContainText('Mechanism');
  await expect(page.locator('#activeFilters')).toContainText('Treaty Bodies');
  await expect.poll(() => page.evaluate(() => Array.from((globalThis as any).__state.filters.body).sort())).toEqual(['CCPR', 'CEDAW']);

  await treatyTile.click();
  await expect(treatyTile).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#activeFilters')).not.toHaveClass(/\bon\b/);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__state.filters.body.size)).toBe(0);
  expect(errors).toEqual([]);
});

test('search result opens in resizable drawer without modal reader', async ({ page, isMobile }) => {
  const errors = collectConsoleErrors(page);
  const sampleRecord = {
    AnnotationId: 'search-drawer-0001',
    Text: 'The State should improve detention safeguards and access to remedies.',
    TextPlainCleaned: 'The State should improve detention safeguards and access to remedies.',
    Countries: ['Poland'],
    Regions: ['Eastern Europe'],
    Themes: ['Liberty and security of person'],
    AffectedPersons: ['Persons deprived of liberty'],
    Sdgs: ['16 - Peace, justice and strong institutions'],
    Body: 'CCPR',
    Symbol: 'CCPR/C/POL/CO/8',
    AnnotationType: 'Recommendations',
    PublicationDate: '2024-02-01',
  };

  await page.addInitScript(() => {
    localStorage.setItem('uhri-ga-consent', 'denied');
    localStorage.removeItem('uhri_v2_drawer_w_px');
  });

  await page.route('**/uhri-api/api/data/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { ok: true };
    if (path.endsWith('/records')) {
      body = { ok: true, total_records: 1, page: 1, page_size: 30, records: [sampleRecord] };
    } else if (path.endsWith('/facets')) {
      body = {
        ok: true,
        countries: ['Poland'],
        bodies: ['CCPR'],
        regions: ['Eastern Europe'],
        types: ['Recommendations'],
        min_year: 2006,
        max_year: 2026,
        total_records: 1,
      };
    } else if (path.endsWith('/analytics')) {
      body = {
        ok: true,
        trends: {
          yearly_counts: [{ year: 2024, count: 1 }],
          yearly_body_counts: [{ year: 2024, body: 'CCPR', count: 1 }],
        },
        themes: { theme_counts: [], yearly_theme_counts: [] },
        text: { affected_person_counts: [], sdg_counts: [] },
      };
    } else if (path.endsWith('/map')) {
      body = { ok: true, country_counts: [{ country: 'Poland', count: 1 }] };
    } else if (path.endsWith('/summary')) {
      body = { ok: true, total_records: 1, yearly_counts: [] };
    }
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  await page.goto('/dashboard.html#view=search&q=detention', { waitUntil: 'commit' });
  const firstRow = page.locator('#seList .se-item').first();
  await expect(firstRow).toBeVisible({ timeout: 5000 });
  await expect(firstRow.locator('[data-act="read"]')).toHaveCount(0);
  await expect(firstRow.locator('[data-act="note"]')).toHaveCount(0);

  await firstRow.locator('.se-tx').click();
  await expect(page.locator('#drawerBody')).toContainText('search-drawer-0001');
  await expect(page.locator('#drawerBody #drNote')).toBeVisible();
  await expect(firstRow).toHaveClass(/\bis-open\b/);
  await expect(page.locator('#reader:not(.hidden)')).toHaveCount(0);

  /* Drag-resize is desktop-only by design: under 720px the drawer becomes a
     fixed `min(340px,90vw)` overlay and dashboard.html:1954 hides the handle
     outright, so there is nothing to drag. Everything above this point —
     drawer opens, note field, row marked open, no modal reader — is the part
     that matters on a phone, and still runs there. */
  if (!isMobile) {
    const before = await page.locator('#drawer').evaluate(el => el.getBoundingClientRect().width);
    const handleBox = await page.locator('#drawerResizeHandle').boundingBox();
    expect(handleBox, 'drawer resize handle should have a box').not.toBeNull();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 80);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x - 90, handleBox!.y + 80, { steps: 5 });
    await page.mouse.up();
    const after = await page.locator('#drawer').evaluate(el => el.getBoundingClientRect().width);
    expect(after, 'dragging the left handle left should widen the drawer').toBeGreaterThan(before + 40);
  }

  await page.locator('#drawerClear').click();
  await expect(page.locator('#app')).toHaveClass(/\bdrawer-closed\b/);
  await expect(firstRow).not.toHaveClass(/\bis-open\b/);
  await expect.poll(() => page.evaluate(() => ({
    selected: (globalThis as any).__state.selectedRec,
    drawerMode: (globalThis as any).__state.drawerMode,
  }))).toEqual({ selected: null, drawerMode: 'record' });

  expect(errors).toEqual([]);
});

test('search — an empty page 2 ends infinite scroll instead of looping /records', async ({ page }) => {
  /* Regression test for the missing exhaustion guard in loadNextSearchPage
     (dashboard-search.js).  The empty-result branch there is gated on
     `state.searchPage === 1`, and the only exhaustion check compared
     `state.searchPage >= totalPages`.  So when the backend handed back an
     empty `records` array on any page >= 2 while `total_records` still
     implied more pages, `state.searchExhausted` was never set: the
     sentinel's IntersectionObserver stayed armed, saw itself still
     intersecting an unchanged list, and re-fired loadNextSearchPage —
     an unbounded /records loop against the VM.  The drawer-list
     equivalent (loadMoreListDrawer) already carried both halves of the
     guard: `ctx.page >= totalPages || !newRecs.length`. */
  const errors = collectConsoleErrors(page);

  /* Page numbers of the /records calls the SEARCH VIEW made.  Search is the
     only api.records caller that sends sort_by, which is how we tell its
     fetches apart from drawer-list / profile / label-rule ones. */
  const searchPages: number[] = [];

  const mkRecord = (i: number) => ({
    AnnotationId: `se-exhaust-${String(i).padStart(4, '0')}`,
    Text: `Recommendation ${i}: the State party should strengthen detention safeguards.`,
    TextPlainCleaned: `Recommendation ${i}: the State party should strengthen detention safeguards.`,
    Countries: ['Poland'],
    Regions: ['Eastern Europe'],
    Themes: ['Liberty and security of person'],
    AffectedPersons: [],
    Sdgs: [],
    Body: 'CCPR',
    Symbol: 'CCPR/C/POL/CO/8',
    AnnotationType: 'Recommendations',
    PublicationDate: '2024-02-01',
  });
  const PAGE_ONE = Array.from({ length: 30 }, (_, i) => mkRecord(i));

  await page.addInitScript(() => localStorage.setItem('uhri-ga-consent', 'denied'));

  await page.route('**/uhri-api/api/data/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { ok: true };
    if (path.endsWith('/records')) {
      const pageNo = Number(url.searchParams.get('page') || '1');
      if (url.searchParams.has('sort_by')) searchPages.push(pageNo);
      /* total_records claims 10 pages of 30, but page 2 comes back empty.
         That mismatch is the shape the guard has to survive. */
      body = {
        ok: true,
        total_records: 300,
        page: pageNo,
        page_size: 30,
        records: pageNo === 1 ? PAGE_ONE : [],
      };
    } else if (path.endsWith('/facets')) {
      body = {
        ok: true,
        countries: ['Poland'],
        bodies: ['CCPR'],
        regions: ['Eastern Europe'],
        types: ['Recommendations'],
        min_year: 2006,
        max_year: 2026,
        total_records: 300,
      };
    } else if (path.endsWith('/analytics')) {
      body = {
        ok: true,
        trends: {
          yearly_counts: [{ year: 2024, count: 300 }],
          yearly_body_counts: [{ year: 2024, body: 'CCPR', count: 300 }],
        },
        themes: { theme_counts: [], yearly_theme_counts: [] },
        text: { affected_person_counts: [], sdg_counts: [] },
      };
    } else if (path.endsWith('/map')) {
      body = { ok: true, country_counts: [{ country: 'Poland', count: 300 }] };
    } else if (path.endsWith('/summary')) {
      body = { ok: true, total_records: 300, yearly_counts: [] };
    }
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  await page.goto('/dashboard.html#view=search', { waitUntil: 'commit' });
  await expect(page.locator('#seList .se-item')).toHaveCount(30, { timeout: 5000 });
  // Let the rest of boot settle — a late phase can re-run renderSearch(),
  // which resets searchPage/searchExhausted and would race the assertions.
  await page.waitForTimeout(500);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__state.searchPage), { timeout: 5000 }).toBe(2);

  /* Ask for the next page.  The sentinel observer may beat us to it in a
     short viewport — either way we only care that page 2 went out once. */
  await expect.poll(async () => {
    if (!searchPages.includes(2)) {
      await page.evaluate(() => (globalThis as any).loadNextSearchPage?.());
    }
    return searchPages.includes(2);
  }, { timeout: 5000 }).toBe(true);

  /* Now nudge the loader the way a scrolling user would.  Pre-fix these
     left the browser as page=3, 4, 5 …; with the guard nothing is
     requested — searchExhausted short-circuits at the top of
     loadNextSearchPage, and the sentinel observer is disconnected. */
  const sentinel = page.locator('#seSentinel');
  for (let i = 0; i < 3; i++) {
    await sentinel.scrollIntoViewIfNeeded();
    await page.evaluate(() => (globalThis as any).loadNextSearchPage?.());
    await page.waitForTimeout(150);
  }

  // The empty page must END the scroll, not extend it.
  expect(
    searchPages.filter(p => p >= 3),
    `no /records request past the empty page (search fetched pages: ${searchPages.join(', ')})`,
  ).toEqual([]);
  expect(
    await page.evaluate(() => (globalThis as any).__state.searchExhausted),
    'searchExhausted set by the empty page',
  ).toBe(true);
  expect(
    await page.evaluate(() => (globalThis as any).__state.searchPage),
    'searchPage parks on the empty page rather than advancing',
  ).toBe(2);
  await expect(sentinel).toHaveClass(/\bdone\b/);
  await expect(sentinel).toContainText('end of results');
  await expect(page.locator('#seList .se-item')).toHaveCount(30);
  expect(errors).toEqual([]);
});

test('country profile row click scopes drawer records to the focused country', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  const recordsUrls: string[] = [];
  const sampleRecord = {
    AnnotationId: 'pol-res-0001',
    Text: 'Poland reservation recommendation text',
    TextPlainCleaned: 'Poland reservation recommendation text',
    Countries: ['Poland'],
    Themes: ['Reservations'],
    AffectedPersons: ['Women & girls'],
    Sdgs: ['5 - Gender equality'],
    Body: 'UPR',
    PublicationDate: '2020-01-01',
  };
  const analyticsFixture = {
    ok: true,
    trends: {
      dataset_first_publication_date: '2006-01-01',
      dataset_last_publication_date: '2026-01-01',
      yearly_counts: [{ year: 2020, count: 2 }],
      yearly_body_counts: [{ year: 2020, body: 'UPR', count: 2 }],
    },
    themes: {
      theme_counts: [{ theme: 'Reservations', count: 2 }],
      yearly_theme_counts: [{ year: 2020, theme: 'Reservations', count: 2 }],
    },
    text: {
      affected_person_counts: [{ affected_person: 'Women & girls', count: 1 }],
      yearly_affected_person_counts: [{ year: 2020, affected_person: 'Women & girls', count: 1 }],
      sdg_counts: [{ sdg: '5 - Gender equality', count: 1 }],
      yearly_sdg_counts: [{ year: 2020, sdg: '5 - Gender equality', count: 1 }],
    },
  };
  const recordsFixture = {
    ok: true,
    total_records: 1,
    page: 1,
    page_size: 30,
    records: [sampleRecord],
  };

  await page.route('**/uhri-api/api/data/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { ok: true };
    if (path.endsWith('/records')) {
      recordsUrls.push(url.toString());
      body = recordsFixture;
    } else if (path.endsWith('/facets')) {
      body = {
        ok: true,
        countries: ['Poland'],
        bodies: ['UPR'],
        regions: [],
        types: ['Recommendations'],
        min_year: 2006,
        max_year: 2026,
        total_records: 1,
      };
    } else if (path.endsWith('/analytics')) {
      body = analyticsFixture;
    } else if (path.endsWith('/map')) {
      body = { ok: true, country_counts: [{ country: 'Poland', count: 2 }] };
    } else if (path.includes('/profile/country/Poland')) {
      body = {
        ok: true,
        analytics: analyticsFixture,
        map: { ok: true, country_counts: [{ country: 'Poland', count: 2 }] },
        records_sample: recordsFixture,
      };
    } else if (path.endsWith('/summary')) {
      body = { ok: true, total_records: 1, yearly_counts: [] };
    }
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  await page.goto('/dashboard.html#view=country&fc=POL', { waitUntil: 'commit' });
  await expect(page.locator('#cpThemes .rl-row').first()).toBeVisible({ timeout: 5000 });
  await page.locator('#cpThemes .rl-row').first().click();

  await expect.poll(() => {
    return recordsUrls.find(raw => {
      const url = new URL(raw);
      return url.pathname.endsWith('/records')
        && url.searchParams.get('themes') === 'Reservations'
        && url.searchParams.get('countries') === 'Poland'
        && url.searchParams.get('page_size') === '30';
    }) || null;
  }, { timeout: 5000 }).not.toBeNull();

  await expect(page.locator('.dr-list-head .v')).toContainText('Reservations');
  expect(errors).toEqual([]);
});

test('footer About link navigates from Overview', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  // Pre-set GA consent so the banner never appears.  On mobile
  // viewports the bottom-fixed banner intercepts pointer events on
  // the dash-footer below it, blocking this test.  Setting consent
  // either way (granted or denied) skips the banner; we use 'denied'
  // because that's also closest to the test env's network reality
  // (no GA traffic should fire from headless tests anyway).
  await page.addInitScript(() => localStorage.setItem('uhri-ga-consent', 'denied'));
  await page.goto('/dashboard.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => typeof (globalThis as any).navigate === 'function', null, { timeout: 5000 });
  await page.locator('.dash-footer .disclaimer').click();
  await expect(page.locator('#view-about')).toBeVisible();
  // Every anchor on the About page should have either href, or data-nav,
  // or mailto — no decorative <a>s without a destination.
  const anchors = await page.locator('#view-about a').evaluateAll(els =>
    els.map(a => ({
      text: a.textContent?.trim().slice(0, 30),
      href: a.getAttribute('href'),
      nav: a.getAttribute('data-nav'),
    })));
  for (const a of anchors) {
    expect(a.href || a.nav, `anchor "${a.text}" has no target`).toBeTruthy();
  }
  expect(errors, `JS errors during About navigation:\n${errors.join('\n')}`).toEqual([]);
});
