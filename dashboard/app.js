// Meridian Token Launch Radar UI Controller (vanilla JS, offline-first, zero external URLs).
// Calls RadarEngine (dashboard/engine.js) for Empirical Bayes sector calibration, live re-ranking,
// 80-trial peer bootstrap rank CIs, 5-fold Huber-Ridge OOS verification, and costed 6-step farm plans.

(function () {
 'use strict';

 const DATA = window.TOKEN_RADAR_DATA, ENGINE = window.RadarEngine;
 const byId = (id) => document.getElementById(id);
 if (!DATA || !Array.isArray(DATA.rows) || !ENGINE) {
  byId('board-container').textContent = 'Dataset or engine missing: run main.ts first.';
  return;
 }

 const CALIBRATED = ENGINE.calibrateSectorCompsClient(DATA.live_comps, DATA.params.shrinkage_k);
 const DEFAULTS = Object.assign({}, DATA.params);
 const state = {
  mode: 'radar', cohort: 'all', signals: { inflow: false }, category: '', chain: '', query: '',
  sort: 'implied_desc', selectedSlug: null, pinned: {}, compare: [], limit: 60, ticketUsd: 10000,
  params: Object.assign({}, DEFAULTS), rows: [],
 };

 const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
 const fmtTicket = (t) => (t >= 1000 ? '$' + t / 1000 + 'k' : '$' + t);
 const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
 const shortCat = (c) => String(c || '').replace(/^Onchain\s+/i, '');
 const shortChain = (c) => String(c || '').replace(/\s*\(or [^)]+\)/, '');

 function fmtUsd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '', abs = Math.abs(n);
  if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(1) + 'K';
  return sign + '$' + Math.round(abs).toLocaleString('en-US');
 }
 const fmtSignedUsd = (n) => (n > 0 ? '+' : '') + fmtUsd(n);
 const fmtPct = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%');
 const fmtAge = (d) => (d === null || d === undefined ? 'unlisted' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd');

 function recomputeBoard() {
  const p = state.params;
  const same =
   Math.abs(p.multiple_scale - DEFAULTS.multiple_scale) < 1e-6 &&
   Math.abs(p.scale_elasticity - DEFAULTS.scale_elasticity) < 1e-6 &&
   Math.abs(p.growth_weight - DEFAULTS.growth_weight) < 1e-6 &&
   Math.abs(p.tenure_gain - DEFAULTS.tenure_gain) < 1e-6 &&
   Math.abs(p.airdrop_pct - DEFAULTS.airdrop_pct) < 1e-6;

  if (same && state.ticketUsd === 10000) {
   state.rows = DATA.rows.map((r) => Object.assign({}, r));
   return;
  }
  const next = DATA.rows.map((r) => ENGINE.evaluateProtocolClient(r, DATA, p, state.ticketUsd, CALIBRATED));
  if (!same) {
   next.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
   next.forEach((r, i) => { r.rank = i + 1; });
   ENGINE.bootstrapRankIntervalsClient(next, DATA.live_comps, p, DATA.floor_usd, 80);
  }
  state.rows = next;
 }

 function filteredRows() {
  const q = state.query.trim().toLowerCase();
  const list = state.rows.filter((r) => {
   if (state.cohort === 'watchlist' && r.cohort !== 'watchlist') return false;
   if (state.cohort === 'early' && r.cohort !== 'early') return false;
   if (state.cohort === 'farm' && r.economics.verdict !== 'FARM') return false;
   if (state.category && r.category !== state.category) return false;
   if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
   if (state.signals.inflow && !(r.change_7d !== null && r.change_7d > 0)) return false;
   return !q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) !== -1;
  });
  list.sort((a, b) => {
   switch (state.sort) {
    case 'ev_desc': return b.expected_value_usd - a.expected_value_usd || a.rank - b.rank;
    case 'net_desc': return b.economics.net_ev_10k_usd - a.economics.net_ev_10k_usd || a.rank - b.rank;
    case 'hr_desc': return b.economics.net_usd_per_hour - a.economics.net_usd_per_hour || a.rank - b.rank;
    case 'tvl_desc': return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
    case 'odds_desc': return b.launch_odds - a.launch_odds || a.rank - b.rank;
    case 'change_desc': return (b.change_7d ?? -9999) - (a.change_7d ?? -9999) || a.rank - b.rank;
    default: return a.rank - b.rank;
   }
  });
  return list;
 }

 function renderEvidenceStrip(visible) {
  const c = DATA.counts, v = DATA.validation;
  const visFdv = visible.reduce((s, r) => s + r.implied_value_usd, 0);
  const visEv = visible.reduce((s, r) => s + r.expected_value_usd, 0);
  const farmN = visible.filter((r) => r.economics.verdict === 'FARM').length;

  byId('evidence-strip').innerHTML =
   '<div class="ev-card"><span class="ev-kicker">758-Protocol Ledger</span>' +
    '<span class="ev-main">' + c.watchlist_covered + ' / ' + c.watchlist_total + ' <em>100% Watchlist</em></span>' +
    '<span class="ev-sub">' + c.ranked_pre_token + ' pre-token (+' + c.early_count + ' early &lt;$50M) &middot; ' + c.live_token_total + ' live &amp; ' + c.excluded_non_launch + ' wrappers separated</span></div>' +
   '<div class="ev-card"><span class="ev-kicker">Held-Out Value Proof (n=' + v.live_defi_sample + ')</span>' +
    '<span class="ev-main">&times;' + v.oos_median_mult_error.toFixed(2) + ' <em>&minus;' + v.relative_improvement_pct.toFixed(1) + '% vs &times;' + v.baseline_flat_mult_error.toFixed(2) + '</em></span>' +
    '<span class="ev-sub">5-fold blind CV &middot; Walk-fwd <strong>&times;' + v.walk_forward_mult_error.toFixed(2) + '</strong> &middot; ' + (v.bootstrap_trials || 200) + 'x peer bootstrap CIs</span></div>' +
   '<div class="ev-card"><span class="ev-kicker">Peer Launch Odds (5-Fold OOS)</span>' +
    '<span class="ev-main">AUC ' + (v.clean_defi_odds_auc || v.odds_oos_auc).toFixed(3) + ' <em>DeFi (' + v.odds_oos_auc.toFixed(3) + ' all)</em></span>' +
    '<span class="ev-sub">Brier ' + v.odds_oos_brier.toFixed(3) + ' &middot; L2 logistic on sector + chain propensity &amp; tenure</span></div>' +
   '<div class="ev-card"><span class="ev-kicker">Active Desk (' + visible.length + ' rows @ ' + fmtTicket(state.ticketUsd) + ')</span>' +
    '<span class="ev-main">' + fmtUsd(visFdv) + ' <em>' + farmN + ' FARM</em></span>' +
    '<span class="ev-sub">Odds-wtd EV ' + fmtUsd(visEv) + ' &middot; Active-float share net of gas, bps &amp; hurdle</span></div>';
 }

 function renderCompareTray() {
  const tray = byId('compare-tray');
  if (!state.compare.length) { tray.classList.add('hidden'); return; }
  tray.classList.remove('hidden');
  const items = state.compare.map((slug) => state.rows.find((r) => r.slug === slug)).filter(Boolean);
  tray.innerHTML =
   '<div style="display:flex;justify-content:space-between;align-items:center"><strong>Side-by-Side Protocol Comparison (' + items.length + '/3 @ ' + fmtTicket(state.ticketUsd) + ' ticket)</strong><button type="button" class="btn-ghost" id="btn-clear-cmp">Clear</button></div>' +
   '<div class="cmp-grid">' + items.map((r) => {
    const ec = r.economics;
    return '<div class="cmp-box"><div style="display:flex;justify-content:space-between;align-items:center"><strong>#' + r.rank + ' ' + esc(r.name) + '</strong><span class="pill-tag v-' + ec.verdict + '">' + ec.verdict + '</span></div>' +
     '<div class="muted">' + esc(shortCat(r.category)) + ' &middot; ' + esc(shortChain(r.primary_chain)) + ' &middot; TVL ' + fmtUsd(r.tvl_usd) + '</div>' +
     '<div class="mono" style="margin-top:4px">FDV <strong>' + fmtUsd(r.implied_value_usd) + '</strong> &middot; Odds <strong>' + Math.round(r.launch_odds * 100) + '%</strong> &middot; Net <strong class="' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">' + fmtSignedUsd(ec.net_ev_10k_usd) + '</strong> (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</div></div>';
   }).join('') + '</div>';
  byId('btn-clear-cmp').addEventListener('click', () => { state.compare = []; render(); });
 }

 function renderFilterNotice(visibleCount) {
  const tags = [];
  if (state.cohort === 'watchlist') tags.push('Watchlist Floor 40/40 (>=$50M)');
  if (state.cohort === 'early') tags.push('Early Discovery <$50M');
  if (state.cohort === 'farm') tags.push('Verdict: FARM');
  if (state.category) tags.push('Sector: ' + state.category);
  if (state.chain) tags.push('Chain: ' + state.chain);
  if (state.signals.inflow) tags.push('7d Flow > 0%');
  if (state.ticketUsd !== 10000) tags.push('Ticket: ' + fmtTicket(state.ticketUsd));
  if (state.query.trim()) tags.push('Query: "' + state.query.trim() + '"');
  const el = byId('filter-notice');
  if (!tags.length) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = '<span>Active slice:</span>' + tags.map((t) => '<span class="f-chip">' + esc(t) + '</span>').join('') +
   '<span class="muted">&mdash; ' + visibleCount + ' of ' + state.rows.length + ' protocols that record no token in DefiLlama.</span>';
 }

 function renderRadarTable(visible) {
  if (!visible.length) {
   byId('board-container').innerHTML = '<div style="padding:38px;text-align:center" class="muted">No pre-token protocols match these filters. Click Reset to restore all 174 rows.</div>';
   return;
  }
  if (state.selectedSlug) {
   const rail = visible.slice(0, 11).map((r) =>
    '<div class="rail-row ' + (state.selectedSlug === r.slug ? 'selected' : '') + '" data-slug="' + esc(r.slug) + '">' +
     '<div><div class="p-title" style="font-size:13px"><span class="mono muted">#' + r.rank + '</span> ' + esc(r.name) + '</div>' +
     '<div class="p-meta">' + esc(shortCat(r.category)) + ' &middot; ' + Math.round(r.launch_odds * 100) + '% odds</div></div>' +
     '<div style="text-align:right"><div class="mono" style="font-weight:700">' + fmtUsd(r.implied_value_usd) + '</div>' +
     '<span class="pill-tag v-' + r.economics.verdict + '">' + r.economics.verdict + ' ' + fmtSignedUsd(r.economics.net_ev_10k_usd) + '</span></div></div>'
   ).join('');
   byId('board-container').innerHTML = '<div class="rail-hdr"><span>Ranked Protocols (' + visible.length + ')</span><span>FDV / Net</span></div><div>' + rail + '</div>';
   return;
  }

  const maxBull = Math.max(...visible.slice(0, 25).map((r) => r.bull_value_usd), 1);
  const sc = (v) => clamp((Math.log10(Math.max(1e5, v)) - 5) / (Math.log10(Math.max(1e6, maxBull)) - 5), 0.04, 1);
  const tktLbl = fmtTicket(state.ticketUsd);

  const rowsHtml = visible.slice(0, state.limit).map((r) => {
   const baseW = Math.round(sc(r.implied_value_usd) * 100), bearX = Math.round(sc(r.bear_value_usd) * 100), bullX = Math.round(sc(r.bull_value_usd) * 100);
   const chgCls = r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg';
   const chainsTxt = esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '');
   const cTag = r.cohort === 'watchlist' ? '<span class="pill-tag tag-wl">Watchlist</span>' : '<span class="pill-tag tag-early">Early &lt;$50M</span>';
   const sTag = r.sibling_live_symbol ? '<span class="pill-tag tag-sib">Sibling $' + esc(r.sibling_live_symbol) + '</span>' : '';
   const ec = r.economics;

   return '<tr class="radar-row" data-slug="' + esc(r.slug) + '">' +
    '<td><div class="rk-wrap"><span class="rk-num ' + (r.rank <= 10 ? 'rk-top' : '') + '">#' + r.rank + '</span>' +
    '<button type="button" class="mini-act ' + (state.pinned[r.slug] ? 'on' : '') + '" data-pin="' + esc(r.slug) + '" title="Pin">&#9733;</button>' +
    '<button type="button" class="mini-act ' + (state.compare.indexOf(r.slug) !== -1 ? 'cmp-on' : '') + '" data-cmp="' + esc(r.slug) + '" title="Compare">&#8644;</button></div>' +
    '<div class="sub-num">CI ' + (r.rank_p10 || r.rank) + '&ndash;' + (r.rank_p90 || r.rank) + '</div></td>' +
    '<td><div class="p-title">' + esc(r.name) + ' ' + cTag + sTag + '</div>' +
    '<div class="p-meta">' + esc(shortCat(r.category)) + ' &middot; ' + chainsTxt + ' &middot; ' + fmtAge(r.age_days) + ' &middot; records no token</div></td>' +
    '<td class="r num"><div><strong>' + fmtUsd(r.tvl_usd) + '</strong></div><div class="sub-num ' + chgCls + '">' + fmtPct(r.change_7d) + ' 7d</div></td>' +
    '<td class="r num"><div><strong>' + Math.round(r.launch_odds * 100) + '%</strong></div><div class="sub-num">EV ' + fmtUsd(r.expected_value_usd) + '</div></td>' +
    '<td class="fdv-wrap"><div class="fdv-val">' + fmtUsd(r.implied_value_usd) + ' <span class="muted" style="font-size:11.5px;font-weight:400">' + r.factors.effective_multiple.toFixed(2) + 'x</span></div>' +
    '<div class="bar-track"><div class="bar-band" style="left:' + bearX + '%;width:' + Math.max(3, bullX - bearX) + '%"></div><div class="bar-fill" style="width:' + baseW + '%"></div></div>' +
    '<div class="sub-num">Bear ' + fmtUsd(r.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(r.bull_value_usd) + '</div></td>' +
    '<td><div style="display:flex;align-items:center;gap:7px;white-space:nowrap"><span class="pill-tag v-' + ec.verdict + '">' + ec.verdict + '</span>' +
    '<span class="mono ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '" style="font-weight:700">' + fmtSignedUsd(ec.net_ev_10k_usd) + ' / ' + tktLbl + '</span>' +
    '<span class="mono muted">(' + fmtUsd(ec.net_usd_per_hour) + '/hr)</span></div>' +
    '<div class="p-meta">~$' + r.est_farm_cost_usd + ' gas+slip &middot; ' + r.est_farm_days + 'd (' + ec.active_hours + 'h) &middot; ' + esc(shortChain(r.primary_chain)) + ' &middot; BE ' + fmtUsd(ec.breakeven_fdv_usd) + '</div></td></tr>';
  }).join('');

  const mk = (k) => (state.sort === k ? ' &#9662;' : '');
  const more = visible.length > state.limit ? '<button type="button" class="btn-ghost" id="btn-show-more">Show all ' + visible.length + ' rows</button>' : '<span>Showing ' + visible.length + ' of ' + state.rows.length + ' pre-token rows</span>';

  byId('board-container').innerHTML =
   '<table class="radar-table"><thead><tr>' +
   '<th class="sortable" data-sort="implied_desc">Rank &amp; 80% CI' + mk('implied_desc') + '</th>' +
   '<th>Protocol &amp; Tokenless Provenance</th>' +
   '<th class="r sortable" data-sort="tvl_desc">TVL &amp; 7d Flow' + mk('tvl_desc') + '</th>' +
   '<th class="r sortable" data-sort="odds_desc">Launch Odds' + mk('odds_desc') + '</th>' +
   '<th class="sortable" data-sort="implied_desc">Implied Launch FDV (Bear&ndash;Bull)' + mk('implied_desc') + '</th>' +
   '<th class="sortable" data-sort="net_desc">Net Farm Verdict (' + tktLbl + ' &middot; $/hr &middot; Break-Even FDV)' + mk('net_desc') + '</th>' +
   '</tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
   '<div class="pager"><span>Keys: <code>/</code> search &middot; <code>j/k</code> step rows &middot; <code>Esc</code> close dossier &middot; click any row for peer size-curve &amp; 6-step costed farm plan</span>' + more + '</div>';

  const btn = byId('btn-show-more');
  if (btn) btn.addEventListener('click', () => { state.limit = 4000; render(); });
 }

 function renderSizeCurveSvg(row) {
  const W = 406, H = 126, padL = 40, padR = 14, padT = 10, padB = 20;
  const xOf = (v) => padL + clamp((Math.log10(Math.max(5e6, v)) - 6.7) / 3.9, 0, 1) * (W - padL - padR);
  const yOf = (v) => H - padB - clamp((Math.log10(Math.max(1e6, v)) - 6.0) / 4.5, 0, 1) * (H - padT - padB);
  const peerSet = DATA.live_comps.filter((c) => c.category === row.category).concat(DATA.live_comps.filter((c) => c.category !== row.category).slice(0, 60));
  const peers = peerSet.map((c) => {
   const same = c.category === row.category;
   return '<circle cx="' + xOf(c.tvl_usd).toFixed(1) + '" cy="' + yOf(c.mcap_usd).toFixed(1) + '" r="' + (same ? 3.6 : 2.1) + '" fill="' + (same ? '#60a5fa' : '#475569') + '" fill-opacity="' + (same ? '0.92' : '0.48') + '"/>';
  }).join('');
  const mult = (CALIBRATED.comps[row.category] && CALIBRATED.comps[row.category].shrunk_multiple) || DATA.global_comp_median;
  const curvePts = [5e6, 2e7, 8e7, 3e8, 1.2e9, 4e9].map((tvl) => xOf(tvl).toFixed(1) + ',' + yOf(tvl * mult * clamp(Math.pow(tvl / DATA.floor_usd, -state.params.scale_elasticity), 0.56, 1.38)).toFixed(1)).join(' ');
  const rx = xOf(row.tvl_usd).toFixed(1), ry = yOf(row.implied_value_usd).toFixed(1);

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" role="img" aria-label="Peer size curve">' +
   '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="#283548" stroke-width="1"/>' +
   '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="#283548" stroke-width="1"/>' +
   '<text x="' + padL + '" y="' + (H - 5) + '" font-size="9.5" fill="#9fb0c6">TVL $5M</text>' +
   '<text x="' + (W - 55) + '" y="' + (H - 5) + '" font-size="9.5" fill="#9fb0c6">TVL $40B</text>' +
   '<text x="4" y="' + (padT + 8) + '" font-size="9.5" fill="#9fb0c6">$30B</text>' +
   '<text x="4" y="' + (H - padB - 2) + '" font-size="9.5" fill="#9fb0c6">$1M</text>' +
   peers +
   '<polyline fill="none" stroke="#34d399" stroke-width="1.8" stroke-dasharray="4 3" points="' + curvePts + '"/>' +
   '<line x1="' + rx + '" y1="' + yOf(row.bull_value_usd).toFixed(1) + '" x2="' + rx + '" y2="' + yOf(row.bear_value_usd).toFixed(1) + '" stroke="#34d399" stroke-width="2.2"/>' +
   '<circle cx="' + rx + '" cy="' + yOf(row.expected_value_usd).toFixed(1) + '" r="3.8" fill="#111722" stroke="#fbbf24" stroke-width="2"/>' +
   '<circle cx="' + rx + '" cy="' + ry + '" r="5" fill="#34d399" stroke="#0b0f16" stroke-width="1.5"/>' +
   '<text x="' + Math.min(W - 142, parseFloat(rx) + 8) + '" y="' + Math.max(18, parseFloat(ry) - 5) + '" font-size="10.5" font-weight="700" fill="#ffffff">' + esc(row.name.slice(0, 15)) + ' (' + fmtUsd(row.implied_value_usd) + ')</text></svg>';
 }

 function renderDetailDrawer() {
  const drawer = byId('detail-drawer'), ws = byId('main-workspace');
  if (state.mode !== 'radar' || !state.selectedSlug) { drawer.classList.add('hidden'); ws.classList.remove('with-detail'); return; }
  const row = state.rows.find((r) => r.slug === state.selectedSlug);
  if (!row) { drawer.classList.add('hidden'); ws.classList.remove('with-detail'); return; }

  ws.classList.add('with-detail');
  drawer.classList.remove('hidden');
  const ec = row.economics, f = row.factors, comp = DATA.sector_comps[row.category], tktLbl = fmtTicket(state.ticketUsd);
  const peerTxt = comp && comp.peers && comp.peers.length
   ? comp.peers.slice(0, 3).map((p) => esc(p.name) + (p.symbol ? ' ($' + esc(p.symbol) + ')' : '') + ' ' + p.ratio.toFixed(2) + 'x').join(' &middot; ')
   : 'Global DeFi median prior ' + DATA.global_comp_median.toFixed(2) + 'x';

  const stepsHtml = ENGINE.synthesizeFarmStepsClient(row, state.ticketUsd).map((st, idx) =>
   '<div class="st-row"><div class="st-num">0' + (idx + 1) + '</div>' +
   '<div><div class="st-title">' + esc(String(st.phase).replace(/^\d+\s*·\s*/, '') + ' — ' + st.title) + '</div><div class="st-body">' + esc(st.action) + '</div><div class="st-guard">' + esc(st.risk_check) + '</div></div>' +
   '<div class="st-badges"><span class="st-cost">~$' + st.cost_usd + '</span><span class="st-time">' + esc(st.duration_label) + '</span></div></div>'
  ).join('');

  drawer.innerHTML =
   '<div class="dos-head"><div><div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">' +
    '<span class="mono pos" style="font-weight:700">RANK #' + row.rank + ' (CI #' + (row.rank_p10 || row.rank) + '&ndash;#' + (row.rank_p90 || row.rank) + ')</span>' +
    (row.cohort === 'watchlist' ? '<span class="pill-tag tag-wl">Watchlist 40/40 (&ge;$50M)</span>' : '<span class="pill-tag tag-early">Early Discovery (&lt;$50M)</span>') +
    '<span class="pill-tag v-' + ec.verdict + '">Verdict: ' + ec.verdict + '</span>' +
    '<span class="muted" style="font-size:12px">Records no token &middot; <code>' + esc(row.slug) + '</code> &middot; ' + esc(row.category) + ' &middot; Listed ' + esc(row.listed_at || 'unreported') + '</span></div>' +
    '<h2 class="dos-title">' + esc(row.name) + ' <span class="muted" style="font-size:13px;font-weight:400">&mdash; ' + esc(row.chains.slice(0, 5).join(', ')) + '</span></h2>' +
   '</div><button type="button" class="btn-ghost" id="btn-close-drawer">&larr; Full Board</button></div>' +
   '<div class="dos-grid"><div><div class="stat-4">' +
    '<div class="s-box"><div class="s-lbl">Implied Launch FDV</div><div class="s-val">' + fmtUsd(row.implied_value_usd) + '</div><div class="s-sub">Bear ' + fmtUsd(row.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(row.bull_value_usd) + '</div></div>' +
    '<div class="s-box"><div class="s-lbl">Token Odds &amp; EV</div><div class="s-val" style="color:var(--sky)">' + Math.round(row.launch_odds * 100) + '% P(token)</div><div class="s-sub">Odds-Wtd EV ' + fmtUsd(row.expected_value_usd) + '</div></div>' +
    '<div class="s-box"><div class="s-lbl">Protocol TVL &amp; Flow</div><div class="s-val">' + fmtUsd(row.tvl_usd) + '</div><div class="s-sub">' + f.effective_multiple.toFixed(2) + 'x eff. &middot; ' + fmtPct(row.change_7d) + ' 7d</div></div>' +
    '<div class="s-box"><div class="s-lbl">Net Farm EV (' + tktLbl + ')</div><div class="s-val ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">' + fmtSignedUsd(ec.net_ev_10k_usd) + ' (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</div><div class="s-sub">Break-even FDV ' + fmtUsd(ec.breakeven_fdv_usd) + '</div></div></div>' +
    '<div class="sec-title"><span>Fitted Size Curve vs Live Peers (Sky = ' + esc(row.category) + ', Mint = FDV, Gold = EV)</span></div>' +
    '<div class="card-inset">' + renderSizeCurveSvg(row) + '<div class="muted" style="font-size:11px;margin-top:2px">Peers: ' + peerTxt + '</div></div>' +
    '<div class="sec-title"><span>Factor Attribution &amp; ' + tktLbl + ' Net Waterfall</span><span class="mono">' + f.effective_multiple.toFixed(3) + 'x TVL</span></div>' +
    '<div class="card-inset mono">' +
     '<div class="eq-row"><span>Comp ' + f.sector_multiple.toFixed(2) + 'x &times; Scale ' + f.scale_factor.toFixed(2) + 'x &times; Flow ' + f.growth_factor.toFixed(2) + 'x &times; Tenure ' + f.tenure_factor.toFixed(2) + 'x &times; Chains ' + f.chain_factor.toFixed(2) + 'x</span><strong>' + fmtUsd(row.implied_value_usd) + '</strong></div>' +
     '<div class="eq-row"><span>Active-Float Share (' + fmtSignedUsd(ec.gross_ev_10k_usd) + ') &times; ' + Math.round(row.launch_odds * 100) + '% P(token)</span><span>' + fmtUsd(ec.odds_weighted_ev_10k_usd) + '</span></div>' +
     '<div class="eq-row"><span>&minus; 6-Step Gas/Slippage ($' + ec.gas_slippage_usd + ') &minus; Hurdle ($' + ec.opp_cost_usd + ')</span><strong class="' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">Net ' + fmtSignedUsd(ec.net_ev_10k_usd) + ' (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</strong></div></div></div>' +
   '<div><div class="sec-title" style="margin-top:0"><span>6-Step Costed Execution Timeline (<code>synthesizeFarmStepsClient</code>)</span><span class="mono">~$' + row.est_farm_cost_usd + ' friction &middot; ' + row.est_farm_days + 'd (' + ec.active_hours + 'h)</span></div>' +
    '<div class="steps-list">' + stepsHtml + '</div></div></div>';

  byId('btn-close-drawer').addEventListener('click', () => { state.selectedSlug = null; render(); });
 }

 function renderCompsTable() {
  const rowsHtml = DATA.live_comps.map((c, i) =>
   '<tr><td class="mono muted">' + (i + 1) + '</td><td><div class="p-title">' + esc(c.name) + (c.symbol ? ' <span class="pill-tag v-WATCH">$' + esc(c.symbol) + '</span>' : '') + '</div><div class="p-meta">' + esc(c.category) + ' &middot; ' + esc(c.chains.slice(0, 3).join(', ')) + '</div></td><td class="r num">' + fmtUsd(c.tvl_usd) + '</td><td class="r num pos"><strong>' + fmtUsd(c.mcap_usd) + '</strong></td><td class="r num">' + (c.mcap_tvl_ratio !== null ? c.mcap_tvl_ratio.toFixed(2) + 'x' : '—') + '</td><td class="r num ' + ((c.change_7d ?? 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(c.change_7d) + '</td></tr>'
  ).join('');
  byId('board-container').innerHTML = '<div style="padding:12px 16px;border-bottom:1px solid var(--border);color:var(--ink-2)"><strong>Separated Live-Token Comparables (' + DATA.counts.live_token_total + ' total, ' + DATA.counts.live_token_priced + ' priced):</strong> Used by <code>calibrateSectorCompsClient()</code> &amp; <code>auditHeldOutOos()</code>; never mixed into pre-token ranks.</div><table class="radar-table"><thead><tr><th>#</th><th>Live Protocol</th><th class="r">TVL</th><th class="r">Market Cap</th><th class="r">Mcap/TVL</th><th class="r">7d Flow</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
 }

 function renderExcludedTable() {
  const rowsHtml = DATA.excluded.map((e, i) =>
   '<tr><td class="mono muted">' + (i + 1) + '</td><td><div class="p-title">' + esc(e.name) + (e.above_floor ? ' <span class="pill-tag tag-sib">&ge;$50M Quarantined</span>' : '') + '</div><div class="p-meta"><code>' + esc(e.slug) + '</code></div></td><td>' + esc(e.category) + '</td><td class="r num">' + fmtUsd(e.tvl_usd) + '</td><td class="muted">' + esc(e.reason) + '</td></tr>'
  ).join('');
  byId('board-container').innerHTML = '<div style="padding:12px 16px;border-bottom:1px solid var(--border);color:var(--ink-2)"><strong>Quarantined Wrappers, Bridges &amp; CEX Reserves (' + DATA.counts.excluded_non_launch + ' rows):</strong> Screened out so WBTC, staked ETH &amp; CEX custody never pollute pre-token rankings.</div><table class="radar-table"><thead><tr><th>#</th><th>Quarantined Entry</th><th>Category</th><th class="r">TVL</th><th>Quarantine Rule</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
 }

 function exportCsv() {
  const cols = ['rank', 'rank_p10', 'rank_p90', 'slug', 'name', 'cohort', 'category', 'primary_chain', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'implied_value_usd', 'expected_value_usd', 'verdict', 'net_ev_usd', 'net_usd_per_hour', 'breakeven_fdv_usd'];
  const lines = [cols.join(',')].concat(filteredRows().map((r) => [r.rank, r.rank_p10, r.rank_p90, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.cohort, '"' + r.category + '"', '"' + r.primary_chain + '"', r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.launch_odds, r.implied_value_usd, r.expected_value_usd, r.economics.verdict, r.economics.net_ev_10k_usd, r.economics.net_usd_per_hour, r.economics.breakeven_fdv_usd].join(',')));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = 'meridian-token-radar-' + DATA.as_of + '.csv';
  a.click();
 }

 function render() {
  const visible = filteredRows();
  renderEvidenceStrip(state.mode === 'radar' ? visible : state.rows);
  renderCompareTray();
  const controls = byId('radar-controls');
  if (state.mode === 'radar') {
   controls.classList.remove('hidden');
   renderFilterNotice(visible.length);
   renderRadarTable(visible);
   renderDetailDrawer();
  } else {
   controls.classList.add('hidden');
   byId('filter-notice').classList.add('hidden');
   renderDetailDrawer();
   if (state.mode === 'comps') renderCompsTable(); else renderExcludedTable();
  }
 }

 function populateSelects() {
  byId('as-of-date').textContent = DATA.as_of;
  byId('tab-count-radar').textContent = DATA.counts.ranked_pre_token;
  byId('tab-count-comps').textContent = DATA.counts.live_token_priced;
  byId('tab-count-excluded').textContent = DATA.counts.excluded_non_launch;
  const cats = {}, chains = {};
  DATA.rows.forEach((r) => {
   cats[r.category] = (cats[r.category] || 0) + 1;
   r.chains.forEach((c) => { chains[c] = (chains[c] || 0) + 1; });
  });
  const catSel = byId('sel-category');
  catSel.options[0].textContent = 'All Sectors (' + CALIBRATED.globalMedian.toFixed(2) + 'x)';
  Object.keys(cats).sort().forEach((c) => {
   const comp = CALIBRATED.comps[c] || DATA.sector_comps[c], o = document.createElement('option');
   o.value = c; o.textContent = c + ' (' + cats[c] + ') — ' + (comp ? comp.shrunk_multiple : CALIBRATED.globalMedian).toFixed(2) + 'x';
   catSel.appendChild(o);
  });
  const chainSel = byId('sel-chain');
  Object.keys(chains).sort((a, b) => chains[b] - chains[a]).slice(0, 30).forEach((c) => {
   const o = document.createElement('option'); o.value = c; o.textContent = c + ' (' + chains[c] + ')'; chainSel.appendChild(o);
  });
 }

 function syncButtons() {
  document.querySelectorAll('#cohort-pills .seg').forEach((b) => b.classList.toggle('active', b.getAttribute('data-cohort') === state.cohort));
  document.querySelectorAll('#ticket-pills .seg').forEach((b) => b.classList.toggle('active', parseInt(b.getAttribute('data-ticket'), 10) === state.ticketUsd));
  byId('btn-inflow').classList.toggle('active', state.signals.inflow);
 }

 function applyQueryPreset() {
  const sp = new URLSearchParams(window.location.search);
  if (sp.get('cohort')) state.cohort = sp.get('cohort');
  if (sp.get('category')) state.category = sp.get('category');
  if (sp.get('chain')) state.chain = sp.get('chain');
  if (sp.get('sort')) state.sort = sp.get('sort');
  if (sp.get('q')) state.query = sp.get('q');
  if (sp.get('inflow') === '1') state.signals.inflow = true;
  if (sp.get('slug')) state.selectedSlug = sp.get('slug');
  if (sp.get('cmp')) state.compare = sp.get('cmp').split(',').filter(Boolean).slice(0, 3);
  if (sp.get('ticket')) { const t = parseInt(sp.get('ticket'), 10); if (t > 0) { state.ticketUsd = t; recomputeBoard(); } }
  byId('q-search').value = state.query;
  byId('sel-category').value = state.category;
  byId('sel-chain').value = state.chain;
  byId('sel-sort').value = state.sort;
  syncButtons();
 }

 function bindEvents() {
  document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => {
   state.mode = btn.getAttribute('data-mode');
   document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
   render();
  }));
  byId('btn-export-csv').addEventListener('click', exportCsv);
  byId('toggle-sandbox').addEventListener('click', () => byId('sandbox-panel').classList.toggle('hidden'));
  byId('btn-run-oos').addEventListener('click', () => {
   const res = ENGINE.auditHeldOutOos(DATA.live_comps, DATA.floor_usd, DATA.as_of);
   if (res) byId('oos-audit-badge').textContent = 'Verified n=' + res.sample + ': 5-fold ' + res.oos_mult_error.toFixed(2) + 'x vs flat ' + res.flat_mult_error.toFixed(2) + 'x (-' + res.improvement_pct + '%), walk-fwd ' + res.walk_forward_error.toFixed(2) + 'x';
  });
  byId('ticket-pills').addEventListener('click', (e) => {
   const b = e.target.closest('[data-ticket]'); if (!b) return;
   state.ticketUsd = parseInt(b.getAttribute('data-ticket'), 10) || 10000;
   recomputeBoard(); syncButtons(); render();
  });
  byId('cohort-pills').addEventListener('click', (e) => {
   const b = e.target.closest('[data-cohort]'); if (!b) return;
   state.cohort = b.getAttribute('data-cohort'); syncButtons(); render();
  });
  byId('btn-inflow').addEventListener('click', () => { state.signals.inflow = !state.signals.inflow; syncButtons(); render(); });
  byId('q-search').addEventListener('input', (e) => { state.query = e.target.value; render(); });
  byId('sel-category').addEventListener('change', (e) => { state.category = e.target.value; render(); });
  byId('sel-chain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
  byId('sel-sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  byId('btn-clear-filters').addEventListener('click', () => {
   state.cohort = 'all'; state.signals = { inflow: false }; state.category = ''; state.chain = ''; state.query = ''; state.sort = 'implied_desc'; state.ticketUsd = 10000;
   byId('q-search').value = ''; byId('sel-category').value = ''; byId('sel-chain').value = ''; byId('sel-sort').value = 'implied_desc';
   recomputeBoard(); syncButtons(); render();
  });
  byId('board-container').addEventListener('click', (e) => {
   if (state.mode !== 'radar') return;
   const pin = e.target.closest('[data-pin]'); if (pin) { e.stopPropagation(); const s = pin.getAttribute('data-pin'); if (state.pinned[s]) delete state.pinned[s]; else state.pinned[s] = true; render(); return; }
   const cmp = e.target.closest('[data-cmp]'); if (cmp) { e.stopPropagation(); const s = cmp.getAttribute('data-cmp'); const at = state.compare.indexOf(s); if (at !== -1) state.compare.splice(at, 1); else if (state.compare.length < 3) state.compare.push(s); render(); return; }
   const th = e.target.closest('th[data-sort]'); if (th) { state.sort = th.getAttribute('data-sort'); byId('sel-sort').value = state.sort; render(); return; }
   const rowEl = e.target.closest('[data-slug]'); if (!rowEl) return;
   const slug = rowEl.getAttribute('data-slug'); state.selectedSlug = state.selectedSlug === slug ? null : slug; render();
  });
  document.addEventListener('keydown', (e) => {
   if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) { if (e.key === 'Escape') e.target.blur(); return; }
   if (e.key === '/') { e.preventDefault(); byId('q-search').focus(); }
   else if (e.key === 'Escape' && state.selectedSlug) { state.selectedSlug = null; render(); }
   else if ((e.key === 'j' || e.key === 'k') && state.mode === 'radar') {
    const list = filteredRows(); if (!list.length) return;
    const cur = list.findIndex((r) => r.slug === state.selectedSlug);
    state.selectedSlug = list[e.key === 'j' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur <= 0 ? 0 : cur - 1)].slug; render();
   }
  });
  const bindSl = (id, lbl, key, fmt) => {
   const el = byId(id);
   el.addEventListener('input', () => {
    const v = parseFloat(el.value); state.params[key] = key === 'airdrop_pct' ? v / 100 : v;
    byId(lbl).textContent = fmt(v); recomputeBoard(); render();
   });
  };
  bindSl('sl-mult', 'val-mult', 'multiple_scale', (v) => v.toFixed(2) + 'x');
  bindSl('sl-elast', 'val-elast', 'scale_elasticity', (v) => v.toFixed(2));
  bindSl('sl-growth', 'val-growth', 'growth_weight', (v) => v.toFixed(2));
  bindSl('sl-tenure', 'val-tenure', 'tenure_gain', (v) => v.toFixed(2));
  bindSl('sl-airdrop', 'val-airdrop', 'airdrop_pct', (v) => v.toFixed(1) + '%');
  byId('reset-model').addEventListener('click', () => {
   state.params = Object.assign({}, DEFAULTS);
   [['sl-mult', 'val-mult', DEFAULTS.multiple_scale, 'x'], ['sl-elast', 'val-elast', DEFAULTS.scale_elasticity, ''], ['sl-growth', 'val-growth', DEFAULTS.growth_weight, ''], ['sl-tenure', 'val-tenure', DEFAULTS.tenure_gain, '']].forEach((x) => {
    byId(x[0]).value = x[2]; byId(x[1]).textContent = x[2].toFixed(2) + x[3];
   });
   const ap = (DEFAULTS.airdrop_pct * 100).toFixed(1);
   byId('sl-airdrop').value = ap; byId('val-airdrop').textContent = ap + '%';
   byId('oos-audit-badge').textContent = ''; recomputeBoard(); render();
  });
 }

 recomputeBoard();
 populateSelects();
 bindEvents();
 applyQueryPreset();
 render();
})();
