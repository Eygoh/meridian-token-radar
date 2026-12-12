# meridian-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Meridian Launch Radar reads a sealed DefiLlama protocol snapshot, separates live-token protocols and non-launch wrappers from pre-token candidates, calibrates empirical sector Mcap/TVL multiples with dual held-out IRLS Huber-Ridge cross-validation, temporal walk-forward testing, FNV-1a noise placebo controls, and L2 logistic token-odds estimation, and builds an offline evidence-first dashboard with peer size-curve plots, live parity self-checks, valuation waterfalls, and 8-step dollar-reconciled farming playbooks.

## Architecture

- **`main.ts`** — Deterministic Node 22 entrypoint (standard library only). Reads `/input/snapshot.json`, validates all seven gate invariants, emits `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and seals `/output/dossier.json` via `vendor/makefun-board.ts`.
- **`lib/valuation.ts`** — Partitions the 758-protocol snapshot into 174 clean pre-token candidates (40 watchlist `>=$50M` + 134 early discovery `<$50M`), 416 live-token comparables (128 priced for dual held-out 5-fold CV & temporal walk-forward validation: `3.38x` / `2.35x` median error vs `4.91x` flat `0.25x` baseline, FNV-1a noise placebo rejected at `2.50x`, `80.5%` OOS 80%-interval coverage; `0.833` clean-DeFi / `0.817` all-758 OOS token-odds AUC; 200-trial comparable-peer bootstrap rank CIs), and 168 quarantined wrappers/bridges/CEXs.
- **`dashboard/`** — Zero-network offline Midnight-Obsidian desk (`index.html`, `app.css`, `engine.js`, `app.js`) shipping uncut client-executable `calibrateSectorCompsClient()`, dual held-out & placebo `auditHeldOutOos()`, `verifyBoardParity()` (`174/174` `$0` drift), 80-trial `bootstrapRankIntervalsClient()`, live `$2.5k / $10k / $50k` active-float ticket sizing, `★` shortlist pins, side-by-side comparison matrix, `Ctrl+K` command palette, inline SVG peer size-curve scatter plots, `-15%` 7d TVL `WAIT` exit-rule gates, and 8-step dollar-reconciled execution plans.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=2bta9p65&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
