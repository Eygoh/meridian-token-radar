# meridian-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Meridian Launch Radar reads a sealed DefiLlama protocol snapshot, separates live-token protocols and non-launch wrappers from pre-token candidates, calibrates empirical sector Mcap/TVL multiples with 5-feature Huber-Ridge cross-validation and L2 logistic token-odds estimation, and builds an offline Swiss-editorial dashboard with peer size-curve plots, interactive factor weights, valuation waterfalls, and 6-step costed farming playbooks.

## Architecture

- **`main.ts`** — Deterministic Node 22 entrypoint (standard library only). Reads `/input/snapshot.json`, validates all seven gate invariants, emits `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and seals `/output/dossier.json` via `vendor/makefun-board.ts`.
- **`lib/valuation.ts`** — Partitions the 758-protocol snapshot into 174 clean pre-token candidates (40 watchlist `>=$50M` + 134 early discovery `<$50M`), 416 live-token comparables (128 priced for held-out 5-fold & temporal walk-forward validation: `3.42x` / `2.97x` median error vs `4.91x` flat `0.25x` baseline; `0.833` clean-DeFi / `0.817` all-758 OOS token-odds AUC; 200-trial comparable-peer bootstrap rank CIs), and 168 quarantined wrappers/bridges/CEXs.
- **`dashboard/`** — Zero-network offline Midnight-Obsidian desk (`index.html`, `app.css`, `engine.js`, `app.js`) shipping client-executable `calibrateSectorCompsClient()`, 5-fold Huber-Ridge `auditHeldOutOos()`, 80-trial `bootstrapRankIntervalsClient()`, live `$2.5k / $10k / $50k` active-float ticket sizing, inline SVG peer size-curve scatter plots, and 6-step costed execution timelines with TVL stop-losses and TGE break-even FDVs.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=2bta9p65&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
