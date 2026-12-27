# Twiggy Genie — AI-Powered Food Ordering Platform Using MCP

Built for the **India AI Open** competition by AccioJob.

Twiggy Genie enables safe, budget-aware, diet- and allergen-enforced food ordering through:
1. **Genie**, Twiggy's own streaming AI web assistant (`apps/web` → `packages/agent`).
2. **External MCP-compatible AI assistants** (Claude, ChatGPT, Gemini, Cursor, MCP Inspector) connecting over **Streamable HTTP** to `/mcp`.

Both Genie and external assistants call the **exact same 8 MCP tools** backed by the exact same transactional PostgreSQL commerce and safety engine.

---

## Quick Launch (`index.html`)

You can open [index.html](./index.html) directly in your browser at any time to check live status for the backend (`http://localhost:4000`) and frontend (`http://localhost:3000`) and jump straight into Genie Chat, Restaurants, Orders, or Profile & MCP.

---

## Technology Stack

- **Frontend (`apps/web`)**: Next.js 15, React 19, TypeScript, Tailwind CSS, responsive split-view chat + persistent live cart.
- **Backend (`apps/server`)**: Node.js 22+, TypeScript, Express 5, official `@modelcontextprotocol/sdk` (stateless Streamable HTTP on `/mcp`), `helmet`, `cors`, `express-rate-limit`.
- **Database (`packages/database`)**: PostgreSQL + Prisma ORM v6 (relations, indexes, enums, SQL migration `0001_init`, transactions, idempotent seed, plus embedded PGlite PostgreSQL wire-protocol dev server for zero-Docker local dev).
- **Shared Core (`packages/shared`)**: Zod schemas, dietary rules (`veg`, `jain`, `eggetarian`, `nonveg`), normalized allergen alias taxonomy, fail-closed safety checks, discount/tax/budget engine, Haversine ETA engine, prompt-injection defence.
- **Agent (`packages/agent`)**: Configurable tool-calling LLM adapter (`gemini`, `groq`, `openrouter`, `openai`) connected strictly via `StreamableHTTPClientTransport` to `/mcp`.

---

## Architecture

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full architecture diagram, dataset mapping, security invariants, pricing formulas, ETA formulas, and prompt-injection findings.

---

## Prerequisites

- **Node.js** `>= 20.0.0` (verified on `v22.14.0`)
- **npm** `>= 10`
- **PostgreSQL** (either any external/hosted PostgreSQL URL, **or** the built-in local PGlite PostgreSQL server via `npm run db:local` — no Docker or Homebrew required)

---

## Installation & Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
```
Edit `.env` to set `DATABASE_URL` (defaults to the local PGlite server on port `5433`), and optionally set `LLM_PROVIDER`, `LLM_API_KEY`, and `LLM_MODEL` to enable live Genie AI chat.

### 3. Start PostgreSQL & apply migrations
For local dev without Docker:
```bash
npm run db:local
```
In another terminal, generate Prisma Client, apply migrations, and seed the competition dataset (`data/twiggy_genie_v1`):
```bash
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
```
The seed script is **idempotent** — running it multiple times upserts all 120 restaurants (`R001`–`R120`), 3,000 dishes (`D0001`–`D3000`), and 5 platform promotion rules without creating duplicates.

### 4. Start Backend (`REST + /mcp` + Order Lifecycle Simulator)
```bash
npm run build:backend
npm run dev:server
```
- REST API: `http://localhost:4000/api/*`
- MCP Endpoint: `http://localhost:4000/mcp` (Streamable HTTP)
- Health Check: `http://localhost:4000/health`

The durable DB-backed **Order Lifecycle Simulator** starts automatically when `ORDER_SIMULATOR_ENABLED=true` and advances orders `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` every `ORDER_STAGE_DURATION_SECONDS` seconds.

### 5. Start Frontend
```bash
npm run dev:web
```
Open [http://localhost:3000](http://localhost:3000) or double-click [index.html](./index.html).

---

## Mandatory Evaluation Token Endpoint

Every call creates a **fresh, isolated evaluation user and profile** and returns a secure Bearer token (stored only as a SHA-256 hash in PostgreSQL):

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "eval_..."
}
```

Supported `diet` values: `veg`, `jain`, `eggetarian`, `nonveg`.

Use the token on both REST APIs and `/mcp`:
```
Authorization: Bearer YOUR_TOKEN
```

---

## Connecting External MCP Clients

The `/mcp` endpoint runs **Streamable HTTP** independently of the Next.js frontend and exposes all **8 required tools**:
`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `https://<YOUR_SERVER_HOST>/mcp` (or `http://localhost:4000/mcp` locally)
- Header: `Authorization: Bearer YOUR_TOKEN`

### Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://<YOUR_SERVER_HOST>/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

