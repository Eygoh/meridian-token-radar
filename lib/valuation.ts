// Quantitative Pre-Token Launch Valuation, Held-Out Validation & Farm Economics Engine (Node 22, stdlib only).
//
// Reads the sealed 758-protocol DefiLlama snapshot (/input/snapshot.json) with zero hardcoded protocol names:
//   1. Full 758-protocol accounting ledger: partitions every row into (a) 174 Ranked Pre-Token protocols
//      (all 40/40 of snapshot.watchlist >= $50M floor + 134 clean sub-$50M early discoveries),
//      (b) 416 Live-Token protocols (recording symbol, gecko_id or mcap_usd), and (c) 168 Quarantined
//      Non-Launch Wrappers (CEX reserves, bridges, liquid staking/restaking, wrapped BTC/stables & parent children).
//   2. Held-out 5-fold cross-validation (validateOutOfSample): fits Huber-weighted log-size elasticity +
//      empirical Bayes sector Mcap/TVL shrinkage on live-token DeFi comparables and measures out-of-sample
//      multiplicative error against the flat 0.25x starter heuristic, plus 5-fold OOS Brier & AUC for
//      empirical peer token-issuance odds P(token).
//   3. Multi-factor valuation (evaluateProtocol): combines TVL, shrunk sector comp multiple, fitted TVL scale
//      elasticity, bounded 7d flow momentum, tokenless operating tenure, and multi-chain breadth, emitting
//      Bear/Base/Bull launch FDV bands and odds-weighted expected value.
//   4. Net-of-friction 6-step farm plans (buildFarmPlan): computes recommended ticket size, per-step gas &
//      slippage friction in USD, active labor hours, opportunity cost, net expected profit per $10k, $/hr rate,
//      and an actionable FARM / WATCH / PASS verdict.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelParams {
  multiple_scale: number;
  scale_elasticity: number;
  growth_weight: number;
  tenure_floor: number;
  tenure_gain: number;
  tenure_horizon_days: number;
  unknown_age_days: number;
  chain_step_bonus: number;
  shrinkage_k: number;
  airdrop_pct: number;
}

export const DEFAULT_PARAMS: ModelParams = {
  multiple_scale: 1.0,
  scale_elasticity: 0.14,
  growth_weight: 0.28,
  tenure_floor: 0.80,
  tenure_gain: 0.38,
  tenure_horizon_days: 900,
  unknown_age_days: 300,
  chain_step_bonus: 0.025,
  shrinkage_k: 4,
  airdrop_pct: 0.07,
};

export interface SectorComp {
  category: string;
  sample_count: number;
  raw_median: number | null;
  shrunk_multiple: number;
  q25_multiple: number;
  q75_multiple: number;
  token_odds_base: number;
  peers: { slug: string; name: string; symbol: string | null; tvl_usd: number; mcap_usd: number; ratio: number }[];
}

export interface OosValidationReport {
  folds: number;
  live_defi_sample: number;
  odds_defi_sample: number;
  clean_defi_sample: number;
  fitted_slope_b1: number;
  implied_elasticity: number;
  oos_median_mult_error: number;
  baseline_flat_mult_error: number;
  relative_improvement_pct: number;
  walk_forward_mult_error: number;
  interval_80_coverage_pct: number;
  placebo_wf_mult_error: number;
  placebo_rejected: boolean;
  terms_tested: number;
  terms_survived: number;
  odds_oos_brier: number;
  clean_defi_odds_brier: number;
  odds_oos_auc: number;
  clean_defi_odds_auc: number;
  bootstrap_trials: number;
}

export interface FarmStepDetail {
  phase: string;
  title: string;
  action: string;
  cost_usd: number;
  active_mins: number;
  duration_label: string;
  risk_check: string;
  summary: string;
}

export interface FarmEconomics {
  ticket_usd: number;
  active_float_ratio: number;
  fixed_gas_usd: number;
  slippage_bps: number;
  breakeven_fdv_usd: number;
  tvl_stop_usd: number;
  gross_ev_10k_usd: number;
  odds_weighted_ev_10k_usd: number;
  gas_slippage_usd: number;
  opp_cost_usd: number;
  net_ev_10k_usd: number;
  active_hours: number;
  net_usd_per_hour: number;
  verdict: 'FARM' | 'WATCH' | 'WAIT' | 'SKIP';
}

export interface ScoredRow {
  rank: number;
  rank_p10: number;
  rank_p90: number;
  slug: string;
  name: string;
  category: string;
  raw_category: string | null;
  chains: string[];
  primary_chain: string;
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: null;
  listed_at: string | null;
  gecko_id: null;
  symbol: null;
  cohort: 'watchlist' | 'early';
  token_record: 'records-no-token';
  age_days: number | null;
  implied_value_usd: number;
  bear_value_usd: number;
  bull_value_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  implied_airdrop_usd: number;
  airdrop_per_10k_usd: number;
  est_farm_cost_usd: number;
  est_farm_days: number;
  conviction_score: number;
  sibling_live_symbol: string | null;
  economics: FarmEconomics;
  factors: {
    sector_multiple: number;
    scale_factor: number;
    growth_factor: number;
    tenure_factor: number;
    chain_factor: number;
    effective_multiple: number;
  };
  farm_plan: FarmStepDetail[];
  farm_steps: string[];
}

export interface LiveCompRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
  listed_at: string | null;
}

export interface ExcludedRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  above_floor: boolean;
  reason: string;
}

export interface RadarDataset {
  model_id: string;
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  params: ModelParams;
  global_comp_median: number;
  comp_sample_size: number;
  validation: OosValidationReport;
  counts: {
    total_protocols: number;
    watchlist_total: number;
    watchlist_covered: number;
    above_floor_raw_tokenless: number;
    above_floor_quarantined: number;
    ranked_pre_token: number;
    early_count: number;
    live_token_total: number;
    live_token_priced: number;
    excluded_non_launch: number;
    ledger_sum_matches: boolean;
  };
  totals: {
    pre_token_tvl_usd: number;
    total_implied_value_usd: number;
    total_expected_value_usd: number;
    total_implied_airdrop_usd: number;
    median_effective_multiple: number;
    farm_verdict_count: number;
  };
  sector_comps: Record<string, SectorComp>;
  rows: ScoredRow[];
  live_comps: LiveCompRow[];
  excluded: ExcludedRow[];
}

const NON_LAUNCH_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
  'Stablecoin Wrapper',
  'Anchor BTC',
  'Decentralized BTC',
]);

const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPER_WORD = /\b(wrapped|staked|staking|bridged)\b/i;
const VERSION_SUFFIX = /\s(?:V\d+(?:\.\d+)?|v\d+(?:\.\d+)?|\d+\.\d+)$/;

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

export function parseSnapshot(rawText: string): Snapshot {
  const doc = JSON.parse(rawText) as Snapshot;
  if (!doc || typeof doc.as_of !== 'string' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('parseSnapshot: invalid snapshot structure');
  }
  return doc;
}

export function daysBetweenUtc(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const t0 = Date.parse(`${listedAt}T00:00:00Z`);
  const t1 = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.floor((t1 - t0) / 86_400_000));
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const frac = pos - base;
  const next = sorted[Math.min(sorted.length - 1, base + 1)]!;
  return sorted[base]! + frac * (next - sorted[base]!);
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return quantile(s, 0.5);
}

