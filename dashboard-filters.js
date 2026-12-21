/* UHRI Dashboard — active filters + hit-count pipeline
 *
 * Extracted from dashboard.html as a low-risk seam split. Owns the rail
 * feedback layer: active-filter chips, live hit count, debounced view
 * refresh, and the slow-load banner shown while analytics recompute.
 */

/* ---------- Active-filter chip strip (#1) ---------- */
function renderActiveFilters() {
  const f = state.filters;
  const chips = [];
  const push = (kind, label, value, remove, opts) => chips.push({ kind, label, value, remove, ...(opts || {}) });

  /* Keyword chip — branches on whether the keyword STILL is the one a label
     rule wrote (📊 Analyze / 🔎 Search on a rule card). Label-driven kw shows
     the label NAME with the FTS5 in the tooltip, instead of leaking the
     compiled query into the visible chip text; a kw that has since been
     overwritten degrades to a plain Q chip rather than keeping a rule name
     that no longer describes the query. */
  if (f.kw && f.kw.trim()) {
    const liveLabel = activeLabelIfLive(f);
    if (liveLabel) {
      push('label', '🏷', liveLabel.name,
        () => { f.kw = ''; f.activeLabel = null; const inp = $('#kwInput'); if (inp) { inp.value = ''; delete inp.dataset.fromLabel; } },
        { tooltip: f.kw });
    } else {
      push('kw', 'Q', f.kw,
        () => { f.kw = ''; f.activeLabel = null; $('#kwInput').value = ''; });
    }
  }

  if (f.source && f.dataset !== 'raw') push('source', 'Source', sourceLabel(f.source), () => { f.source = ''; });
  for (const c of f.country) push('country', 'Country', c, () => f.country.delete(c));
  const bodyFamilies = mechanismFamilySelectionInfo();
  bodyFamilies.families.forEach(fam => {
    push('body', 'Mechanism', fam.full, () => fam.members.forEach(body => f.body.delete(body)));
  });
  for (const b of f.body) {
    if (!bodyFamilies.consumed.has(b)) push('body', 'Body', b, () => f.body.delete(b));
  }
  for (const t of f.theme)   push('theme',   'Theme',   t, () => f.theme.delete(t));
  for (const g of f.group)   push('group',   'Group',   g, () => f.group.delete(g));
  for (const r of f.region)  push('region',  'Region',  r, () => f.region.delete(r));
  for (const s of f.sdg)     push('sdg',     'SDG',     'SDG ' + s, () => f.sdg.delete(s));
  for (const s of _sdgExactValues(f)) push('sdg', 'SDG', formatSdgLabel(s), () => f.sdgExact.delete(s));
  for (const t of f.type)    push('type',    'Type',    t, () => f.type.delete(t));

  const minY = state.facets?.min_year;
  const maxY = state.facets?.max_year;
  if ((minY && f.yearA > minY) || (maxY && f.yearB < maxY)) {
    push('year', 'Years', `${f.yearA}–${f.yearB}`,
      () => { f.yearA = minY; f.yearB = maxY; if (typeof window._syncYearSlider === 'function') window._syncYearSlider(); });
  }

  const bar = $('#activeFilters');
  syncMechanismTileSelection();
  if (!chips.length) { bar.classList.remove('on'); bar.innerHTML = ''; return; }
  bar.classList.add('on');
  const COLLAPSE_AT = 6;
  const expanded = !!state._afExpanded;
  const shown = (expanded || chips.length <= COLLAPSE_AT) ? chips : chips.slice(0, COLLAPSE_AT);
  const hidden = chips.length - shown.length;
  const chipHtml = (c, i) => `
    <span class="af-chip kind-${c.kind}">
      <span class="k">${sanitize(c.label)}</span>
      <span class="v" title="${sanitize(c.tooltip || c.value)}">${sanitize(c.value)}</span>
      <button class="x" data-i="${i}" aria-label="Remove filter">×</button>
    </span>`;
  bar.innerHTML =
    '<span class="af-label">filtering</span>' +
    shown.map(chipHtml).join('') +
    (hidden > 0 ? `<button class="af-more" id="afMore">…+${hidden} more</button>` : '') +
    (expanded && chips.length > COLLAPSE_AT ? `<button class="af-more" id="afLess">show less</button>` : '') +
    '<button class="af-clear" id="afClearAll">clear all ×</button>';

  bar.querySelectorAll('.af-chip .x').forEach(btn => btn.addEventListener('click', () => {
    const i = Number(btn.dataset.i);
    chips[i].remove();
    const k = chips[i].kind;
    refreshFacetUI(k === 'group' ? 'group'
                 : (k === 'kw' || k === 'label' || k === 'year') ? null
                 : k);
    if (k === 'kw' || k === 'label') $('#tabSearch').textContent = '';
    if (k === 'country') state.hexRegion = 'world';
    onFiltersChanged();
  }));
  $('#afMore')?.addEventListener('click', () => { state._afExpanded = true; renderActiveFilters(); });
  $('#afLess')?.addEventListener('click', () => { state._afExpanded = false; renderActiveFilters(); });
  $('#afClearAll').addEventListener('click', () => $('#clearFilters').click());
}

