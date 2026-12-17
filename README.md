# CTX//COMPILE

**AST-Driven Context Compiler & Confidence-Gated Adaptive LLM Router for AI Coding Agents**

AI coding agents burn most of their token budget reading entire files and sending trivial edits to expensive frontier models. **CTX//COMPILE** replaces naive whole-file reads with a real-time **Tree-sitter AST + Git Co-Change + Personalized PageRank** context compiler, pairs it with a **Complexity-Aware Adaptive Router**, and verifies fast-model code output with a **Tree-sitter Syntax Gate** that automatically escalates to a frontier model if any AST syntax error is detected.

---

## Architecture

```mermaid
flowchart LR
    Repo["Local Repo or Public GitHub URL"] --> AST["Tree-sitter AST Parser + Incremental Cache + File Watcher"]
    Repo --> Git["Git Co-Change Miner"]
    AST --> Graph["Symbol Dependency Graph (calls, imports, types, co-change)"]
    Git --> Graph
    Task["Coding Task + Token Budget"] --> PPR["Personalized PageRank"]
    Graph --> PPR
    PPR --> Packer["3-Tier Context Packer (T1 Full Body -> T2 Signature -> T3 Type Stub)"]
    Packer --> Router["Complexity Pre-Router (< 0.55 Fast | >= 0.55 Frontier)"]
    Router -->|Low Complexity| Fast["Fast Model ($0.15/1M)"]
    Router -->|High Complexity| Frontier["Frontier Model ($2.50/1M)"]
    Fast --> Gate["Tree-sitter Syntax Gate"]
    Gate -->|AST Valid| Out["Verified Response + SQLite FinOps Telemetry"]
    Gate -->|AST Error| Escalate["Auto-Escalate to Frontier"]
    Escalate --> Frontier
    Frontier --> Out
```

---

## Verified Benchmark Results

Reproducible via `npm run benchmark` (`node benchmarks/run.mjs`) across **10 realistic coding tasks** spanning both a 12-file polyglot TypeScript/Python microservice fixture (`benchmarks/fixtures`, 10,046 tokens) and the live `COMPILER_FOR_AI` monorepo (`packages/`, 49,966 tokens). Full breakdown in [benchmarks/REPORT.md](benchmarks/REPORT.md).

Pricing model: Frontier = **$2.50 / 1M input tokens** (Baselines A & B, and compiled tasks with `complexity >= 0.55`); Fast = **$0.15 / 1M input tokens** (compiled tasks with `complexity < 0.55`).

| Strategy / Budget | Avg Tokens | Token Red. vs Naive (A) | Token Red. vs Full (B) | Core Symbol Recall | Avg Latency | Fast / Frontier | $/1K Turns (+ Router) | Cost Red. vs A | Cost Red. vs B |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: | ---: |
| Baseline B — Full Repo Dump | 18,030 | — | 0.0% | 100.0% | — | 0 / 10 | $45.07 | — | 0.0% |
| Baseline A — Naive Full-File Agent | 9,125 | 0.0% | 49.4% | 100.0% | — | 0 / 10 | $22.81 | 0.0% | 49.4% |
| **Compiler @ 1,500 tok + Router** | **1,402** | **84.6%** | **92.2%** | **88.6%** (31/35) | 21.29 ms | 7 / 3 | **$1.20** | **94.7%** | **97.3%** |
| **Compiler @ 2,500 tok + Router** | **1,851** | **79.7%** | **89.7%** | **97.1%** (34/35) | 18.57 ms | 5 / 5 | **$2.89** | **87.3%** | **93.6%** |
| **Compiler @ 4,000 tok + Router** | **2,258** | **75.3%** | **87.5%** | **100.0%** (35/35) | 16.75 ms | 5 / 5 | **$3.90** | **82.9%** | **91.3%** |

---

## 30-Second Quickstart

**Requirements:** Node.js `>= 22` (uses built-in `node:sqlite` for SaaS persistence)

```bash
# 1. Install workspace + web dashboard dependencies
npm install
npm install --prefix apps/web

# 2. Build all packages and the web dashboard
npm run build:all

# 3. Start the Router API (port 4100 + live file watcher) and Web Dashboard (port 5173)
npm run dev
```

Open **http://localhost:5173** in your browser.