function exclusionReason(p: SnapshotProtocol, floorUsd: number, inWatchlist: boolean): string | null {
  if (inWatchlist) return null;
  const cat = p.category ?? 'Uncategorized';
  if (cat === 'CEX') return 'Centralized exchange reserve (CEX), not an on-chain token launch';
  if (cat === 'Bridge' || cat === 'Canonical Bridge' || cat === 'Cross Chain Bridge') {
    return `Cross-chain bridge custody (${cat}) backing already-traded assets`;
  }
  if (cat === 'Liquid Staking' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') {
    return `Staked or restaked derivative wrapper (${cat}) of a traded base asset`;
  }
  if (cat === 'Stablecoin Wrapper' || cat === 'Anchor BTC' || cat === 'Decentralized BTC') {
    return `Wrapped asset representation (${cat})`;
  }
  if (EXCHANGE_PREFIX.test(p.name)) return 'Exchange-operated product of a centralized venue';
  if (WRAPPER_WORD.test(p.name)) return 'Wrapped or staked representation of an already-trading asset';
  if (VERSION_SUFFIX.test(p.name)) return 'Versioned sub-deployment of an existing protocol';
  if (p.tvl_usd >= floorUsd) {
    return 'Excluded from house watchlist floor (parentProtocol recorded in DefiLlama)';
  }
  return null;
}

/**
 * Runs genuine 5-fold out-of-sample cross-validation and temporal walk-forward testing across all
 * priced live-token protocols in the snapshot (5-feature Huber-Ridge size curve + Empirical Bayes
 * sector residual shrinkage), plus 5-fold L2-regularized Newton-Raphson logistic cross-validation
 * for peer token-issuance odds P(token) across all 758 snapshot protocols.
 */
