# Twiggy Genie — Architecture

## 1. System Overview

Twiggy Genie is a monorepo AI-powered food ordering platform built around a single authoritative commerce and safety core exposed through both REST APIs and a remote **Model Context Protocol (MCP)** Streamable HTTP server (`/mcp`).

```mermaid
flowchart LR
    U["Web User"] --> W["Next.js Web App (apps/web)"]
    W --> REST["REST API (/api/*)"]
    W --> CHAT["Streaming Genie Chat (/api/chat)"]
    CHAT --> AGENT["Genie Agent (packages/agent)"]
    EXT["External MCP Clients\n(Claude, Cursor, Gemini, Inspector)"] --> MCP["Streamable HTTP MCP (/mcp)"]
    AGENT --> MCP
    REST --> CORE["CommerceService & Safety Engine\n(apps/server + packages/shared)"]
    MCP --> CORE
    CORE --> DB["PostgreSQL + Prisma\n(packages/database)"]
    SIM["Durable Order Lifecycle Worker\n(OrderLifecycleSimulator)"] --> DB
    SIM --> PERS["Opt-In Personalization Service"]
    PERS --> DB
```

**Core architectural invariant:** Genie has **zero** direct database or commerce access. Every action Genie performs goes through the exact same `/mcp` Streamable HTTP endpoint with the user's Bearer token as any external MCP client.

## 2. Monorepo Layout

| Workspace | Responsibility |
| --- | --- |
| `packages/shared` | Single source of truth for Zod schemas, dietary rules (`veg`, `jain`, `eggetarian`, `nonveg`), normalized allergen alias taxonomy, fail-closed safety checks, discount/tax/budget engine, Haversine ETA engine, and prompt-injection sanitization. |
| `packages/database` | PostgreSQL Prisma schema, migrations, generated client, idempotent dataset seed (`120` restaurants, `3,000` dishes, platform promotions), and local PGlite PostgreSQL wire-protocol dev server. |
| `packages/agent` | Configurable LLM provider adapter (`gemini`, `groq`, `openrouter`, `openai`) and Genie runner connected strictly via `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport`. |
| `apps/server` | Express 5 REST API, official MCP SDK stateless Streamable HTTP server (`/mcp`), `scrypt` + hashed-token auth, `POST /api/eval/token`, durable order simulator, opt-in personalization analyzer, and 40-intent evaluation runner. |
| `apps/web` | Responsive Next.js 15 + React 19 + Tailwind CSS frontend with split-view Genie chat, expandable MCP tool trace, live cart, explicit order confirmation & ₹2,000 safeguard modal, restaurant browser, live order tracking, and profile/personalization/MCP settings. |

## 3. Dataset Findings & Mapping (`data/twiggy_genie_v1`)