Useful scripts:
- `npm test` — run unit tests across `compiler`, `mcp-server`, `router`, and `pr-bot`
- `npm run benchmark` — run the full before-vs-after benchmark suite and regenerate `benchmarks/REPORT.md`
- `npm run init:mcp` — auto-register `ctx-compile` in Antigravity, Cursor, and Claude Code MCP configs
- `npm run pr-bot -- --repo . --changed packages/compiler/src/packer.ts,packages/compiler/src/graph.ts` — run PR blast-radius analysis locally

---

## 3 Ways to Use CTX//COMPILE

### 1. Interactive Web Dashboard (`http://localhost:5173`)
- **Simple Mode (default):** Point at any local folder or public GitHub URL, describe your task in plain English, pick Quick (1,500) / Balanced (3,000) / Deep (6,000) context size, and copy a ready-to-paste prompt or run a live AI safety check.
- **Compare Mode:** Side-by-side **Without vs. With CTX//COMPILE** execution showing exact token savings, cost savings, latency speedup, and Tree-sitter syntax gate escalation.
- **Pro View:** Interactive React Flow AST dependency graph (Tier 1/2/3 color-coded nodes, Focus Core / Fit All, MiniMap, live symbol expansion), 4-stage pipeline trace, and FinOps telemetry dashboard.
- **Workspaces Tab:** Manage multi-tenant SaaS workspaces (`free` / `pro` / `team`), track monthly token quotas, mint scoped `ctx_live_...` proxy API keys (shown once, stored as SHA-256 hashes), and revoke keys instantly.
- **Runtime AI Provider Keys:** Click the provider pill in the header to configure **Gemini**, **OpenAI**, **Groq**, **Ollama (local keyless)**, or any **Custom** OpenAI-compatible endpoint in memory (raw API keys are never written to disk).

### 2. Automatic MCP Server for Coding Agents
Auto-configure Antigravity, Cursor, and Claude Code in one command (creates `.bak` backups before touching existing files):

```bash
# Preview changes safely without modifying files
node packages/mcp-server/dist/cli.js init --dry-run

# Register ctx-compile across supported agents (or pass --target antigravity|cursor|claude)
npm run init:mcp
```

Exposes 3 native MCP tools: `compile_context`, `expand_symbol`, and `inspect_graph`.

You can also compile context directly from the CLI:

```bash
node packages/mcp-server/dist/cli.js --repo . --task "Refactor PageRank packer tiers" --budget 2500
```

### 3. OpenAI-Compatible Adaptive Proxy (`http://localhost:4100/v1`)
Point any OpenAI SDK, IDE extension, or agent framework to `http://localhost:4100/v1`:

```bash
curl http://localhost:4100/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ctx_live_<YOUR_WORKSPACE_KEY>" \
  -d '{
    "model": "auto",
    "messages": [{"role": "user", "content": "Explain how ContextCompiler ranks symbols"}],
    "ctx_compile": { "tokenBudget": 2500 }
  }'
```

Responses return standard OpenAI `chat.completion` JSON augmented with `x_ctx_compile` metadata (compiled token savings, routing decision, and Tree-sitter syntax gate verification).

---

## SaaS Workspaces, GitHub PR Bot & Production Deployment

### Multi-Tenant Workspaces & Scoped `ctx_live_...` API Keys
- Powered by Node 22 built-in `node:sqlite` (`CTX_DB_PATH`, defaulting to `.ctx-compile/saas.sqlite`) with zero external database setup.
- Every proxy key (`ctx_live_...`) is returned **once** at creation and stored strictly as a **SHA-256 hash**; revoked or invalid keys receive HTTP `401`.
- Set `REQUIRE_API_KEY=1` in production to enforce `ctx_live_...` authentication on `/v1/chat/completions`, automatically attributing telemetry runs to the key's workspace.

### GitHub PR Blast-Radius Bot (`@ctx-compile/pr-bot`)
Run locally against any diff or explicit file list:

```bash
npm run pr-bot -- --repo . --changed packages/compiler/src/packer.ts,packages/compiler/src/graph.ts
```

Or enable automated Pull Request comments via [.github/workflows/ctx-pr-bot.yml](.github/workflows/ctx-pr-bot.yml) — on every PR open/sync, the bot computes AST blast radius (`LOW` / `MEDIUM` / `HIGH` risk, impacted symbols, cross-file hops, token & cost savings, recommended Fast/Frontier review model) and idempotently posts or updates a single PR comment (`<!-- ctx-compile-pr-bot -->`).