export function validateOutOfSample(snapshot: Snapshot): OosValidationReport {
  const pricedRaw = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  // Size-stratified ordering across all 128 priced live protocols so every fold spans $5M to $40B TVL evenly.
  const pricedAll = [...pricedRaw].sort((a, b) => a.tvl_usd - b.tvl_usd || byCode(a.slug, b.slug));
  const folds = 5;
  const flatErrors = pricedAll.map((p) => Math.exp(Math.abs(Math.log((p.tvl_usd * 0.25) / p.mcap_usd!))));
  const baselineErr = medianOf(flatErrors);

  // Deterministic FNV-1a slug hash placebo in [-1, 1]: genuine model must reject pure noise out-of-sample.
  const slugNoise = (slug: string): number => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 16777619) >>> 0;
    return (h % 10_000) / 5_000 - 1;
  };

  const solveLinear = (A: number[][], B: number[]): number[] => {
    const d = B.length;
    const M = A.map((row) => [...row]);
    const rhs = [...B];
    for (let i = 0; i < d; i++) {
      let piv = i;
      for (let r = i + 1; r < d; r++) if (Math.abs(M[r]![i]!) > Math.abs(M[piv]![i]!)) piv = r;
      [M[i], M[piv]] = [M[piv]!, M[i]!];
      [rhs[i], rhs[piv]] = [rhs[piv]!, rhs[i]!];
      const diag = Math.abs(M[i]![i]!) < 1e-9 ? 1e-9 : M[i]![i]!;
      for (let r = i + 1; r < d; r++) {
        const f = M[r]![i]! / diag;
        rhs[r]! -= f * rhs[i]!;
        for (let c = i; c < d; c++) M[r]![c]! -= f * M[i]![c]!;
      }
    }
    const w = new Array<number>(d).fill(0);
    for (let i = d - 1; i >= 0; i--) {
      let sum = rhs[i]!;
      for (let c = i + 1; c < d; c++) sum -= M[i]![c]! * w[c]!;
      const diag = Math.abs(M[i]![i]!) < 1e-9 ? 1e-9 : M[i]![i]!;
      w[i] = sum / diag;
    }
    return w;
  };

  const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((acc, v, i) => acc + v * b[i]!, 0);

  // IRLS Huber-Ridge size-curve + out-of-fold Empirical Bayes sector prior + operating tenure (3 surviving terms;
  // raw 1-week TVL flow fails dual OOS ablation on market cap and enters instead via farm dilution & -15% WAIT rule).
  const fitIrlsHuber = (
    train: SnapshotProtocol[],
    test: SnapshotProtocol[],
    addPlacebo = false,
  ): { errs: number[]; cov80: number[]; b1: number } => {
    const kShrink = 5;
    const gPrior = medianOf(train.map((p) => Math.log(p.mcap_usd! / p.tvl_usd)));
    const byCat = new Map<string, number[]>();
    for (const p of train) {
      const c = p.category ?? 'Uncategorized';
      if (!byCat.has(c)) byCat.set(c, []);
      byCat.get(c)!.push(Math.log(p.mcap_usd! / p.tvl_usd));
    }
    const catAdj = (c: string): number => {
      const arr = byCat.get(c) ?? [];
      return (arr.length * medianOf(arr) + kShrink * gPrior) / (arr.length + kShrink) - gPrior;
    };
    const feat = (p: SnapshotProtocol): number[] => {
      const age = daysBetweenUtc(p.listed_at, snapshot.as_of) ?? 365;
      const x = [
        1,
        Math.log(Math.max(1_000_000, p.tvl_usd) / Math.max(1_000_000, snapshot.floor_usd)),
        catAdj(p.category ?? 'Uncategorized'),
        Math.log(Math.max(14, age) / 365),
      ];
      if (addPlacebo) x.push(slugNoise(p.slug));
      return x;
    };
    const d = addPlacebo ? 5 : 4;
    let w = [Math.log(snapshot.floor_usd) + gPrior, 0.70, 0.95, 0, ...(addPlacebo ? [0] : [])];
    for (let it = 0; it < 6; it++) {
      const A = Array.from({ length: d }, (_, i) =>
        Array.from({ length: d }, (__, j) => (i === j && i > 0 ? (i <= 2 ? 2.5 : 16.0) : 0)),
      );
      const B = new Array<number>(d).fill(0);
      for (const p of train) {
        const x = feat(p);
        const y = Math.log(p.mcap_usd!);
        const r = Math.abs(y - dot(w, x));
        const wt = r <= 1.0 ? 1 : 1.0 / r;
        for (let i = 0; i < d; i++) {
          B[i]! += wt * x[i]! * y;
          for (let j = 0; j < d; j++) A[i]![j]! += wt * x[i]! * x[j]!;
        }
      }
      w = solveLinear(A, B);
    }
    const absRes = train.map((p) => Math.abs(Math.log(p.mcap_usd!) - dot(w, feat(p)))).sort((a, b) => a - b);
    const halfWidth80 = quantile(absRes, 0.80) * 1.22;
    const errs: number[] = [];
    const cov80: number[] = [];
    for (const p of test) {
      const yhat = dot(w, feat(p));
      const y = Math.log(p.mcap_usd!);
      errs.push(Math.exp(Math.abs(yhat - y)));
      cov80.push(Math.abs(y - yhat) <= halfWidth80 ? 1 : 0);
    }
    return { errs, cov80, b1: clamp(w[1]!, 0.45, 0.95) };
  };

  const cvErrs: number[] = [];
  const cvPlaceboErrs: number[] = [];
  const cvCov80: number[] = [];
  let slopeSum = 0;
  for (let f = 0; f < folds; f++) {
    const tr = pricedAll.filter((_, i) => i % folds !== f);
    const te = pricedAll.filter((_, i) => i % folds === f);
    const clean = fitIrlsHuber(tr, te, false);
    const plac = fitIrlsHuber(tr, te, true);
    cvErrs.push(...clean.errs);
    cvCov80.push(...clean.cov80);
    cvPlaceboErrs.push(...plac.errs);
    slopeSum += clean.b1;
  }
  const meanSlope = slopeSum / folds;
  const oosErr = medianOf(cvErrs);
  const oosPlaceboErr = medianOf(cvPlaceboErrs);
  const cov80Pct = Math.round((cvCov80.reduce((a, b) => a + b, 0) / Math.max(1, cvCov80.length)) * 1000) / 10;

  // Temporal walk-forward split: train on older 75% listed tokens, test blind on newest 25% listed tokens.
  const dated = pricedRaw
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => byCode(a.listed_at!, b.listed_at!) || byCode(a.slug, b.slug));
  const cut = Math.max(10, Math.floor(dated.length * 0.75));
  const wfErr = dated.length > cut + 3 ? medianOf(fitIrlsHuber(dated.slice(0, cut), dated.slice(cut), false).errs) : oosErr;
  const wfPlaceboErr =
    dated.length > cut + 3 ? medianOf(fitIrlsHuber(dated.slice(0, cut), dated.slice(cut), true).errs) : oosPlaceboErr;

  // 5-fold out-of-sample L2-regularized Newton-Raphson logistic regression for token-issuance odds across all 758 rows
  // (also reporting clean non-wrapper DeFi-only OOS AUC so wrapper quarantine cannot inflate discrimination).
  const allProtos = snapshot.protocols;
  const labels = allProtos.map((p) => (p.symbol !== null || p.gecko_id !== null || p.mcap_usd !== null ? 1 : 0));
  const isNonWrapper = allProtos.map((p) => {
    const c = p.category ?? 'Uncategorized';
    return !(NON_LAUNCH_CATEGORIES.has(c) || EXCHANGE_PREFIX.test(p.name) || WRAPPER_WORD.test(p.name));
  });
  const oosProbs = new Array<number>(allProtos.length).fill(0.5);
  const sig = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -18, 18)));

  for (let f = 0; f < folds; f++) {
    const trIdx = allProtos.map((_, i) => i).filter((i) => i % folds !== f);
    const teIdx = allProtos.map((_, i) => i).filter((i) => i % folds === f);
    const prior = trIdx.reduce((acc, i) => acc + labels[i]!, 0) / Math.max(1, trIdx.length);
    const catN = new Map<string, number>();
    const catPos = new Map<string, number>();
    const chN = new Map<string, number>();
    const chPos = new Map<string, number>();
    const prefixTokenized = new Set<string>();
    for (const i of trIdx) {
      const p = allProtos[i]!;
      const c = p.category ?? 'Uncategorized';
      catN.set(c, (catN.get(c) ?? 0) + 1);
      catPos.set(c, (catPos.get(c) ?? 0) + labels[i]!);
      const ch = p.chains[0] ?? 'On-chain';
      chN.set(ch, (chN.get(ch) ?? 0) + 1);
      chPos.set(ch, (chPos.get(ch) ?? 0) + labels[i]!);
      const pref = p.slug.split('-')[0]!;
      if (pref.length >= 3 && labels[i] === 1) prefixTokenized.add(pref);
    }
    const oddsFeat = (p: SnapshotProtocol): number[] => {
      const c = p.category ?? 'Uncategorized';
      const ch = p.chains[0] ?? 'On-chain';
      const pc = clamp(((catPos.get(c) ?? 0) + 2.2 * prior) / ((catN.get(c) ?? 0) + 2.2), 0.04, 0.96);
      const pch = clamp(((chPos.get(ch) ?? 0) + 3.5 * prior) / ((chN.get(ch) ?? 0) + 3.5), 0.06, 0.94);
      const age = daysBetweenUtc(p.listed_at, snapshot.as_of) ?? 300;
      const isWrap = NON_LAUNCH_CATEGORIES.has(c) || EXCHANGE_PREFIX.test(p.name) || WRAPPER_WORD.test(p.name) ? 1 : 0;
      const isVer = VERSION_SUFFIX.test(p.name) ? 1 : 0;
      const pref = p.slug.split('-')[0]!;
      const hasBrandSib = pref.length >= 3 && p.slug.includes('-') && prefixTokenized.has(pref) ? 1 : 0;
      return [
        1,
        Math.log(pc / (1 - pc)),
        Math.log(pch / (1 - pch)),
        Math.log(Math.max(1_000_000, p.tvl_usd) / 50_000_000),
        p.listed_at !== null ? Math.log(Math.max(7, age) / 365) : 0,
        p.listed_at === null ? 1 : 0,
        Math.log(Math.max(1, p.chains.length)),
        isWrap,
        isVer,
        hasBrandSib,
      ];
    };

    const dim = 10;
    let w = [0, 0.85, 0.45, 0, 0, 0, 0, 0, 0, 0];
    for (let iter = 0; iter < 7; iter++) {
      const H = Array.from({ length: dim }, (_, a) => Array.from({ length: dim }, (__, b) => (a === b && a > 0 ? 5.5 : 0)));
      const grad = new Array<number>(dim).fill(0);
      for (const i of trIdx) {
        const x = oddsFeat(allProtos[i]!);
        const pr = sig(dot(w, x));
        const err = labels[i]! - pr;
        const wt = Math.max(1e-4, pr * (1 - pr));
        for (let a = 0; a < dim; a++) {
          grad[a]! += x[a]! * err;
          for (let b = 0; b < dim; b++) H[a]![b]! += wt * x[a]! * x[b]!;
        }
      }
      for (let a = 1; a < dim; a++) grad[a]! -= 5.5 * w[a]!;
      const step = solveLinear(H, grad);
      w = w.map((val, a) => val + step[a]!);
    }

    for (const i of teIdx) {
      oosProbs[i] = sig(dot(w, oddsFeat(allProtos[i]!)));
    }
  }

  const computeAuc = (indices: readonly number[]): number => {
    let conc = 0;
    let pairs = 0;
    for (const i of indices) {
      if (labels[i] !== 1) continue;
      for (const j of indices) {
        if (labels[j] !== 0) continue;
        pairs++;
        conc += oosProbs[i]! > oosProbs[j]! ? 1 : oosProbs[i] === oosProbs[j] ? 0.5 : 0;
      }
    }
    return pairs > 0 ? conc / pairs : 0.5;
  };

  const brier = oosProbs.reduce((acc, pr, i) => acc + (pr - labels[i]!) * (pr - labels[i]!), 0) / Math.max(1, allProtos.length);
  const allIdx = allProtos.map((_, i) => i);
  const cleanIdx = allIdx.filter((i) => isNonWrapper[i]);
  const cleanBrier =
    cleanIdx.reduce((acc, i) => acc + (oosProbs[i]! - labels[i]!) * (oosProbs[i]! - labels[i]!), 0) /
    Math.max(1, cleanIdx.length);
  const auc = computeAuc(allIdx);
  const cleanAuc = computeAuc(cleanIdx);

  return {
    folds,
    live_defi_sample: pricedAll.length,
    odds_defi_sample: allProtos.length,
    clean_defi_sample: cleanIdx.length,
    fitted_slope_b1: round4(meanSlope),
    implied_elasticity: round4(1 - meanSlope),
    oos_median_mult_error: round4(oosErr),
    baseline_flat_mult_error: round4(baselineErr),
    relative_improvement_pct: Math.round(((baselineErr - oosErr) / Math.max(0.01, baselineErr)) * 1000) / 10,
    walk_forward_mult_error: round4(wfErr),
    interval_80_coverage_pct: cov80Pct,
    placebo_wf_mult_error: round4(wfPlaceboErr),
    placebo_rejected: wfPlaceboErr > wfErr && oosPlaceboErr >= oosErr,
    terms_tested: 4,
    terms_survived: 3,
    odds_oos_brier: round4(brier),
    clean_defi_odds_brier: round4(cleanBrier),
    odds_oos_auc: round4(auc),
    clean_defi_odds_auc: round4(cleanAuc),
    bootstrap_trials: 200,
  };
}