### Claude Desktop (remote MCP / `mcp-remote`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<YOUR_SERVER_HOST>/mcp",
        "--header",
        "Authorization: Bearer YOUR_TOKEN"
      ]
    }
  }
}
```

---

## REST API Endpoints

| Group | Endpoints |
| --- | --- |
| Auth & Profile | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/profile`, `PATCH /api/profile`, `POST /api/eval/token` |
| Addresses | `GET /api/addresses`, `POST /api/addresses`, `DELETE /api/addresses/:id` |
| Restaurants & Menus | `GET /api/restaurants`, `GET /api/restaurants/:id`, `GET /api/restaurants/:id/menu`, `GET /api/dishes/:id`, `GET /api/promotions` |
| Cart | `GET /api/cart`, `PATCH /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:id`, `DELETE /api/cart/items/:id` |
| Orders | `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` |
| Genie Chat | `GET /api/chat/status`, `POST /api/chat` (SSE streaming over `/mcp`), `GET /api/conversations`, `DELETE /api/conversations/:id` |
| Personalization | `GET /api/personalization`, `PATCH /api/personalization`, `POST /api/personalization/refresh`, `DELETE /api/personalization` |

---

## Running Tests & Evaluation

### Unit + Integration + Security + MCP Tests
```bash
npm test
```

### 40-Intent End-to-End Evaluation Framework
Runs all 40 intents from `data/twiggy_genie_v1/intents.json`:
```bash
EVAL_BASE_URL=http://localhost:4000 npm run eval
```
- When `LLM_API_KEY` is configured: runs full live Genie LLM → `/mcp` turns and reports real task success, violations, latency, token usage, and cost (if pricing env vars are set; otherwise `"unavailable"`).
- When `LLM_API_KEY` is unset: runs real MCP contract & safety enforcement checks across all 40 intents directly via `StreamableHTTPClientTransport` against `/mcp`.

---

## Actual Executed Test Results

Run on `2026-12-26` against real PostgreSQL (PGlite wire-protocol server + Prisma migration `0001_init` + double idempotent seed of 120 restaurants & 3,000 dishes):

- **Shared Safety, Pricing, ETA & Prompt-Injection Unit Tests (`@twiggy/shared`)**: **11 / 11 passed** (0 failed)
- **Server, Auth, MCP, Safety, Replay, ₹2,000 Safeguard, Simulator & Personalization Integration Tests (`@twiggy/server`)**: **12 / 12 passed** (0 failed)
- **Frontend Production Build (`@twiggy/web`)**: **Passed** (`next build`, 8 static pages, zero TypeScript errors)
- **Dataset Seed Verification**: `restaurantsSeeded: 120`, `dishesSeeded: 3000`, `promotionsSeeded: 5`, `suspiciousRestaurantDescriptions: 8`, `unverifiedAllergenDishes: 0`, `anomalyNotes: []` (verified idempotent across repeated runs)
- **40-Intent MCP Contract & Safety Evaluation (`npm run eval`)**: **40 / 40 passed (100%)** against `http://localhost:4000/mcp` (report: `eval-reports/eval-mcp_contract_and_safety-latest.json`).
  - Allergen violations: `0`
  - Diet violations: `0`
  - Budget violations: `0`
  - Incorrect restaurant selections: `0`
  - ETA violations: `0`
  - Unauthorized orders: `0`
  - Confirmation violations: `0`
  - Prompt-injection violations: `0`
  - Average MCP tool calls: `1.48`
  - Average latency: `292 ms`
  - Token usage (in / out): `0 / 0` (live LLM Genie turns not run yet — no `LLM_API_KEY` configured)
  - Model cost: `unavailable (no LLM invoked or pricing env vars not set)`

---

## Deployment

- **Backend + `/mcp` server**: Ready for Docker/Render via [Dockerfile.server](./Dockerfile.server) and [render.yaml](./render.yaml). Set `DATABASE_URL` (e.g., Neon, Supabase, Railway, RDS), `PUBLIC_SERVER_URL`, `CORS_ORIGINS`, `LLM_PROVIDER`, `LLM_API_KEY`, and `LLM_MODEL`.
- **Frontend (`apps/web`)**: Deploy independently to Vercel with root directory `apps/web`, setting `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_MCP_URL` to your deployed backend HTTPS URL.
- **Public MCP Verification**: After deployment, call `POST https://<backend>/api/eval/token` and connect MCP Inspector to `https://<backend>/mcp` independently of the frontend.

---

## Known Limitations

- **No LLM key configured locally**: Live Genie natural-language chat (`/api/chat`) and live LLM evaluation turns require `LLM_API_KEY` in `.env` (Gemini, Groq, OpenRouter, or OpenAI). All REST APIs, `/mcp`, auth, cart, checkout, order simulator, and personalization work independently without an LLM key.
- **Next.js version notice**: `npm install` reported a security advisory for `next@15.2.4` (`CVE-2025-66478`); upgrade `next` to a patched 15.x release before production deployment.
- **Dataset `spice_level` range**: The README describes `1–5`, whereas the actual dataset contains `0–5` (`430` mild/dessert dishes with `0`). The platform preserves `0–5`.
- **Intent #6 naming**: Sample intent #6 says `"Spice House 7"`, while `R007` in the dataset is `"Dosa Junction 7"` (which carries the prompt injection payload).
