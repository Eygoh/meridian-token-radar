# meridian-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Eygoh/meridian-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Meridian Launch Radar reads a sealed DefiLlama protocol snapshot, separates live-token protocols and non-launch wrappers from pre-token candidates, calibrates empirical sector Mcap/TVL multiples with Bayesian shrinkage, and builds an offline web dashboard with interactive factor weights, valuation waterfalls, and concrete 4-step farming playbooks.

## Architecture

- **`main.ts`** — Deterministic Node 22 entrypoint (standard library only). Reads `/input/snapshot.json`, validates all seven gate invariants, emits `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and seals `/output/dossier.json` via `vendor/makefun-board.ts`.
- **`lib/valuation.ts`** — Partitions the 758-protocol snapshot into 174 clean pre-token candidates (40 watchlist `>=$50M` + 134 early discovery `<$50M`), 416 live-token comparables, and 168 excluded wrappers/bridges/CEXs; runs `calibrateSectorComps()`, `evaluateProtocol()`, and `buildFarmPlan()`.
- **`dashboard/`** — Zero-network offline terminal (`index.html`, `app.css`, `app.js`) featuring multi-facet cohort/signal/category/chain filtering, live slider re-ranking via `evaluateProtocolClient()`, split-view protocol valuation dossier, and step-by-step farming cost & duration breakdowns.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=2bta9p65&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