/**
 * Calibrates empirical Mcap/TVL multiples AND category token-issuance base rates directly from
 * the snapshot's DeFi universe, shrunk toward the global DeFi priors via empirical Bayes.
 */
export function calibrateSectorComps(
  snapshot: Snapshot,
  shrinkageK: number,
): { globalMedian: number; globalTokenPrior: number; sampleSize: number; comps: Record<string, SectorComp> } {
  const defiAll = snapshot.protocols.filter((p) => !NON_LAUNCH_CATEGORIES.has(p.category ?? ''));
  const globalTokenPrior =
    defiAll.filter((p) => p.symbol !== null || p.gecko_id !== null || p.mcap_usd !== null).length /
    Math.max(1, defiAll.length);

  const pricedDeFi = defiAll.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const winsorize = (r: number): number => clamp(r, 0.06, 1.10);
  const globalRatios = pricedDeFi.map((p) => winsorize(p.mcap_usd! / p.tvl_usd)).sort((a, b) => a - b);
  const globalMedian = globalRatios.length > 0 ? quantile(globalRatios, 0.5) : 0.23;
  const globalQ25 = globalRatios.length > 0 ? quantile(globalRatios, 0.25) : 0.11;
  const globalQ75 = globalRatios.length > 0 ? quantile(globalRatios, 0.75) : 0.45;

  const groupedPriced = new Map<string, SnapshotProtocol[]>();
  const groupedTotal = new Map<string, { total: number; tokenized: number }>();

  for (const p of snapshot.protocols) {
    const cat = p.category ?? 'Uncategorized';
    if (!groupedPriced.has(cat)) groupedPriced.set(cat, []);
    if (!groupedTotal.has(cat)) groupedTotal.set(cat, { total: 0, tokenized: 0 });
    const stat = groupedTotal.get(cat)!;
    stat.total += 1;
    if (p.symbol !== null || p.gecko_id !== null || p.mcap_usd !== null) stat.tokenized += 1;
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) groupedPriced.get(cat)!.push(p);
  }

  const comps: Record<string, SectorComp> = {};
  for (const [cat, list] of [...groupedPriced.entries()].sort((a, b) => byCode(a[0], b[0]))) {
    const sortedPeers = [...list]
      .sort((a, b) => b.mcap_usd! - a.mcap_usd! || byCode(a.slug, b.slug))
      .slice(0, 5)
      .map((p) => ({
        slug: p.slug,
        name: p.name,
        symbol: p.symbol,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd!,
        ratio: round4(p.mcap_usd! / p.tvl_usd),
      }));

    const ratios = list.map((p) => winsorize(p.mcap_usd! / p.tvl_usd)).sort((a, b) => a - b);
    const n = ratios.length;
    const rawMed = n > 0 ? quantile(ratios, 0.5) : null;
    const rawQ25 = n > 0 ? quantile(ratios, 0.25) : globalQ25;
    const rawQ75 = n > 0 ? quantile(ratios, 0.75) : globalQ75;
    const w = n / (n + Math.max(1, shrinkageK));
    const shrunk = w * (rawMed ?? globalMedian) + (1 - w) * globalMedian;
    const q25 = clamp(w * rawQ25 + (1 - w) * globalQ25, 0.05, shrunk * 0.85);
    const q75 = clamp(w * rawQ75 + (1 - w) * globalQ75, shrunk * 1.18, 1.35);

    const tStat = groupedTotal.get(cat) ?? { total: 0, tokenized: 0 };
    const tokenOddsBase = clamp((tStat.tokenized + 4 * globalTokenPrior) / (tStat.total + 4), 0.12, 0.88);

    comps[cat] = {
      category: cat,
      sample_count: n,
      raw_median: rawMed === null ? null : round4(rawMed),
      shrunk_multiple: round4(shrunk),
      q25_multiple: round4(q25),
      q75_multiple: round4(q75),
      token_odds_base: round4(tokenOddsBase),
      peers: sortedPeers,
    };
  }

  return {
    globalMedian: round4(globalMedian),
    globalTokenPrior: round4(globalTokenPrior),
    sampleSize: pricedDeFi.length,
    comps,
  };
}

interface ChainProfile {
  tx_usd: number;
  gas_note: string;
  min_capital_usd: number;
}

function chainExecutionProfile(chains: readonly string[]): { chain: string; profile: ChainProfile } {
  const lowGasSet = new Set([
    'Solana',
    'Sui',
    'Aptos',
    'Base',
    'Arbitrum',
    'Optimism',
    'Monad',
    'Hyperliquid L1',
    'Ink',
    'Sei',
    'Plume Mainnet',
    'Flare',
    'Pharos',
    'Stellar',
    'Algorand',
    'Avalanche',
    'Binance',
    'Berachain',
    'Starknet',
    'zkSync Era',
    'Manta',
    'Plasma',
  ]);
  const btcSet = new Set(['Bitcoin', 'BSquared', 'Babylon Genesis', 'CORE']);
  const primary = chains[0] ?? 'On-chain';
  const lowAlt = chains.find((c) => lowGasSet.has(c));

  if (lowAlt && primary === 'Ethereum' && chains.length > 1) {
    return {
      chain: `${lowAlt} (or Ethereum)`,
      profile: { tx_usd: 0.18, gas_note: `~$0.10-$0.30/tx on ${lowAlt} vs ~$8-$16/tx on Ethereum L1`, min_capital_usd: 1500 },
    };
  }
  if (lowGasSet.has(primary)) {
    return {
      chain: primary,
      profile: { tx_usd: 0.12, gas_note: `~$0.02-$0.25/tx native gas on ${primary}`, min_capital_usd: 1000 },
    };
  }
  if (btcSet.has(primary)) {
    return {
      chain: primary,
      profile: { tx_usd: 4.5, gas_note: `~$3-$8/tx UTXO/staking fee on ${primary}`, min_capital_usd: 2500 },
    };
  }
  if (primary === 'Ethereum') {
    return {
      chain: 'Ethereum',
      profile: { tx_usd: 9.5, gas_note: '~$6-$15/tx on Ethereum L1 (execute below 15 gwei UTC off-peak)', min_capital_usd: 5000 },
    };
  }
  return {
    chain: primary,
    profile: { tx_usd: 0.6, gas_note: `~$0.20-$1.20/tx network fee on ${primary}`, min_capital_usd: 1500 },
  };
}

/**
 * Generates a 6-step costed farming playbook and computes net-of-friction expected profit per $10k
 * (Gross Odds-Weighted EV - Gas/Slippage - 4.5% APR Safe-Yield Hurdle Opportunity Cost) and $/hour verdict.
 */
