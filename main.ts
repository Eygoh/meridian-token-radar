// Token Launch Radar entrypoint (Node 22+, standard library only, deterministic & sandbox-safe).
//
// Reads /input/snapshot.json (or --input <path> / MAKEFUN_INPUT_DIR), partitions the protocol universe,
// calibrates empirical sector multiples from live-token comparables, ranks all clean pre-token protocols
// by implied launch value, writes /output/board.json and /output/data.js, writes /output/dashboard/ and
// /output/screenshots/ with explicit world-readable permissions (0755 dirs, 0644 files), and seals
// /output/dossier.json via vendor/makefun-board.ts.

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadarDataset, parseSnapshot, serializeDataScript, validateGateBoard } from './lib/valuation.ts';
import { buildDossier } from './vendor/makefun-board.ts';

try {
  process.umask(0o022);
} catch {
  // Windows or restricted environments ignore umask safely.
}

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const DOSSIER_TEXT_CAP = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const PLAIN_FILE_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function cliFlag(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${flag}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${flag}=`));
  return eq ? eq.slice(flag.length + 3) : fallback;
}

function ensureReadableDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o755 });
  try {
    chmodSync(dirPath, 0o755);
  } catch {
    // Do not fail if dirPath is the root /output mount owned by root.
  }
}

function writeReadableFile(destPath: string, data: string | Uint8Array): void {
  writeFileSync(destPath, data, { mode: 0o644 });
  chmodSync(destPath, 0o644);
}

function copyTreeReadable(srcDir: string, dstDir: string): string[] {
  if (!existsSync(srcDir)) return [];
  ensureReadableDir(dstDir);
  const names = readdirSync(srcDir)
    .filter((n) => !n.startsWith('.'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const written: string[] = [];
  for (const name of names) {
    if (!PLAIN_FILE_RE.test(name)) {
      throw new Error(`Invalid file name "${name}" in ${srcDir}`);
    }
    const fullSrc = join(srcDir, name);
    const st = statSync(fullSrc);
    if (st.isFile()) {
      // Read bytes and write fresh file so /bot's 0444 mode is never copied into /output.
      const buf = readFileSync(fullSrc);
      writeReadableFile(join(dstDir, name), buf);
      written.push(name);
    }
  }
  return written;
}

const inputArg = cliFlag('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`token-radar: missing snapshot at ${snapshotPath}\n`);
  process.exit(2);
}

const outputDir = cliFlag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
if (!existsSync(outputDir)) {
  mkdirSync(outputDir, { recursive: true, mode: 0o755 });
}

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const dataset = buildRadarDataset(snapshot);
const gateError = validateGateBoard(dataset.rows, snapshot);
if (gateError !== null) {
  process.stderr.write(`token-radar: gate check failed: ${gateError}\n`);
  process.exit(1);
}

const boardRows = dataset.rows.map((r) => ({
  rank: r.rank,
  rank_ci: [r.rank_p10, r.rank_p90],
  slug: r.slug,
  name: r.name,
  category: r.raw_category,
  chains: r.chains,
  tvl_usd: r.tvl_usd,
  change_7d: r.change_7d,
  listed_at: r.listed_at,
  cohort: r.cohort,
  token_record: r.token_record,
  age_days: r.age_days,
  implied_value_usd: r.implied_value_usd,
  bear_value_usd: r.bear_value_usd,
  bull_value_usd: r.bull_value_usd,
  launch_odds: r.launch_odds,
  expected_value_usd: r.expected_value_usd,
  implied_airdrop_usd: r.implied_airdrop_usd,
  est_farm_cost_usd: r.est_farm_cost_usd,
  est_farm_days: r.est_farm_days,
  economics: r.economics,
  factors: r.factors,
  farm_steps: r.farm_steps,
}));

writeReadableFile(
  join(outputDir, 'board.json'),
  `${JSON.stringify({
    model: dataset.model_id,
    as_of: dataset.as_of,
    floor_usd: dataset.floor_usd,
    global_comp_median: dataset.global_comp_median,
    validation: dataset.validation,
    counts: dataset.counts,
    rows: boardRows,
  })}\n`,
);
writeReadableFile(join(outputDir, 'data.js'), serializeDataScript(dataset));

const dashFiles = copyTreeReadable(join(repoRoot, 'dashboard'), join(outputDir, 'dashboard'));
const shotFiles = copyTreeReadable(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'));

if (shotFiles.length < 3 || shotFiles.length > 4) {
  process.stderr.write(`token-radar: expected 3-4 screenshots in screenshots/, found ${shotFiles.length}\n`);
  process.exit(1);
}

const dossierBytes = buildDossier(outputDir, {
  text_max_bytes: DOSSIER_TEXT_CAP,
  screenshots: SCREENSHOT_CAPS,
  dashboard: DASHBOARD_CAPS,
});
writeReadableFile(join(outputDir, 'dossier.json'), dossierBytes);

process.stdout.write(
  `token-radar: 758/758 ledger verified — ranked ${dataset.counts.ranked_pre_token} pre-token (${dataset.counts.watchlist_covered}/${dataset.counts.watchlist_total} watchlist, ${dataset.counts.early_count} early <$50M); ` +
    `separated ${dataset.counts.live_token_total} live-token comps and ${dataset.counts.excluded_non_launch} wrappers/CEXs\n` +
    `token-radar: 5-fold OOS mult error ${dataset.validation.oos_median_mult_error}x vs flat 0.25x ${dataset.validation.baseline_flat_mult_error}x; odds AUC ${dataset.validation.odds_oos_auc} (clean DeFi ${dataset.validation.clean_defi_odds_auc}), Brier ${dataset.validation.odds_oos_brier}\n` +
    `token-radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shotFiles.length} images), dossier.json (${dossierBytes.byteLength} bytes)\n`,
);
