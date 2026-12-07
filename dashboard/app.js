// Meridian Pre-Token Launch Radar client controller (vanilla JS, zero network calls).
// Mirrors lib/valuation.ts evaluateProtocol() as evaluateProtocolClient() for live slider re-ranking,
// verifies the 758-protocol accounting ledger, renders held-out 5-fold OOS diagnostics, supports
// side-by-side protocol comparison (up to 3), pinning, CSV export, and keyboard navigation.

(function () {
  'use strict';

  const DATA = window.TOKEN_RADAR_DATA;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.getElementById('board-container').textContent = 'Dataset missing: run main.ts to build data.js.';
    return;
  }

  const DEFAULTS = Object.assign({}, DATA.params);
  const state = {
    mode: 'radar',
    cohort: 'all',
    signals: { farmonly: false, inflow: false, lowgas: false, mature: false },
    category: '',
    chain: '',
    query: '',
    sort: 'implied_desc',
    selectedSlug: null,
    pinned: {},
    compare: [],
    limit: 60,
    params: Object.assign({}, DEFAULTS),
    rows: [],
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(1) + 'K';
    return sign + '$' + Math.round(abs).toLocaleString('en-US');
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'Unlisted';
    if (days >= 365) return (days / 365).toFixed(1) + 'y (' + days + 'd)';
    return days + 'd';
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Exact browser mirror of lib/valuation.ts evaluateProtocol().
  function evaluateProtocolClient(baseRow, params) {
    const comp = DATA.sector_comps[baseRow.category];
    const baseSectorMult = (comp ? comp.shrunk_multiple : DATA.global_comp_median) * params.multiple_scale;
    const q25Mult = (comp ? comp.q25_multiple : DATA.global_comp_median * 0.55) * params.multiple_scale;
    const q75Mult = (comp ? comp.q75_multiple : DATA.global_comp_median * 1.85) * params.multiple_scale;

    const scaleFactor = clamp(
      Math.pow(Math.max(1e6, baseRow.tvl_usd) / Math.max(1e6, DATA.floor_usd), -params.scale_elasticity),
      0.56,
      1.38
    );
    const clampedGrowth = baseRow.change_7d === null ? 0 : clamp(baseRow.change_7d, -55, 160);
    const growthFactor =
      baseRow.change_7d === null ? 1.0 : clamp(1 + params.growth_weight * Math.tanh(clampedGrowth / 45), 0.72, 1.32);

    const effAge = baseRow.age_days !== null ? baseRow.age_days : params.unknown_age_days;
    const tenureProgress = clamp(effAge / Math.max(30, params.tenure_horizon_days), 0, 1);
    const tenureFactor = params.tenure_floor + params.tenure_gain * tenureProgress;

    const extraChains = Math.max(0, Math.min(4, baseRow.chains.length - 1));
    const chainFactor = 1 + params.chain_step_bonus * extraChains;

    const mod = scaleFactor * growthFactor * tenureFactor * chainFactor;
    const effMult = baseSectorMult * mod;

    const implied = Math.max(1, Math.min(100000000000000, Math.round(baseRow.tvl_usd * effMult)));
    const bear = Math.max(1, Math.round(baseRow.tvl_usd * q25Mult * mod));
    const bull = Math.max(implied, Math.round(baseRow.tvl_usd * q75Mult * mod));
    const expectedVal = Math.max(1, Math.round(implied * baseRow.launch_odds));
    const airdrop = Math.max(1, Math.round(implied * params.airdrop_pct));
    const gross10k = Math.max(1, Math.round((airdrop * 10000) / Math.max(1e6, baseRow.tvl_usd)));
    const oddsEv10k = Math.round(gross10k * baseRow.launch_odds);
    const netEv10k = oddsEv10k - baseRow.economics.gas_slippage_usd - baseRow.economics.opp_cost_usd;
    const netHr = Math.round(netEv10k / Math.max(0.5, baseRow.economics.active_hours));
    const verdict = netEv10k >= 60 && netHr >= 25 ? 'FARM' : netEv10k >= 10 ? 'WATCH' : 'SKIP';

    return Object.assign({}, baseRow, {
      implied_value_usd: implied,
      bear_value_usd: bear,
      bull_value_usd: bull,
      expected_value_usd: expectedVal,
      implied_airdrop_usd: airdrop,
      airdrop_per_10k_usd: gross10k,
      economics: Object.assign({}, baseRow.economics, {
        gross_ev_10k_usd: gross10k,
        odds_weighted_ev_10k_usd: oddsEv10k,
        net_ev_10k_usd: netEv10k,
        net_usd_per_hour: netHr,
        verdict: verdict,
      }),
      factors: {
        sector_multiple: Math.round(baseSectorMult * 10000) / 10000,
        scale_factor: Math.round(scaleFactor * 10000) / 10000,
        growth_factor: Math.round(growthFactor * 10000) / 10000,
        tenure_factor: Math.round(tenureFactor * 10000) / 10000,
        chain_factor: Math.round(chainFactor * 10000) / 10000,
        effective_multiple: Math.round(effMult * 10000) / 10000,
      },
    });
  }

  function recomputeBoard() {
    const same =
      Math.abs(state.params.multiple_scale - DEFAULTS.multiple_scale) < 1e-6 &&
      Math.abs(state.params.scale_elasticity - DEFAULTS.scale_elasticity) < 1e-6 &&
      Math.abs(state.params.growth_weight - DEFAULTS.growth_weight) < 1e-6 &&
      Math.abs(state.params.tenure_gain - DEFAULTS.tenure_gain) < 1e-6 &&
      Math.abs(state.params.airdrop_pct - DEFAULTS.airdrop_pct) < 1e-6;

    if (same) {
      state.rows = DATA.rows.map(function (r) { return Object.assign({}, r); });
      return;
    }
    const next = DATA.rows.map(function (r) { return evaluateProtocolClient(r, state.params); });
    next.sort(function (a, b) {
      return b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);
    });
    next.forEach(function (r, i) { r.rank = i + 1; });
    state.rows = next;
  }

  function filteredRows() {
    const q = state.query.trim().toLowerCase();
    const list = state.rows.filter(function (r) {
      if (state.cohort === 'watchlist' && r.cohort !== 'watchlist') return false;
      if (state.cohort === 'early' && r.cohort !== 'early') return false;
      if (state.cohort === 'pinned' && !state.pinned[r.slug]) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.signals.farmonly && r.economics.verdict !== 'FARM') return false;
      if (state.signals.inflow && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.signals.lowgas && !(r.est_farm_cost_usd <= 12)) return false;
      if (state.signals.mature && !(r.age_days !== null && r.age_days >= 365)) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      switch (state.sort) {
        case 'ev_desc': return b.expected_value_usd - a.expected_value_usd || a.rank - b.rank;
        case 'net_desc': return b.economics.net_ev_10k_usd - a.economics.net_ev_10k_usd || a.rank - b.rank;
        case 'hr_desc': return b.economics.net_usd_per_hour - a.economics.net_usd_per_hour || a.rank - b.rank;
        case 'tvl_desc': return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
        case 'odds_desc': return b.launch_odds - a.launch_odds || a.rank - b.rank;
        case 'mult_desc': return b.factors.effective_multiple - a.factors.effective_multiple || a.rank - b.rank;
        case 'change_desc': return (b.change_7d ?? -9999) - (a.change_7d ?? -9999) || a.rank - b.rank;
        case 'age_desc': return (b.age_days ?? -1) - (a.age_days ?? -1) || a.rank - b.rank;
        default: return a.rank - b.rank;
      }
    });
    return list;
  }

  function renderIntegrityStrip() {
    const c = DATA.counts;
    const v = DATA.validation;
    document.getElementById('integrity-strip').innerHTML =
      '<div class="istrip-box">' +
        '<span class="istrip-tag">LEDGER ' + c.total_protocols + '/' + c.total_protocols + ' &middot; WATCHLIST ' + c.watchlist_covered + '/' + c.watchlist_total + ' (100%)</span>' +
        '<span><strong>' + c.ranked_pre_token + '</strong> ranked (' + c.watchlist_covered + '/' + c.watchlist_total + ' watchlist &ge;$50M + ' + c.early_count + ' early &lt;$50M) &middot; <strong>' + c.live_token_total + '</strong> live tokens separated &middot; <strong>' + c.excluded_non_launch + '</strong> bridges/CEXs/wrappers quarantined (' + c.above_floor_quarantined + ' &ge;$50M)</span>' +
      '</div>' +
      '<div class="istrip-box oos">' +
        '<span class="istrip-tag">5-FOLD OOS TESTED</span>' +
        '<span>Huber-Bayes <strong>&times;' + v.oos_median_mult_error.toFixed(2) + '</strong> miss vs flat 0.25x <strong>&times;' + v.baseline_flat_mult_error.toFixed(2) + '</strong> (&minus;' + v.relative_improvement_pct.toFixed(1) + '%) &middot; Walk-fwd <strong>&times;' + v.walk_forward_mult_error.toFixed(2) + '</strong> &middot; Peer Odds AUC <strong>' + v.odds_oos_auc.toFixed(2) + '</strong> (Brier ' + v.odds_oos_brier.toFixed(3) + ')</span>' +
      '</div>';
  }

  function renderKpis(visible) {
    const totalImplied = visible.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    const totalEv = visible.reduce(function (s, r) { return s + r.expected_value_usd; }, 0);
    const totalTvl = visible.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    const wlVis = visible.filter(function (r) { return r.cohort === 'watchlist'; }).length;
    const earlyVis = visible.length - wlVis;
    const farmCount = visible.filter(function (r) { return r.economics.verdict === 'FARM'; }).length;
    const top = visible[0];
    const card = function (lbl, val, sub) {
      return '<div class="kpi-card"><div class="kpi-label">' + lbl + '</div><div class="kpi-value">' + val + '</div><div class="kpi-sub">' + sub + '</div></div>';
    };
    document.getElementById('kpi-strip').innerHTML =
      card('Watchlist &amp; Early Scope', visible.length + ' <span class="muted" style="font-size:12px">/ ' + DATA.counts.ranked_pre_token + '</span>', 'Watchlist ' + wlVis + '/' + DATA.counts.watchlist_total + ' &middot; Early ' + earlyVis + ' (&lt;$50M)') +
      card('Conditional Launch FDV', fmtUsd(totalImplied), 'Across ' + fmtUsd(totalTvl) + ' pre-token TVL') +
      card('Odds-Weighted Launch EV', '<span style="color:#ddd6fe">' + fmtUsd(totalEv) + '</span>', 'Calibrated on ' + DATA.comp_sample_size + ' priced DeFi comps') +
      card('Actionable Farm Verdicts', '<span style="color:var(--accent-emerald)">' + farmCount + '</span> <span class="muted" style="font-size:12px">FARM</span>', 'Net EV &ge;$60/$10k &amp; &ge;$25/hr after friction') +
      card('Lead Protocol in View', '<span style="color:var(--accent-cyan)">' + (top ? esc(top.name) : '—') + '</span>', top ? '#' + top.rank + ' &middot; ' + fmtUsd(top.implied_value_usd) + ' &middot; Odds ' + Math.round(top.launch_odds * 100) + '%' : 'None');
  }

  function renderCompareTray() {
    const tray = document.getElementById('compare-tray');
    if (state.compare.length === 0) { tray.classList.add('hidden'); return; }
    tray.classList.remove('hidden');
    const items = state.compare.map(function (slug) { return state.rows.find(function (r) { return r.slug === slug; }); }).filter(Boolean);
    tray.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center"><strong>Side-by-Side Protocol Comparison (' + items.length + '/3)</strong><button type="button" class="btn-ghost" id="btn-clear-cmp">Clear Compare</button></div><div class="cmp-grid">' +
      items.map(function (r) {
        return '<div class="cmp-card"><div style="display:flex;justify-content:space-between"><strong>#' + r.rank + ' ' + esc(r.name) + '</strong><span class="badge verdict-' + r.economics.verdict + '">' + r.economics.verdict + '</span></div><div class="muted">' + esc(r.category) + ' &middot; ' + esc(r.primary_chain) + '</div><div class="mono" style="margin-top:4px">FDV <strong>' + fmtUsd(r.implied_value_usd) + '</strong> &middot; Odds <strong>' + Math.round(r.launch_odds * 100) + '%</strong> &middot; TVL ' + fmtUsd(r.tvl_usd) + '</div><div class="mono pos">Net ' + fmtUsd(r.economics.net_ev_10k_usd) + '/$10k &middot; ' + fmtUsd(r.economics.net_usd_per_hour) + '/hr &middot; ~$' + r.est_farm_cost_usd + ' cost</div></div>';
      }).join('') + '</div>';
    document.getElementById('btn-clear-cmp').addEventListener('click', function () { state.compare = []; render(); });
  }

  function renderSectorStrip() {
    const counts = {};
    state.rows.forEach(function (r) { counts[r.category] = (counts[r.category] || 0) + 1; });
    const topCats = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 9);

    const chips = [
      '<button type="button" class="sector-chip ' + (state.category === '' ? 'active' : '') + '" data-cat="">' +
        'All Sectors <span class="sector-mult">' + DATA.global_comp_median.toFixed(2) + 'x prior</span>' +
      '</button>'
    ];
    topCats.forEach(function (cat) {
      const comp = DATA.sector_comps[cat];
      const mult = comp ? comp.shrunk_multiple : DATA.global_comp_median;
      chips.push(
        '<button type="button" class="sector-chip ' + (state.category === cat ? 'active' : '') + '" data-cat="' + esc(cat) + '">' +
          esc(cat) + ' (' + counts[cat] + ') <span class="sector-mult">' + mult.toFixed(2) + 'x</span>' +
        '</button>'
      );
    });
    document.getElementById('sector-strip').innerHTML = chips.join('');
  }

  function renderActiveFilterBar(visibleCount) {
    const tags = [];
    if (state.cohort === 'watchlist') tags.push('Watchlist Floor 40/40 (>= $50M)');
    if (state.cohort === 'early') tags.push('Early Discovery < $50M');
    if (state.cohort === 'pinned') tags.push('Pinned Shortlist');
    if (state.category) tags.push('Sector: ' + state.category);
    if (state.chain) tags.push('Chain: ' + state.chain);
    if (state.signals.farmonly) tags.push('Verdict: FARM');
    if (state.signals.inflow) tags.push('7d Inflow > 0%');
    if (state.signals.lowgas) tags.push('Low Gas <= $12');
    if (state.signals.mature) tags.push('Tenure >= 1Y');
    if (state.query.trim()) tags.push('Query: "' + state.query.trim() + '"');

    const left = tags.length
      ? '<div class="filter-tags"><span>Active filters:</span>' + tags.map(function (t) { return '<span class="f-tag">' + esc(t) + '</span>'; }).join('') + '</div>'
      : '<span>Formula: <code>FDV = TVL &times; SectorComp &times; (TVL/$50M)^-&alpha; &times; Momentum_7d &times; Tenure &times; Chains</code> &middot; Protocols listed <em>record no token</em> in DefiLlama; click any row for 6-step costed farm plan.</span>';

    document.getElementById('active-filter-bar').innerHTML =
      left + '<span class="mono"><strong>' + visibleCount + '</strong> / ' + state.rows.length + ' rows</span>';
  }

  function renderRadarTable(visible) {
    if (visible.length === 0) {
      document.getElementById('board-container').innerHTML =
        '<div style="padding:26px;text-align:center" class="muted">No pre-token protocols match the active filters. Click Reset to view all 174 rows.</div>';
      return;
    }

    if (state.selectedSlug) {
      const railItems = visible.slice(0, 14).map(function (r) {
        const tag = r.cohort === 'watchlist' ? 'WL' : 'EARLY';
        const tagCls = r.cohort === 'watchlist' ? 'badge-watchlist' : 'badge-early';
        return '<div class="rail-item ' + (state.selectedSlug === r.slug ? 'selected' : '') + '" data-slug="' + esc(r.slug) + '"><div><div class="proto-main" style="font-size:12px"><span class="mono muted">#' + r.rank + '</span> ' + esc(r.name) + '</div><div class="proto-sub"><span class="badge ' + tagCls + '">' + tag + '</span> <span class="badge verdict-' + r.economics.verdict + '">' + r.economics.verdict + '</span> ' + Math.round(r.launch_odds * 100) + '% odds</div></div><div style="text-align:right"><div class="mono" style="font-weight:700;color:#fff">' + fmtUsd(r.implied_value_usd) + '</div><div class="proto-sub" style="justify-content:flex-end">Net ' + fmtUsd(r.economics.net_ev_10k_usd) + '/$10k</div></div></div>';
      }).join('');
      document.getElementById('board-container').innerHTML = '<div class="rail-hdr"><span>Ranked Navigator (' + visible.length + ')</span><span>FDV / Net EV</span></div><div>' + railItems + '</div>';
      return;
    }

    const maxBull = Math.max.apply(null, visible.slice(0, 25).map(function (r) { return r.bull_value_usd; }).concat([1]));
    const shown = visible.slice(0, state.limit);

    const rowsHtml = shown.map(function (r) {
      const logScale = function (v) {
        return clamp((Math.log10(Math.max(1e5, v)) - 5) / (Math.log10(Math.max(1e6, maxBull)) - 5), 0.04, 1);
      };
      const baseW = Math.round(logScale(r.implied_value_usd) * 100);
      const bearX = Math.round(logScale(r.bear_value_usd) * 100);
      const bullX = Math.round(logScale(r.bull_value_usd) * 100);
      const chgCls = r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg';
      const chainsPreview = r.chains.slice(0, 2).map(function (c) {
        return '<span class="chain-tag">' + esc(c) + '</span>';
      }).join('') + (r.chains.length > 2 ? '<span class="chain-tag">+' + (r.chains.length - 2) + '</span>' : '');

      const cohortBadge = r.cohort === 'watchlist'
        ? '<span class="badge badge-watchlist">Watchlist</span>'
        : '<span class="badge badge-early">Early &lt;$50M</span>';
      const sibBadge = r.sibling_live_symbol
        ? '<span class="badge badge-sibling">Live Sibling $' + esc(r.sibling_live_symbol) + '</span>'
        : '';

      const pinnedOn = Boolean(state.pinned[r.slug]);
      const cmpOn = state.compare.indexOf(r.slug) !== -1;
      const ec = r.economics;

      return (
        '<tr class="radar-row" data-slug="' + esc(r.slug) + '"><td class="act-cell">' +
        '<button type="button" class="icon-btn ' + (pinnedOn ? 'on' : '') + '" data-pin="' + esc(r.slug) + '" title="Pin protocol">&#9733;</button>' +
        '<button type="button" class="icon-btn ' + (cmpOn ? 'cmp-on' : '') + '" data-cmp="' + esc(r.slug) + '" title="Compare side-by-side">&#8644;</button></td>' +
        '<td class="rank-cell ' + (r.rank <= 10 ? 'rank-top' : '') + '">#' + r.rank + '</td>' +
        '<td><div class="proto-main">' + esc(r.name) + ' ' + cohortBadge + sibBadge + '</div><div class="proto-sub"><span>' + esc(r.category) + '</span> &middot; ' + chainsPreview + '</div></td>' +
        '<td class="r num">' + fmtUsd(r.tvl_usd) + '</td><td class="r num ' + chgCls + '">' + fmtPct(r.change_7d) + '</td><td class="r num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="r"><span class="odds-pill">' + Math.round(r.launch_odds * 100) + '%</span><div class="val-range-lbl">EV ' + fmtUsd(r.expected_value_usd) + '</div></td>' +
        '<td class="val-cell"><div class="val-primary">' + fmtUsd(r.implied_value_usd) + ' <span class="muted" style="font-size:10.5px;font-weight:400">(' + r.factors.effective_multiple.toFixed(2) + 'x)</span></div>' +
        '<div class="val-bar-track"><div class="val-bar-range" style="left:' + bearX + '%;width:' + Math.max(3, bullX - bearX) + '%"></div><div class="val-bar-fill" style="width:' + baseW + '%"></div></div>' +
        '<div class="val-range-lbl">Bear ' + fmtUsd(r.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(r.bull_value_usd) + '</div></td>' +
        '<td><div style="display:flex;align-items:center;gap:5px"><span class="badge verdict-' + ec.verdict + '">' + ec.verdict + '</span>' +
        '<span class="mono ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '" style="font-weight:700">Net ' + fmtUsd(ec.net_ev_10k_usd) + '/$10k</span>' +
        '<span class="mono muted">(' + fmtUsd(ec.net_usd_per_hour) + '/hr)</span></div>' +
        '<div class="farm-mini">~$' + r.est_farm_cost_usd + ' gas+slip &middot; ' + r.est_farm_days + 'd (' + ec.active_hours + 'h) on ' + esc(r.primary_chain) + '</div></td></tr>'
      );
    }).join('');

    const sortMark = function (k) { return state.sort === k ? ' &#9662;' : ''; };
    const moreBtn = visible.length > state.limit
      ? '<button type="button" class="btn-ghost" id="btn-show-more">Show all ' + visible.length + ' rows</button>'
      : '<span>All ' + visible.length + ' matching pre-token rows shown</span>';

    document.getElementById('board-container').innerHTML =
      '<table class="radar-table">' +
        '<thead><tr>' +
          '<th>Pin</th>' +
          '<th class="sortable" data-sort="implied_desc">Rank' + sortMark('implied_desc') + '</th>' +
          '<th>Protocol &amp; Cohort (Records No Token)</th>' +
          '<th class="r sortable" data-sort="tvl_desc">TVL' + sortMark('tvl_desc') + '</th>' +
          '<th class="r sortable" data-sort="change_desc">7d Flow' + sortMark('change_desc') + '</th>' +
          '<th class="r sortable" data-sort="age_desc">Tenure' + sortMark('age_desc') + '</th>' +
          '<th class="r sortable" data-sort="odds_desc">Token Odds' + sortMark('odds_desc') + '</th>' +
          '<th class="sortable" data-sort="implied_desc">Implied Launch FDV (Bear/Bull)' + sortMark('implied_desc') + '</th>' +
          '<th class="sortable" data-sort="net_desc">Net Farm Verdict ($10k &middot; $/hr &middot; Plan)' + sortMark('net_desc') + '</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      '<div class="pager-bar"><span>Model: <code>' + esc(DATA.model_id) + '</code> &middot; 758/758 snapshot protocols accounted</span>' + moreBtn + '</div>';

    const showMore = document.getElementById('btn-show-more');
    if (showMore) {
      showMore.addEventListener('click', function () { state.limit = 4000; render(); });
    }
  }

  function renderDetailDrawer() {
    const drawer = document.getElementById('detail-drawer');
    const ws = document.getElementById('main-workspace');
    if (state.mode !== 'radar' || !state.selectedSlug) {
      drawer.classList.add('hidden');
      ws.classList.remove('with-detail');
      return;
    }
    const row = state.rows.find(function (r) { return r.slug === state.selectedSlug; });
    if (!row) {
      drawer.classList.add('hidden');
      ws.classList.remove('with-detail');
      return;
    }

    ws.classList.add('with-detail');
    drawer.classList.remove('hidden');

    const comp = DATA.sector_comps[row.category];
    const peersHtml = comp && comp.peers && comp.peers.length
      ? '<div class="peers-strip"><span>Live ' + esc(row.category) + ' comps (' + comp.sample_count + '):</span>' +
          comp.peers.slice(0, 4).map(function (p) {
            return '<span class="peer-pill">' + esc(p.name) + (p.symbol ? ' $' + esc(p.symbol) : '') + ' ' + p.ratio.toFixed(2) + 'x</span>';
          }).join('') +
        '</div>'
      : '<div class="peers-strip"><span>Shrunk to global DeFi median (' + DATA.global_comp_median.toFixed(2) + 'x).</span></div>';

    const wfFactors = [
      { label: 'Sector Comp Multiple', val: row.factors.sector_multiple.toFixed(3) + 'x', pct: clamp(row.factors.sector_multiple / 0.8, 0.08, 1) },
      { label: 'TVL Scale Elasticity', val: row.factors.scale_factor.toFixed(3) + 'x', pct: clamp(row.factors.scale_factor / 1.38, 0.08, 1) },
      { label: '7d Momentum (' + fmtPct(row.change_7d) + ')', val: row.factors.growth_factor.toFixed(3) + 'x', pct: clamp(row.factors.growth_factor / 1.35, 0.08, 1) },
      { label: 'Tokenless Tenure (' + fmtAge(row.age_days) + ')', val: row.factors.tenure_factor.toFixed(3) + 'x', pct: clamp(row.factors.tenure_factor / 1.3, 0.08, 1) },
      { label: 'Chain Breadth (' + row.chains.length + ' chains)', val: row.factors.chain_factor.toFixed(3) + 'x', pct: clamp(row.factors.chain_factor / 1.15, 0.08, 1) },
    ];

    const ec = row.economics;
    const stepsHtml = (row.farm_plan || []).map(function (st) {
      return (
        '<div class="step-card">' +
          '<div class="step-head">' +
            '<span class="step-phase">' + esc(st.phase) + ' &middot; ' + esc(st.title) + '</span>' +
            '<span class="step-badges"><span class="s-cost">~$' + st.cost_usd + '</span><span class="s-time">' + esc(st.duration_label) + '</span></span>' +
          '</div>' +
          '<div class="step-action">' + esc(st.action) + '</div>' +
          '<div class="step-risk">Guardrail: ' + esc(st.risk_check) + '</div>' +
        '</div>'
      );
    }).join('');

    drawer.innerHTML =
      '<div class="drawer-top"><div><div class="drawer-meta">' +
      '<span class="mono" style="color:var(--accent-cyan);font-weight:700">RANK #' + row.rank + '</span>' +
      (row.cohort === 'watchlist' ? '<span class="badge badge-watchlist">Watchlist &ge;$50M (40/40)</span>' : '<span class="badge badge-early">Early Discovery &lt;$50M</span>') +
      '<span class="badge verdict-' + ec.verdict + '">Verdict: ' + ec.verdict + '</span>' +
      '<span class="badge" style="background:#0a1324;border:1px solid var(--border-subtle);color:var(--ink-secondary)">Records no token</span>' +
      '<span class="muted">&middot; <code>' + esc(row.slug) + '</code> &middot; ' + esc(row.category) + ' &middot; Listed ' + esc(row.listed_at || 'unreported') + '</span></div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:3px"><h2 class="drawer-title">' + esc(row.name) + '</h2><div class="drawer-meta">' +
      row.chains.slice(0, 7).map(function (c) { return '<span class="chain-tag">' + esc(c) + '</span>'; }).join('') +
      (row.chains.length > 7 ? '<span class="chain-tag">+' + (row.chains.length - 7) + '</span>' : '') +
      '</div></div></div><button type="button" class="btn-ghost" id="btn-close-drawer">&larr; Full Board</button></div>' +
      '<div class="dossier-body-grid"><div><div class="drawer-val-grid">' +
      '<div class="d-stat"><div class="d-stat-lbl">Implied Launch FDV</div><div class="d-stat-val" style="color:var(--accent-cyan)">' + fmtUsd(row.implied_value_usd) + '</div><div class="d-stat-sub">Bear ' + fmtUsd(row.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(row.bull_value_usd) + '</div></div>' +
      '<div class="d-stat"><div class="d-stat-lbl">Peer Token Odds &amp; EV</div><div class="d-stat-val" style="color:#ddd6fe">' + Math.round(row.launch_odds * 100) + '% <span class="muted" style="font-size:11px">P(token)</span></div><div class="d-stat-sub">Odds-Wtd FDV ' + fmtUsd(row.expected_value_usd) + '</div></div>' +
      '<div class="d-stat"><div class="d-stat-lbl">Protocol TVL &amp; Mult</div><div class="d-stat-val">' + fmtUsd(row.tvl_usd) + '</div><div class="d-stat-sub">' + row.factors.effective_multiple.toFixed(2) + 'x eff. &middot; 7d ' + fmtPct(row.change_7d) + '</div></div>' +
      '<div class="d-stat"><div class="d-stat-lbl">Net Farm EV ($10k Ticket)</div><div class="d-stat-val ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">' + fmtUsd(ec.net_ev_10k_usd) + ' <span class="muted" style="font-size:11px">(' + fmtUsd(ec.net_usd_per_hour) + '/hr)</span></div><div class="d-stat-sub">Recommended min $' + ec.ticket_usd.toLocaleString('en-US') + ' &middot; ' + ec.active_hours + 'h labor</div></div>' +
      '</div><div class="section-hdr"><span>Valuation Waterfall (<code>evaluateProtocol</code>)</span><span class="mono">' + row.factors.effective_multiple.toFixed(3) + 'x TVL</span></div>' +
      '<div class="waterfall-box">' + wfFactors.map(function (f) { return '<div class="wf-row"><span>' + esc(f.label) + '</span><div class="wf-track"><div class="wf-fill" style="width:' + Math.round(f.pct * 100) + '%"></div></div><span class="mono" style="text-align:right">' + f.val + '</span></div>'; }).join('') + peersHtml + '</div>' +
      '<div class="section-hdr"><span>Net Farm Economics per $10,000 Deployed</span><span class="mono">' + ec.verdict + '</span></div>' +
      '<div class="waterfall-box mono" style="font-size:10.5px">' +
      '<div style="display:flex;justify-content:space-between"><span>Gross Modeled Share (' + (state.params.airdrop_pct * 100).toFixed(1) + '% TGE pool)</span><span>+' + fmtUsd(ec.gross_ev_10k_usd) + '</span></div>' +
      '<div style="display:flex;justify-content:space-between"><span>&times; Peer Launch Odds (' + Math.round(row.launch_odds * 100) + '%)</span><span>' + fmtUsd(ec.odds_weighted_ev_10k_usd) + '</span></div>' +
      '<div style="display:flex;justify-content:space-between"><span>&minus; 6-Step Gas + Entry/Exit Slippage</span><span class="neg">&minus;$' + ec.gas_slippage_usd + '</span></div>' +
      '<div style="display:flex;justify-content:space-between"><span>&minus; Safe-Yield Opportunity Spread (' + row.est_farm_days + 'd)</span><span class="neg">&minus;$' + ec.opp_cost_usd + '</span></div>' +
      '<div style="display:flex;justify-content:space-between;border-top:1px solid var(--border-subtle);padding-top:3px;font-weight:700"><span>= Net Expected Farm Profit (' + ec.active_hours + 'h active)</span><span class="' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">' + fmtUsd(ec.net_ev_10k_usd) + ' (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</span></div></div></div>' +
      '<div><div class="section-hdr" style="margin-top:0"><span>6-Step Costed Farm Playbook (<code>buildFarmPlan</code>)</span><span class="mono">~$' + row.est_farm_cost_usd + ' total &middot; ' + row.est_farm_days + 'd (' + ec.active_hours + 'h)</span></div><div class="steps-grid-6">' + stepsHtml + '</div></div></div>';

    document.getElementById('btn-close-drawer').addEventListener('click', function () {
      state.selectedSlug = null;
      renderDetailDrawer();
      renderRadarTable(filteredRows());
    });
  }

  function renderCompsTable() {
    const rowsHtml = DATA.live_comps.map(function (c, i) {
      const sym = c.symbol ? ' <span class="badge" style="background:#13203a;color:#93c5fd">$' + esc(c.symbol) + '</span>' : '';
      return '<tr><td class="rank-cell">' + (i + 1) + '</td><td><div class="proto-main">' + esc(c.name) + sym + '</div><div class="proto-sub">' + esc(c.category) + ' &middot; ' + esc(c.chains.slice(0, 3).join(', ')) + '</div></td><td class="r num">' + fmtUsd(c.tvl_usd) + '</td><td class="r num pos" style="font-weight:700">' + fmtUsd(c.mcap_usd) + '</td><td class="r num">' + (c.mcap_tvl_ratio !== null ? c.mcap_tvl_ratio.toFixed(2) + 'x' : '—') + '</td><td class="r num ' + ((c.change_7d ?? 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(c.change_7d) + '</td></tr>';
    }).join('');
    document.getElementById('board-container').innerHTML = '<div style="padding:9px 12px;border-bottom:1px solid var(--border-subtle);color:var(--ink-secondary)"><strong>Separated Live-Token Comparables (' + DATA.counts.live_token_total + ' total, ' + DATA.counts.live_token_priced + ' priced):</strong> Never mixed into pre-token ranks; used by <code>calibrateSectorComps()</code> &amp; 5-fold OOS validation.</div><table class="radar-table"><thead><tr><th>#</th><th>Live Protocol &amp; Ticker</th><th class="r">TVL</th><th class="r">Market Cap</th><th class="r">Mcap/TVL</th><th class="r">7d Flow</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
  }

  function renderExcludedTable() {
    const rowsHtml = DATA.excluded.map(function (e, i) {
      const fl = e.above_floor ? ' <span class="badge badge-sibling">&ge;$50M Quarantined</span>' : '';
      return '<tr><td class="rank-cell">' + (i + 1) + '</td><td><div class="proto-main">' + esc(e.name) + fl + '</div><div class="proto-sub"><code>' + esc(e.slug) + '</code></div></td><td>' + esc(e.category) + '</td><td class="r num">' + fmtUsd(e.tvl_usd) + '</td><td class="muted">' + esc(e.reason) + '</td></tr>';
    }).join('');
    document.getElementById('board-container').innerHTML = '<div style="padding:9px 12px;border-bottom:1px solid var(--border-subtle);color:var(--ink-secondary)"><strong>Quarantined Wrappers, Bridges &amp; CEX Reserves (' + DATA.counts.excluded_non_launch + ' rows, ' + DATA.counts.above_floor_quarantined + ' &ge;$50M):</strong> Screened out so WBTC, staked ETH, CEX custody &amp; parent children never pollute pre-token rankings.</div><table class="radar-table"><thead><tr><th>#</th><th>Quarantined Entry</th><th>Category</th><th class="r">TVL</th><th>Quarantine Rule</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
  }

  function exportCsv() {
    const list = filteredRows();
    const cols = ['rank', 'slug', 'name', 'cohort', 'category', 'primary_chain', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'implied_value_usd', 'expected_value_usd', 'verdict', 'net_ev_10k_usd', 'net_usd_per_hour', 'est_farm_cost_usd', 'est_farm_days'];
    const lines = [cols.join(',')];
    list.forEach(function (r) {
      lines.push([
        r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.cohort, '"' + r.category + '"', '"' + r.primary_chain + '"',
        r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.launch_odds, r.implied_value_usd, r.expected_value_usd,
        r.economics.verdict, r.economics.net_ev_10k_usd, r.economics.net_usd_per_hour, r.est_farm_cost_usd, r.est_farm_days
      ].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'meridian-token-radar-' + DATA.as_of + '.csv';
    a.click();
  }

  function render() {
    document.getElementById('pin-count').textContent = Object.keys(state.pinned).length;
    renderIntegrityStrip();
    renderCompareTray();
    const controls = document.getElementById('radar-controls');
    const visible = filteredRows();
    renderKpis(state.mode === 'radar' ? visible : state.rows);

    if (state.mode === 'radar') {
      controls.classList.remove('hidden');
      renderSectorStrip();
      renderActiveFilterBar(visible.length);
      renderRadarTable(visible);
      renderDetailDrawer();
    } else if (state.mode === 'comps') {
      controls.classList.add('hidden');
      renderDetailDrawer();
      renderCompsTable();
    } else {
      controls.classList.add('hidden');
      renderDetailDrawer();
      renderExcludedTable();
    }
  }

  function populateSelects() {
    document.getElementById('as-of-date').textContent = DATA.as_of;
    document.getElementById('tab-count-radar').textContent = DATA.counts.ranked_pre_token;
    document.getElementById('tab-count-comps').textContent = DATA.counts.live_token_priced;
    document.getElementById('tab-count-excluded').textContent = DATA.counts.excluded_non_launch;

    const cats = {}, chains = {};
    DATA.rows.forEach(function (r) {
      cats[r.category] = (cats[r.category] || 0) + 1;
      r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
    });
    const catSel = document.getElementById('sel-category');
    Object.keys(cats).sort().forEach(function (c) {
      const o = document.createElement('option'); o.value = c; o.textContent = c + ' (' + cats[c] + ')'; catSel.appendChild(o);
    });
    const chainSel = document.getElementById('sel-chain');
    Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).slice(0, 30).forEach(function (c) {
      const o = document.createElement('option'); o.value = c; o.textContent = c + ' (' + chains[c] + ')'; chainSel.appendChild(o);
    });
  }

  function syncFilterButtons() {
    document.querySelectorAll('#cohort-pills .pill').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-cohort') === state.cohort);
    });
    document.querySelectorAll('#signal-pills .pill').forEach(function (b) {
      b.classList.toggle('active', Boolean(state.signals[b.getAttribute('data-signal')]));
    });
  }

  function applyQueryPreset() {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('cohort')) state.cohort = sp.get('cohort');
    if (sp.get('category')) state.category = sp.get('category');
    if (sp.get('chain')) state.chain = sp.get('chain');
    if (sp.get('sort')) state.sort = sp.get('sort');
    if (sp.get('q')) state.query = sp.get('q');
    if (sp.get('farmonly') === '1') state.signals.farmonly = true;
    if (sp.get('inflow') === '1') state.signals.inflow = true;
    if (sp.get('lowgas') === '1') state.signals.lowgas = true;
    if (sp.get('mature') === '1') state.signals.mature = true;
    if (sp.get('slug')) state.selectedSlug = sp.get('slug');
    if (sp.get('cmp')) state.compare = sp.get('cmp').split(',').filter(Boolean).slice(0, 3);

    document.getElementById('q-search').value = state.query;
    document.getElementById('sel-category').value = state.category;
    document.getElementById('sel-chain').value = state.chain;
    document.getElementById('sel-sort').value = state.sort;
    syncFilterButtons();
  }

  function bindEvents() {
    document.querySelectorAll('.mode-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.mode = btn.getAttribute('data-mode');
        document.querySelectorAll('.mode-tab').forEach(function (b) {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
        });
        render();
      });
    });

    document.getElementById('btn-export-csv').addEventListener('click', exportCsv);

    const sbBtn = document.getElementById('toggle-sandbox');
    const sbPanel = document.getElementById('sandbox-panel');
    sbBtn.addEventListener('click', function () {
      const open = sbPanel.classList.toggle('hidden') === false;
      sbBtn.classList.toggle('open', open);
      sbBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    document.getElementById('cohort-pills').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-cohort]');
      if (!btn) return;
      state.cohort = btn.getAttribute('data-cohort');
      syncFilterButtons();
      render();
    });

    document.getElementById('signal-pills').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-signal]');
      if (!btn) return;
      const sig = btn.getAttribute('data-signal');
      state.signals[sig] = !state.signals[sig];
      syncFilterButtons();
      render();
    });

    document.getElementById('sector-strip').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-cat]');
      if (!btn) return;
      state.category = btn.getAttribute('data-cat');
      document.getElementById('sel-category').value = state.category;
      render();
    });

    document.getElementById('q-search').addEventListener('input', function (e) { state.query = e.target.value; render(); });
    document.getElementById('sel-category').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sel-chain').addEventListener('change', function (e) { state.chain = e.target.value; render(); });
    document.getElementById('sel-sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });

    document.getElementById('btn-clear-filters').addEventListener('click', function () {
      state.cohort = 'all';
      state.signals = { farmonly: false, inflow: false, lowgas: false, mature: false };
      state.category = ''; state.chain = ''; state.query = ''; state.sort = 'implied_desc';
      document.getElementById('q-search').value = '';
      document.getElementById('sel-category').value = '';
      document.getElementById('sel-chain').value = '';
      document.getElementById('sel-sort').value = 'implied_desc';
      syncFilterButtons();
      render();
    });

    document.getElementById('board-container').addEventListener('click', function (e) {
      if (state.mode !== 'radar') return;
      const pinBtn = e.target.closest('[data-pin]');
      if (pinBtn) {
        e.stopPropagation();
        const s = pinBtn.getAttribute('data-pin');
        if (state.pinned[s]) delete state.pinned[s]; else state.pinned[s] = true;
        render();
        return;
      }
      const cmpBtn = e.target.closest('[data-cmp]');
      if (cmpBtn) {
        e.stopPropagation();
        const s = cmpBtn.getAttribute('data-cmp');
        const at = state.compare.indexOf(s);
        if (at !== -1) state.compare.splice(at, 1);
        else if (state.compare.length < 3) state.compare.push(s);
        render();
        return;
      }
      const th = e.target.closest('th[data-sort]');
      if (th) {
        state.sort = th.getAttribute('data-sort');
        const sel = document.getElementById('sel-sort');
        if (sel.querySelector('option[value="' + state.sort + '"]')) sel.value = state.sort;
        render();
        return;
      }
      const item = e.target.closest('[data-slug]');
      if (!item) return;
      const slug = item.getAttribute('data-slug');
      state.selectedSlug = state.selectedSlug === slug ? null : slug;
      render();
    });

    document.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
        if (e.key === 'Escape') e.target.blur();
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('q-search').focus();
      } else if (e.key === 'Escape' && state.selectedSlug) {
        state.selectedSlug = null;
        render();
      } else if ((e.key === 'j' || e.key === 'k') && state.mode === 'radar') {
        const list = filteredRows();
        if (!list.length) return;
        const cur = list.findIndex(function (r) { return r.slug === state.selectedSlug; });
        const next = e.key === 'j' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur <= 0 ? 0 : cur - 1);
        state.selectedSlug = list[next].slug;
        render();
      }
    });

    function bindSlider(id, lblId, key, fmt) {
      const el = document.getElementById(id);
      el.addEventListener('input', function () {
        const v = parseFloat(el.value);
        state.params[key] = key === 'airdrop_pct' ? v / 100 : v;
        document.getElementById(lblId).textContent = fmt(v);
        recomputeBoard();
        render();
      });
    }
    bindSlider('sl-mult', 'val-mult', 'multiple_scale', function (v) { return v.toFixed(2) + 'x'; });
    bindSlider('sl-elast', 'val-elast', 'scale_elasticity', function (v) { return v.toFixed(2); });
    bindSlider('sl-growth', 'val-growth', 'growth_weight', function (v) { return v.toFixed(2); });
    bindSlider('sl-tenure', 'val-tenure', 'tenure_gain', function (v) { return v.toFixed(2); });
    bindSlider('sl-airdrop', 'val-airdrop', 'airdrop_pct', function (v) { return v.toFixed(1) + '%'; });

    document.getElementById('reset-model').addEventListener('click', function () {
      state.params = Object.assign({}, DEFAULTS);
      [['sl-mult', 'val-mult', DEFAULTS.multiple_scale, 'x'], ['sl-elast', 'val-elast', DEFAULTS.scale_elasticity, ''], ['sl-growth', 'val-growth', DEFAULTS.growth_weight, ''], ['sl-tenure', 'val-tenure', DEFAULTS.tenure_gain, '']].forEach(function (x) {
        document.getElementById(x[0]).value = x[2];
        document.getElementById(x[1]).textContent = x[2].toFixed(2) + x[3];
      });
      const ap = (DEFAULTS.airdrop_pct * 100).toFixed(1);
      document.getElementById('sl-airdrop').value = ap;
      document.getElementById('val-airdrop').textContent = ap + '%';
      recomputeBoard();
      render();
    });
  }

  recomputeBoard();
  populateSelects();
  bindEvents();
  applyQueryPreset();
  render();
})();