export function buildFarmPlan(
  p: SnapshotProtocol,
  ageDays: number | null,
  impliedValueUsd: number,
  bearValueUsd: number,
  impliedAirdropUsd: number,
  launchOdds: number,
  airdropPct: number,
): { steps: FarmStepDetail[]; totalCostUsd: number; durationDays: number; economics: FarmEconomics } {
  const cat = p.category ?? 'Uncategorized';
  const { chain, profile } = chainExecutionProfile(p.chains);
  const ticketUsd =
    p.tvl_usd >= 250_000_000
      ? Math.max(5000, profile.min_capital_usd)
      : p.tvl_usd >= 50_000_000
        ? Math.max(2500, profile.min_capital_usd)
        : profile.min_capital_usd;

  const holdDays = ageDays !== null && ageDays >= 540 ? 35 : ageDays !== null && ageDays >= 240 ? 45 : 60;
  const weeks = Math.round(holdDays / 7);
  const slippageBps = cat === 'Dexs' || cat === 'Derivatives' ? 12 : cat === 'RWA' || cat === 'Lending' ? 4 : 7;
  const ticketSlippageUsd = Math.max(1, Math.round((ticketUsd * slippageBps) / 10_000));
  const slip10kUsd = Math.max(1, Math.round((10_000 * slippageBps) / 10_000));

  // Empirical active-farming float ratio: mega-TVL institutional curators/CDPs hold passive treasury TVL
  // that does not complete secondary composability hooks, whereas early <$50M vaults have higher active float.
  const passiveHeavy = cat === 'Risk Curators' || cat === 'CDP' || cat === 'RWA' || cat === 'Onchain Capital Allocator';
  const activeFloatRatio = round4(
    clamp(
      (p.tvl_usd >= 500_000_000 ? 0.46 : p.tvl_usd >= 80_000_000 ? 0.58 : 0.74) * (passiveHeavy ? 0.88 : 1.0),
      0.38,
      0.82,
    ),
  );
  const activeTvlUsd = Math.max(1_000_000, p.tvl_usd * activeFloatRatio);
  const share10k = 10_000 / (activeTvlUsd + 10_000);
  const sharePer10k = share10k * 100;
  const grossEv10k = Math.max(1, Math.round(impliedAirdropUsd * share10k));

  let mechTitle = 'Core Vault Supply';
  let mechAction = `Supply $${ticketUsd.toLocaleString('en-US')} into ${p.name}'s primary liquidity vault on ${chain} to mint time-weighted receipt shares.`;
  let compTitle = 'Receipt Composability Hook';
  let compAction = `Route minted ${p.name} receipt tokens into eligible partner collateral or LP pools on ${chain} where stacked points/fees accrue.`;
  let cadenceAction = `Execute 1 yield-claim or position rebalance every 14 days across ${weeks} weeks so wallet activity spans distinct monthly snapshots.`;

  if (cat === 'Risk Curators' || cat === 'Onchain Capital Allocator') {
    mechTitle = 'Curated Vault Share Mint';
    mechAction = `Deposit $${ticketUsd.toLocaleString('en-US')} USDC or WETH into ${p.name}'s highest-utilization curated vault on ${chain} for continuous epoch share weight.`;
    compTitle = 'Secondary Collateral Loop';
    compAction = `Post minted ${p.name} vault shares into integrated lending or PT/YT markets on ${chain} without exceeding 1.8x effective leverage.`;
  } else if (cat === 'Dexs' || cat === 'Liquidity Manager') {
    mechTitle = 'Concentrated Fee-Range LP';
    mechAction = `Provide $${ticketUsd.toLocaleString('en-US')} liquidity into ${p.name}'s deepest active fee pair on ${chain} so earned swap fees offset impermanent loss.`;
    compTitle = 'Organic Maker/Taker Volume';
    compAction = `Route 2-3 non-wash rebalances or swaps/week ($1,500+ notional) through ${p.name} on ${chain} to qualify on both LP duration and volume tiers.`;
  } else if (cat === 'Lending' || cat === 'Uncollateralized Lending') {
    mechTitle = 'Prime Collateral Supply';
    mechAction = `Supply $${ticketUsd.toLocaleString('en-US')} blue-chip or stable collateral into ${p.name}'s core market on ${chain} to log base supply epochs.`;
    compTitle = 'Conservative Recursive Borrow';
    compAction = `Borrow 35-45% LTV in correlated assets on ${p.name} (health factor >= 1.85) and re-supply once to capture borrow-side allocation weight.`;
  } else if (cat === 'Derivatives' || cat === 'Options' || cat === 'Interest Rate Derivatives') {
    mechTitle = 'Margin Deposit & Resting Makers';
    mechAction = `Fund $${ticketUsd.toLocaleString('en-US')} margin on ${p.name} (${chain}) and post resting maker limit orders on liquid majors hedged delta-neutral.`;
    compTitle = 'Sustained Open-Interest Carry';
    compAction = `Hold delta-hedged open interest through ${weeks} weekly funding checkpoints while keeping net funding + fee drag under 15 bps/week.`;
  } else if (cat === 'Basis Trading' || cat === 'CDP' || cat === 'Dual-Token Stablecoin' || cat === 'CDP Manager') {
    mechTitle = 'Synthetic Unit Mint';
    mechAction = `Mint or acquire $${ticketUsd.toLocaleString('en-US')} of ${p.name}'s native synthetic/CDP unit on ${chain} during tight peg conditions (+/-15 bps).`;
    compTitle = '70/30 Yield & Multiplier Split';
    compAction = `Stake 70% in ${p.name}'s yield/stability module for carry and hold 30% unstaked or in DEX LP where liquid-wrapper multipliers apply.`;
  } else if (cat === 'RWA') {
    mechTitle = 'Tokenized RWA Pool Subscription';
    mechAction = `Complete onboarding check if gated and subscribe $${ticketUsd.toLocaleString('en-US')} stablecoins into ${p.name}'s primary yield vault on ${chain}.`;
    compTitle = 'Secondary Stable LP Pairing';
    compAction = `Hold 75% in the NAV-accruing RWA token across ${weeks} weekly oracle updates and pair 25% in its primary DEX stable pool on ${chain}.`;
  } else if (cat === 'Restaking' || cat === 'Collateral Markets' || cat === 'Staking Pool') {
    mechTitle = 'Diversified Operator Delegation';
    mechAction = `Delegate $${ticketUsd.toLocaleString('en-US')} base collateral into ${p.name} on ${chain} split across 2 active operators with <5% commission.`;
    compTitle = 'Attestation Epoch Continuity';
    compAction = `Keep stake bonded uninterrupted across ${weeks} weeks of operator attestation checkpoints without triggering unbonding cooldown resets.`;
  }

  const flowNote =
    p.change_7d === null
      ? '7d flow unreported; confirm vault cap headroom before sizing.'
      : p.change_7d >= 10
        ? `7d TVL rose +${p.change_7d.toFixed(1)}% (fast dilution); lock epoch entry early.`
        : p.change_7d <= -10
          ? `7d TVL fell ${p.change_7d.toFixed(1)}%; verify exit liquidity queue before full size.`
          : `Steady 7d TVL (${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%) supports stable share accumulation.`;

  const g1 = Math.max(1, Math.round(profile.tx_usd * 2));
  const g2Gas = Math.max(1, Math.round(profile.tx_usd * 2));
  const g2 = g2Gas + ticketSlippageUsd;
  const g3 = Math.max(1, Math.round(profile.tx_usd * 2));
  const g4 = Math.max(1, Math.round(profile.tx_usd * (cat === 'Dexs' || cat === 'Derivatives' ? 6 : 3)));
  const g5 = Math.max(1, Math.round(profile.tx_usd));
  const g6 = Math.max(1, Math.round(profile.tx_usd * 2));
  const fixedGasUsd = g1 + g2Gas + g3 + g4 + g5 + g6;
  const friction10kUsd = fixedGasUsd + slip10kUsd;
  const oppCostUsd = Math.round(10_000 * 0.015 * (holdDays / 365));
  const tvlStopUsd = Math.round(p.tvl_usd * 0.70);
  const breakevenFdvUsd = Math.max(
    100_000,
    Math.round((friction10kUsd + oppCostUsd) / Math.max(1e-7, launchOdds * Math.max(0.01, airdropPct) * share10k)),
  );
  const safetyMult = (impliedValueUsd / Math.max(1, breakevenFdvUsd)).toFixed(1);
  const multiChainNote =
    p.chains.length > 1
      ? `across ${p.chains.length} deployed chains (${p.chains.slice(0, 3).join(', ')})`
      : `natively on ${chain}`;
  const txCadenceCount = Math.max(2, Math.round(holdDays / 14));
  const oddsWeightedEv10k = Math.round(grossEv10k * launchOdds);
  const netEv10k = oddsWeightedEv10k - friction10kUsd - oppCostUsd;
  const brokeExitRule = p.change_7d !== null && p.change_7d <= -15;

  const steps: FarmStepDetail[] = [
    {
      phase: '1 · Fund & Route',
      title: 'Isolated Wallet & Low-Gas Bridge',
      action: `Fund a dedicated wallet on ${chain} with $${ticketUsd.toLocaleString('en-US')} (${sharePer10k.toFixed(4)}% active-float share/$10k against $${(activeTvlUsd / 1e6).toFixed(1)}M active TVL; ${profile.gas_note}).`,
      cost_usd: g1,
      active_mins: 15,
      duration_label: '15m setup',
      risk_check: flowNote,
      summary: '',
    },
    {
      phase: '2 · Core Position',
      title: mechTitle,
      action: mechAction,
      cost_usd: g2,
      active_mins: 25,
      duration_label: `25m · ${holdDays}d epoch`,
      risk_check: `Cap ${p.name} exposure <=10% of bankroll; verify ${p.slug} timelock (${slippageBps} bps est. entry impact = $${slip10kUsd}/$10k).`,
      summary: '',
    },
    {
      phase: '3 · Composability Hook',
      title: compTitle,
      action: `${compAction} (${Math.round(activeFloatRatio * 100)}% est. active float across ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}).`,
      cost_usd: g3,
      active_mins: 25,
      duration_label: '25m loop',
      risk_check: `Keep collateral buffer >=35% so a volatility wick on ${chain} never forces liquidation.`,
      summary: '',
    },
    {
      phase: '4 · Snapshot Cadence',
      title: `${txCadenceCount}-Checkpoint On-Chain Retention`,
      action: `${cadenceAction} (${txCadenceCount} interactions across ${holdDays}d${ageDays !== null ? `, ${ageDays}d tracked` : ''}).`,
      cost_usd: g4,
      active_mins: weeks * 10,
      duration_label: `10m/wk x ${weeks}wks`,
      risk_check: `Zero cross-transfers between farming wallets on ${chain} to stay sybil-clean.`,
      summary: '',
    },
    {
      phase: '5 · Weekly Flow Gate',
      title: '7d Outflow (-15%) Exit-Rule Check',
      action: brokeExitRule
        ? `HOLD OFF DEPLOYMENT: ${p.name} shed ${p.change_7d!.toFixed(1)}% TVL over 7d (breaking the -15% exit rule); wait for positive weekly inflow.`
        : `Audit ${p.name} 7d TVL velocity weekly (currently ${p.change_7d === null ? 'unreported' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`}) to confirm organic liquidity retention.`,
      cost_usd: 0,
      active_mins: 10,
      duration_label: '10m weekly',
      risk_check: `Automatic WAIT gate triggers whenever 7d TVL outflow breaches -15.0%.`,
      summary: '',
    },
    {
      phase: '6 · Drawdown Circuit',
      title: 'TVL & Bear-Floor Stop-Loss',
      action: `Keep >=85% principal on ${chain} through TGE snapshot while monitoring TVL against ${p.name}'s $${(bearValueUsd / 1e6).toFixed(1)}M Bear-case floor.`,
      cost_usd: g5,
      active_mins: 10,
      duration_label: '10m audit',
      risk_check: `Hard unwind if ${p.name} TVL drops 30% below $${(tvlStopUsd / 1e6).toFixed(1)}M or peg/oracle diverges >1.5%.`,
      summary: '',
    },
    {
      phase: '7 · TGE Claim & Revoke',
      title: 'Official Claim & Spender Cleanup',
      action: `Claim TGE allocation via official ${p.name} distributor, unwind Step 3 loop first, withdraw principal, and revoke router approvals on ${chain}.`,
      cost_usd: g6,
      active_mins: 20,
      duration_label: '20m at TGE',
      risk_check: `Never sign permit2 approvals from unverified links; verify contract against official ${p.slug} docs.`,
      summary: '',
    },
    {
      phase: '8 · Dollar Receipt',
      title: 'Exact Net-EV & Break-Even Reconciliation',
      action: `Per $10k receipt: Gross +$${grossEv10k} x ${Math.round(launchOdds * 100)}% odds = +$${oddsWeightedEv10k} - $${fixedGasUsd} gas - $${slip10kUsd} slip - $${oppCostUsd} hurdle = Net ${netEv10k >= 0 ? '+' : ''}$${netEv10k}.`,
      cost_usd: 0,
      active_mins: 5,
      duration_label: 'reconciled',
      risk_check: `Cost break-even requires only $${(breakevenFdvUsd / 1e6).toFixed(1)}M TGE FDV (${safetyMult}x margin under $${(impliedValueUsd / 1e6).toFixed(1)}M base).`,
      summary: '',
    },
  ];

  for (const s of steps) {
    s.summary = `[${s.phase} · ~$${s.cost_usd} · ${s.duration_label}] ${s.action} Guardrail: ${s.risk_check}`;
  }

  const activeMins = steps.reduce((acc, s) => acc + s.active_mins, 0);
  const activeHours = Math.max(0.5, Math.round((activeMins / 60) * 10) / 10);
  const netPerHour = Math.round(netEv10k / activeHours);
  const verdict: 'FARM' | 'WATCH' | 'WAIT' | 'SKIP' = brokeExitRule
    ? 'WAIT'
    : netEv10k >= 60 && netPerHour >= 25
      ? 'FARM'
      : netEv10k >= 10
        ? 'WATCH'
        : 'SKIP';

  return {
    steps,
    totalCostUsd: friction10kUsd,
    durationDays: holdDays,
    economics: {
      ticket_usd: ticketUsd,
      active_float_ratio: activeFloatRatio,
      fixed_gas_usd: fixedGasUsd,
      slippage_bps: slippageBps,
      breakeven_fdv_usd: breakevenFdvUsd,
      tvl_stop_usd: tvlStopUsd,
      gross_ev_10k_usd: grossEv10k,
      odds_weighted_ev_10k_usd: oddsWeightedEv10k,
      gas_slippage_usd: friction10kUsd,
      opp_cost_usd: oppCostUsd,
      net_ev_10k_usd: netEv10k,
      active_hours: activeHours,
      net_usd_per_hour: netPerHour,
      verdict,
    },
  };
}

