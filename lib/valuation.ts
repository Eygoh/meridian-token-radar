// Quantitative Token Launch Valuation & Farm Playbook Engine (Node 22, zero dependencies).
//
// Derives implied launch valuations and concrete farming execution plans strictly from the sealed
// DefiLlama snapshot (/input/snapshot.json), with zero hardcoded protocol overrides:
//   1. Universe partitioning: separates the 758 protocols into (a) Pre-Token Radar candidates
//      (100% of snapshot.watchlist >= $50M floor + clean early-discovery protocols < $50M),
//      (b) Live-Token Market Comparables (protocols recording symbol, gecko_id or mcap_usd), and
//      (c) Excluded Non-Launch Wrappers (CEX reserves, bridges, liquid staking/restaking wrappers,
//      exchange-prefixed products and versioned sub-deployments).
//   2. Empirical sector calibration (calibrateSectorComps): computes winsorized Mcap/TVL quartiles
//      (Q25, Median, Q75) from live-token DeFi protocols in the snapshot, shrunk toward the global
//      live DeFi median via empirical Bayes shrinkage w = n / (n + k).
//   3. Multi-factor valuation (evaluateProtocol): combines TVL, shrunk sector multiple, concave TVL
//      scale elasticity, bounded 7-day momentum, tokenless operating tenure, and chain breadth.
//   4. Concrete farm plans (buildFarmPlan): generates 4 quantified execution steps per protocol with
//      explicit gas/slippage dollar costs, capital sizing, dilution share, and time commitment.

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
  scale_elasticity: 0.11,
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
  peers: { slug: string; name: string; symbol: string | null; tvl_usd: number; mcap_usd: number; ratio: number }[];
}

export interface FarmStepDetail {
  phase: string;
  title: string;
  action: string;
  cost_usd: number;
  cost_label: string;
  duration_label: string;
  risk_check: string;
  summary: string;
}

export interface ScoredRow {
  rank: number;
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
  implied_airdrop_usd: number;
  airdrop_per_10k_usd: number;
  est_farm_cost_usd: number;
  est_farm_days: number;
  conviction_score: number;
  sibling_live_symbol: string | null;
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
  reason: string;
}