/* ---------- Scope banner (#3) ---------- */
/* Visible above the active-filter strip whenever the user has applied a
   label rule via 📊 Analyze / 🔎 Search. Carries the label name + live
   record count so it's obvious "you are now scoped to label X" — without
   this, the only signal that a label is active is a chip with a long
   FTS5 string, which scientists routinely overlook. */
function renderScopeBanner() {
  const el = $('#scopeBanner');
  if (!el) return;
  const f = state.filters;
  const lbl = activeLabelIfLive(f);
  if (!lbl) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const total = state.facets?.total_records || 280489;
  const hits = state.totalHits;
  const hitsTxt = (hits == null) ? '…' : fmt(hits);
  const pctTxt = (hits == null) ? '' : `(${pct(hits / total)})`;
  el.hidden = false;
  el.innerHTML = `
    <span class="sb-icon" aria-hidden="true">🏷</span>
    <div class="sb-text">
      <span class="sb-lead">Filtering by label</span>
      <strong class="sb-name" title="${sanitize(f.kw)}">${sanitize(lbl.name)}</strong>
      <span class="sb-count">${hitsTxt} of ${fmt(total)} records ${pctTxt}</span>
    </div>
    <div class="sb-actions">
      <a href="#" id="scopeBannerEdit" title="Open the Labels workspace to refine this rule">edit rule →</a>
      <button id="scopeBannerClear" type="button" aria-label="Remove label filter">× remove</button>
    </div>`;
  $('#scopeBannerEdit')?.addEventListener('click', e => {
    e.preventDefault();
    if (typeof navigate === 'function') navigate('labels');
  });
  $('#scopeBannerClear')?.addEventListener('click', () => {
    f.kw = '';
    f.activeLabel = null;
    const inp = $('#kwInput'); if (inp) { inp.value = ''; delete inp.dataset.fromLabel; }
    $('#tabSearch').textContent = '';
    onFiltersChanged();
  });
}

/* ---------- Filter-changed pipeline ---------- */
const debouncedHit = debounce(() => refreshHitCount(), 200);
const debouncedRefresh = debounce(() => refreshCurrentView(), 650);
/* Every facet boots collapsed (UI audit 2026-12) and auto-expands the
   moment it holds an active selection, so a filter applied from the map, a
   shared URL or a search suggestion is never hidden behind a collapsed
   header. Expand-only: a user who manually collapses a facet without
   changing its filter keeps it collapsed (onFiltersChanged only fires on
   filter changes). The same rule opens "More filters" when one of the facets
   behind it is in use, and the ANY/ALL switch shows only once two or more
   values are picked — with one value it changes nothing. */