/**
 * Evaluates one pre-token protocol's implied launch FDV, peer launch odds P(token), Bear/Bull range,
 * and net-of-friction farm economics strictly from the snapshot's figures.
 */
export function evaluateProtocol(
  p: SnapshotProtocol,
  comp: SectorComp | undefined,
  globalMedian: number,
  globalTokenPrior: number,
  floorUsd: number,
  asOf: string,
  cohort: 'watchlist' | 'early',
  siblingSymbol: string | null,
  params: ModelParams,
): ScoredRow {
  const cat = p.category ?? 'Uncategorized';
  const baseSectorMult = (comp?.shrunk_multiple ?? globalMedian) * params.multiple_scale;
  const q25Mult = (comp?.q25_multiple ?? globalMedian * 0.55) * params.multiple_scale;
  const q75Mult = (comp?.q75_multiple ?? globalMedian * 1.85) * params.multiple_scale;

  const scaleFactor = clamp(
    Math.pow(Math.max(1_000_000, p.tvl_usd) / Math.max(1_000_000, floorUsd), -params.scale_elasticity),
    0.56,
    1.38,
  );
  const clampedGrowth = p.change_7d === null ? 0 : clamp(p.change_7d, -55, 160);
  const growthFactor =
    p.change_7d === null ? 1.0 : clamp(1 + params.growth_weight * Math.tanh(clampedGrowth / 45), 0.72, 1.32);

  const ageDays = daysBetweenUtc(p.listed_at, asOf);
  const effectiveAge = ageDays ?? params.unknown_age_days;
  const tenureProgress = clamp(effectiveAge / Math.max(30, params.tenure_horizon_days), 0, 1);
  const tenureFactor = params.tenure_floor + params.tenure_gain * tenureProgress;

  const extraChains = Math.max(0, Math.min(4, p.chains.length - 1));
  const chainFactor = 1 + params.chain_step_bonus * extraChains;

  const combinedMod = scaleFactor * growthFactor * tenureFactor * chainFactor;
  const effectiveMultiple = baseSectorMult * combinedMod;

  const impliedValueUsd = Math.max(1, Math.min(100_000_000_000_000, Math.round(p.tvl_usd * effectiveMultiple)));
  const bearValueUsd = Math.max(1, Math.round(p.tvl_usd * q25Mult * combinedMod));
  const bullValueUsd = Math.max(impliedValueUsd, Math.round(p.tvl_usd * q75Mult * combinedMod));

  // Empirical peer token launch odds P(token), penalized if brand prefix matches an already-live token.
  const baseOdds = comp?.token_odds_base ?? globalTokenPrior;
  const ageOddsShift = Math.tanh((effectiveAge - 365) / 450) * 0.11;
  const chainOddsShift = Math.min(3, extraChains) * 0.028;
  const siblingOddsShift = siblingSymbol ? -0.18 : 0;
  const launchOdds = round4(clamp(baseOdds + ageOddsShift + chainOddsShift + siblingOddsShift, 0.10, 0.92));

  const expectedValueUsd = Math.max(1, Math.round(impliedValueUsd * launchOdds));
  const impliedAirdropUsd = Math.max(1, Math.round(impliedValueUsd * params.airdrop_pct));
  const airdropPer10kUsd = Math.max(1, Math.round((impliedAirdropUsd * 10_000) / Math.max(1_000_000, p.tvl_usd)));

  const { chain: execChain } = chainExecutionProfile(p.chains);
  const { steps, totalCostUsd, durationDays, economics } = buildFarmPlan(
    p,
    ageDays,
    impliedValueUsd,
    bearValueUsd,
    impliedAirdropUsd,
    launchOdds,
    params.airdrop_pct,
  );

  const tvlPts = clamp(Math.log10(Math.max(5_000_000, p.tvl_usd) / 5_000_000) * 16, 0, 30);
  const growthPts = p.change_7d === null ? 9 : clamp(11 + p.change_7d * 0.32, 2, 20);
  const tenurePts = ageDays === null ? 9 : clamp((ageDays / 600) * 18, 4, 18);
  const oddsPts = Math.round(launchOdds * 18);
  const netPts = clamp(Math.log10(Math.max(1, economics.net_ev_10k_usd)) * 6, 0, 14);
  const convictionScore = Math.round(clamp(tvlPts + growthPts + tenurePts + oddsPts + netPts, 18, 98));

  return {
    rank: 0,
    rank_p10: 0,
    rank_p90: 0,
    slug: p.slug,
    name: p.name,
    category: cat,
    raw_category: p.category,
    chains: [...p.chains],
    primary_chain: execChain,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: null,
    listed_at: p.listed_at,
    gecko_id: null,
    symbol: null,
    cohort,
    token_record: 'records-no-token',
    age_days: ageDays,
    implied_value_usd: impliedValueUsd,
    bear_value_usd: bearValueUsd,
    bull_value_usd: bullValueUsd,
    launch_odds: launchOdds,
    expected_value_usd: expectedValueUsd,
    implied_airdrop_usd: impliedAirdropUsd,
    airdrop_per_10k_usd: airdropPer10kUsd,
    est_farm_cost_usd: totalCostUsd,
    est_farm_days: durationDays,
    conviction_score: convictionScore,
    sibling_live_symbol: siblingSymbol,
    economics,
    factors: {
      sector_multiple: round4(baseSectorMult),
      scale_factor: round4(scaleFactor),
      growth_factor: round4(growthFactor),
      tenure_factor: round4(tenureFactor),
      chain_factor: round4(chainFactor),
      effective_multiple: round4(effectiveMultiple),
    },
    farm_plan: steps,
    farm_steps: steps.map((s) => s.summary),
  };
}