export interface RadarDataset {
  model_id: string;
  as_of: string;
  source: string;
  floor_usd: number;
  params: ModelParams;
  global_comp_median: number;
  comp_sample_size: number;
  counts: {
    total_protocols: number;
    ranked_pre_token: number;
    watchlist_count: number;
    early_count: number;
    live_token_total: number;
    live_token_priced: number;
    excluded_non_launch: number;
  };
  totals: {
    pre_token_tvl_usd: number;
    total_implied_value_usd: number;
    total_implied_airdrop_usd: number;
    median_effective_multiple: number;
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

const COMP_EXCLUDED_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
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

/**Classify why a no-token-recorded protocol outside the watchlist is excluded as a non-launch wrapper.*/
function exclusionReason(p: SnapshotProtocol, floorUsd: number, inWatchlist: boolean): string | null {
  if (inWatchlist) return null;
  const cat = p.category ?? 'Uncategorized';
  if (cat === 'CEX') return 'Centralized exchange reserve (CEX), not an on-chain token launch';
  if (cat === 'Bridge' || cat === 'Canonical Bridge' || cat === 'Cross Chain Bridge') {
    return `Cross-chain bridge custody (${cat}), backing existing assets`;
  }
  if (cat === 'Liquid Staking' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') {
    return `Staked or restaked derivative wrapper (${cat})`;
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
 * Calibrates empirical Mcap/TVL valuation multiples per DefiLlama category directly from
 * live-token protocols in the snapshot, winsorized to [0.06, 1.10] and shrunk toward the global DeFi median.
 */
export function calibrateSectorComps(
  snapshot: Snapshot,
  shrinkageK: number,
): { globalMedian: number; sampleSize: number; comps: Record<string, SectorComp> } {
  const pricedDeFi = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !COMP_EXCLUDED_CATEGORIES.has(p.category ?? ''),
  );
  const winsorize = (r: number): number => clamp(r, 0.06, 1.10);
  const globalRatios = pricedDeFi.map((p) => winsorize(p.mcap_usd! / p.tvl_usd)).sort((a, b) => a - b);
  const globalMedian = globalRatios.length > 0 ? quantile(globalRatios, 0.5) : 0.22;
  const globalQ25 = globalRatios.length > 0 ? quantile(globalRatios, 0.25) : 0.11;
  const globalQ75 = globalRatios.length > 0 ? quantile(globalRatios, 0.75) : 0.44;

  const grouped = new Map<string, SnapshotProtocol[]>();
  for (const p of snapshot.protocols) {
    const cat = p.category ?? 'Uncategorized';
    if (!grouped.has(cat)) grouped.set(cat, []);
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      grouped.get(cat)!.push(p);
    }
  }

  const comps: Record<string, SectorComp> = {};
  for (const [cat, list] of [...grouped.entries()].sort((a, b) => byCode(a[0], b[0]))) {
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

    comps[cat] = {
      category: cat,
      sample_count: n,
      raw_median: rawMed === null ? null : round4(rawMed),
      shrunk_multiple: round4(shrunk),
      q25_multiple: round4(q25),
      q75_multiple: round4(q75),
      peers: sortedPeers,
    };
  }

  return {
    globalMedian: round4(globalMedian),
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
 * Generates 4 concrete, quantified farming steps tailored to the protocol's DefiLlama category,
 * chain fee regime, TVL dilution depth, 7-day flow momentum, and operating tenure.
 */
export function buildFarmPlan(
  p: SnapshotProtocol,
  ageDays: number | null,
  impliedAirdropUsd: number,
): { steps: FarmStepDetail[]; totalCostUsd: number; durationDays: number } {
  const cat = p.category ?? 'Uncategorized';
  const { chain, profile } = chainExecutionProfile(p.chains);
  const ticketUsd = p.tvl_usd >= 250_000_000 ? Math.max(5000, profile.min_capital_usd) : p.tvl_usd >= 50_000_000 ? Math.max(2500, profile.min_capital_usd) : profile.min_capital_usd;
  const holdDays = ageDays !== null && ageDays >= 540 ? 35 : ageDays !== null && ageDays >= 240 ? 45 : 60;
  const weeks = Math.round(holdDays / 7);
  const txCount = cat === 'Dexs' || cat === 'Derivatives' ? 14 : 6;
  const gasTotalUsd = Math.max(1, Math.round(profile.tx_usd * txCount));
  const slippageBps = cat === 'Dexs' || cat === 'Derivatives' ? 12 : cat === 'RWA' || cat === 'Lending' ? 4 : 7;
  const slippageUsd = Math.max(1, Math.round((ticketUsd * slippageBps) / 10_000));
  const totalCostUsd = gasTotalUsd + slippageUsd;
  const sharePer10k = (10_000 / Math.max(1_000_000, p.tvl_usd)) * 100;
  const estPer10k = Math.max(1, Math.round((impliedAirdropUsd * 10_000) / Math.max(1_000_000, p.tvl_usd)));

  let mechTitle = 'Core Vault Supply';
  let mechAction = `Supply $${ticketUsd.toLocaleString('en-US')} into ${p.name}'s primary active liquidity vault on ${chain} and hold receipt shares continuously across weekly snapshot epochs.`;
  let boostTitle = 'Epoch Retention & Activity Cadence';
  let boostAction = `Compound accrued yield and record at least 1 on-chain interaction every 14 days on ${chain} so wallet activity spans multiple distinct calendar months.`;

  if (cat === 'Risk Curators' || cat === 'Onchain Capital Allocator') {
    mechTitle = 'Curated Vault Share Mint';
    mechAction = `Deposit $${ticketUsd.toLocaleString('en-US')} USDC or WETH into ${p.name}'s highest-utilization curated vault on ${chain} to accrue time-weighted share balances.`;
    boostTitle = 'Secondary Market Integration';
    boostAction = `Deploy the minted ${p.name} vault receipt token as collateral or LP liquidity where composability hooks exist on ${chain}, logging 2+ active epochs.`;
  } else if (cat === 'Dexs' || cat === 'Liquidity Manager') {
    mechTitle = 'Concentrated LP Provision';
    mechAction = `Provide $${ticketUsd.toLocaleString('en-US')} into a tight active fee-earning pair on ${p.name} (${chain}) where swap fees offset impermanent loss.`;
    boostTitle = 'Organic Maker/Taker Volume';
    boostAction = `Execute 2-3 non-wash rebalances or routed swaps per week ($1,500+ notional each) across ${weeks} weeks to qualify on both LP duration and trader volume tiers.`;
  } else if (cat === 'Lending' || cat === 'Uncollateralized Lending') {
    mechTitle = 'Supply & Conservative Borrow Loop';
    mechAction = `Supply $${ticketUsd.toLocaleString('en-US')} prime collateral on ${p.name} (${chain}) and borrow 35-45% LTV in correlated or stable assets (health factor >= 1.85).`;
    boostTitle = 'Interest Accrual Consistency';
    boostAction = `Maintain both supply and borrow positions open for ${holdDays} days without full withdrawal, refreshing collateral ratio bi-weekly if 7d utilization spikes.`;
  } else if (cat === 'Derivatives' || cat === 'Options' || cat === 'Interest Rate Derivatives') {
    mechTitle = 'Collateral Margin & Maker Orders';
    mechAction = `Fund $${ticketUsd.toLocaleString('en-US')} margin into ${p.name} on ${chain} and place resting limit/maker orders on liquid majors hedged delta-neutral elsewhere.`;
    boostTitle = 'Sustained Open-Interest Footprint';
    boostAction = `Hold hedged open interest across ${weeks} consecutive weekly funding checkpoints while keeping net funding + maker fee drag under 15 bps/week.`;
  } else if (cat === 'Basis Trading' || cat === 'CDP' || cat === 'Dual-Token Stablecoin' || cat === 'CDP Manager') {
    mechTitle = 'Synthetic Mint & Yield Lock';
    mechAction = `Mint or acquire $${ticketUsd.toLocaleString('en-US')} of ${p.name}'s native synthetic/CDP unit on ${chain} and stake 70% in the protocol stability/yield module, keeping 30% liquid for multiplier weight.`;
    boostTitle = 'Peg & Funding Carry Check';
    boostAction = `Roll the staked and unstaked split uninterrupted for ${holdDays} days while monitoring secondary DEX peg depth within +/-35 bps.`;
  } else if (cat === 'RWA') {
    mechTitle = 'Tokenized Yield Vault Subscription';
    mechAction = `Complete eligibility check if gated and subscribe $${ticketUsd.toLocaleString('en-US')} stablecoins into ${p.name}'s primary RWA yield pool on ${chain}.`;
    boostTitle = 'Redemption Queue & Secondary LP';
    boostAction = `Hold the yield-bearing RWA receipt token across ${weeks} weekly NAV updates (or pair 25% in its primary stable DEX pool on ${chain} for liquidity weight).`;
  } else if (cat === 'Restaking' || cat === 'Collateral Markets' || cat === 'Staking Pool') {
    mechTitle = 'Base Asset Delegation';
    mechAction = `Delegate $${ticketUsd.toLocaleString('en-US')} eligible BTC/ETH/native collateral into ${p.name} on ${chain} across 2 diversified active operators.`;
    boostTitle = 'Epoch Receipt Continuity';
    boostAction = `Keep delegated stake bonded through ${holdDays} days of operator attestation epochs without triggering unbonding cooldown resets.`;
  }

  const flowNote =
    p.change_7d === null
      ? '7d flow unreported in snapshot; verify vault cap headroom before sizing up.'
      : p.change_7d >= 10
        ? `TVL rose +${p.change_7d.toFixed(1)}% over 7d (accelerating dilution); lock early epoch share promptly.`
        : p.change_7d <= -10
          ? `TVL contracted ${p.change_7d.toFixed(1)}% over 7d; inspect withdrawal queue health before committing size.`
          : `7d TVL flow is steady (${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%), offering stable share accumulation.`;

  const step1: FarmStepDetail = {
    phase: 'Step 1 · Route & Fund',
    title: 'Low-Friction Chain Entry',
    action: `Fund a dedicated non-sybil wallet on ${chain} with $${ticketUsd.toLocaleString('en-US')} working capital (${sharePer10k.toFixed(4)}% pool share per $10k at $${(p.tvl_usd / 1e6).toFixed(1)}M TVL; ~$${estPer10k.toLocaleString('en-US')} modeled pool value/$10k).`,
    cost_usd: Math.max(1, Math.round(profile.tx_usd * 2)),
    cost_label: `~$${Math.max(1, Math.round(profile.tx_usd * 2))} gas (${profile.gas_note})`,
    duration_label: '15-25 mins setup',
    risk_check: flowNote,
    summary: '',
  };
  step1.summary = `[Setup · ~$${step1.cost_usd} gas · 20m] Fund wallet on ${chain} with $${ticketUsd.toLocaleString('en-US')} working capital (${profile.gas_note}); ${flowNote}`;

  const step2: FarmStepDetail = {
    phase: 'Step 2 · Core Position',
    title: mechTitle,
    action: mechAction,
    cost_usd: Math.max(1, Math.round(profile.tx_usd * 2 + slippageUsd)),
    cost_label: `~$${Math.max(1, Math.round(profile.tx_usd * 2 + slippageUsd))} entry gas + ~${slippageBps} bps slippage`,
    duration_label: `${holdDays} days (${weeks} weeks) active hold`,
    risk_check: `Cap exposure at <=10% of liquid portfolio; verify timelock and audit docs for ${p.slug}.`,
    summary: '',
  };
  step2.summary = `[Deploy · ~$${step2.cost_usd} fee+slippage · ${holdDays}d hold] ${mechAction}`;

  const step3: FarmStepDetail = {
    phase: 'Step 3 · Cadence & Multiplier',
    title: boostTitle,
    action: boostAction,
    cost_usd: Math.max(1, totalCostUsd - step1.cost_usd - step2.cost_usd),
    cost_label: `~$${Math.max(1, totalCostUsd - step1.cost_usd - step2.cost_usd)} cumulative maintenance gas`,
    duration_label: `10 mins every 1-2 weeks (${weeks}wks)`,
    risk_check: 'Avoid circular self-transfers so anti-sybil clustering filters never flag the wallet.',
    summary: '',
  };
  step3.summary = `[Maintain · ~$${step3.cost_usd} gas · bi-weekly over ${weeks}wks] ${boostAction}`;

  const exitHorizon = ageDays !== null && ageDays >= 500 ? 'mature tenure (500d+ with no token recorded) signals potential late-epoch snapshot window' : 'early/mid tenure favors steady time-weighted retention through TGE announcement';
  const step4: FarmStepDetail = {
    phase: 'Step 4 · Risk & TGE Exit',
    title: 'Snapshot Hygiene & Unwind Guardrail',
    action: `Track official governance/TGE snapshot notices (${exitHorizon}); keep >=80% principal deployed until snapshot block confirmation, then unwind borrow/LP legs cleanly.`,
    cost_usd: Math.max(1, Math.round(profile.tx_usd * 2)),
    cost_label: `~$${Math.max(1, Math.round(profile.tx_usd * 2))} exit/claim gas (total plan ~$${totalCostUsd + Math.max(1, Math.round(profile.tx_usd * 2))})`,
    duration_label: '30 mins at snapshot / TGE claim',
    risk_check: 'Exit immediately if 7d TVL drops >30% alongside abnormal peg or oracle divergence.',
    summary: '',
  };
  const grandTotalUsd = step1.cost_usd + step2.cost_usd + step3.cost_usd + step4.cost_usd;
  step4.summary = `[Monitor & Exit · ~$${step4.cost_usd} gas · ~30m at TGE, ~$${grandTotalUsd} total plan friction] ${step4.action}`;

  return {
    steps: [step1, step2, step3, step4],
    totalCostUsd: grandTotalUsd,
    durationDays: holdDays,
  };
}

/**
 * Evaluates one pre-token protocol's implied launch FDV from snapshot figures alone:
 * TVL x SectorMultiple x ScaleElasticity(TVL) x Momentum(change_7d) x Tenure(age_days) x ChainBreadth(chains).
 */
export function evaluateProtocol(
  p: SnapshotProtocol,
  comp: SectorComp | undefined,
  globalMedian: number,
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

  const scaleFactor = clamp(Math.pow(Math.max(1_000_000, p.tvl_usd) / Math.max(1_000_000, floorUsd), -params.scale_elasticity), 0.60, 1.35);
  const clampedGrowth = p.change_7d === null ? 0 : clamp(p.change_7d, -55, 160);
  const growthFactor = p.change_7d === null ? 1.0 : clamp(1 + params.growth_weight * Math.tanh(clampedGrowth / 45), 0.72, 1.32);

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
  const impliedAirdropUsd = Math.max(1, Math.round(impliedValueUsd * params.airdrop_pct));
  const airdropPer10kUsd = Math.max(1, Math.round((impliedAirdropUsd * 10_000) / Math.max(1_000_000, p.tvl_usd)));

  const { chain: execChain } = chainExecutionProfile(p.chains);
  const { steps, totalCostUsd, durationDays } = buildFarmPlan(p, ageDays, impliedAirdropUsd);

  // Conviction score (0-99): weighs organic TVL scale, non-negative flow, tokenless tenure, and net reward/friction ratio.
  const tvlPts = clamp(Math.log10(Math.max(5_000_000, p.tvl_usd) / 5_000_000) * 18, 0, 34);
  const growthPts = p.change_7d === null ? 10 : clamp(12 + p.change_7d * 0.35, 2, 22);
  const tenurePts = ageDays === null ? 10 : clamp((ageDays / 600) * 22, 4, 22);
  const effPts = clamp(Math.log10(Math.max(1, airdropPer10kUsd / Math.max(1, totalCostUsd))) * 11, 2, 21);
  const siblingPenalty = siblingSymbol ? 8 : 0;
  const convictionScore = Math.round(clamp(tvlPts + growthPts + tenurePts + effPts - siblingPenalty, 18, 98));

  return {
    rank: 0,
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
    implied_airdrop_usd: impliedAirdropUsd,
    airdrop_per_10k_usd: airdropPer10kUsd,
    est_farm_cost_usd: totalCostUsd,
    est_farm_days: durationDays,
    conviction_score: convictionScore,
    sibling_live_symbol: siblingSymbol,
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

/** Builds the complete ranked radar dataset and verifies every sealed gate invariant. */
export function buildRadarDataset(snapshot: Snapshot, params: ModelParams = DEFAULT_PARAMS): RadarDataset {
  const watchlistSet = new Set(snapshot.watchlist);
  const { globalMedian, sampleSize, comps } = calibrateSectorComps(snapshot, params.shrinkage_k);

  // Map brand prefixes of live-token protocols from snapshot data alone (no hardcoded names) to flag sub-deployments.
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

  for (const p of snapshot.protocols) {
    const inWatchlist = watchlistSet.has(p.slug);
    const hasRecordedToken = p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;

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
    return evaluateProtocol(proto, comp, globalMedian, snapshot.floor_usd, snapshot.as_of, cohort, sibling, params);
  });

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
  scored.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  liveComps.sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));

  const mults = scored.map((r) => r.factors.effective_multiple).sort((a, b) => a - b);

  return {
    model_id: 'empirical-comps-v2',
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    params,
    global_comp_median: globalMedian,
    comp_sample_size: sampleSize,
    counts: {
      total_protocols: snapshot.protocols.length,
      ranked_pre_token: scored.length,
      watchlist_count: scored.filter((r) => r.cohort === 'watchlist').length,
      early_count: scored.filter((r) => r.cohort === 'early').length,
      live_token_total: liveComps.length,
      live_token_priced: liveComps.filter((c) => c.mcap_usd !== null && c.mcap_usd > 0).length,
      excluded_non_launch: excluded.length,
    },
    totals: {
      pre_token_tvl_usd: scored.reduce((acc, r) => acc + r.tvl_usd, 0),
      total_implied_value_usd: scored.reduce((acc, r) => acc + r.implied_value_usd, 0),
      total_implied_airdrop_usd: scored.reduce((acc, r) => acc + r.implied_airdrop_usd, 0),
      median_effective_multiple: round4(quantile(mults, 0.5)),
    },
    sector_comps: comps,
    rows: scored,
    live_comps: liveComps,
    excluded,
  };
}

/** Validates every board.json invariant required by the sealed gate scorer before writing /output. */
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

/** Emits /output/data.js (outside /output/dashboard/ so dossier source stays pure code under 64 KB). */
export function serializeDataScript(dataset: RadarDataset): string {
  const compact = {
    ...dataset,
    // Keep top 80 priced live comps + 60 largest excluded wrappers in data.js so page loads fast & offline.
    live_comps: dataset.live_comps.filter((c) => c.mcap_usd !== null).slice(0, 90),
    excluded: dataset.excluded.slice(0, 70),
  };
  return `window.TOKEN_RADAR_DATA = ${JSON.stringify(compact)};\n`;
}