### Production Deployment (Docker, Render, Vercel)
- **Docker Compose (Full Stack):** Boot the Router API (port `4100`, persistent SQLite volume `ctx_data:/data`) + Web Dashboard (port `4173`):
  ```bash
  docker compose up --build
  ```
- **Render Blueprint ([render.yaml](render.yaml)):** Deploys the Dockerized Router API (`Dockerfile`) with a persistent disk mounted at `/data`, `CTX_DB_PATH=/data/saas.sqlite`, `REQUIRE_API_KEY=1`, and `/health` health checks.
- **Vercel ([apps/web/vercel.json](apps/web/vercel.json)):** Deploy `apps/web` as a Vite SPA pointing `VITE_API_URL` at your deployed Render/Docker Router URL.

---

## Monorepo Structure

```text
.
├── .github/workflows/
│   └── ctx-pr-bot.yml # Automated GitHub Action posting AST blast-radius PR comments
├── packages/
│   ├── compiler/      # @ctx-compile/compiler — Tree-sitter AST parser, .ctxignore, incremental cache, RepoWatcher, PageRank, 3-tier packer
│   ├── mcp-server/    # @ctx-compile/mcp-server — MCP stdio server, CLI compiler, and `ctx-compile init` auto-installer
│   ├── router/        # @ctx-compile/router — SQLite SaaS store, scoped API keys, complexity router, Tree-sitter syntax gate, GitHub loader, OpenAI proxy
│   └── pr-bot/        # @ctx-compile/pr-bot — PR diff blast-radius analyzer and idempotent GitHub comment poster
├── apps/
│   └── web/           # React 19 + Vite + Tailwind + React Flow dashboard (Simple, Compare, Pro, Workspaces, Connect Agent) + vercel.json
├── benchmarks/        # Synthetic TS/Python microservice fixtures, 10-task benchmark suite, REPORT.md & results.json
├── scripts/
│   └── dev.mjs        # One-command full-stack launcher (`npm run dev` / `node scripts/dev.mjs --check`)
├── Dockerfile         # Node 22 Alpine Router API image with /health check & /data SQLite path
├── docker-compose.yml # Full-stack Router + Web Compose setup
└── render.yaml        # Render Blueprint with persistent /data disk & REQUIRE_API_KEY=1
```

---

## Router HTTP API Reference (`http://localhost:4100`)

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Server health, version, uptime, and live `RepoWatcher` status |
| `GET` | `/api/watch` | Live incremental file watcher status (`watching`, `reindexCount`, `lastChangedFile`, `lastReindexMs`) |
| `GET` | `/api/workspaces` | List SaaS workspaces with aggregate token savings, cost savings, and active key counts |
| `POST` | `/api/workspaces` | Create a new workspace (`{ name, plan: "free" \| "pro" \| "team" }`) |
| `GET` | `/api/workspaces/:id/keys` | List scoped API keys for a workspace (prefixes & metadata only; never exposes secrets) |
| `POST` | `/api/workspaces/:id/keys` | Mint a new `ctx_live_...` API key (returns one-time `secret` + `key` record) |
| `DELETE` | `/api/workspaces/:id/keys/:keyId` | Revoke a workspace API key immediately |
| `GET` | `/api/config` | Current runtime AI provider preset, models, masked API key, and `liveModeReady` flag |
| `POST` | `/api/config` | Update runtime provider (`gemini`, `openai`, `groq`, `ollama`, `custom`), models, or in-memory API key |
| `POST` | `/api/config/test` | Verify live connectivity and latency to the configured AI provider |
| `POST` | `/api/github/load` | Safely shallow-clone (`--depth 1`) and AST-index a public `https://github.com/<owner>/<repo>` URL |
| `POST` | `/api/compile` | Compile a 3-tier AST + PageRank context packet + graph snapshot for a task and token budget |
| `POST` | `/api/expand` | Expand any Tier-2 Signature or Tier-3 Type Stub symbol to full Tier-1 source code |
| `POST` | `/api/simulate-route` | Run the full 4-stage adaptive routing + Tree-sitter syntax gate pipeline (supports `forceSyntaxFailure: true`) |
| `POST` | `/api/compare` | Run side-by-side Baseline (raw files -> Frontier) vs. Compiled + Adaptive Router comparison |
| `GET` | `/api/telemetry` | Workspace-scoped (`?workspaceId=...&limit=50`) FinOps telemetry summary and recent run history |
| `POST` | `/v1/chat/completions` | Drop-in OpenAI-compatible endpoint with `ctx_live_...` auth, compilation, routing, and syntax verification |
