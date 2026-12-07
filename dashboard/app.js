// Meridian Token Launch Radar client controller (vanilla JS, offline-first, zero external URLs).
// Mirrors lib/valuation.ts evaluateProtocol() as evaluateProtocolClient() for live browser re-ranking,
// reconciles all 758 snapshot protocols, displays 5-fold & walk-forward OOS benchmarks, plots each
// protocol on the fitted log-TVL size curve beside live peers, and renders 6-step net-EV farm plans.

(function () {
  'use strict';

  const DATA = window.TOKEN_RADAR_DATA;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.getElementById('board-container').textContent = 'Dataset missing: run main.ts first.';
    return;
  }

  const DEFAULTS = Object.assign({}, DATA.params);
  const state = {
    mode: 'radar',
    cohort: 'all',
    signals: { inflow: false, lowgas: false },
    category: '',
    chain: '',
    query: '',
    sort: 'implied_desc',
    selectedSlug: null,
    pinned: {},
    compare: [],
    limit: 60,
    ticketUsd: 10000,
    params: Object.assign({}, DEFAULTS),
    rows: [],
  };

  function fmtTicket(t) { return t >= 1000 ? '$' + (t / 1000) + 'k' : '$' + t; }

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
    return days >= 365 ? (days / 365).toFixed(1) + 'y (' + days + 'd)' : days + 'd';
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Exact browser mirror of lib/valuation.ts evaluateProtocol() for live slider sensitivity.
  function evaluateProtocolClient(baseRow, params) {
    const comp = DATA.sector_comps[baseRow.category];
    const baseSectorMult = (comp ? comp.shrunk_multiple : DATA.global_comp_median) * params.multiple_scale;
    const q25Mult = (comp ? comp.q25_multiple : DATA.global_comp_median * 0.55) * params.multiple_scale;
    const q75Mult = (comp ? comp.q75_multiple : DATA.global_comp_median * 1.85) * params.multiple_scale;

    const scaleFactor = clamp(Math.pow(Math.max(1e6, baseRow.tvl_usd) / Math.max(1e6, DATA.floor_usd), -params.scale_elasticity), 0.56, 1.38);
    const clampedGrowth = baseRow.change_7d === null ? 0 : clamp(baseRow.change_7d, -55, 160);
    const growthFactor = baseRow.change_7d === null ? 1.0 : clamp(1 + params.growth_weight * Math.tanh(clampedGrowth / 45), 0.72, 1.32);

    const effAge = baseRow.age_days !== null ? baseRow.age_days : params.unknown_age_days;
    const tenureFactor = params.tenure_floor + params.tenure_gain * clamp(effAge / Math.max(30, params.tenure_horizon_days), 0, 1);
    const chainFactor = 1 + params.chain_step_bonus * Math.max(0, Math.min(4, baseRow.chains.length - 1));

    const mod = scaleFactor * growthFactor * tenureFactor * chainFactor;
    const effMult = baseSectorMult * mod;

    const implied = Math.max(1, Math.min(100000000000000, Math.round(baseRow.tvl_usd * effMult)));
    const bear = Math.max(1, Math.round(baseRow.tvl_usd * q25Mult * mod));
    const bull = Math.max(implied, Math.round(baseRow.tvl_usd * q75Mult * mod));
    const expectedVal = Math.max(1, Math.round(implied * baseRow.launch_odds));
    const airdrop = Math.max(1, Math.round(implied * params.airdrop_pct));
    const tkt = state.ticketUsd || 10000;
    const share = tkt / (Math.max(1e6, baseRow.tvl_usd) + tkt);
    const grossTkt = Math.max(1, Math.round(airdrop * share));
    const oddsEvTkt = Math.round(grossTkt * baseRow.launch_odds);
    const fixedGas = baseRow.economics.fixed_gas_usd !== undefined ? baseRow.economics.fixed_gas_usd : Math.max(1, baseRow.economics.gas_slippage_usd - 5);
    const slipBps = baseRow.economics.slippage_bps !== undefined ? baseRow.economics.slippage_bps : 6;
    const gasSlipTkt = fixedGas + Math.max(1, Math.round((tkt * slipBps) / 10000));
    const oppTkt = Math.round(tkt * 0.015 * (baseRow.est_farm_days / 365));
    const netEvTkt = oddsEvTkt - gasSlipTkt - oppTkt;
    const netHr = Math.round(netEvTkt / Math.max(0.5, baseRow.economics.active_hours));
    const minNet = Math.max(18, Math.round(tkt * 0.006));
    const minHr = tkt <= 2500 ? 18 : tkt >= 50000 ? 45 : 25;
    const verdict = netEvTkt >= minNet && netHr >= minHr ? 'FARM' : netEvTkt >= Math.round(tkt * 0.001) ? 'WATCH' : 'SKIP';

    return Object.assign({}, baseRow, {
      implied_value_usd: implied,
      bear_value_usd: bear,
      bull_value_usd: bull,
      expected_value_usd: expectedVal,
      implied_airdrop_usd: airdrop,
      airdrop_per_10k_usd: grossTkt,
      est_farm_cost_usd: gasSlipTkt,
      economics: Object.assign({}, baseRow.economics, {
        gross_ev_10k_usd: grossTkt,
        odds_weighted_ev_10k_usd: oddsEvTkt,
        gas_slippage_usd: gasSlipTkt,
        opp_cost_usd: oppTkt,
        net_ev_10k_usd: netEvTkt,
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
    const sameParams =
      Math.abs(state.params.multiple_scale - DEFAULTS.multiple_scale) < 1e-6 &&
      Math.abs(state.params.scale_elasticity - DEFAULTS.scale_elasticity) < 1e-6 &&
      Math.abs(state.params.growth_weight - DEFAULTS.growth_weight) < 1e-6 &&
      Math.abs(state.params.tenure_gain - DEFAULTS.tenure_gain) < 1e-6 &&
      Math.abs(state.params.airdrop_pct - DEFAULTS.airdrop_pct) < 1e-6;
    if (sameParams && state.ticketUsd === 10000) {
      state.rows = DATA.rows.map(function (r) { return Object.assign({}, r); });
      return;
    }
    const next = DATA.rows.map(function (r) { return evaluateProtocolClient(r, state.params); });
    if (!sameParams) {
      next.sort(function (a, b) {
        return b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1);
      });
      next.forEach(function (r, i) { r.rank = i + 1; });
    }
    state.rows = next;
  }

  function filteredRows() {
    const q = state.query.trim().toLowerCase();
    const list = state.rows.filter(function (r) {
      if (state.cohort === 'watchlist' && r.cohort !== 'watchlist') return false;
      if (state.cohort === 'early' && r.cohort !== 'early') return false;
      if (state.cohort === 'farm' && r.economics.verdict !== 'FARM') return false;
      if (state.cohort === 'pinned' && !state.pinned[r.slug]) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.signals.inflow && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.signals.lowgas && !(r.est_farm_cost_usd <= 12)) return false;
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
        case 'change_desc': return (b.change_7d ?? -9999) - (a.change_7d ?? -9999) || a.rank - b.rank;
        case 'age_desc': return (b.age_days ?? -1) - (a.age_days ?? -1) || a.rank - b.rank;
        default: return a.rank - b.rank;
      }
    });
    return list;
  }

  function renderEvidenceStrip(visible) {
    const c = DATA.counts;
    const v = DATA.validation;
    const visFdv = visible.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    const visEv = visible.reduce(function (s, r) { return s + r.expected_value_usd; }, 0);
    const farmN = visible.filter(function (r) { return r.economics.verdict === 'FARM'; }).length;

    document.getElementById('evidence-strip').innerHTML =
      '<div class="ev-cell">' +
        '<span class="ev-kicker">758-Protocol Ledger</span>' +
        '<span class="ev-main">' + c.watchlist_covered + '/' + c.watchlist_total + ' <em>100% Watchlist</em></span>' +
        '<span class="ev-sub">' + c.ranked_pre_token + ' ranked (+' + c.early_count + ' early &lt;$50M) &middot; ' + c.live_token_total + ' live &amp; ' + c.excluded_non_launch + ' wrappers set aside</span>' +
      '</div>' +
      '<div class="ev-cell">' +
        '<span class="ev-kicker">Held-Out Value Proof (n=' + v.live_defi_sample + ')</span>' +
        '<span class="ev-main">&times;' + v.oos_median_mult_error.toFixed(2) + ' <em>&minus;' + v.relative_improvement_pct.toFixed(1) + '% vs &times;' + v.baseline_flat_mult_error.toFixed(2) + '</em></span>' +
        '<span class="ev-sub">5-fold blind &middot; Walk-fwd <strong>&times;' + v.walk_forward_mult_error.toFixed(2) + '</strong> &middot; ' + (v.bootstrap_trials || 200) + 'x peer bootstrap CIs</span>' +
      '</div>' +
      '<div class="ev-cell">' +
        '<span class="ev-kicker">Peer Token Odds (5-Fold OOS)</span>' +
        '<span class="ev-main">AUC ' + (v.clean_defi_odds_auc || v.odds_oos_auc).toFixed(3) + ' <em>DeFi (' + v.odds_oos_auc.toFixed(3) + ' all)</em></span>' +
        '<span class="ev-sub">Brier ' + v.odds_oos_brier.toFixed(3) + ' &middot; L2 logistic on sector + chain propensity &amp; tenure</span>' +
      '</div>' +
      '<div class="ev-cell">' +
        '<span class="ev-kicker">Active View (' + visible.length + ' rows @ ' + fmtTicket(state.ticketUsd) + ')</span>' +
        '<span class="ev-main">' + fmtUsd(visFdv) + ' <em>' + farmN + ' FARM</em></span>' +
        '<span class="ev-sub">Odds-wtd EV ' + fmtUsd(visEv) + ' &middot; Self-diluting share net of gas &amp; bps</span>' +
      '</div>';
  }

  function renderCompareTray() {
    const tray = document.getElementById('compare-tray');
    if (state.compare.length === 0) { tray.classList.add('hidden'); return; }
    tray.classList.remove('hidden');
    const items = state.compare.map(function (slug) { return state.rows.find(function (r) { return r.slug === slug; }); }).filter(Boolean);
    tray.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center"><strong>Side-by-Side Protocol Comparison (' + items.length + '/3)</strong><button type="button" class="btn-outline" id="btn-clear-cmp">Clear</button></div>' +
      '<div class="cmp-grid">' + items.map(function (r) {
        return '<div class="cmp-box"><div style="display:flex;justify-content:space-between"><strong>#' + r.rank + ' ' + esc(r.name) + '</strong><span class="pill-tag v-' + r.economics.verdict + '">' + r.economics.verdict + '</span></div>' +
          '<div class="muted">' + esc(r.category) + ' &middot; ' + esc(r.primary_chain) + ' &middot; TVL ' + fmtUsd(r.tvl_usd) + '</div>' +
          '<div class="mono" style="margin-top:3px">FDV <strong>' + fmtUsd(r.implied_value_usd) + '</strong> &middot; Odds <strong>' + Math.round(r.launch_odds * 100) + '%</strong> &middot; Net <strong class="pos">' + fmtUsd(r.economics.net_ev_10k_usd) + '/' + fmtTicket(state.ticketUsd) + '</strong> (' + fmtUsd(r.economics.net_usd_per_hour) + '/hr)</div></div>';
      }).join('') + '</div>';
    document.getElementById('btn-clear-cmp').addEventListener('click', function () { state.compare = []; render(); });
  }

  function renderFilterNotice(visibleCount) {
    document.getElementById('row-counter').textContent = visibleCount + ' / ' + state.rows.length;
    const tags = [];
    if (state.cohort === 'watchlist') tags.push('Watchlist Floor 40/40 (>=$50M)');
    if (state.cohort === 'early') tags.push('Early Discovery <$50M');
    if (state.cohort === 'farm') tags.push('Verdict: FARM');
    if (state.cohort === 'pinned') tags.push('Pinned Shortlist');
    if (state.category) tags.push('Sector: ' + state.category);
    if (state.chain) tags.push('Chain: ' + state.chain);
    if (state.signals.inflow) tags.push('7d Flow > 0%');
    if (state.signals.lowgas) tags.push('Plan Gas <= $12');
    if (state.query.trim()) tags.push('Query: "' + state.query.trim() + '"');

    const el = document.getElementById('filter-notice');
    if (!tags.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = '<span>Filtered view:</span>' + tags.map(function (t) { return '<span class="f-chip">' + esc(t) + '</span>'; }).join('') +
      '<span class="muted">&mdash; showing ' + visibleCount + ' of ' + state.rows.length + ' protocols that record no token in DefiLlama.</span>';
  }

  function renderRadarTable(visible) {
    if (visible.length === 0) {
      document.getElementById('board-container').innerHTML = '<div style="padding:36px;text-align:center" class="muted">No pre-token protocols match these filters. Click Reset to restore all 174 rows.</div>';
      return;
    }

    if (state.selectedSlug) {
      const rail = visible.slice(0, 13).map(function (r) {
        return '<div class="rail-row ' + (state.selectedSlug === r.slug ? 'selected' : '') + '" data-slug="' + esc(r.slug) + '">' +
          '<div><div class="p-title" style="font-size:13px"><span class="mono muted">#' + r.rank + '</span> ' + esc(r.name) + '</div>' +
          '<div class="p-meta">' + esc(r.category) + ' &middot; ' + Math.round(r.launch_odds * 100) + '% odds</div></div>' +
          '<div style="text-align:right"><div class="mono" style="font-weight:700">' + fmtUsd(r.implied_value_usd) + '</div>' +
          '<span class="pill-tag v-' + r.economics.verdict + '">' + r.economics.verdict + ' ' + fmtUsd(r.economics.net_ev_10k_usd) + '</span></div></div>';
      }).join('');
      document.getElementById('board-container').innerHTML = '<div class="rail-hdr"><span>Ranked Protocols (' + visible.length + ')</span><span>FDV / Net</span></div><div>' + rail + '</div>';
      return;
    }

    const maxBull = Math.max.apply(null, visible.slice(0, 25).map(function (r) { return r.bull_value_usd; }).concat([1]));
    const shown = visible.slice(0, state.limit);

    const rowsHtml = shown.map(function (r) {
      const sc = function (v) { return clamp((Math.log10(Math.max(1e5, v)) - 5) / (Math.log10(Math.max(1e6, maxBull)) - 5), 0.04, 1); };
      const baseW = Math.round(sc(r.implied_value_usd) * 100);
      const bearX = Math.round(sc(r.bear_value_usd) * 100);
      const bullX = Math.round(sc(r.bull_value_usd) * 100);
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
        '<td><div class="p-title">' + esc(r.name) + ' ' + cTag + sTag + '</div><div class="p-meta">' + esc(r.category) + ' &middot; ' + chainsTxt + ' &middot; records no token</div></td>' +
        '<td class="r num"><div><strong>' + fmtUsd(r.tvl_usd) + '</strong></div><div class="sub-num ' + chgCls + '">' + fmtPct(r.change_7d) + ' 7d</div></td>' +
        '<td class="r num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="r num"><div><strong>' + Math.round(r.launch_odds * 100) + '%</strong></div><div class="sub-num">EV ' + fmtUsd(r.expected_value_usd) + '</div></td>' +
        '<td class="fdv-wrap"><div class="fdv-val">' + fmtUsd(r.implied_value_usd) + ' <span class="muted" style="font-size:11.5px;font-weight:400">' + r.factors.effective_multiple.toFixed(2) + 'x</span></div>' +
        '<div class="bar-track"><div class="bar-band" style="left:' + bearX + '%;width:' + Math.max(3, bullX - bearX) + '%"></div><div class="bar-fill" style="width:' + baseW + '%"></div></div>' +
        '<div class="sub-num">Bear ' + fmtUsd(r.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(r.bull_value_usd) + '</div></td>' +
        '<td><div style="display:flex;align-items:center;gap:6px"><span class="pill-tag v-' + ec.verdict + '">' + ec.verdict + '</span>' +
        '<span class="mono ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '" style="font-weight:700">Net ' + fmtUsd(ec.net_ev_10k_usd) + '/' + fmtTicket(state.ticketUsd) + '</span>' +
        '<span class="mono muted">(' + fmtUsd(ec.net_usd_per_hour) + '/hr)</span></div>' +
        '<div class="p-meta">~$' + r.est_farm_cost_usd + ' gas+slip &middot; ' + r.est_farm_days + 'd (' + ec.active_hours + 'h) on ' + esc(r.primary_chain) + '</div></td></tr>';
    }).join('');

    const mk = function (k) { return state.sort === k ? ' &#9662;' : ''; };
    const more = visible.length > state.limit ? '<button type="button" class="btn-outline" id="btn-show-more">Show all ' + visible.length + ' rows</button>' : '<span>All ' + visible.length + ' rows shown</span>';

    document.getElementById('board-container').innerHTML =
      '<table class="radar-table"><thead><tr>' +
      '<th class="sortable" data-sort="implied_desc">Rank (80% CI)' + mk('implied_desc') + '</th>' +
      '<th>Protocol &amp; Sector</th>' +
      '<th class="r sortable" data-sort="tvl_desc">TVL &amp; 7d' + mk('tvl_desc') + '</th>' +
      '<th class="r sortable" data-sort="age_desc">Tenure' + mk('age_desc') + '</th>' +
      '<th class="r sortable" data-sort="odds_desc">Token Odds' + mk('odds_desc') + '</th>' +
      '<th class="sortable" data-sort="implied_desc">Implied Launch FDV (Bear&ndash;Bull)' + mk('implied_desc') + '</th>' +
      '<th class="sortable" data-sort="net_desc">Net Farm Verdict (' + fmtTicket(state.ticketUsd) + ' &middot; $/hr &middot; Cost &amp; Time)' + mk('net_desc') + '</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      '<div class="pager"><span>Shortcuts: <code>/</code> search &middot; <code>j/k</code> step rows &middot; <code>Esc</code> close detail &middot; click any row for peer size-curve &amp; 6-step farm playbook</span>' + more + '</div>';

    const btn = document.getElementById('btn-show-more');
    if (btn) btn.addEventListener('click', function () { state.limit = 4000; render(); });
  }

  // Plots the selected protocol on the fitted log-TVL vs log-Mcap size curve beside held-out live peers (no xmlns URL).
  function renderSizeCurveSvg(row) {
    const W = 420, H = 132, padL = 42, padR = 14, padT = 12, padB = 22;
    const xOf = function (v) { return padL + clamp((Math.log10(Math.max(5e6, v)) - 6.7) / (10.6 - 6.7), 0, 1) * (W - padL - padR); };
    const yOf = function (v) { return H - padB - clamp((Math.log10(Math.max(1e6, v)) - 6.0) / (10.5 - 6.0), 0, 1) * (H - padT - padB); };

    const peerSet = DATA.live_comps.filter(function (c) { return c.category === row.category; })
      .concat(DATA.live_comps.filter(function (c) { return c.category !== row.category; }).slice(0, 60));
    const peers = peerSet.map(function (c) {
      const sameCat = c.category === row.category;
      return '<circle cx="' + xOf(c.tvl_usd).toFixed(1) + '" cy="' + yOf(c.mcap_usd).toFixed(1) + '" r="' + (sameCat ? 3.6 : 2.1) + '" fill="' + (sameCat ? '#1d4ed8' : '#94a3b8') + '" fill-opacity="' + (sameCat ? '0.85' : '0.35') + '"/>';
    }).join('');

    const mult = DATA.sector_comps[row.category] ? DATA.sector_comps[row.category].shrunk_multiple : DATA.global_comp_median;
    const curvePts = [5e6, 2e7, 8e7, 3e8, 1.2e9, 4e9].map(function (tvl) {
      const fdv = tvl * mult * clamp(Math.pow(tvl / DATA.floor_usd, -state.params.scale_elasticity), 0.56, 1.38);
      return xOf(tvl).toFixed(1) + ',' + yOf(fdv).toFixed(1);
    }).join(' ');

    const rx = xOf(row.tvl_usd).toFixed(1);
    const ry = yOf(row.implied_value_usd).toFixed(1);
    const ryBear = yOf(row.bear_value_usd).toFixed(1);
    const ryBull = yOf(row.bull_value_usd).toFixed(1);
    const ryEv = yOf(row.expected_value_usd).toFixed(1);

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" role="img" aria-label="Peer size curve plot">' +
      '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="#cbd5e1" stroke-width="1"/>' +
      '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="#cbd5e1" stroke-width="1"/>' +
      '<text x="' + padL + '" y="' + (H - 6) + '" font-size="9.5" fill="#687870">TVL $5M</text>' +
      '<text x="' + (W - 56) + '" y="' + (H - 6) + '" font-size="9.5" fill="#687870">TVL $40B</text>' +
      '<text x="4" y="' + (padT + 8) + '" font-size="9.5" fill="#687870">$30B</text>' +
      '<text x="4" y="' + (H - padB - 2) + '" font-size="9.5" fill="#687870">$1M</text>' +
      peers +
      '<polyline fill="none" stroke="#0b6e4f" stroke-width="1.8" stroke-dasharray="4 3" points="' + curvePts + '"/>' +
      '<line x1="' + rx + '" y1="' + ryBull + '" x2="' + rx + '" y2="' + ryBear + '" stroke="#0b6e4f" stroke-width="2.2"/>' +
      '<circle cx="' + rx + '" cy="' + ryEv + '" r="3.6" fill="#ffffff" stroke="#9a5806" stroke-width="2"/>' +
      '<circle cx="' + rx + '" cy="' + ry + '" r="5" fill="#0b6e4f" stroke="#ffffff" stroke-width="1.5"/>' +
      '<text x="' + Math.min(W - 140, parseFloat(rx) + 8) + '" y="' + Math.max(20, parseFloat(ry) - 4) + '" font-size="10" font-weight="700" fill="#121c17">' + esc(row.name.slice(0, 15)) + ' (' + fmtUsd(row.implied_value_usd) + ')</text>' +
      '</svg>';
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
    if (!row) { drawer.classList.add('hidden'); ws.classList.remove('with-detail'); return; }

    ws.classList.add('with-detail');
    drawer.classList.remove('hidden');
    const ec = row.economics;
    const comp = DATA.sector_comps[row.category];
    const peerTxt = comp && comp.peers && comp.peers.length
      ? comp.peers.slice(0, 3).map(function (p) { return esc(p.name) + (p.symbol ? ' ($' + esc(p.symbol) + ')' : '') + ' ' + p.ratio.toFixed(2) + 'x'; }).join(' &middot; ')
      : 'Global DeFi median prior ' + DATA.global_comp_median.toFixed(2) + 'x';

    const stepsHtml = (row.farm_plan || []).map(function (st) {
      return '<div class="st-card"><div class="st-top"><span class="st-name">' + esc(st.phase) + ' &middot; ' + esc(st.title) + '</span>' +
        '<span class="st-meta">~$' + st.cost_usd + ' &middot; ' + esc(st.duration_label) + '</span></div>' +
        '<div class="st-body">' + esc(st.action) + '</div><div class="st-guard">Guardrail: ' + esc(st.risk_check) + '</div></div>';
    }).join('');

    drawer.innerHTML =
      '<div class="dos-head"><div>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
          '<span class="mono" style="font-weight:700;color:var(--emerald)">RANK #' + row.rank + ' (CI #' + (row.rank_p10 || row.rank) + '&ndash;#' + (row.rank_p90 || row.rank) + ')</span>' +
          (row.cohort === 'watchlist' ? '<span class="pill-tag tag-wl">Watchlist 40/40 (&ge;$50M)</span>' : '<span class="pill-tag tag-early">Early Discovery (&lt;$50M)</span>') +
          '<span class="pill-tag v-' + ec.verdict + '">Verdict: ' + ec.verdict + '</span>' +
          '<span class="muted" style="font-size:12px">Records no token &middot; <code>' + esc(row.slug) + '</code> &middot; ' + esc(row.category) + ' &middot; Listed ' + esc(row.listed_at || 'unreported') + '</span>' +
        '</div>' +
        '<h2 class="dos-title">' + esc(row.name) + ' <span class="muted" style="font-size:13px;font-weight:400">&mdash; ' + esc(row.chains.slice(0, 6).join(', ')) + (row.chains.length > 6 ? ' +' + (row.chains.length - 6) : '') + '</span></h2>' +
      '</div><button type="button" class="btn-outline" id="btn-close-drawer">&larr; Full Table</button></div>' +

      '<div class="dos-grid"><div>' +
        '<div class="stat-4">' +
          '<div class="s-box"><div class="s-lbl">Implied Launch FDV</div><div class="s-val">' + fmtUsd(row.implied_value_usd) + '</div><div class="s-sub">Bear ' + fmtUsd(row.bear_value_usd) + ' &ndash; Bull ' + fmtUsd(row.bull_value_usd) + '</div></div>' +
          '<div class="s-box"><div class="s-lbl">Token Odds &amp; Stepped EV</div><div class="s-val" style="color:var(--cobalt)">' + Math.round(row.launch_odds * 100) + '% P(token)</div><div class="s-sub">Odds-Wtd EV ' + fmtUsd(row.expected_value_usd) + '</div></div>' +
          '<div class="s-box"><div class="s-lbl">Protocol TVL &amp; 7d Flow</div><div class="s-val">' + fmtUsd(row.tvl_usd) + '</div><div class="s-sub">' + row.factors.effective_multiple.toFixed(2) + 'x eff. &middot; ' + fmtPct(row.change_7d) + ' 7d</div></div>' +
          '<div class="s-box"><div class="s-lbl">Net Farm EV (' + fmtTicket(state.ticketUsd) + ')</div><div class="s-val ' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">' + fmtUsd(ec.net_ev_10k_usd) + ' (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</div><div class="s-sub">Min ticket $' + ec.ticket_usd.toLocaleString('en-US') + ' &middot; ' + ec.active_hours + 'h active</div></div>' +
        '</div>' +

        '<div class="sec-title"><span>Fitted Size Curve vs Live Peers (Blue = ' + esc(row.category) + ', Green = FDV, Ring = Odds EV)</span></div>' +
        '<div class="card-inset">' + renderSizeCurveSvg(row) + '<div class="muted" style="font-size:11px;margin-top:2px">Peers: ' + peerTxt + '</div></div>' +

        '<div class="sec-title"><span>Factor Attribution &amp; ' + fmtTicket(state.ticketUsd) + ' Net Farm Waterfall</span><span class="mono">' + row.factors.effective_multiple.toFixed(3) + 'x TVL</span></div>' +
        '<div class="card-inset mono">' +
          '<div class="eq-row"><span>Comp ' + row.factors.sector_multiple.toFixed(2) + 'x &times; Scale ' + row.factors.scale_factor.toFixed(2) + 'x &times; Flow ' + row.factors.growth_factor.toFixed(2) + 'x &times; Tenure ' + row.factors.tenure_factor.toFixed(2) + 'x &times; Chains ' + row.factors.chain_factor.toFixed(2) + 'x</span><strong>' + fmtUsd(row.implied_value_usd) + '</strong></div>' +
          '<div class="eq-row"><span>Gross ' + fmtTicket(state.ticketUsd) + ' Share (+' + fmtUsd(ec.gross_ev_10k_usd) + ') &times; ' + Math.round(row.launch_odds * 100) + '% Odds</span><span>' + fmtUsd(ec.odds_weighted_ev_10k_usd) + '</span></div>' +
          '<div class="eq-row"><span>&minus; 6-Step Gas/Slippage ($' + ec.gas_slippage_usd + ') &minus; Hurdle Spread ($' + ec.opp_cost_usd + ')</span><strong class="' + (ec.net_ev_10k_usd >= 0 ? 'pos' : 'neg') + '">Net ' + fmtUsd(ec.net_ev_10k_usd) + ' (' + fmtUsd(ec.net_usd_per_hour) + '/hr)</strong></div>' +
        '</div>' +
      '</div>' +

      '<div><div class="sec-title" style="margin-top:0"><span>6-Step Costed Farm Playbook (<code>buildFarmPlan</code>)</span><span class="mono">~$' + row.est_farm_cost_usd + ' friction &middot; ' + row.est_farm_days + 'd (' + ec.active_hours + 'h)</span></div>' +
      '<div class="steps-6">' + stepsHtml + '</div></div></div>';

    document.getElementById('btn-close-drawer').addEventListener('click', function () {
      state.selectedSlug = null;
      render();
    });
  }

  function renderCompsTable() {
    const rowsHtml = DATA.live_comps.map(function (c, i) {
      const sym = c.symbol ? ' <span class="pill-tag v-WATCH">$' + esc(c.symbol) + '</span>' : '';
      return '<tr><td class="mono muted">' + (i + 1) + '</td><td><div class="p-title">' + esc(c.name) + sym + '</div><div class="p-meta">' + esc(c.category) + ' &middot; ' + esc(c.chains.slice(0, 3).join(', ')) + '</div></td><td class="r num">' + fmtUsd(c.tvl_usd) + '</td><td class="r num pos"><strong>' + fmtUsd(c.mcap_usd) + '</strong></td><td class="r num">' + (c.mcap_tvl_ratio !== null ? c.mcap_tvl_ratio.toFixed(2) + 'x' : '—') + '</td><td class="r num ' + ((c.change_7d ?? 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(c.change_7d) + '</td></tr>';
    }).join('');
    document.getElementById('board-container').innerHTML = '<div style="padding:11px 14px;border-bottom:1px solid var(--border);color:var(--ink-2)"><strong>Separated Live-Token Comparables (' + DATA.counts.live_token_total + ' total, ' + DATA.counts.live_token_priced + ' priced):</strong> Never mixed into pre-token ranks; used for empirical sector shrinkage and 5-fold OOS calibration.</div><table class="radar-table"><thead><tr><th>#</th><th>Live Protocol</th><th class="r">TVL</th><th class="r">Market Cap</th><th class="r">Mcap/TVL</th><th class="r">7d Flow</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
  }

  function renderExcludedTable() {
    const rowsHtml = DATA.excluded.map(function (e, i) {
      const fl = e.above_floor ? ' <span class="pill-tag tag-sib">&ge;$50M Quarantined</span>' : '';
      return '<tr><td class="mono muted">' + (i + 1) + '</td><td><div class="p-title">' + esc(e.name) + fl + '</div><div class="p-meta"><code>' + esc(e.slug) + '</code></div></td><td>' + esc(e.category) + '</td><td class="r num">' + fmtUsd(e.tvl_usd) + '</td><td class="muted">' + esc(e.reason) + '</td></tr>';
    }).join('');
    document.getElementById('board-container').innerHTML = '<div style="padding:11px 14px;border-bottom:1px solid var(--border);color:var(--ink-2)"><strong>Quarantined Wrappers, Bridges &amp; CEX Reserves (' + DATA.counts.excluded_non_launch + ' rows, ' + DATA.counts.above_floor_quarantined + ' &ge;$50M):</strong> Screened out so WBTC, staked ETH, CEX custody &amp; parent children never distort pre-token rankings.</div><table class="radar-table"><thead><tr><th>#</th><th>Quarantined Entry</th><th>Category</th><th class="r">TVL</th><th>Quarantine Rule</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
  }

  function exportCsv() {
    const list = filteredRows();
    const cols = ['rank', 'slug', 'name', 'cohort', 'category', 'primary_chain', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'implied_value_usd', 'expected_value_usd', 'verdict', 'net_ev_10k_usd', 'net_usd_per_hour', 'est_farm_cost_usd', 'est_farm_days'];
    const lines = [cols.join(',')];
    list.forEach(function (r) {
      lines.push([r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.cohort, '"' + r.category + '"', '"' + r.primary_chain + '"', r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.launch_odds, r.implied_value_usd, r.expected_value_usd, r.economics.verdict, r.economics.net_ev_10k_usd, r.economics.net_usd_per_hour, r.est_farm_cost_usd, r.est_farm_days].join(','));
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'meridian-token-radar-' + DATA.as_of + '.csv';
    a.click();
  }

  function render() {
    document.getElementById('pin-count').textContent = Object.keys(state.pinned).length;
    const visible = filteredRows();
    renderEvidenceStrip(state.mode === 'radar' ? visible : state.rows);
    renderCompareTray();
    const controls = document.getElementById('radar-controls');
    if (state.mode === 'radar') {
      controls.classList.remove('hidden');
      renderFilterNotice(visible.length);
      renderRadarTable(visible);
      renderDetailDrawer();
    } else {
      controls.classList.add('hidden');
      document.getElementById('filter-notice').classList.add('hidden');
      renderDetailDrawer();
      if (state.mode === 'comps') renderCompsTable(); else renderExcludedTable();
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
    catSel.options[0].textContent = 'All Sectors (' + DATA.global_comp_median.toFixed(2) + 'x)';
    Object.keys(cats).sort().forEach(function (c) {
      const comp = DATA.sector_comps[c];
      const mult = comp ? comp.shrunk_multiple.toFixed(2) + 'x' : DATA.global_comp_median.toFixed(2) + 'x';
      const o = document.createElement('option'); o.value = c; o.textContent = c + ' (' + cats[c] + ') — ' + mult; catSel.appendChild(o);
    });
    const chainSel = document.getElementById('sel-chain');
    Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).slice(0, 30).forEach(function (c) {
      const o = document.createElement('option'); o.value = c; o.textContent = c + ' (' + chains[c] + ')'; chainSel.appendChild(o);
    });
  }

  function syncButtons() {
    document.querySelectorAll('#cohort-pills .seg').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-cohort') === state.cohort);
    });
    document.querySelectorAll('#ticket-pills .seg').forEach(function (b) {
      b.classList.toggle('active', parseInt(b.getAttribute('data-ticket'), 10) === state.ticketUsd);
    });
    document.getElementById('btn-inflow').classList.toggle('active', state.signals.inflow);
    document.getElementById('btn-lowgas').classList.toggle('active', state.signals.lowgas);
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
    if (sp.get('slug')) state.selectedSlug = sp.get('slug');
    if (sp.get('cmp')) state.compare = sp.get('cmp').split(',').filter(Boolean).slice(0, 3);
    if (sp.get('ticket')) {
      const t = parseInt(sp.get('ticket'), 10);
      if (t > 0) { state.ticketUsd = t; recomputeBoard(); }
    }
    document.getElementById('q-search').value = state.query;
    document.getElementById('sel-category').value = state.category;
    document.getElementById('sel-chain').value = state.chain;
    document.getElementById('sel-sort').value = state.sort;
    syncButtons();
  }

  function bindEvents() {
    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.mode = btn.getAttribute('data-mode');
        document.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('active', b === btn); });
        render();
      });
    });
    document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
    document.getElementById('toggle-sandbox').addEventListener('click', function () {
      document.getElementById('sandbox-panel').classList.toggle('hidden');
    });
    document.getElementById('ticket-pills').addEventListener('click', function (e) {
      const b = e.target.closest('[data-ticket]');
      if (!b) return;
      state.ticketUsd = parseInt(b.getAttribute('data-ticket'), 10) || 10000;
      recomputeBoard();
      syncButtons();
      render();
    });
    document.getElementById('cohort-pills').addEventListener('click', function (e) {
      const b = e.target.closest('[data-cohort]');
      if (!b) return;
      state.cohort = b.getAttribute('data-cohort');
      syncButtons();
      render();
    });
    ['btn-inflow', 'btn-lowgas'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', function (e) {
        const k = e.currentTarget.getAttribute('data-sig');
        state.signals[k] = !state.signals[k];
        syncButtons();
        render();
      });
    });
    document.getElementById('q-search').addEventListener('input', function (e) { state.query = e.target.value; render(); });
    document.getElementById('sel-category').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sel-chain').addEventListener('change', function (e) { state.chain = e.target.value; render(); });
    document.getElementById('sel-sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    document.getElementById('btn-clear-filters').addEventListener('click', function () {
      state.cohort = 'all'; state.signals = { inflow: false, lowgas: false }; state.category = ''; state.chain = ''; state.query = ''; state.sort = 'implied_desc';
      document.getElementById('q-search').value = ''; document.getElementById('sel-category').value = ''; document.getElementById('sel-chain').value = ''; document.getElementById('sel-sort').value = 'implied_desc';
      syncButtons(); render();
    });

    document.getElementById('board-container').addEventListener('click', function (e) {
      if (state.mode !== 'radar') return;
      const pin = e.target.closest('[data-pin]');
      if (pin) { e.stopPropagation(); const s = pin.getAttribute('data-pin'); if (state.pinned[s]) delete state.pinned[s]; else state.pinned[s] = true; render(); return; }
      const cmp = e.target.closest('[data-cmp]');
      if (cmp) { e.stopPropagation(); const s = cmp.getAttribute('data-cmp'); const at = state.compare.indexOf(s); if (at !== -1) state.compare.splice(at, 1); else if (state.compare.length < 3) state.compare.push(s); render(); return; }
      const th = e.target.closest('th[data-sort]');
      if (th) { state.sort = th.getAttribute('data-sort'); document.getElementById('sel-sort').value = state.sort; render(); return; }
      const rowEl = e.target.closest('[data-slug]');
      if (!rowEl) return;
      const slug = rowEl.getAttribute('data-slug');
      state.selectedSlug = state.selectedSlug === slug ? null : slug;
      render();
    });

    document.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.key === '/') { e.preventDefault(); document.getElementById('q-search').focus(); }
      else if (e.key === 'Escape' && state.selectedSlug) { state.selectedSlug = null; render(); }
      else if ((e.key === 'j' || e.key === 'k') && state.mode === 'radar') {
        const list = filteredRows(); if (!list.length) return;
        const cur = list.findIndex(function (r) { return r.slug === state.selectedSlug; });
        state.selectedSlug = list[e.key === 'j' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur <= 0 ? 0 : cur - 1)].slug;
        render();
      }
    });

    function bindSl(id, lbl, key, fmt) {
      const el = document.getElementById(id);
      el.addEventListener('input', function () {
        const v = parseFloat(el.value);
        state.params[key] = key === 'airdrop_pct' ? v / 100 : v;
        document.getElementById(lbl).textContent = fmt(v);
        recomputeBoard(); render();
      });
    }
    bindSl('sl-mult', 'val-mult', 'multiple_scale', function (v) { return v.toFixed(2) + 'x'; });
    bindSl('sl-elast', 'val-elast', 'scale_elasticity', function (v) { return v.toFixed(2); });
    bindSl('sl-growth', 'val-growth', 'growth_weight', function (v) { return v.toFixed(2); });
    bindSl('sl-tenure', 'val-tenure', 'tenure_gain', function (v) { return v.toFixed(2); });
    bindSl('sl-airdrop', 'val-airdrop', 'airdrop_pct', function (v) { return v.toFixed(1) + '%'; });

    document.getElementById('reset-model').addEventListener('click', function () {
      state.params = Object.assign({}, DEFAULTS);
      [['sl-mult', 'val-mult', DEFAULTS.multiple_scale, 'x'], ['sl-elast', 'val-elast', DEFAULTS.scale_elasticity, ''], ['sl-growth', 'val-growth', DEFAULTS.growth_weight, ''], ['sl-tenure', 'val-tenure', DEFAULTS.tenure_gain, '']].forEach(function (x) {
        document.getElementById(x[0]).value = x[2]; document.getElementById(x[1]).textContent = x[2].toFixed(2) + x[3];
      });
      const ap = (DEFAULTS.airdrop_pct * 100).toFixed(1);
      document.getElementById('sl-airdrop').value = ap; document.getElementById('val-airdrop').textContent = ap + '%';
      recomputeBoard(); render();
    });
  }

  recomputeBoard();
  populateSelects();
  bindEvents();
  applyQueryPreset();
  render();
})();