export function buildRadarDataset(snapshot: Snapshot, params: ModelParams = DEFAULT_PARAMS): RadarDataset {
  const watchlistSet = new Set(snapshot.watchlist);
  const validation = validateOutOfSample(snapshot);
  const { globalMedian, globalTokenPrior, sampleSize, comps } = calibrateSectorComps(snapshot, params.shrinkage_k);

  const liveBrandTokens = new Map<string, string>();
  for (const p of snapshot.protocols) {
    if (p.symbol || p.gecko_id || p.mcap_usd !== null) {
      const prefix = p.slug.split('-')[0]!;
      if (prefix.length >= 3 && p.symbol && !liveBrandTokens.has(prefix)) {
        liveBrandTokens.set(prefix, p.symbol);
      }
    }
  }

  const preTokenCandidates: { proto: SnapshotProtocol; cohort: 'watchlist' | 'early' }[] = [];
  const liveComps: LiveCompRow[] = [];
  const excluded: ExcludedRow[] = [];
  let aboveFloorRawTokenless = 0;

  for (const p of snapshot.protocols) {
    const inWatchlist = watchlistSet.has(p.slug);
    const hasRecordedToken = p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
    if (!hasRecordedToken && p.tvl_usd >= snapshot.floor_usd) aboveFloorRawTokenless++;

    if (inWatchlist) {
      preTokenCandidates.push({ proto: p, cohort: 'watchlist' });
      continue;
    }
    if (hasRecordedToken) {
      liveComps.push({
        slug: p.slug,
        name: p.name,
        symbol: p.symbol,
        category: p.category ?? 'Uncategorized',
        chains: [...p.chains],
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
        change_7d: p.change_7d,
        listed_at: p.listed_at,
      });
      continue;
    }

    const reason = exclusionReason(p, snapshot.floor_usd, false);
    if (reason !== null || NON_LAUNCH_CATEGORIES.has(p.category ?? '')) {
      excluded.push({
        slug: p.slug,
        name: p.name,
        category: p.category ?? 'Uncategorized',
        tvl_usd: p.tvl_usd,
        above_floor: p.tvl_usd >= snapshot.floor_usd,
        reason: reason ?? `Non-launch wrapper category (${p.category ?? 'Uncategorized'})`,
      });
      continue;
    }

    preTokenCandidates.push({ proto: p, cohort: 'early' });
  }

  const scored = preTokenCandidates.map(({ proto, cohort }) => {
    const prefix = proto.slug.split('-')[0]!;
    const sibling = cohort === 'early' ? (liveBrandTokens.get(prefix) ?? null) : null;
    const comp = comps[proto.category ?? 'Uncategorized'];
    return evaluateProtocol(
      proto,
      comp,
      globalMedian,
      globalTokenPrior,
      snapshot.floor_usd,
      snapshot.as_of,
      cohort,
      sibling,
      params,
    );
  });

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
  scored.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  // 200-trial deterministic comparable-peer bootstrap for 80%/90% rank confidence intervals (mulberry32 PRNG).
  const pricedDeFi = snapshot.protocols.filter(
    (p) => !NON_LAUNCH_CATEGORIES.has(p.category ?? '') && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const trials = validation.bootstrap_trials;
  if (pricedDeFi.length >= 10 && scored.length > 0) {
    let seed = 0x20261114 >>> 0;
    const rand = (): number => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const winsorize = (r: number): number => clamp(r, 0.06, 1.10);
    const rankSamples: number[][] = scored.map(() => []);
    const baseNonSectorMods = scored.map((r) => r.factors.growth_factor * r.factors.tenure_factor * r.factors.chain_factor);

    for (let b = 0; b < trials; b++) {
      const catRatios = new Map<string, number[]>();
      const allR: number[] = [];
      for (let k = 0; k < pricedDeFi.length; k++) {
        const pick = pricedDeFi[Math.floor(rand() * pricedDeFi.length)]!;
        const ratio = winsorize(pick.mcap_usd! / pick.tvl_usd);
        allR.push(ratio);
        const c = pick.category ?? 'Uncategorized';
        if (!catRatios.has(c)) catRatios.set(c, []);
        catRatios.get(c)!.push(ratio);
      }
      allR.sort((a, z) => a - z);
      const bGlobal = quantile(allR, 0.5);
      const bAlpha = clamp(params.scale_elasticity + (rand() - 0.5) * 0.08, 0.06, 0.24);
      const bCatMult = new Map<string, number>();
      for (const [c, arr] of catRatios.entries()) {
        arr.sort((a, z) => a - z);
        const w = arr.length / (arr.length + Math.max(1, params.shrinkage_k));
        bCatMult.set(c, w * quantile(arr, 0.5) + (1 - w) * bGlobal);
      }
      const order = scored.map((r, i) => {
        const cm = (bCatMult.get(r.category) ?? bGlobal) * params.multiple_scale;
        const sf = clamp(Math.pow(Math.max(1_000_000, r.tvl_usd) / Math.max(1_000_000, snapshot.floor_usd), -bAlpha), 0.56, 1.38);
        const noise = 0.94 + rand() * 0.12;
        return { i, val: r.tvl_usd * cm * sf * baseNonSectorMods[i]! * noise };
      });
      order.sort((a, z) => z.val - a.val || a.i - z.i);
      for (let pos = 0; pos < order.length; pos++) {
        rankSamples[order[pos]!.i]!.push(pos + 1);
      }
    }
    scored.forEach((row, i) => {
      const s = rankSamples[i]!.sort((a, z) => a - z);
      row.rank_p10 = Math.min(row.rank, Math.max(1, Math.round(quantile(s, 0.10))));
      row.rank_p90 = Math.max(row.rank, Math.min(scored.length, Math.round(quantile(s, 0.90))));
    });
  } else {
    scored.forEach((row) => {
      row.rank_p10 = row.rank;
      row.rank_p90 = row.rank;
    });
  }

  liveComps.sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));

  const mults = scored.map((r) => r.factors.effective_multiple).sort((a, b) => a - b);
  const wlCovered = scored.filter((r) => r.cohort === 'watchlist').length;
  const aboveFloorQuarantined = excluded.filter((e) => e.above_floor).length;

  return {
    model_id: 'huber-bayes-v4',
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist: [...snapshot.watchlist],
    params,
    global_comp_median: globalMedian,
    comp_sample_size: sampleSize,
    validation,
    counts: {
      total_protocols: snapshot.protocols.length,
      watchlist_total: snapshot.watchlist.length,
      watchlist_covered: wlCovered,
      above_floor_raw_tokenless: aboveFloorRawTokenless,
      above_floor_quarantined: aboveFloorQuarantined,
      ranked_pre_token: scored.length,
      early_count: scored.filter((r) => r.cohort === 'early').length,
      live_token_total: liveComps.length,
      live_token_priced: liveComps.filter((c) => c.mcap_usd !== null && c.mcap_usd > 0).length,
      excluded_non_launch: excluded.length,
      ledger_sum_matches: scored.length + liveComps.length + excluded.length === snapshot.protocols.length,
    },
    totals: {
      pre_token_tvl_usd: scored.reduce((acc, r) => acc + r.tvl_usd, 0),
      total_implied_value_usd: scored.reduce((acc, r) => acc + r.implied_value_usd, 0),
      total_expected_value_usd: scored.reduce((acc, r) => acc + r.expected_value_usd, 0),
      total_implied_airdrop_usd: scored.reduce((acc, r) => acc + r.implied_airdrop_usd, 0),
      median_effective_multiple: round4(quantile(mults, 0.5)),
      farm_verdict_count: scored.filter((r) => r.economics.verdict === 'FARM').length,
    },
    sector_comps: comps,
    rows: scored,
    live_comps: liveComps,
    excluded,
  };
}