const _AUTO_EXPAND_FACETS = ['country', 'body', 'theme', 'group', 'region', 'sdg', 'type'];
const _MORE_FILTER_KEYS = ['group', 'region', 'sdg', 'sdgExact', 'type'];
function setMoreFilters(open) {
  const box = $('#moreFilters'), btn = $('#moreFiltersBtn');
  if (!box || !btn) return;
  box.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  btn.firstChild.textContent = open ? '− Fewer filters ' : '+ More filters ';
}
function syncFacetAutoExpand() {
  const open = (key) => document.querySelector(`.facet[data-facet="${key}"]`)?.classList.remove('collapsed');
  const size = (key) => state.filters?.[key]?.size || 0;
  _AUTO_EXPAND_FACETS.forEach(key => { if (size(key) > 0) open(key); });
  if (size('sdgExact') > 0) open('sdg');
  if (_MORE_FILTER_KEYS.some(k => size(k) > 0)) setMoreFilters(true);
  [['theme', 'theme'], ['group', 'group']].forEach(([facet, key]) =>
    document.querySelector(`.facet[data-facet="${facet}"]`)?.classList.toggle('multi', size(key) >= 2));
}

function onFiltersChanged() {
  syncFacetAutoExpand();
  renderActiveFilters();
  renderScopeBanner();
  debouncedHit();
  debouncedRefresh();
  _pushUrlState();
  _announceHit();
  // Keep the prominent main-column search mirror in sync with programmatic
  // kw clears/restores (clear-all, seKwClear, share-link). Guarded no-op when
  // the bar isn't present; in-app typing is already covered by its own listener.
  window._syncMainSearch?.();
}

async function refreshCurrentView() {
  _slowLoadSchedule();
  try {
    if (state.view === 'overview') await renderOverview({ keepPrevious: true });
    else if (state.view === 'search') await renderSearch();
    else if (state.view === 'country') await renderCountry();
    else if (state.view === 'theme')   await renderTheme();
    else if (state.view === 'group')   await renderGroup();
    else if (state.view === 'sdg')     await renderSDG();
    else if (state.view === 'mechanism') await renderMechanism();
    else if (state.view === 'compare') await renderCompare();
    /* Labels is a live view like any other: its rule counts and the note
       claiming what they are scoped to both follow the rail. Without this
       branch a rail change left every card on the previous scope while the
       toolbar still read "Dataset-wide (no rail filter active)". */
    else if (state.view === 'labels') refreshRulesScope();
  } finally {
    _slowLoadClear();
  }
}

/* ---------- Slow-load banner ---------- */
let _slowLoadTimer = null;
function _slowLoadSchedule() {
  _slowLoadClear();
  _slowLoadTimer = setTimeout(() => {
    _slowLoadShow();
  }, 2000);
}
function _slowLoadClear() {
  if (_slowLoadTimer) { clearTimeout(_slowLoadTimer); _slowLoadTimer = null; }
  document.getElementById('slowLoadBanner')?.remove();
}
function _slowLoadShow() {
  let el = document.getElementById('slowLoadBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'slowLoadBanner';
    el.className = 'slow-load-banner';
    document.body.appendChild(el);
  }
  const hits = state.totalHits != null ? fmt(state.totalHits) : '…';
  el.innerHTML = `
    <div class="sl-left">
      <div class="sl-spinner"></div>
      <div class="sl-text">
        <div class="sl-title">Building analytics for ${hits} records</div>
        <div class="sl-sub">This filter hasn't been computed before — first hit takes ~10–15 s. Next hit will be instant.</div>
      </div>
    </div>
    <button class="sl-export" id="slowLoadExport" title="Skip the render and download the matching records as .xlsx">↓ Download .xlsx while we wait</button>
    <button class="sl-close" id="slowLoadClose" title="Dismiss">×</button>`;
  document.getElementById('slowLoadClose').addEventListener('click', _slowLoadClear);
  document.getElementById('slowLoadExport').addEventListener('click', () => {
    const p = buildParams(state.filters);
    const url = API_BASE + '/api/data/export?' + p.toString();
    window.open(url, '_blank');
    toast('Download started (check the browser download tray).', false, 2400);
  });
}

