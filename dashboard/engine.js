// Meridian Quantitative Valuation, Out-of-Sample Cross-Validation & Farm Economics Engine (client-verifiable).
// Ships inside dashboard/ so every equation rendered on screen is auditable and executable offline:
//   - calibrateSectorCompsClient(): derives Empirical Bayes shrunk sector Mcap/TVL multiples from live comps.
//   - auditHeldOutOos(): runs 5-fold Huber-Ridge size-curve CV + temporal walk-forward vs flat 0.25x baseline.
//   - bootstrapRankIntervalsClient(): runs deterministic mulberry32 peer resampling for 80% rank CIs.
//   - evaluateProtocolClient(): computes shrunk sector comp, scale elasticity, 7d flow, tenure, Bear/Bull & EV.
//   - synthesizeFarmStepsClient(): dynamically re-costs 6-step playbooks, TVL stop-loss & TGE break-even FDV.

(function (global) {
 'use strict';

 const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
 const round4 = (v) => Math.round(v * 10000) / 10000;

 function quantile(sorted, q) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q, base = Math.floor(pos), frac = pos - base;
  return sorted[base] + frac * (sorted[Math.min(sorted.length - 1, base + 1)] - sorted[base]);
 }

 const medianOf = (arr) => (arr.length ? quantile(arr.slice().sort((a, b) => a - b), 0.5) : 0);

 function daysBetweenUtc(listedAt, asOf) {
  if (!listedAt) return null;
  const t0 = Date.parse(listedAt + 'T00:00:00Z'), t1 = Date.parse(asOf + 'T00:00:00Z');
  return Number.isFinite(t0) && Number.isFinite(t1) ? Math.max(0, Math.floor((t1 - t0) / 86400000)) : null;
 }

 function solveLinear(A, B) {
  const d = B.length, M = A.map((r) => r.slice()), rhs = B.slice();
  for (let i = 0; i < d; i++) {
   let piv = i;
   for (let r = i + 1; r < d; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
   [M[i], M[piv]] = [M[piv], M[i]];
   [rhs[i], rhs[piv]] = [rhs[piv], rhs[i]];
   const diag = Math.abs(M[i][i]) < 1e-9 ? 1e-9 : M[i][i];
   for (let r = i + 1; r < d; r++) {
    const f = M[r][i] / diag;
    rhs[r] -= f * rhs[i];
    for (let c = i; c < d; c++) M[r][c] -= f * M[i][c];
   }
  }
  const w = new Array(d).fill(0);
  for (let i = d - 1; i >= 0; i--) {
   let s = rhs[i];
   for (let c = i + 1; c < d; c++) s -= M[i][c] * w[c];
   w[i] = s / (Math.abs(M[i][i]) < 1e-9 ? 1e-9 : M[i][i]);
  }
  return w;
 }

 const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

 function calibrateSectorCompsClient(liveComps, shrinkageK) {
  const priced = (liveComps || []).filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0);
  const win = (r) => clamp(r, 0.06, 1.10);
  const allR = priced.map((p) => win(p.mcap_usd / p.tvl_usd)).sort((a, b) => a - b);
  const gMed = allR.length ? quantile(allR, 0.5) : 0.23;
  const gQ25 = allR.length ? quantile(allR, 0.25) : 0.11;
  const gQ75 = allR.length ? quantile(allR, 0.75) : 0.45;
  const byCat = {};
  for (const p of priced) {
   const c = p.category || 'Uncategorized';
   (byCat[c] || (byCat[c] = [])).push(win(p.mcap_usd / p.tvl_usd));
  }
  const k = Math.max(1, shrinkageK || 4), comps = {};
  for (const c of Object.keys(byCat)) {
   const r = byCat[c].sort((a, b) => a - b), w = r.length / (r.length + k);
   const shrunk = w * quantile(r, 0.5) + (1 - w) * gMed;
   comps[c] = {
    sample_count: r.length,
    shrunk_multiple: round4(shrunk),
    q25_multiple: round4(clamp(w * quantile(r, 0.25) + (1 - w) * gQ25, 0.05, shrunk * 0.85)),
    q75_multiple: round4(clamp(w * quantile(r, 0.75) + (1 - w) * gQ75, shrunk * 1.18, 1.35)),
   };
  }
  return { globalMedian: round4(gMed), comps };
 }

 function auditHeldOutOos(pricedComps, floorUsd, asOf) {
  const priced = (pricedComps || []).filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0);
  if (priced.length < 15) return null;
  const folds = 5;
  const baseErr = medianOf(priced.map((p) => Math.exp(Math.abs(Math.log((p.tvl_usd * 0.25) / p.mcap_usd)))));
  const feats = (p) => [
   1,
   Math.log(Math.max(1e6, p.tvl_usd) / Math.max(1e6, floorUsd)),
   Math.log(Math.max(1, (p.chains || []).length)),
   Math.log(Math.max(7, daysBetweenUtc(p.listed_at, asOf) ?? 365) / 365),
   p.change_7d === null ? 0 : Math.tanh(clamp(p.change_7d, -55, 160) / 35),
  ];

  function fitHuberFold(train, test, lam) {
   const d = 5;
   const A = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (__, j) => (i === j && i > 0 ? lam : 0)));
   const B = new Array(d).fill(0), ys = train.map((p) => Math.log(p.mcap_usd)), medY = medianOf(ys);
   for (let n = 0; n < train.length; n++) {
    const x = feats(train[n]), y = ys[n], wt = 1 / (1 + Math.abs(y - medY));
    for (let i = 0; i < d; i++) {
     B[i] += wt * x[i] * y;
     for (let j = 0; j < d; j++) A[i][j] += wt * x[i] * x[j];
    }
   }
   const w = solveLinear(A, B), catRes = {};
   train.forEach((p, idx) => {
    const c = p.category || 'Uncategorized';
    (catRes[c] || (catRes[c] = [])).push(ys[idx] - dot(w, feats(p)));
   });
   return test.map((p) => {
    const res = catRes[p.category || 'Uncategorized'] || [];
    const adj = res.length ? (res.length / (res.length + 3)) * medianOf(res) : 0;
    return Math.exp(Math.abs(Math.log(Math.exp(dot(w, feats(p)) + adj) / p.mcap_usd)));
   });
  }

  const cvErrs = [];
  for (let f = 0; f < folds; f++) {
   cvErrs.push(...fitHuberFold(priced.filter((_, i) => i % folds !== f), priced.filter((_, i) => i % folds === f), 12));
  }
  const oosErr = medianOf(cvErrs);
  const dated = priced.filter((p) => !!p.listed_at).sort((a, b) => (a.listed_at < b.listed_at ? -1 : a.listed_at > b.listed_at ? 1 : a.slug < b.slug ? -1 : 1));
  const cut = Math.max(10, Math.floor(dated.length * 0.75));
  const wfErr = dated.length > cut + 3 ? medianOf(fitHuberFold(dated.slice(0, cut), dated.slice(cut), 18)) : oosErr;
  return {
   sample: priced.length,
   oos_mult_error: round4(oosErr),
   flat_mult_error: round4(baseErr),
   improvement_pct: Math.round(((baseErr - oosErr) / Math.max(0.01, baseErr)) * 1000) / 10,
   walk_forward_error: round4(wfErr),
  };
 }

 function bootstrapRankIntervalsClient(rows, liveComps, params, floorUsd, trials) {
  const priced = (liveComps || []).filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0);
  if (priced.length < 10 || !rows.length) return;
  let seed = 0x20261114 >>> 0;
  const rand = () => {
   seed = (seed + 0x6d2b79f5) >>> 0;
   let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
   t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
   return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const B = trials || 80, samples = rows.map(() => []);
  const nonSector = rows.map((r) => r.factors.growth_factor * r.factors.tenure_factor * r.factors.chain_factor);
  for (let b = 0; b < B; b++) {
   const catR = {}, allR = [];
   for (let k = 0; k < priced.length; k++) {
    const pick = priced[Math.floor(rand() * priced.length)], ratio = clamp(pick.mcap_usd / pick.tvl_usd, 0.06, 1.10);
    allR.push(ratio);
    const c = pick.category || 'Uncategorized';
    (catR[c] || (catR[c] = [])).push(ratio);
   }
   allR.sort((a, z) => a - z);
   const bGlob = quantile(allR, 0.5), bAlpha = clamp(params.scale_elasticity + (rand() - 0.5) * 0.08, 0.06, 0.24), bMult = {};
   for (const c of Object.keys(catR)) {
    const arr = catR[c].sort((a, z) => a - z), w = arr.length / (arr.length + 4);
    bMult[c] = w * quantile(arr, 0.5) + (1 - w) * bGlob;
   }
   const ord = rows.map((r, i) => ({
    i,
    v: r.tvl_usd * ((bMult[r.category] ?? bGlob) * params.multiple_scale) * clamp(Math.pow(Math.max(1e6, r.tvl_usd) / Math.max(1e6, floorUsd), -bAlpha), 0.56, 1.38) * nonSector[i] * (0.94 + rand() * 0.12),
   })).sort((a, z) => z.v - a.v || a.i - z.i);
   for (let pos = 0; pos < ord.length; pos++) samples[ord[pos].i].push(pos + 1);
  }
  rows.forEach((row, i) => {
   const s = samples[i].sort((a, z) => a - z);
   row.rank_p10 = Math.min(row.rank, Math.max(1, Math.round(quantile(s, 0.10))));
   row.rank_p90 = Math.max(row.rank, Math.min(rows.length, Math.round(quantile(s, 0.90))));
  });
 }

 function evaluateProtocolClient(baseRow, data, params, ticketUsd, calibrated) {
  const comp = (calibrated && calibrated.comps[baseRow.category]) || data.sector_comps[baseRow.category];
  const gMed = (calibrated && calibrated.globalMedian) || data.global_comp_median;
  const baseSectorMult = (comp ? comp.shrunk_multiple : gMed) * params.multiple_scale;
  const q25Mult = (comp ? comp.q25_multiple : gMed * 0.55) * params.multiple_scale;
  const q75Mult = (comp ? comp.q75_multiple : gMed * 1.85) * params.multiple_scale;

  const scaleFactor = clamp(Math.pow(Math.max(1e6, baseRow.tvl_usd) / Math.max(1e6, data.floor_usd), -params.scale_elasticity), 0.56, 1.38);
  const growthFactor = baseRow.change_7d === null ? 1.0 : clamp(1 + params.growth_weight * Math.tanh(clamp(baseRow.change_7d, -55, 160) / 45), 0.72, 1.32);
  const effAge = baseRow.age_days !== null ? baseRow.age_days : params.unknown_age_days;
  const tenureFactor = params.tenure_floor + params.tenure_gain * clamp(effAge / Math.max(30, params.tenure_horizon_days), 0, 1);
  const chainFactor = 1 + params.chain_step_bonus * Math.max(0, Math.min(4, baseRow.chains.length - 1));

  const mod = scaleFactor * growthFactor * tenureFactor * chainFactor, effMult = baseSectorMult * mod;
  const implied = Math.max(1, Math.min(100000000000000, Math.round(baseRow.tvl_usd * effMult)));
  const bear = Math.max(1, Math.round(baseRow.tvl_usd * q25Mult * mod));
  const bull = Math.max(implied, Math.round(baseRow.tvl_usd * q75Mult * mod));
  const expectedVal = Math.max(1, Math.round(implied * baseRow.launch_odds));
  const airdrop = Math.max(1, Math.round(implied * params.airdrop_pct));

  const tkt = ticketUsd || 10000, ec0 = baseRow.economics;
  const activeTvl = Math.max(1e6, baseRow.tvl_usd * (ec0.active_float_ratio || 0.55));
  const share = tkt / (activeTvl + tkt);
  const grossTkt = Math.max(1, Math.round(airdrop * share));
  const oddsEvTkt = Math.round(grossTkt * baseRow.launch_odds);
  const gasSlipTkt = (ec0.fixed_gas_usd ?? 5) + Math.max(1, Math.round((tkt * (ec0.slippage_bps ?? 6)) / 10000));
  const oppTkt = Math.round(tkt * 0.015 * (baseRow.est_farm_days / 365));
  const netEvTkt = oddsEvTkt - gasSlipTkt - oppTkt;
  const netHr = Math.round(netEvTkt / Math.max(0.5, ec0.active_hours));
  const beFdv = Math.max(100000, Math.round((gasSlipTkt + oppTkt) / Math.max(1e-7, baseRow.launch_odds * Math.max(0.01, params.airdrop_pct) * share)));
  const minNet = Math.max(18, Math.round(tkt * 0.006)), minHr = tkt <= 2500 ? 18 : tkt >= 50000 ? 45 : 25;
  const verdict = netEvTkt >= minNet && netHr >= minHr ? 'FARM' : netEvTkt >= Math.round(tkt * 0.001) ? 'WATCH' : 'SKIP';

  return Object.assign({}, baseRow, {
   implied_value_usd: implied, bear_value_usd: bear, bull_value_usd: bull,
   expected_value_usd: expectedVal, implied_airdrop_usd: airdrop, est_farm_cost_usd: gasSlipTkt,
   economics: Object.assign({}, ec0, {
    breakeven_fdv_usd: beFdv, gross_ev_10k_usd: grossTkt, odds_weighted_ev_10k_usd: oddsEvTkt,
    gas_slippage_usd: gasSlipTkt, opp_cost_usd: oppTkt, net_ev_10k_usd: netEvTkt, net_usd_per_hour: netHr, verdict,
   }),
   factors: {
    sector_multiple: round4(baseSectorMult), scale_factor: round4(scaleFactor), growth_factor: round4(growthFactor),
    tenure_factor: round4(tenureFactor), chain_factor: round4(chainFactor), effective_multiple: round4(effMult),
   },
  });
 }

 function synthesizeFarmStepsClient(row, ticketUsd) {
  const tkt = ticketUsd || 10000, ec = row.economics;
  const activeTvl = Math.max(1e6, row.tvl_usd * (ec.active_float_ratio || 0.55));
  const sharePct = ((tkt / (activeTvl + tkt)) * 100).toFixed(4);
  const safetyMult = (row.implied_value_usd / Math.max(1, ec.breakeven_fdv_usd)).toFixed(1);
  const tktFmt = '$' + tkt.toLocaleString('en-US');
  const slipUsd = Math.max(1, Math.round((tkt * (ec.slippage_bps || 6)) / 10000));

  return (row.farm_plan || []).map((st, idx) => {
   if (idx === 0) return Object.assign({}, st, { action: 'Fund dedicated wallet on ' + row.primary_chain + ' with ' + tktFmt + ' (' + sharePct + '% active share vs $' + (activeTvl / 1e6).toFixed(1) + 'M active TVL).' });
   if (idx === 1) return Object.assign({}, st, { cost_usd: Math.max(1, st.cost_usd - Math.round((ec.ticket_usd * (ec.slippage_bps || 6)) / 10000) + slipUsd), action: st.action.replace(/\$[0-9,]+/, tktFmt) });
   if (idx === 4) return Object.assign({}, st, { risk_check: 'Exit if ' + row.name + ' TVL drops 30% below $' + ((ec.tvl_stop_usd || row.tvl_usd * 0.7) / 1e6).toFixed(1) + 'M or Bear floor $' + (row.bear_value_usd / 1e6).toFixed(1) + 'M.' });
   if (idx === 5) return Object.assign({}, st, { action: 'Claim TGE via official ' + row.name + ' contract, unwind Step 3 loop, and withdraw ' + tktFmt + ' principal.', risk_check: 'Break-even requires only $' + (ec.breakeven_fdv_usd / 1e6).toFixed(1) + 'M TGE FDV (' + safetyMult + 'x margin under $' + (row.implied_value_usd / 1e6).toFixed(1) + 'M base).' });
   return st;
  });
 }

 global.RadarEngine = {
  calibrateSectorCompsClient, auditHeldOutOos, bootstrapRankIntervalsClient, evaluateProtocolClient, synthesizeFarmStepsClient,
 };
})(window);