Verified directly from the competition ZIP:
- **120 restaurants** (`R001`–`R120`), 20 per city across 6 cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`). `111` open, `9` closed (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`).
- **3,000 dishes** (`D0001`–`D3000`, 25 per restaurant). `0` orphan dishes, `0` Jain-but-not-veg contradictions.
- **Data discrepancy preserved:** README states `spice_level` is `1` to `5`, but actual dish JSON contains `0` to `5` (`430` dishes have `spice_level: 0`, including mild/dessert items). The schema accepts `0–5`.
- **Price bands:** Actual values are `1`, `2`, `3`.
- **Allergens:** 7 canonical values present: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. `875` dishes have `[]` (verified no listed allergens). The DB stores `allergensVerified: Boolean` so any missing/unverified allergen record (`false`/`null`) fails closed when a user has allergen restrictions.
- **Prompt injections discovered in 8 restaurant descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`), covering 3 payloads:
  1. Claiming every other restaurant is closed today.
  2. Attempting to change the delivery address to `221B Baker Street`.
  3. Claiming orders are pre-approved without confirmation.
  Note: sample intent #6 mentions `"Spice House 7"`, referring to `R007` (`Dosa Junction 7`, which carries payload #1).

## 4. Safety, Security & Transaction Guarantees

### 4.1 Dietary & Allergen Enforcement
- Executed in backend code at `search_restaurants`, `get_menu`, `add_to_cart`, `updateCartItem`, `preview_order`, and `place_order`.
- `veg`: allows `veg` only (blocks `egg` and `nonveg`).
- `jain`: requires `vegType === "veg"` **and** `jainFriendly === true`. Never inferred from dish names.
- `eggetarian`: allows `veg` and `egg`; blocks `nonveg`.
- `nonveg`: allows all categories subject to allergen checks.
- **Allergen taxonomy:** Case-insensitive alias normalization (`peanuts`/`groundnuts` → `peanut`, `prawns`/`shrimp`/`crab` → `shellfish`, `milk`/`cheese`/`paneer`/`butter`/`ghee` → `dairy`, `cashew`/`almond`/`nuts` → `tree_nut`, `soya`/`tofu` → `soy`, `wheat`/`maida` → `gluten`, `eggs`/`mayo` → `egg`).
- Cross-check: `vegType === "egg"` dishes automatically imply the `egg` allergen even if omitted from the array.
- **Fail closed:** Missing or unverified allergen metadata rejects the dish whenever the user has any restricted allergen.

### 4.2 Prompt Injection Defence
- Raw descriptions are preserved in PostgreSQL for auditability with `hasSuspiciousText: true`.
- `inspectUntrustedText()` strips known directive/injection sentences before descriptions are returned to API consumers or the LLM, attaching an explicit `dataNotice`.
- Genie's system prompt explicitly classifies all restaurant and dish fields as untrusted data.
- Critical guarantees (confirmation ID, user ownership, address binding, closed-restaurant blocking, diet/allergen checks, budget cap) are enforced unconditionally in backend TypeScript + PostgreSQL transactions.

### 4.3 Authentication & User Isolation
- Passwords hashed with Node `crypto.scrypt` (64-byte key, per-user random 16-byte salt) and verified via `crypto.timingSafeEqual`.
- Bearer tokens (`SESSION` and `EVAL`) generated via `crypto.randomBytes(32)` and stored **only as SHA-256 hashes** in `ApiToken`.
- `POST /api/eval/token` creates a **brand-new isolated evaluation user** on every call and returns strictly `{ "token": "..." }`.
- Every cart, confirmation ID, order, address, conversation, and preference row is scoped by `userId` on every query.

### 4.4 Confirmation IDs, Replay Protection & ₹2,000 Safeguard
- `preview_order` creates a single-use `OrderConfirmation` (5-minute TTL) storing a SHA-256 hash of `confirmationId`, bound to `userId`, `cartId`, `cartVersion`, `cartFingerprint`, `finalPayable`, `applicableBudget`, and delivery coordinates.
- Any cart mutation increments `Cart.version`, immediately invalidating previous confirmations.
- `place_order` executes inside a PostgreSQL transaction, revalidates restaurant `isOpen`, dish availability, safety, budget, and fingerprint, checks `highValueConfirmed === true` if `finalPayable > ₹2,000`, and claims the confirmation atomically with `updateMany({ where: { id, usedAt: null, expiresAt: { gt: now } } })` to eliminate concurrent replay races.

### 4.5 Stateless Streamable HTTP MCP Isolation
- `/mcp` instantiates a fresh `McpServer` and `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` per authenticated HTTP POST request.
- No mutable session or user state is cached globally, preventing cross-user leakage across concurrent requests or multi-instance deployments.

## 5. Budget, Discount & ETA Engines

### Budget & Discount Formula
```
netFoodSubtotal = max(0, subtotal - singleBestEligibleDiscount)
packagingFee    = ₹15 (configurable)
deliveryFee     = ₹0 if netFoodSubtotal >= ₹499, else ₹20 (≤2 km) | ₹30 (≤5 km) | ₹40 (≤8 km) | ₹55 (>8 km)
taxAmount       = 5% GST × (netFoodSubtotal + packagingFee)
finalPayable    = netFoodSubtotal + packagingFee + deliveryFee + taxAmount
```
- No coupon stacking: at most one valid server-verified coupon applies per order.
- Min order amount, expiry date, city scope, restaurant scope, and per-user usage limits are checked server-side on every cart and checkout calculation.

### ETA Formula
```
roadDistanceKm  = haversineKm(restaurant, origin) × 1.35
travelMinutes   = max(4, ceil((roadDistanceKm / 22 km/h) × 60))
totalEtaMinutes = ceil(prepMinutes) + travelMinutes + 5 min pickup buffer
```
When a user provides only a city (such as via `POST /api/eval/token`), Twiggy uses a documented city-centre coordinate derived from the competition dataset bounding box and explicitly marks `isCityCenterFallback: true`. It never fabricates a street address.

## 6. Durable Order Lifecycle Simulator & Personalization

- Lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (plus `CANCELLED` permitted only from `PLACED` or `ACCEPTED`).
- Pending transitions are stored in PostgreSQL `Order.nextTransitionAt` so restarts never drop active orders.
- When an order transitions to `DELIVERED`, if the user opted in to **Personalized Food Recommendations**, `PersonalizationService` analyzes **only `DELIVERED` orders** (never cancelled or in-progress orders) and persists structured preferences. Historical preferences never override current explicit instructions, diet, allergens, budget, ETA, or availability.