const _announceHit = debounce(() => {
  const n = state.totalHits;
  if (n != null && state.facets) {
    announce(`${fmt(n)} of ${fmt(state.facets.total_records)} records match current filters`);
  }
}, 800);

/* ---------- HIT COUNT ---------- */
let _hitGen = 0;
async function refreshHitCount() {
  // Generation guard: only the newest call may paint. Without it a slow
  // filtered response can land after a faster (or cached) cleared one and
  // overwrite the fresh count with stale numbers.
  const gen = ++_hitGen;
  const el = $('#filterResult');
  el.classList.add('fr-loading');
  try {
    const r = await api.recordsCount(state.filters);
    if (gen !== _hitGen) return;
    state.totalHits = r.total_records;
    $('#hitCount').textContent = fmt(r.total_records);
    const totalAll = state.facets?.total_records || 280489;
    const p = r.total_records / totalAll;
    $('#hitBar').style.width = (p * 100) + '%';
    $('#hitPct').textContent = pct(p);
    state._lastBySource = r.total_by_source;
    renderSourceSplit(r.total_by_source);
    el.classList.remove('fr-loading');
    renderKwSyns(r.search_expansions || []);
    /* Re-render scope banner so its count refreshes once the hit-count
       request comes back (initial render uses old / undefined hits). */
    renderScopeBanner();
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (gen !== _hitGen) return;   // stale failure — newest call owns the UI
    console.warn('hit count failed', err);
    state.totalHits = null;
    $('#hitCount').textContent = '—';
    $('#hitBar').style.width = '0%';
    $('#hitPct').textContent = 'count unavailable';
    el.classList.remove('fr-loading');
  }
}

/* Source split under the hit counter and the source picker beside it. Both
   stay hidden while the data holds one source (the OHCHR export alone) and in
   the Original view, which is the OHCHR export by definition. */
function renderSourceSplit(bySource) {
  const box = $('#hitSrc'), row = $('#hitSrcRow'), pick = $('#srcPick'), tog = $('#srcToggle');
  if (!box || !pick) return;
  const multi = Object.keys(state.facets?.total_by_source || {}).length > 1;
  const raw = state.filters.dataset === 'raw';
  const split = sourceSplitText(bySource);
  box.textContent = split;
  if (row) row.hidden = !multi || raw;
  // The picker itself stays behind "source ▾" (UI audit 2026-12) unless the
  // user opened it or a source filter is on.
  const open = !!state._srcPickOpen || !!state.filters.source;
  pick.hidden = !multi || raw || !open;
  if (tog) { tog.setAttribute('aria-expanded', String(!pick.hidden)); tog.textContent = pick.hidden ? 'source ▾' : 'source ▴'; }
  pick.querySelectorAll('button').forEach(b =>
    b.classList.toggle('on', (b.dataset.src || '') === (state.filters.source || '')));
}

function initSourcePicker() {
  const pick = $('#srcPick');
  if (!pick || pick.dataset.wired === '1') return;
  pick.dataset.wired = '1';
  $('#srcToggle')?.addEventListener('click', () => {
    state._srcPickOpen = pick.hidden;
    renderSourceSplit(state._lastBySource);
  });
  pick.addEventListener('click', e => {
    const b = e.target.closest('button[data-src]');
    if (!b) return;
    const next = b.dataset.src || '';
    if (next === (state.filters.source || '')) return;
    state.filters.source = next;
    if (typeof trackEvent === 'function') trackEvent('source_filter', { to: next || 'all' });
    onFiltersChanged();
  });
}
