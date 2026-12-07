// Meridian Pre-Token Launch Radar client controller (vanilla JS, offline-first, zero external assets).
// Mirrors lib/valuation.ts evaluateProtocol() as evaluateProtocolClient() so interactive model
// sliders recompute implied launch valuations, Bear/Bull bands, and ranks live in the browser.

(function () {
  'use strict';

  const DATA = window.TOKEN_RADAR_DATA;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.getElementById('board-container').textContent = 'Radar dataset unavailable: run main.ts to generate data.js.';
    return;
  }

  const DEFAULTS = Object.assign({}, DATA.params);
  const state = {
    mode: 'radar', // 'radar' | 'comps' | 'excluded'
    cohort: 'all', // 'all' | 'watchlist' | 'early'
    signals: { inflow: false, lowgas: false, mature: false },
    category: '',
    chain: '',
    query: '',
    sort: 'implied_desc',
    selectedSlug: null,
    limit: 60,
    params: Object.assign({}, DEFAULTS),
    rows: [],
  };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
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

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Exact client mirror of lib/valuation.ts evaluateProtocol() for live slider re-ranking.
  function evaluateProtocolClient(baseRow, params) {
    const comp = DATA.sector_comps[baseRow.category];
    const baseSectorMult = (comp ? comp.shrunk_multiple : DATA.global_comp_median) * params.multiple_scale;
    const q25Mult = (comp ? comp.q25_multiple : DATA.global_comp_median * 0.55) * params.multiple_scale;
    const q75Mult = (comp ? comp.q75_multiple : DATA.global_comp_median * 1.85) * params.multiple_scale;

    const scaleFactor = clamp(
      Math.pow(Math.max(1e6, baseRow.tvl_usd) / Math.max(1e6, DATA.floor_usd), -params.scale_elasticity),
      0.60,
      1.35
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
    const airdrop = Math.max(1, Math.round(implied * params.airdrop_pct));
    const per10k = Math.max(1, Math.round((airdrop * 10000) / Math.max(1e6, baseRow.tvl_usd)));

    return Object.assign({}, baseRow, {
      implied_value_usd: implied,
      bear_value_usd: bear,
      bull_value_usd: bull,
      implied_airdrop_usd: airdrop,
      airdrop_per_10k_usd: per10k,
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
    const isDefault =
      Math.abs(state.params.multiple_scale - DEFAULTS.multiple_scale) < 1e-6 &&
      Math.abs(state.params.scale_elasticity - DEFAULTS.scale_elasticity) < 1e-6 &&
      Math.abs(state.params.growth_weight - DEFAULTS.growth_weight) < 1e-6 &&
      Math.abs(state.params.tenure_gain - DEFAULTS.tenure_gain) < 1e-6 &&
      Math.abs(state.params.airdrop_pct - DEFAULTS.airdrop_pct) < 1e-6;

    if (isDefault) {
      state.rows = DATA.rows.map(function (r) { return Object.assign({}, r); });
      return;
    }

    const updated = DATA.rows.map(function (r) { return evaluateProtocolClient(r, state.params); });
    updated.sort(function (a, b) {
      return b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);
    });
    updated.forEach(function (r, idx) { r.rank = idx + 1; });
    state.rows = updated;
  }

  function filteredRows() {
    const q = state.query.trim().toLowerCase();
    const list = state.rows.filter(function (r) {
      if (state.cohort !== 'all' && r.cohort !== state.cohort) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.signals.inflow && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.signals.lowgas && !(r.est_farm_cost_usd <= 10)) return false;
      if (state.signals.mature && !(r.age_days !== null && r.age_days >= 365)) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      switch (state.sort) {
        case 'tvl_desc': return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
        case 'mult_desc': return b.factors.effective_multiple - a.factors.effective_multiple || a.rank - b.rank;
        case 'eff_desc': return b.airdrop_per_10k_usd - a.airdrop_per_10k_usd || a.rank - b.rank;
        case 'change_desc': return (b.change_7d ?? -9999) - (a.change_7d ?? -9999) || a.rank - b.rank;
        case 'age_desc': return (b.age_days ?? -1) - (a.age_days ?? -1) || a.rank - b.rank;
        case 'conv_desc': return b.conviction_score - a.conviction_score || a.rank - b.rank;
        case 'cost_asc': return a.est_farm_cost_usd - b.est_farm_cost_usd || a.rank - b.rank;
        default: return a.rank - b.rank;
      }
    });
    return list;
  }

  function renderKpis(visible) {
    const totalImplied = visible.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    const totalTvl = visible.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    const totalPool = visible.reduce(function (s, r) { return s + r.implied_airdrop_usd; }, 0);
    const wlVis = visible.filter(function (r) { return r.cohort === 'watchlist'; }).length;
    const earlyVis = visible.length - wlVis;
    const avgCost = visible.length
      ? Math.round(visible.reduce(function (s, r) { return s + r.est_farm_cost_usd; }, 0) / visible.length)
      : 0;
    const topProto = visible[0];

    document.getElementById('kpi-strip').innerHTML = [
      '<div class="kpi-card">' +
        '<div class="kpi-label">Pre-Token Coverage</div>' +
        '<div class="kpi-value">' + visible.length + ' <span class="muted" style="font-size:13px">/ ' + DATA.counts.ranked_pre_token + '</span></div>' +
        '<div class="kpi-sub">' + wlVis + ' Watchlist (&ge;$50M) &middot; ' + earlyVis + ' Early (&lt;$50M)</div>' +
      '</div>',
      '<div class="kpi-card">' +
        '<div class="kpi-label">Modeled Launch FDV</div>' +
        '<div class="kpi-value">' + fmtUsd(totalImplied) + '</div>' +
        '<div class="kpi-sub">Across ' + fmtUsd(totalTvl) + ' pre-token TVL</div>' +
      '</div>',
      '<div class="kpi-card">' +
        '<div class="kpi-label">Est. TGE Farm Pool (' + (state.params.airdrop_pct * 100).toFixed(1) + '%)</div>' +
        '<div class="kpi-value" style="color:var(--accent-emerald)">' + fmtUsd(totalPool) + '</div>' +
        '<div class="kpi-sub">Avg plan friction ~$' + avgCost + ' gas+slippage</div>' +
      '</div>',
      '<div class="kpi-card">' +
        '<div class="kpi-label">Highest Ranked in View</div>' +
        '<div class="kpi-value" style="color:var(--accent-cyan)">' + (topProto ? esc(topProto.name) : '—') + '</div>' +
        '<div class="kpi-sub">' + (topProto ? '#' + topProto.rank + ' &middot; ' + fmtUsd(topProto.implied_value_usd) + ' FDV &middot; ' + esc(topProto.category) : 'No match') + '</div>' +
      '</div>',
      '<div class="kpi-card">' +
        '<div class="kpi-label">Universe Separation</div>' +
        '<div class="kpi-value">' + DATA.counts.live_token_total + ' <span class="muted" style="font-size:12px">live</span></div>' +
        '<div class="kpi-sub">' + DATA.counts.live_token_priced + ' priced comps &middot; ' + DATA.counts.excluded_non_launch + ' wrappers set aside</div>' +
      '</div>',
    ].join('');
  }

  function renderSectorStrip() {
    const counts = {};
    state.rows.forEach(function (r) { counts[r.category] = (counts[r.category] || 0) + 1; });
    const topCats = Object.keys(counts)
      .sort(function (a, b) { return counts[b] - counts[a]; })
      .slice(0, 9);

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
    if (state.cohort === 'watchlist') tags.push('Cohort: Watchlist >= $50M');
    if (state.cohort === 'early') tags.push('Cohort: Early Discovery < $50M');
    if (state.category) tags.push('Sector: ' + state.category);
    if (state.chain) tags.push('Chain: ' + state.chain);
    if (state.signals.inflow) tags.push('7d Inflow > 0%');
    if (state.signals.lowgas) tags.push('Low-Gas Plan (<= $10)');
    if (state.signals.mature) tags.push('Tenure >= 1 Year');
    if (state.query.trim()) tags.push('Search: "' + state.query.trim() + '"');

    const left = tags.length
      ? '<div class="filter-tags"><span>Active filters:</span>' +
          tags.map(function (t) { return '<span class="f-tag">' + esc(t) + '</span>'; }).join('') +
        '</div>'
      : '<span>Showing full ranked pre-token universe (40 watchlist floor + 134 early sub-$50M discoveries). Click any row to open its valuation waterfall &amp; 4-step farm plan.</span>';

    document.getElementById('active-filter-bar').innerHTML =
      left + '<span class="mono"><strong>' + visibleCount + '</strong> of ' + state.rows.length + ' protocols</span>';
  }

  function renderRadarTable(visible) {
    const maxBull = Math.max.apply(null, visible.slice(0, 25).map(function (r) { return r.bull_value_usd; }).concat([1]));
    const shown = visible.slice(0, state.limit);

    if (shown.length === 0) {
      document.getElementById('board-container').innerHTML =
        '<div style="padding:28px;text-align:center" class="muted">No pre-token protocols match the current filter combination. Click Reset to restore all 174 rows.</div>';
      return;
    }

    if (state.selectedSlug) {
      const railItems = visible.slice(0, 14).map(function (r) {
        const tag = r.cohort === 'watchlist' ? 'WL' : 'EARLY';
        const tagCls = r.cohort === 'watchlist' ? 'badge-watchlist' : 'badge-early';
        return (
          '<div class="rail-item ' + (state.selectedSlug === r.slug ? 'selected' : '') + '" data-slug="' + esc(r.slug) + '">' +
            '<div>' +
              '<div class="proto-main" style="font-size:12.5px"><span class="mono muted">#' + r.rank + '</span> ' + esc(r.name) + '</div>' +
              '<div class="proto-sub"><span class="badge ' + tagCls + '">' + tag + '</span> ' + esc(r.category) + '</div>' +
            '</div>' +
            '<div style="text-align:right">' +
              '<div class="mono" style="font-weight:700;color:#fff">' + fmtUsd(r.implied_value_usd) + '</div>' +
              '<div class="proto-sub" style="justify-content:flex-end">TVL ' + fmtUsd(r.tvl_usd) + '</div>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      document.getElementById('board-container').innerHTML =
        '<div class="rail-hdr"><span>Ranked Navigator (' + visible.length + ')</span><span>Implied FDV</span></div>' +
        '<div class="rail-list">' + railItems + '</div>';
      return;
    }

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
        ? '<span class="badge badge-sibling" title="Shares brand prefix with live token ' + esc(r.sibling_live_symbol) + '">Sub-deploy?</span>'
        : '';

      const firstStep = r.farm_plan && r.farm_plan[1] ? r.farm_plan[1].title : '4-Step Playbook';

      return (
        '<tr class="radar-row ' + (state.selectedSlug === r.slug ? 'selected' : '') + '" data-slug="' + esc(r.slug) + '">' +
          '<td class="rank-cell ' + (r.rank <= 10 ? 'rank-top' : '') + '">#' + r.rank + '</td>' +
          '<td>' +
            '<div class="proto-main">' + esc(r.name) + ' ' + cohortBadge + sibBadge + '</div>' +
            '<div class="proto-sub"><span>' + esc(r.category) + '</span> &middot; ' + chainsPreview + '</div>' +
          '</td>' +
          '<td class="r num">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="r num ' + chgCls + '">' + fmtPct(r.change_7d) + '</td>' +
          '<td class="r num">' + fmtAge(r.age_days) + '</td>' +
          '<td class="r num">' + r.factors.effective_multiple.toFixed(2) + 'x</td>' +
          '<td class="val-cell">' +
            '<div class="val-primary">' + fmtUsd(r.implied_value_usd) + '</div>' +
            '<div class="val-bar-track">' +
              '<div class="val-bar-range" style="left:' + bearX + '%;width:' + Math.max(3, bullX - bearX) + '%"></div>' +
              '<div class="val-bar-fill" style="width:' + baseW + '%"></div>' +
            '</div>' +
            '<div class="val-range-lbl">Bear ' + fmtUsd(r.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(r.bull_value_usd) + '</div>' +
          '</td>' +
          '<td>' +
            '<div class="farm-cost-pill">~$' + r.est_farm_cost_usd + ' cost &middot; ' + r.est_farm_days + 'd &middot; ' + fmtUsd(r.airdrop_per_10k_usd) + '/$10k</div>' +
            '<div class="farm-mini">' + esc(firstStep) + ' on ' + esc(r.primary_chain) + '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    const moreBtn = visible.length > state.limit
      ? '<button type="button" class="btn-ghost" id="btn-show-more">Show all ' + visible.length + ' rows</button>'
      : '<span>All ' + visible.length + ' matching protocols displayed</span>';

    const sortMark = function (k) { return state.sort === k ? ' &#9662;' : ''; };
    document.getElementById('board-container').innerHTML =
      '<table class="radar-table">' +
        '<thead><tr>' +
          '<th class="sortable" data-sort="implied_desc">Rank' + sortMark('implied_desc') + '</th>' +
          '<th>Protocol &amp; Cohort (Records No Token)</th>' +
          '<th class="r sortable" data-sort="tvl_desc">TVL' + sortMark('tvl_desc') + '</th>' +
          '<th class="r sortable" data-sort="change_desc">7d Flow' + sortMark('change_desc') + '</th>' +
          '<th class="r sortable" data-sort="age_desc">Tenure' + sortMark('age_desc') + '</th>' +
          '<th class="r sortable" data-sort="mult_desc">Eff. Mult' + sortMark('mult_desc') + '</th>' +
          '<th class="sortable" data-sort="implied_desc">Implied Launch FDV (Bear/Bull)' + sortMark('implied_desc') + '</th>' +
          '<th class="sortable" data-sort="eff_desc">Farm Plan (Friction &middot; Time &middot; Yield/$10k)' + sortMark('eff_desc') + '</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      '<div class="pager-bar"><span>Model: <code>' + esc(DATA.model_id) + '</code> &middot; Snapshot: ' + esc(DATA.as_of) + '</span>' + moreBtn + '</div>';

    const showMore = document.getElementById('btn-show-more');
    if (showMore) {
      showMore.addEventListener('click', function () {
        state.limit = 4000;
        render();
      });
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
            return '<span class="peer-pill">' + esc(p.name) + (p.symbol ? ' ($' + esc(p.symbol) + ')' : '') + ' ' + p.ratio.toFixed(2) + 'x</span>';
          }).join('') +
        '</div>'
      : '<div class="peers-strip"><span>No priced live token in ' + esc(row.category) + '; shrunk to global DeFi median (' + DATA.global_comp_median.toFixed(2) + 'x).</span></div>';

    const wfFactors = [
      { label: 'Sector Comp Multiple', val: row.factors.sector_multiple.toFixed(3) + 'x', pct: clamp(row.factors.sector_multiple / 0.8, 0.08, 1) },
      { label: 'TVL Scale Elasticity', val: row.factors.scale_factor.toFixed(3) + 'x', pct: clamp(row.factors.scale_factor / 1.35, 0.08, 1) },
      { label: '7d Momentum (' + fmtPct(row.change_7d) + ')', val: row.factors.growth_factor.toFixed(3) + 'x', pct: clamp(row.factors.growth_factor / 1.35, 0.08, 1) },
      { label: 'Tokenless Tenure (' + fmtAge(row.age_days) + ')', val: row.factors.tenure_factor.toFixed(3) + 'x', pct: clamp(row.factors.tenure_factor / 1.30, 0.08, 1) },
      { label: 'Chain Breadth (' + row.chains.length + ' chains)', val: row.factors.chain_factor.toFixed(3) + 'x', pct: clamp(row.factors.chain_factor / 1.15, 0.08, 1) },
    ];

    const stepsHtml = (row.farm_plan || []).map(function (st) {
      return (
        '<div class="step-card">' +
          '<div class="step-head">' +
            '<span class="step-phase">' + esc(st.phase) + ' &mdash; ' + esc(st.title) + '</span>' +
            '<span class="step-badges">' +
              '<span class="s-cost">~$' + st.cost_usd + '</span>' +
              '<span class="s-time">' + esc(st.duration_label) + '</span>' +
            '</span>' +
          '</div>' +
          '<div class="step-action">' + esc(st.action) + '</div>' +
          '<div class="step-risk">Guardrail: ' + esc(st.risk_check) + '</div>' +
        '</div>'
      );
    }).join('');

    drawer.innerHTML =
      '<div class="drawer-top">' +
        '<div>' +
          '<div class="drawer-meta">' +
            '<span class="mono" style="color:var(--accent-cyan);font-weight:700">RANK #' + row.rank + '</span>' +
            (row.cohort === 'watchlist'
              ? '<span class="badge badge-watchlist">Watchlist &ge;$50M</span>'
              : '<span class="badge badge-early">Early Discovery &lt;$50M</span>') +
            '<span class="badge" style="background:#0a1324;border:1px solid var(--border-subtle);color:var(--ink-secondary)">Records no token</span>' +
            '<span class="muted">&middot; <code>' + esc(row.slug) + '</code> &middot; ' + esc(row.category) + ' &middot; Listed ' + esc(row.listed_at || 'unreported') + '</span>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:3px">' +
            '<h2 class="drawer-title" style="margin:0">' + esc(row.name) + '</h2>' +
            '<div class="drawer-meta">' +
              row.chains.slice(0, 8).map(function (c) { return '<span class="chain-tag">' + esc(c) + '</span>'; }).join('') +
              (row.chains.length > 8 ? '<span class="chain-tag">+' + (row.chains.length - 8) + ' more</span>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="close-btn" id="btn-close-drawer" aria-label="Close protocol detail">&larr; Full Table</button>' +
      '</div>' +

      '<div class="dossier-body-grid">' +
        '<div>' +
          '<div class="drawer-val-grid" style="margin-top:0">' +
            '<div class="d-stat">' +
              '<div class="d-stat-lbl">Implied Launch FDV</div>' +
              '<div class="d-stat-val" style="color:var(--accent-cyan)">' + fmtUsd(row.implied_value_usd) + '</div>' +
              '<div class="d-stat-sub">Bear ' + fmtUsd(row.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(row.bull_value_usd) + '</div>' +
            '</div>' +
            '<div class="d-stat">' +
              '<div class="d-stat-lbl">Protocol TVL &amp; Mult</div>' +
              '<div class="d-stat-val">' + fmtUsd(row.tvl_usd) + '</div>' +
              '<div class="d-stat-sub">' + row.factors.effective_multiple.toFixed(2) + 'x eff. &middot; 7d ' + fmtPct(row.change_7d) + '</div>' +
            '</div>' +
            '<div class="d-stat">' +
              '<div class="d-stat-lbl">Modeled Pool (' + (state.params.airdrop_pct * 100).toFixed(0) + '%)</div>' +
              '<div class="d-stat-val" style="color:var(--accent-emerald)">' + fmtUsd(row.implied_airdrop_usd) + '</div>' +
              '<div class="d-stat-sub">' + fmtUsd(row.airdrop_per_10k_usd) + '/$10k &middot; Conv ' + row.conviction_score + '/99</div>' +
            '</div>' +
          '</div>' +

          '<div class="section-hdr"><span>Valuation Factor Waterfall (<code>evaluateProtocol</code>)</span><span class="mono">' + row.factors.effective_multiple.toFixed(3) + 'x TVL</span></div>' +
          '<div class="waterfall-box">' +
            wfFactors.map(function (f) {
              return (
                '<div class="wf-row">' +
                  '<span>' + esc(f.label) + '</span>' +
                  '<div class="wf-track"><div class="wf-fill" style="width:' + Math.round(f.pct * 100) + '%"></div></div>' +
                  '<span class="mono" style="text-align:right">' + f.val + '</span>' +
                '</div>'
              );
            }).join('') +
            peersHtml +
          '</div>' +
        '</div>' +

        '<div>' +
          '<div class="section-hdr" style="margin-top:0"><span>Concrete Farm Execution Plan (<code>buildFarmPlan</code>)</span><span class="mono">~$' + row.est_farm_cost_usd + ' friction &middot; ' + row.est_farm_days + 'd hold</span></div>' +
          '<div class="steps-list">' + stepsHtml + '</div>' +
        '</div>' +
      '</div>';

    document.getElementById('btn-close-drawer').addEventListener('click', function () {
      state.selectedSlug = null;
      renderDetailDrawer();
      renderRadarTable(filteredRows());
    });
  }

  function renderCompsTable() {
    const rowsHtml = DATA.live_comps.map(function (c, i) {
      return (
        '<tr>' +
          '<td class="rank-cell">' + (i + 1) + '</td>' +
          '<td><div class="proto-main">' + esc(c.name) + (c.symbol ? ' <span class="badge" style="background:#13203a;color:#93c5fd">$' + esc(c.symbol) + '</span>' : '') + '</div>' +
            '<div class="proto-sub">' + esc(c.category) + ' &middot; ' + esc(c.chains.slice(0, 3).join(', ')) + '</div></td>' +
          '<td class="r num">' + fmtUsd(c.tvl_usd) + '</td>' +
          '<td class="r num" style="color:var(--accent-emerald);font-weight:700">' + fmtUsd(c.mcap_usd) + '</td>' +
          '<td class="r num">' + (c.mcap_tvl_ratio !== null ? c.mcap_tvl_ratio.toFixed(2) + 'x' : '—') + '</td>' +
          '<td class="r num ' + ((c.change_7d ?? 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(c.change_7d) + '</td>' +
        '</tr>'
      );
    }).join('');

    document.getElementById('board-container').innerHTML =
      '<div style="padding:11px 14px;border-bottom:1px solid var(--border-subtle);color:var(--ink-secondary)">' +
        '<strong>Separated Live-Token Comparables:</strong> These protocols already record a trading token (<code>symbol</code>, <code>gecko_id</code> or <code>mcap_usd</code>) in the snapshot. They are never mixed into the pre-token ranking; their Mcap/TVL ratios calibrate each sector multiple via <code>calibrateSectorComps()</code>.' +
      '</div>' +
      '<table class="radar-table">' +
        '<thead><tr><th>#</th><th>Live Protocol &amp; Ticker</th><th class="r">TVL</th><th class="r">Recorded Market Cap</th><th class="r">Mcap / TVL</th><th class="r">7d Flow</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';
  }

  function renderExcludedTable() {
    const rowsHtml = DATA.excluded.map(function (e, i) {
      return (
        '<tr>' +
          '<td class="rank-cell">' + (i + 1) + '</td>' +
          '<td><div class="proto-main">' + esc(e.name) + '</div><div class="proto-sub"><code>' + esc(e.slug) + '</code></div></td>' +
          '<td>' + esc(e.category) + '</td>' +
          '<td class="r num">' + fmtUsd(e.tvl_usd) + '</td>' +
          '<td class="muted">' + esc(e.reason) + '</td>' +
        '</tr>'
      );
    }).join('');

    document.getElementById('board-container').innerHTML =
      '<div style="padding:11px 14px;border-bottom:1px solid var(--border-subtle);color:var(--ink-secondary)">' +
        '<strong>Separated Non-Launch Wrappers, Bridges &amp; CEX Reserves:</strong> Although these entries carry <code>null</code> token fields in DefiLlama, structural screening excludes centralized exchanges, cross-chain bridges, staked/wrapped assets (e.g. WBTC, staked ETH) and parent-protocol sub-deployments.' +
      '</div>' +
      '<table class="radar-table">' +
        '<thead><tr><th>#</th><th>Excluded Entry</th><th>Category</th><th class="r">Recorded TVL</th><th>Exclusion Rule</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';
  }

  function render() {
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
    document.getElementById('comp-n-label').textContent = DATA.comp_sample_size;
    document.getElementById('comp-prior-label').textContent = DATA.global_comp_median.toFixed(2) + 'x';

    const cats = {};
    const chains = {};
    DATA.rows.forEach(function (r) {
      cats[r.category] = (cats[r.category] || 0) + 1;
      r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
    });

    const catSel = document.getElementById('sel-category');
    Object.keys(cats).sort().forEach(function (c) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c + ' (' + cats[c] + ')';
      catSel.appendChild(opt);
    });

    const chainSel = document.getElementById('sel-chain');
    Object.keys(chains)
      .sort(function (a, b) { return chains[b] - chains[a]; })
      .slice(0, 30)
      .forEach(function (c) {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = c + ' (' + chains[c] + ')';
        chainSel.appendChild(opt);
      });
  }

  function applyQueryPreset() {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('cohort')) state.cohort = sp.get('cohort');
    if (sp.get('category')) state.category = sp.get('category');
    if (sp.get('chain')) state.chain = sp.get('chain');
    if (sp.get('sort')) state.sort = sp.get('sort');
    if (sp.get('q')) state.query = sp.get('q');
    if (sp.get('inflow') === '1') state.signals.inflow = true;
    if (sp.get('lowgas') === '1') state.signals.lowgas = true;
    if (sp.get('mature') === '1') state.signals.mature = true;
    if (sp.get('slug')) state.selectedSlug = sp.get('slug');

    document.getElementById('q-search').value = state.query;
    document.getElementById('sel-category').value = state.category;
    document.getElementById('sel-chain').value = state.chain;
    document.getElementById('sel-sort').value = state.sort;
    syncFilterButtons();
  }

  function syncFilterButtons() {
    document.querySelectorAll('#cohort-pills .pill').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-cohort') === state.cohort);
    });
    document.querySelectorAll('#signal-pills .pill').forEach(function (btn) {
      const sig = btn.getAttribute('data-signal');
      btn.classList.toggle('active', Boolean(state.signals[sig]));
    });
  }

  function bindEvents() {
    document.querySelectorAll('.mode-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.mode = btn.getAttribute('data-mode');
        document.querySelectorAll('.mode-tab').forEach(function (b) {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        render();
      });
    });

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

    document.getElementById('q-search').addEventListener('input', function (e) {
      state.query = e.target.value;
      render();
    });

    document.getElementById('sel-category').addEventListener('change', function (e) {
      state.category = e.target.value;
      render();
    });

    document.getElementById('sel-chain').addEventListener('change', function (e) {
      state.chain = e.target.value;
      render();
    });

    document.getElementById('sel-sort').addEventListener('change', function (e) {
      state.sort = e.target.value;
      render();
    });

    document.getElementById('btn-clear-filters').addEventListener('click', function () {
      state.cohort = 'all';
      state.signals = { inflow: false, lowgas: false, mature: false };
      state.category = '';
      state.chain = '';
      state.query = '';
      state.sort = 'implied_desc';
      document.getElementById('q-search').value = '';
      document.getElementById('sel-category').value = '';
      document.getElementById('sel-chain').value = '';
      document.getElementById('sel-sort').value = 'implied_desc';
      syncFilterButtons();
      render();
    });

    document.getElementById('board-container').addEventListener('click', function (e) {
      if (state.mode !== 'radar') return;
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
      renderRadarTable(filteredRows());
      renderDetailDrawer();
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
      document.getElementById('sl-mult').value = DEFAULTS.multiple_scale;
      document.getElementById('val-mult').textContent = DEFAULTS.multiple_scale.toFixed(2) + 'x';
      document.getElementById('sl-elast').value = DEFAULTS.scale_elasticity;
      document.getElementById('val-elast').textContent = DEFAULTS.scale_elasticity.toFixed(2);
      document.getElementById('sl-growth').value = DEFAULTS.growth_weight;
      document.getElementById('val-growth').textContent = DEFAULTS.growth_weight.toFixed(2);
      document.getElementById('sl-tenure').value = DEFAULTS.tenure_gain;
      document.getElementById('val-tenure').textContent = DEFAULTS.tenure_gain.toFixed(2);
      document.getElementById('sl-airdrop').value = (DEFAULTS.airdrop_pct * 100).toFixed(1);
      document.getElementById('val-airdrop').textContent = (DEFAULTS.airdrop_pct * 100).toFixed(1) + '%';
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