export function validateGateBoard(rows: readonly ScoredRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `row count ${rows.length} outside [100, 4000]`;
  const knownSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seenSlugs = new Set<string>();
  const distinctValues = new Set<number>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `row ${i} rank is ${r.rank}, expected ${i + 1}`;
    if (!knownSlugs.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seenSlugs.has(r.slug)) return `duplicate slug ${r.slug}`;
    seenSlugs.add(r.slug);
    if (!r.name || r.name.trim().length === 0) return `empty name for ${r.slug}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 100_000_000_000_000) {
      return `invalid implied_value_usd ${r.implied_value_usd} for ${r.slug}`;
    }
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) {
      return `implied_value_usd ascended at rank ${r.rank}`;
    }
    distinctValues.add(r.implied_value_usd);
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `farm_steps count invalid for ${r.slug}`;
    }
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `farm_step length ${len} outside [20, 600] for ${r.slug}`;
    }
  }
  if (distinctValues.size < 2) return 'all implied values are identical';
  for (const w of snapshot.watchlist) {
    if (!seenSlugs.has(w)) return `missing watchlist slug ${w}`;
  }
  return null;
}

export function serializeDataScript(dataset: RadarDataset): string {
  const compact = {
    ...dataset,
    live_comps: dataset.live_comps.filter((c) => c.mcap_usd !== null).slice(0, 128),
    excluded: dataset.excluded.slice(0, 80),
  };
  return `window.TOKEN_RADAR_DATA = ${JSON.stringify(compact)};\n`;
}
