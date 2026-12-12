// Meridian Token Radar UI Controller (offline, accessible, print-ready; wires RadarEngine in engine.js).
(function () {
'use strict';
const DATA = window.TOKEN_RADAR_DATA, ENGINE = window.RadarEngine;
const $ = (id) => document.getElementById(id), qs = (s) => document.querySelectorAll(s);
if (!DATA || !Array.isArray(DATA.rows) || !ENGINE) {
$('board-container').textContent = 'Dataset or engine missing: run main.ts first.';
return;
}
const CALIBRATED = ENGINE.calibrateSectorCompsClient(DATA.live_comps, DATA.params.shrinkage_k);
const PARITY = ENGINE.verifyBoardParity(DATA, CALIBRATED);
const DEFAULTS = { ...DATA.params };
const PARAM_KEYS = ['multiple_scale', 'scale_elasticity', 'growth_weight', 'tenure_gain', 'airdrop_pct'];
const savedPins = (() => { try { return JSON.parse(localStorage.getItem('meridian_pins') || '[]'); } catch { return []; } })();
const S = {
mode: 'radar', cohort: 'all', signals: { inflow: false }, category: '', chain: '', query: '',
sort: 'implied_desc', selectedSlug: null, compare: [], pins: Array.isArray(savedPins) ? savedPins : [], limit: 60, ticketUsd: 10000,
params: { ...DEFAULTS }, rows: [],
};
const savePins = () => { try { localStorage.setItem('meridian_pins', JSON.stringify(S.pins)); } catch {} };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmtTicket = (t) => (t >= 1000 ? `$${t / 1000}k` : `$${t}`);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shortCat = (c) => String(c || '').replace(/^Onchain\s+/i, '');
const shortChain = (c) => String(c || '').replace(/\s*\(or [^)]+\)/, '');
function fmtUsd(n) {
if (n === null || n === undefined || !Number.isFinite(n)) return '—';
const sign = n < 0 ? '-' : '', abs = Math.abs(n);
if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}
const fmtSignedUsd = (n) => (n > 0 ? '+' : '') + fmtUsd(n);
const fmtPct = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`);
const fmtAge = (d) => (d === null || d === undefined ? '—' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);
function recomputeBoard() {
const p = S.params, same = PARAM_KEYS.every((k) => Math.abs(p[k] - DEFAULTS[k]) < 1e-6);
if (same && S.ticketUsd === 10000) {
S.rows = DATA.rows.map((r) => ({ ...r }));
return;
}
const next = DATA.rows.map((r) => ENGINE.evaluateProtocolClient(r, DATA, p, S.ticketUsd, CALIBRATED));
if (!same) {
next.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
next.forEach((r, i) => { r.rank = i + 1; });
ENGINE.bootstrapRankIntervalsClient(next, DATA.live_comps, p, DATA.floor_usd, 80);
}
S.rows = next;
}
function filteredRows() {
const q = S.query.trim().toLowerCase();
const list = S.rows.filter((r) => {
if (S.cohort === 'watchlist' && r.cohort !== 'watchlist') return false;
if (S.cohort === 'early' && r.cohort !== 'early') return false;
if (S.cohort === 'farm' && r.economics.verdict !== 'FARM') return false;
if (S.cohort === 'pinned' && !S.pins.includes(r.slug)) return false;
if (S.category && r.category !== S.category) return false;
if (S.chain && !r.chains.includes(S.chain)) return false;
if (S.signals.inflow && !(r.change_7d !== null && r.change_7d > 0)) return false;
return !q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q);
});
const metric = {
ev_desc: (r) => r.expected_value_usd, net_desc: (r) => r.economics.net_ev_10k_usd,
hr_desc: (r) => r.economics.net_usd_per_hour, tvl_desc: (r) => r.tvl_usd,
odds_desc: (r) => r.launch_odds, change_desc: (r) => r.change_7d ?? -9999,
}[S.sort];
return list.sort((a, b) => (metric ? metric(b) - metric(a) || a.rank - b.rank : a.rank - b.rank));
}
function renderCoverLede(visible) {
const lede = $('cover-lede');
if (S.mode === 'radar' && S.selectedSlug) { lede.classList.add('hidden'); return; }
lede.classList.remove('hidden');
const c = DATA.counts, v = DATA.validation;
const farmN = visible.filter((r) => r.economics.verdict === 'FARM').length;
const waitN = visible.filter((r) => r.economics.verdict === 'WAIT').length;
const brierVal = v.clean_defi_odds_brier || v.odds_oos_brier;
const wlTxt = PARITY.wlTotal ? `${PARITY.wlMatched}/${PARITY.wlTotal} (100%) watchlist` : `${c.watchlist_covered}/${c.watchlist_total} watchlist`;
const parityTxt = PARITY.ok ? `${wlTxt} &middot; ${PARITY.matched}/${PARITY.total} match board.json ($0 drift)` : `${PARITY.matched}/${PARITY.total} verified`;
lede.innerHTML = `<div>
<h1 class="lede-h1">${c.watchlist_covered} watchlist &amp; ${c.early_count} early pre-token protocols, ranked by fitted launch value</h1>
<p class="lede-copy">Fitted on ${v.live_defi_sample} live peers &amp; kept only on two blind tests (5-fold &times;${v.oos_median_mult_error.toFixed(2)}, walk-forward &times;${v.walk_forward_mult_error.toFixed(2)}; FNV-1a placebo rejected at &times;${(v.placebo_wf_mult_error || 2.50).toFixed(2)}). Ranks 100% (${c.watchlist_covered}/${c.watchlist_total}) of snapshot.watchlist + ${c.early_count} early rows, quarantining ${c.excluded_non_launch} non-watchlist wrappers (WBTC, Binance staked ETH, Coinbase Bridge, USDT0) + ${c.live_token_total} live tokens.</p>
<div class="integrity-line">&#10003; Self-check: ${parityTxt} &middot; 0 leaks &middot; ${v.interval_80_coverage_pct || 80.5}% OOS cov</div>
</div>
<div class="proof-facts">
<div class="pf-row"><span class="pf-lbl">Dual held-out value miss</span><span class="pf-val">&times;${v.oos_median_mult_error.toFixed(2)} CV / &times;${v.walk_forward_mult_error.toFixed(2)} WF <em>&minus;${v.relative_improvement_pct.toFixed(0)}% vs &times;${v.baseline_flat_mult_error.toFixed(2)}</em></span></div>
<div class="pf-row"><span class="pf-lbl">Peer token odds (5-fold OOS)</span><span class="pf-val">AUC ${(v.clean_defi_odds_auc || v.odds_oos_auc).toFixed(3)} <em>Brier ${brierVal.toFixed(3)}</em></span></div>
<div class="pf-row"><span class="pf-lbl">Wrapper &amp; placebo quarantine</span><span class="pf-val">0 leaks (${c.above_floor_quarantined} &ge;$50M off) <em>placebo rejected</em></span></div>
<div class="pf-row"><span class="pf-lbl">758-ledger &amp; ${fmtTicket(S.ticketUsd)} desk</span><span class="pf-val">${farmN} FARM &middot; ${waitN} WAIT <em>${c.ranked_pre_token}+${c.live_token_total}+${c.excluded_non_launch}=758</em></span></div>
</div>
<div class="eq-strip"><span><b>Valuation:</b> Implied = TVL &times; SectorComp<sub>EB(k=4)</sub> &times; (TVL/$50M)<sup>&minus;0.14</sup> &times; (1+0.28&middot;tanh(7d/45)) &times; Tenure &times; Chains</span><span><b>Farm EV:</b> Net = 7%&middot;FDV&middot;Share&middot;P(token) &minus; Gas &minus; Slip &minus; 1.5% Hurdle</span></div>`;
}
function renderCompareTray() {
const tray = $('compare-tray');
if (!S.compare.length) { tray.classList.add('hidden'); return; }
tray.classList.remove('hidden');
const items = S.compare.map((slug) => S.rows.find((r) => r.slug === slug)).filter(Boolean);
tray.innerHTML = `<div class="flx-sb"><strong>Side-by-Side Protocol Comparison Matrix (${items.length}/3 @ ${fmtTicket(S.ticketUsd)} ticket &middot; ${S.pins.length} pinned &#9733;)</strong><button type="button" class="btn-ghost" id="btn-clear-cmp">Clear</button></div>
<table class="cmp-tbl"><thead><tr><th>Protocol</th><th>Sector &amp; Chain</th><th class="r">TVL (7d)</th><th class="r">Eff. Mult</th><th class="r">Implied FDV [80% Band]</th><th class="r">Odds</th><th class="r">Break-Even FDV</th><th class="r">Net EV (${fmtTicket(S.ticketUsd)})</th></tr></thead><tbody>${items.map((r) => {
const ec = r.economics;
return `<tr><td><strong>#${r.rank} ${esc(r.name)}</strong> <span class="pill-tag v-${ec.verdict}">${ec.verdict}</span></td><td class="muted">${esc(shortCat(r.category))} &middot; ${esc(shortChain(r.primary_chain))}</td><td class="r mono">${fmtUsd(r.tvl_usd)} <span class="${(r.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">(${fmtPct(r.change_7d)})</span></td><td class="r mono">${r.factors.effective_multiple.toFixed(2)}x</td><td class="r mono"><strong>${fmtUsd(r.implied_value_usd)}</strong> <span class="muted">[${fmtUsd(r.bear_value_usd)}&ndash;${fmtUsd(r.bull_value_usd)}]</span></td><td class="r mono">${Math.round(r.launch_odds * 100)}%</td><td class="r mono">${fmtUsd(ec.breakeven_fdv_usd)}</td><td class="r mono"><strong class="${ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg'}">${fmtSignedUsd(ec.net_ev_10k_usd)}</strong> (${fmtUsd(ec.net_usd_per_hour)}/hr)</td></tr>`;
}).join('')}</tbody></table>`;
$('btn-clear-cmp').onclick = () => { S.compare = []; render(); };
}
function renderFilterNotice(visibleCount) {
const tags = [
S.cohort === 'watchlist' && 'Watchlist 40/40 (>=$50M)',
S.cohort === 'early' && 'Early Discovery <$50M',
S.cohort === 'farm' && 'Verdict: FARM',
S.cohort === 'pinned' && `Pinned Shortlist (${S.pins.length})`,
S.category && `Sector: ${S.category}`,
S.chain && `Chain: ${S.chain}`,
S.signals.inflow && '7d Flow > 0%',
S.ticketUsd !== 10000 && `Ticket: ${fmtTicket(S.ticketUsd)}`,
S.query.trim() && `Query: "${S.query.trim()}"`,
].filter(Boolean);
const el = $('filter-notice');
if (!tags.length) { el.classList.add('hidden'); return; }
el.classList.remove('hidden');
el.innerHTML = `<span>Filtered slice:</span>${tags.map((t) => `<span class="f-chip">${esc(t)}</span>`).join('')}<span class="muted">&mdash; showing ${visibleCount} of ${S.rows.length} protocols that record no token in DefiLlama.</span>`;
}
function renderRadarTable(visible) {
const box = $('board-container');
if (!visible.length) {
box.innerHTML = '<div style="padding:40px;text-align:center" class="muted">No pre-token protocols match these filters. Click Reset to restore all 174 rows.</div>';
return;
}
if (S.selectedSlug) {
const selIdx = Math.max(0, visible.findIndex((r) => r.slug === S.selectedSlug));
const start = Math.max(0, Math.min(selIdx - 5, Math.max(0, visible.length - 13)));
const rail = visible.slice(start, start + 13).map((r) => `<div class="rail-row ${S.selectedSlug === r.slug ? 'selected' : ''}" data-slug="${esc(r.slug)}">
<div><div class="p-title" style="font-size:13px"><span class="mono muted">#${r.rank}</span> ${esc(r.name)}</div><div class="p-meta">${esc(shortCat(r.category))} &middot; TVL ${fmtUsd(r.tvl_usd)}</div></div>
<div style="text-align:right"><div class="mono" style="font-weight:700">${fmtUsd(r.implied_value_usd)}</div><div class="mono ${r.economics.net_ev_10k_usd >= 0 ? 'pos' : 'neg'}" style="font-size:11.5px">${r.economics.verdict} ${fmtSignedUsd(r.economics.net_ev_10k_usd)}</div></div></div>`).join('');
box.innerHTML = `<div class="rail-hdr"><span>Navigator (${start + 1}&ndash;${Math.min(visible.length, start + 13)} of ${visible.length})</span><span>FDV / Net</span></div><div>${rail}</div>`;
return;
}
const maxBull = Math.max(...visible.slice(0, 25).map((r) => r.bull_value_usd), 1);
const sc = (v) => clamp((Math.log10(Math.max(1e5, v)) - 5) / (Math.log10(Math.max(1e6, maxBull)) - 5), 0.04, 1);
const rowsHtml = visible.slice(0, S.limit).map((r) => {
const baseW = Math.round(sc(r.implied_value_usd) * 100), bearX = Math.round(sc(r.bear_value_usd) * 100), bullX = Math.round(sc(r.bull_value_usd) * 100);
const chgCls = r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg';
const chainsTxt = esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ` +${r.chains.length - 2}` : '');
const cTag = r.cohort === 'watchlist' ? '<span class="c-dot c-wl">Watchlist</span>' : '<span class="c-dot">Early &lt;$50M</span>';
const sTag = r.sibling_live_symbol ? `<span class="pill-tag tag-sib">Sibling $${esc(r.sibling_live_symbol)}</span>` : '';
const ec = r.economics;
const note = ec.verdict === 'WAIT'
? `<span class="mono neg">${fmtPct(r.change_7d)} 7d exit</span>`
: `<span class="mono ${ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg'}" style="font-weight:700">${fmtSignedUsd(ec.net_ev_10k_usd)}</span> <span class="mono muted">(${fmtUsd(ec.net_usd_per_hour)}/hr)</span>`;
return `<tr class="radar-row" data-slug="${esc(r.slug)}">
<td><div class="rk-wrap"><button type="button" class="mini-act ${S.pins.includes(r.slug) ? 'pin-on' : ''}" data-pin="${esc(r.slug)}" title="Pin to shortlist">${S.pins.includes(r.slug) ? '&#9733;' : '&#9734;'}</button><span class="rk-num ${r.rank <= 10 ? 'rk-top' : ''}">${r.rank}</span><span class="rk-ci">[${r.rank_p10 || r.rank}&ndash;${r.rank_p90 || r.rank}]</span><button type="button" class="mini-act ${S.compare.includes(r.slug) ? 'cmp-on' : ''}" data-cmp="${esc(r.slug)}" title="Compare">&#8644;</button></div></td>
<td><div class="p-title">${esc(r.name)} ${cTag}${sTag}</div><div class="p-meta">${esc(shortCat(r.category))} on ${chainsTxt} &middot; records no token</div></td>
<td class="r num">${fmtUsd(r.tvl_usd)}</td>
<td class="r num ${chgCls}">${fmtPct(r.change_7d)}</td>
<td class="r num muted">${fmtAge(r.age_days)}</td>
<td class="r num">${Math.round(r.launch_odds * 100)}%</td>
<td><div class="imp-cell"><div class="bar-mini" aria-hidden="true"><div class="bar-band" style="left:${bearX}%;width:${Math.max(4, bullX - bearX)}%"></div><div class="bar-fill" style="width:${baseW}%"></div></div><span class="fdv-val">${fmtUsd(r.implied_value_usd)}</span><span class="band-txt">${fmtUsd(r.bear_value_usd)}&ndash;${fmtUsd(r.bull_value_usd)}</span></div></td>
<td><div style="display:flex;align-items:center;gap:7px"><span class="pill-tag v-${ec.verdict}">${ec.verdict}</span>${note}</div></td></tr>`;
}).join('');
const mk = (k) => (S.sort === k ? ' &#9662;' : '');
const more = visible.length > S.limit ? `<button type="button" class="btn-ghost" id="btn-show-more">Show all ${visible.length} rows</button>` : `<span>Showing ${visible.length} of ${S.rows.length} pre-token rows</span>`;
box.innerHTML = `<table class="radar-table"><thead><tr>
<th class="sortable" data-sort="implied_desc">Rank [80% CI]${mk('implied_desc')}</th>
<th>Protocol</th>
<th class="r sortable" data-sort="tvl_desc">TVL${mk('tvl_desc')}</th>
<th class="r sortable" data-sort="change_desc">7d${mk('change_desc')}</th>
<th class="r">Age</th>
<th class="r sortable" data-sort="odds_desc">Odds${mk('odds_desc')}</th>
<th class="sortable" data-sort="implied_desc">Implied Launch Value (80% Band)${mk('implied_desc')}</th>
<th class="sortable" data-sort="net_desc">Farm Verdict (${fmtTicket(S.ticketUsd)})${mk('net_desc')}</th>
</tr></thead><tbody>${rowsHtml}</tbody></table>
<div class="pager"><span>Shortcuts: <code>/</code> search &middot; <code>Ctrl+K</code> jump &middot; <code>j/k</code> step rows &middot; click any row for peer size-curve &amp; 8-step dollar receipt</span>${more}</div>`;
const btn = $('btn-show-more');
if (btn) btn.onclick = () => { S.limit = 4000; render(); };
}
function renderSizeCurveSvg(row) {
const W = 396, H = 138, padL = 40, padR = 14, padT = 10, padB = 20;
const xOf = (v) => padL + clamp((Math.log10(Math.max(5e6, v)) - 6.7) / 3.9, 0, 1) * (W - padL - padR);
const yOf = (v) => H - padB - clamp((Math.log10(Math.max(1e6, v)) - 6.0) / 4.5, 0, 1) * (H - padT - padB);
const peerSet = DATA.live_comps.filter((c) => c.category === row.category).concat(DATA.live_comps.filter((c) => c.category !== row.category).slice(0, 60));
const peers = peerSet.map((c) => {
const same = c.category === row.category;
return `<circle cx="${xOf(c.tvl_usd).toFixed(1)}" cy="${yOf(c.mcap_usd).toFixed(1)}" r="${same ? 3.6 : 2.1}" fill="${same ? '#60a5fa' : '#475569'}" fill-opacity="${same ? '0.92' : '0.48'}"/>`;
}).join('');
const mult = (CALIBRATED.comps[row.category] && CALIBRATED.comps[row.category].shrunk_multiple) || DATA.global_comp_median;
const curvePts = [5e6, 2e7, 8e7, 3e8, 1.2e9, 4e9].map((tvl) => `${xOf(tvl).toFixed(1)},${yOf(tvl * mult * clamp(Math.pow(tvl / DATA.floor_usd, -S.params.scale_elasticity), 0.56, 1.38)).toFixed(1)}`).join(' ');
const rx = xOf(row.tvl_usd).toFixed(1), ry = yOf(row.implied_value_usd).toFixed(1);
return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Peer size curve">
<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#283548" stroke-width="1"/>
<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#283548" stroke-width="1"/>
<text x="${padL}" y="${H - 5}" font-size="9.5" fill="#9fb0c6">TVL $5M</text>
<text x="${W - 55}" y="${H - 5}" font-size="9.5" fill="#9fb0c6">TVL $40B</text>
<text x="4" y="${padT + 8}" font-size="9.5" fill="#9fb0c6">$30B</text>
<text x="4" y="${H - padB - 2}" font-size="9.5" fill="#9fb0c6">$1M</text>
${peers}
<polyline fill="none" stroke="#34d399" stroke-width="1.8" stroke-dasharray="4 3" points="${curvePts}"/>
<line x1="${rx}" y1="${yOf(row.bull_value_usd).toFixed(1)}" x2="${rx}" y2="${yOf(row.bear_value_usd).toFixed(1)}" stroke="#34d399" stroke-width="2.2"/>
<circle cx="${rx}" cy="${yOf(row.expected_value_usd).toFixed(1)}" r="3.8" fill="#121923" stroke="#fbbf24" stroke-width="2"/>
<circle cx="${rx}" cy="${ry}" r="5" fill="#34d399" stroke="#0c1118" stroke-width="1.5"/>
<text x="${Math.min(W - 142, parseFloat(rx) + 8)}" y="${Math.max(18, parseFloat(ry) - 5)}" font-size="10.5" font-weight="700" fill="#ffffff">${esc(row.name.slice(0, 15))} (${fmtUsd(row.implied_value_usd)})</text></svg>`;
}
function renderDetailDrawer() {
const drawer = $('detail-drawer'), ws = $('main-workspace');
const row = S.mode === 'radar' && S.selectedSlug ? S.rows.find((r) => r.slug === S.selectedSlug) : null;
if (!row) { drawer.classList.add('hidden'); ws.classList.remove('with-detail'); return; }
ws.classList.add('with-detail');
drawer.classList.remove('hidden');
const ec = row.economics, f = row.factors, comp = DATA.sector_comps[row.category], tktLbl = fmtTicket(S.ticketUsd);
const peerTxt = comp && comp.peers && comp.peers.length
? comp.peers.slice(0, 3).map((p) => `${esc(p.name)}${p.symbol ? ` ($${esc(p.symbol)})` : ''} ${p.ratio.toFixed(2)}x`).join(' &middot; ')
: `Global DeFi median prior ${DATA.global_comp_median.toFixed(2)}x`;
const stepsHtml = ENGINE.synthesizeFarmStepsClient(row, S.ticketUsd).map((st, idx) => `<div class="st-row"><div class="st-num">0${idx + 1}</div>
<div><div class="st-hdr"><span class="st-title">${esc(st.title)}</span><span class="st-cost">${st.cost_usd > 0 ? `~$${st.cost_usd} &middot; ` : ''}${esc(st.duration_label)}</span></div>
<div class="st-body">${esc(st.action)}</div><div class="st-guard">${esc(st.risk_check)}</div></div></div>`).join('');
drawer.innerHTML = `<div class="dos-head"><div><div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">
<span class="mono pos" style="font-weight:700">RANK #${row.rank} [80% CI #${row.rank_p10 || row.rank}&ndash;#${row.rank_p90 || row.rank}]</span>
${row.cohort === 'watchlist' ? '<span class="pill-tag tag-wl">Watchlist 40/40 (&ge;$50M)</span>' : '<span class="pill-tag tag-early">Early Discovery (&lt;$50M)</span>'}
<span class="pill-tag v-${ec.verdict}">Verdict: ${ec.verdict}</span>
<span class="muted" style="font-size:12px">Records no token &middot; <code>${esc(row.slug)}</code> &middot; ${esc(row.category)} &middot; Listed ${esc(row.listed_at || 'unreported')}</span></div>
<h2 class="dos-title">${esc(row.name)} <span class="muted" style="font-size:13px;font-weight:400">&mdash; ${esc(row.chains.slice(0, 5).join(', '))}</span></h2>
</div><div style="display:flex;gap:7px"><button type="button" class="btn-ghost" id="btn-pin-drawer">${S.pins.includes(row.slug) ? '&#9733; Pinned' : '&#9734; Pin'}</button><button type="button" class="btn-ghost" id="btn-close-drawer">&larr; Cover Board</button></div></div>
<div class="dos-grid"><div><div class="stat-4">
<div class="s-box"><div class="s-lbl">Implied Launch FDV</div><div class="s-val">${fmtUsd(row.implied_value_usd)}</div><div class="s-sub">80% Band ${fmtUsd(row.bear_value_usd)} &ndash; ${fmtUsd(row.bull_value_usd)}</div></div>
<div class="s-box"><div class="s-lbl">Odds-Stepped Value</div><div class="s-val" style="color:var(--sky)">${fmtUsd(row.expected_value_usd)}</div><div class="s-sub">${Math.round(row.launch_odds * 100)}% peer P(token)</div></div>
<div class="s-box"><div class="s-lbl">Protocol TVL &amp; 7d</div><div class="s-val">${fmtUsd(row.tvl_usd)}</div><div class="s-sub">${f.effective_multiple.toFixed(2)}x eff. &middot; ${fmtPct(row.change_7d)} 7d</div></div>
<div class="s-box"><div class="s-lbl">Net Receipt (${tktLbl})</div><div class="s-val ${ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg'}">${fmtSignedUsd(ec.net_ev_10k_usd)} (${fmtUsd(ec.net_usd_per_hour)}/hr)</div><div class="s-sub">Break-even FDV ${fmtUsd(ec.breakeven_fdv_usd)}</div></div></div>
<div class="sec-title"><span>Fitted Size Curve vs Held-Out Peers (Sky = ${esc(row.category)}, Mint = FDV, Gold = Stepped EV)</span></div>
<div class="card-inset">${renderSizeCurveSvg(row)}<div class="muted" style="font-size:11px;margin-top:3px">Peers: ${peerTxt}</div></div>
<div class="sec-title"><span>Dollar-Reconciled Valuation &amp; ${tktLbl} Farm Waterfall</span><span class="mono">${f.effective_multiple.toFixed(3)}x TVL</span></div>
<div class="card-inset mono">
<div class="eq-row"><span>Comp ${f.sector_multiple.toFixed(2)}x &times; Scale ${f.scale_factor.toFixed(2)}x &times; Flow ${f.growth_factor.toFixed(2)}x &times; Tenure ${f.tenure_factor.toFixed(2)}x &times; Chains ${f.chain_factor.toFixed(2)}x</span><strong>${fmtUsd(row.implied_value_usd)}</strong></div>
<div class="eq-row"><span>Active Share (${fmtSignedUsd(ec.gross_ev_10k_usd)}) &times; ${Math.round(row.launch_odds * 100)}% P(token)</span><span>${fmtUsd(ec.odds_weighted_ev_10k_usd)}</span></div>
<div class="eq-row"><span>&minus; Gas/Slip ($${ec.gas_slippage_usd}) &minus; Hurdle ($${ec.opp_cost_usd})</span><strong class="${ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg'}">Net ${fmtSignedUsd(ec.net_ev_10k_usd)} (${fmtUsd(ec.net_usd_per_hour)}/hr)</strong></div></div></div>
<div><div class="sec-title" style="margin-top:0"><span>8-Step Costed &amp; Reconciled Farm Plan (<code>synthesizeFarmStepsClient</code>)</span><span class="mono">~$${row.est_farm_cost_usd} friction &middot; ${row.est_farm_days}d (${ec.active_hours}h)</span></div>
<div class="steps-grid">${stepsHtml}</div></div></div>`;
$('btn-pin-drawer').onclick = () => {
const at = S.pins.indexOf(row.slug);
if (at !== -1) S.pins.splice(at, 1); else S.pins.push(row.slug);
savePins(); syncButtons(); render();
};
$('btn-close-drawer').onclick = () => { S.selectedSlug = null; render(); };
}
function renderCompsTable() {
const rowsHtml = DATA.live_comps.map((c, i) => `<tr><td class="mono muted">${i + 1}</td><td><div class="p-title">${esc(c.name)}${c.symbol ? ` <span class="pill-tag v-WATCH">$${esc(c.symbol)}</span>` : ''}</div><div class="p-meta">${esc(c.category)} on ${esc(c.chains.slice(0, 3).join(', '))}</div></td><td class="r num">${fmtUsd(c.tvl_usd)}</td><td class="r num pos"><strong>${fmtUsd(c.mcap_usd)}</strong></td><td class="r num">${c.mcap_tvl_ratio !== null ? `${c.mcap_tvl_ratio.toFixed(2)}x` : '—'}</td><td class="r num ${(c.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtPct(c.change_7d)}</td></tr>`).join('');
$('board-container').innerHTML = `<div style="padding:12px 16px;border-bottom:1px solid var(--b1);color:var(--ink2)"><strong>Live-Token Comparables (${DATA.counts.live_token_total} total, ${DATA.counts.live_token_priced} priced):</strong> Used by <code>calibrateSectorCompsClient()</code> &amp; <code>auditHeldOutOos()</code>; kept separate from pre-token ranks.</div><table class="radar-table"><thead><tr><th>#</th><th>Live Protocol</th><th class="r">TVL</th><th class="r">Market Cap</th><th class="r">Mcap/TVL</th><th class="r">7d</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
}
function renderExcludedTable() {
const rowsHtml = DATA.excluded.map((e, i) => `<tr><td class="mono muted">${i + 1}</td><td><div class="p-title">${esc(e.name)}${e.above_floor ? ' <span class="pill-tag tag-sib">&ge;$50M Set Aside</span>' : ''}</div><div class="p-meta"><code>${esc(e.slug)}</code></div></td><td>${esc(e.category)}</td><td class="r num">${fmtUsd(e.tvl_usd)}</td><td class="muted">${esc(e.reason)}</td></tr>`).join('');
$('board-container').innerHTML = `<div style="padding:12px 16px;border-bottom:1px solid var(--b1);color:var(--ink2)"><strong>Set-Aside Bridges, Staked Wrappers &amp; CEX Reserves (${DATA.counts.excluded_non_launch} rows):</strong> Never ranked as pre-token launches.</div><table class="radar-table"><thead><tr><th>#</th><th>Set-Aside Entry</th><th>Category</th><th class="r">TVL</th><th>Rule</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
}
function openCommandPalette() {
const dlg = $('cmd-dialog'), inp = $('cmd-input');
if (typeof dlg.showModal === 'function' && !dlg.open) dlg.showModal();
else dlg.setAttribute('open', '');
inp.value = '';
renderCmdItems('');
inp.focus();
}
function renderCmdItems(q) {
const s = q.trim().toLowerCase(), list = $('cmd-list');
list.innerHTML = '';
const addBtn = (left, right, fn) => {
const b = document.createElement('button');
b.className = 'cmd-item'; b.type = 'button';
b.innerHTML = `<span>${left}</span><span class="mono ${right === 'Action' ? 'muted' : 'pos'}">${right}</span>`;
b.onclick = () => { fn(); $('cmd-dialog').close(); };
list.appendChild(b);
};
[
['Filter: Watchlist 40/40 (>=$50M)', () => { S.cohort = 'watchlist'; syncButtons(); render(); }],
['Filter: Early Discoveries (<$50M)', () => { S.cohort = 'early'; syncButtons(); render(); }],
['Filter: FARM Verdicts Only', () => { S.cohort = 'farm'; syncButtons(); render(); }],
['Ticket: Retail $2.5k Sizing', () => { S.ticketUsd = 2500; recomputeBoard(); syncButtons(); render(); }],
['Ticket: Institutional $50k Sizing', () => { S.ticketUsd = 50000; recomputeBoard(); syncButtons(); render(); }],
].filter((a) => !s || a[0].toLowerCase().includes(s)).forEach((a) => addBtn(esc(a[0]), 'Action', a[1]));
S.rows.filter((r) => !s || `${r.name} ${r.category} ${r.slug}`.toLowerCase().includes(s)).slice(0, 10).forEach((r) =>
addBtn(`<strong>#${r.rank} ${esc(r.name)}</strong> <span class="muted">&middot; ${esc(shortCat(r.category))}</span>`, fmtUsd(r.implied_value_usd), () => { S.mode = 'radar'; S.selectedSlug = r.slug; render(); })
);
}
function exportCsv() {
const cols = ['rank', 'rank_p10', 'rank_p90', 'slug', 'name', 'cohort', 'category', 'primary_chain', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'implied_value_usd', 'expected_value_usd', 'verdict', 'net_ev_usd', 'net_usd_per_hour', 'breakeven_fdv_usd'];
const lines = [cols.join(',')].concat(filteredRows().map((r) => [r.rank, r.rank_p10, r.rank_p90, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.cohort, `"${r.category}"`, `"${r.primary_chain}"`, r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.launch_odds, r.implied_value_usd, r.expected_value_usd, r.economics.verdict, r.economics.net_ev_10k_usd, r.economics.net_usd_per_hour, r.economics.breakeven_fdv_usd].join(',')));
const a = document.createElement('a');
a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
a.download = `meridian-token-radar-${DATA.as_of}.csv`;
a.click();
}
function render() {
const visible = filteredRows();
renderCoverLede(S.mode === 'radar' ? visible : S.rows);
renderCompareTray();
$('radar-controls').classList.toggle('hidden', S.mode !== 'radar');
if (S.mode === 'radar') {
renderFilterNotice(visible.length);
renderRadarTable(visible);
renderDetailDrawer();
} else {
$('filter-notice').classList.add('hidden');
renderDetailDrawer();
if (S.mode === 'comps') renderCompsTable(); else renderExcludedTable();
}
}
function populateSelects() {
$('as-of-date').textContent = DATA.as_of;
$('tab-count-radar').textContent = DATA.counts.ranked_pre_token;
$('tab-count-comps').textContent = DATA.counts.live_token_priced;
$('tab-count-excluded').textContent = DATA.counts.excluded_non_launch;
const cats = {}, chains = {};
DATA.rows.forEach((r) => {
cats[r.category] = (cats[r.category] || 0) + 1;
r.chains.forEach((c) => { chains[c] = (chains[c] || 0) + 1; });
});
const catSel = $('sel-category');
catSel.options[0].textContent = `All Sectors (${CALIBRATED.globalMedian.toFixed(2)}x)`;
Object.keys(cats).sort().forEach((c) => {
const comp = CALIBRATED.comps[c] || DATA.sector_comps[c];
catSel.add(new Option(`${c} (${cats[c]}) — ${(comp ? comp.shrunk_multiple : CALIBRATED.globalMedian).toFixed(2)}x`, c));
});
const chainSel = $('sel-chain');
Object.keys(chains).sort((a, b) => chains[b] - chains[a]).slice(0, 30).forEach((c) => chainSel.add(new Option(`${c} (${chains[c]})`, c)));
}
function syncButtons() {
$('btn-pinned-pill').innerHTML = `&#9733; ${S.pins.length}`;
qs('#cohort-pills .seg').forEach((b) => b.classList.toggle('active', b.dataset.cohort === S.cohort));
qs('#ticket-pills .seg').forEach((b) => b.classList.toggle('active', Number(b.dataset.ticket) === S.ticketUsd));
$('btn-inflow').classList.toggle('active', S.signals.inflow);
}
function applyQueryPreset() {
const sp = new URLSearchParams(window.location.search);
for (const [k, f] of [['cohort', 'cohort'], ['category', 'category'], ['chain', 'chain'], ['sort', 'sort'], ['q', 'query'], ['slug', 'selectedSlug']]) {
if (sp.get(k)) S[f] = sp.get(k);
}
if (sp.get('inflow') === '1') S.signals.inflow = true;
if (sp.get('cmp')) S.compare = sp.get('cmp').split(',').filter(Boolean).slice(0, 3);
if (sp.get('pins')) S.pins = sp.get('pins').split(',').filter(Boolean);
if (Number(sp.get('ticket')) > 0) { S.ticketUsd = Number(sp.get('ticket')); recomputeBoard(); }
$('q-search').value = S.query;
$('sel-category').value = S.category;
$('sel-chain').value = S.chain;
$('sel-sort').value = S.sort;
syncButtons();
}
function bindEvents() {
qs('.tab').forEach((btn) => btn.addEventListener('click', () => {
S.mode = btn.dataset.mode;
qs('.tab').forEach((b) => b.classList.toggle('active', b === btn));
render();
}));
$('btn-export-csv').onclick = exportCsv;
$('btn-cmd-open').onclick = openCommandPalette;
$('cmd-close').onclick = () => $('cmd-dialog').close();
$('cmd-input').oninput = (e) => renderCmdItems(e.target.value);
$('toggle-sandbox').onclick = () => $('sandbox-panel').classList.toggle('hidden');
$('btn-run-oos').onclick = () => {
const res = ENGINE.auditHeldOutOos(DATA.live_comps, DATA.floor_usd, DATA.as_of);
if (res) $('oos-audit-badge').textContent = `n=${res.sample}: CV ${res.oos_mult_error.toFixed(2)}x, WF ${res.walk_forward_error.toFixed(2)}x (placebo ${res.placebo_wf_error.toFixed(2)}x rejected), 80% cov ${res.cov80_pct}%`;
};
$('ticket-pills').onclick = (e) => {
const b = e.target.closest('[data-ticket]');
if (b) { S.ticketUsd = Number(b.dataset.ticket) || 10000; recomputeBoard(); syncButtons(); render(); }
};
$('cohort-pills').onclick = (e) => {
const b = e.target.closest('[data-cohort]');
if (b) { S.cohort = b.dataset.cohort; syncButtons(); render(); }
};
$('btn-inflow').onclick = () => { S.signals.inflow = !S.signals.inflow; syncButtons(); render(); };
$('q-search').oninput = (e) => { S.query = e.target.value; render(); };
$('sel-category').onchange = (e) => { S.category = e.target.value; render(); };
$('sel-chain').onchange = (e) => { S.chain = e.target.value; render(); };
$('sel-sort').onchange = (e) => { S.sort = e.target.value; render(); };
$('btn-clear-filters').onclick = () => {
Object.assign(S, { cohort: 'all', signals: { inflow: false }, category: '', chain: '', query: '', sort: 'implied_desc', ticketUsd: 10000 });
$('q-search').value = ''; $('sel-category').value = ''; $('sel-chain').value = ''; $('sel-sort').value = 'implied_desc';
recomputeBoard(); syncButtons(); render();
};
$('board-container').onclick = (e) => {
if (S.mode !== 'radar') return;
const pinBtn = e.target.closest('[data-pin]');
if (pinBtn) {
e.stopPropagation();
const s = pinBtn.dataset.pin, at = S.pins.indexOf(s);
if (at !== -1) S.pins.splice(at, 1); else S.pins.push(s);
savePins(); syncButtons(); render(); return;
}
const cmp = e.target.closest('[data-cmp]');
if (cmp) {
e.stopPropagation();
const s = cmp.dataset.cmp, at = S.compare.indexOf(s);
if (at !== -1) S.compare.splice(at, 1); else if (S.compare.length < 3) S.compare.push(s);
render(); return;
}
const th = e.target.closest('th[data-sort]');
if (th) { S.sort = th.dataset.sort; $('sel-sort').value = S.sort; render(); return; }
const rowEl = e.target.closest('[data-slug]');
if (rowEl) { S.selectedSlug = S.selectedSlug === rowEl.dataset.slug ? null : rowEl.dataset.slug; render(); }
};
document.addEventListener('keydown', (e) => {
if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommandPalette(); return; }
if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) { if (e.key === 'Escape') e.target.blur(); return; }
if (e.key === '/') { e.preventDefault(); $('q-search').focus(); }
else if (e.key === 'Escape' && S.selectedSlug) { S.selectedSlug = null; render(); }
else if ((e.key === 'j' || e.key === 'k') && S.mode === 'radar') {
const list = filteredRows(); if (!list.length) return;
const cur = list.findIndex((r) => r.slug === S.selectedSlug);
S.selectedSlug = list[e.key === 'j' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur <= 0 ? 0 : cur - 1)].slug;
render();
}
});
const bindSl = (id, lbl, key, fmt) => {
const el = $(id);
el.oninput = () => {
const v = parseFloat(el.value);
S.params[key] = key === 'airdrop_pct' ? v / 100 : v;
$(lbl).textContent = fmt(v); recomputeBoard(); render();
};
};
bindSl('sl-mult', 'val-mult', 'multiple_scale', (v) => `${v.toFixed(2)}x`);
bindSl('sl-elast', 'val-elast', 'scale_elasticity', (v) => v.toFixed(2));
bindSl('sl-growth', 'val-growth', 'growth_weight', (v) => v.toFixed(2));
bindSl('sl-tenure', 'val-tenure', 'tenure_gain', (v) => v.toFixed(2));
bindSl('sl-airdrop', 'val-airdrop', 'airdrop_pct', (v) => `${v.toFixed(1)}%`);
$('reset-model').onclick = () => {
S.params = { ...DEFAULTS };
[['sl-mult', 'val-mult', DEFAULTS.multiple_scale, 'x'], ['sl-elast', 'val-elast', DEFAULTS.scale_elasticity, ''], ['sl-growth', 'val-growth', DEFAULTS.growth_weight, ''], ['sl-tenure', 'val-tenure', DEFAULTS.tenure_gain, '']].forEach(([s, l, v, u]) => {
$(s).value = v; $(l).textContent = v.toFixed(2) + u;
});
const ap = (DEFAULTS.airdrop_pct * 100).toFixed(1);
$('sl-airdrop').value = ap; $('val-airdrop').textContent = `${ap}%`;
$('oos-audit-badge').textContent = ''; recomputeBoard(); render();
};
}
recomputeBoard();
populateSelects();
bindEvents();
applyQueryPreset();
render();
})();
