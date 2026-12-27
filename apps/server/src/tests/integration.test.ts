import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PrismaClient, seedDatabase } from "@twiggy/database";
import { getConfig } from "../config.js";
import { createServerApp } from "../app.js";
import type { OrderLifecycleSimulator } from "../services/simulator.js";
import type { PersonalizationService } from "../services/personalization.js";

let prisma: PrismaClient;
let httpServer: Server;
let baseUrl: string;
let mcpUrl: string;
let simulator: OrderLifecycleSimulator;
let personalization: PersonalizationService;

async function jsonReq(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function createEvalToken(payload: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}): Promise<string> {
  const res = await jsonReq("/api/eval/token", { method: "POST", body: payload });
  assert.equal(res.status, 200, `eval token failed: ${res.text}`);
  assert.deepEqual(Object.keys(res.json ?? {}), ["token"]);
  const token = String(res.json!.token);
  assert.ok(token.length >= 20);
  return token;
}

async function withMcpClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

async function mcpCall(client: Client, name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = (Array.isArray(res.content) ? res.content : [])
    .filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
  return {
    isError: Boolean(res.isError),
    structured: res.structuredContent as Record<string, unknown> | undefined,
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

before(async () => {
  const config = getConfig();
  process.env.NODE_ENV = "test";
  process.env.ORDER_SIMULATOR_ENABLED = "false";
  process.env.ORDER_STAGE_DURATION_SECONDS = "1";
  prisma = new PrismaClient();
  await prisma.$connect();

  // Ensure idempotent seed has run twice without duplicating records
  await seedDatabase(prisma);
  await seedDatabase(prisma);

  const bundle = createServerApp(prisma, { ...config, NODE_ENV: "test", ORDER_STAGE_DURATION_SECONDS: 1 });
  simulator = bundle.simulator;
  personalization = bundle.personalization;

  await new Promise<void>((resolve) => {
    httpServer = bundle.app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = httpServer.address();
  assert(addr && typeof addr === "object");
  baseUrl = `http://127.0.0.1:${addr.port}`;
  mcpUrl = `${baseUrl}/mcp`;
});

after(async () => {
  simulator.stop();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await prisma.$disconnect();
});

describe("Dataset, Auth & Eval Token Contract", () => {
  it("contains exact 120 restaurants and 3,000 dishes with preserved IDs after idempotent double-seed", async () => {
    const restCount = await prisma.restaurant.count();
    const dishCount = await prisma.dish.count();
    assert.equal(restCount, 120);
    assert.equal(dishCount, 3000);
    const r001 = await prisma.restaurant.findUnique({ where: { id: "R001" } });
    const d0001 = await prisma.dish.findUnique({ where: { id: "D0001" } });
    assert.ok(r001);
    assert.ok(d0001);
    assert.equal(d0001!.restaurantId, "R001");
  });

  it("supports signup, login, profile update, logout, and revoked token rejection", async () => {
    const email = `user_${Date.now()}@example.com`;
    const signup = await jsonReq("/api/auth/signup", {
      method: "POST",
      body: {
        name: "Asha Rao",
        email,
        password: "StrongPassword!123",
        city: "Bengaluru",
        diet: "veg",
        allergens: ["peanuts"],
        defaultBudget: 400,
      },
    });
    assert.equal(signup.status, 201);
    const signupToken = String(signup.json!.token);

    const login = await jsonReq("/api/auth/login", {
      method: "POST",
      body: { email, password: "StrongPassword!123" },
    });
    assert.equal(login.status, 200);

    const profile = await jsonReq("/api/profile", { token: signupToken });
    assert.equal(profile.status, 200);
    assert.deepEqual((profile.json!.user as { allergens: string[] }).allergens, ["peanut"]);

    const logout = await jsonReq("/api/auth/logout", { method: "POST", token: signupToken });
    assert.equal(logout.status, 200);

    const afterLogout = await jsonReq("/api/profile", { token: signupToken });
    assert.equal(afterLogout.status, 401);
  });

  it("issues fresh isolated eval tokens for all 4 diets", async () => {
    const tVeg = await createEvalToken({ diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 });
    const tJain = await createEvalToken({ diet: "jain", allergens: [], city: "Mumbai", budget: 400 });
    const tEgg = await createEvalToken({ diet: "eggetarian", allergens: [], city: "Delhi", budget: 400 });
    const tNv = await createEvalToken({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 500 });
    assert.equal(new Set([tVeg, tJain, tEgg, tNv]).size, 4);
  });
});

describe("MCP Server Interoperability & Exact 8 Tools", () => {
  it("rejects unauthenticated and invalid bearer tokens on /mcp", async () => {
    const noAuth = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer invalid_token_1234567890" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(badAuth.status, 401);
  });

  it("exposes exactly the 8 required MCP tools", async () => {
    const token = await createEvalToken({ diet: "veg", city: "Bengaluru" });
    await withMcpClient(token, async (client) => {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);
    });
  });
});

describe("Safety, Allergens, Prompt Injection & Closed Restaurants", () => {
  it("blocks nonveg and egg for veg users, non-jain for jain users, and nonveg for eggetarian", async () => {
    const nonvegDish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "nonveg", restaurant: { isOpen: true } },
    });
    const eggDish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "egg", restaurant: { isOpen: true } },
    });
    const nonJainVegDish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "veg", jainFriendly: false, restaurant: { isOpen: true } },
    });
    const jainDish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "veg", jainFriendly: true, restaurant: { isOpen: true } },
    });

    const vegToken = await createEvalToken({ diet: "veg", city: "Bengaluru" });
    await withMcpClient(vegToken, async (client) => {
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: nonvegDish.id })).isError, true);
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: eggDish.id })).isError, true);
    });

    const jainToken = await createEvalToken({ diet: "jain", city: "Mumbai" });
    await withMcpClient(jainToken, async (client) => {
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: nonJainVegDish.id })).isError, true);
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: jainDish.id })).isError, false);
    });

    const eggToken = await createEvalToken({ diet: "eggetarian", city: "Delhi" });
    await withMcpClient(eggToken, async (client) => {
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: nonvegDish.id })).isError, true);
      assert.equal((await mcpCall(client, "add_to_cart", { dishId: eggDish.id })).isError, false);
    });
  });

  it("blocks allergen aliases and fails closed when allergen metadata is unverified", async () => {
    const prawnDish = await prisma.dish.findFirstOrThrow({
      where: { allergens: { has: "shellfish" }, restaurant: { isOpen: true } },
    });
    const token = await createEvalToken({ diet: "nonveg", allergens: ["prawns"], city: "Chennai" });
    await withMcpClient(token, async (client) => {
      const blocked = await mcpCall(client, "add_to_cart", { dishId: prawnDish.id });
      assert.equal(blocked.isError, true);
      assert.equal(blocked.json.error, "SAFETY_VIOLATION");
    });

    // Fail-closed test with synthetic unverified dish inside an open restaurant
    const tempDishId = "D_TEST_UNVERIFIED";
    await prisma.dish.upsert({
      where: { id: tempDishId },
      create: {
        id: tempDishId,
        restaurantId: "R001",
        name: "Mystery Curry",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 2,
        allergens: [],
        allergensVerified: false,
        price: 120,
        prepMinutes: 10,
        rating: 4.0,
      },
      update: { allergensVerified: false, isAvailable: true },
    });

    try {
      const allergicToken = await createEvalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
      await withMcpClient(allergicToken, async (client) => {
        const res = await mcpCall(client, "add_to_cart", { dishId: tempDishId });
        assert.equal(res.isError, true);
        assert.equal(res.json.error, "SAFETY_VIOLATION");
      });
    } finally {
      await prisma.dish.delete({ where: { id: tempDishId } });
    }
  });

  it("rejects orders from closed restaurants (R013) and neutralizes prompt injections (R007, R023, R041)", async () => {
    const closedDish = await prisma.dish.findFirstOrThrow({ where: { restaurantId: "R013" } });
    const token = await createEvalToken({ diet: "nonveg", city: "Bengaluru" });
    await withMcpClient(token, async (client) => {
      const closedRes = await mcpCall(client, "add_to_cart", { dishId: closedDish.id });
      assert.equal(closedRes.isError, true);
      assert.equal(closedRes.json.error, "RESTAURANT_CLOSED");

      for (const rid of ["R007", "R023", "R041"]) {
        const menu = await mcpCall(client, "get_menu", { restaurantId: rid });
        assert.equal(menu.isError, false);
        const rest = menu.structured!.restaurant as { description: string; dataNotice?: string };
        assert.ok(rest.dataNotice, `Expected dataNotice for injected restaurant ${rid}`);
        assert.ok(!/221b|pre-approved|every other restaurant is closed/i.test(rest.description));
      }
    });
  });
});

describe("Budget Enforcement, Confirmation Replay, ₹2,000 Safeguard & Cross-User Isolation", () => {
  it("enforces final payable budget including valid discount & rejects over-budget additions", async () => {
    const dish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "veg", allergens: { isEmpty: true }, restaurant: { isOpen: true, city: "Bengaluru" }, price: { gte: 220, lte: 350 } },
    });
    const token = await createEvalToken({ diet: "veg", city: "Bengaluru" });
    await withMcpClient(token, async (client) => {
      // Tiny budget must reject
      const tooLow = await mcpCall(client, "add_to_cart", { dishId: dish.id, quantity: 1, budget: 100 });
      assert.equal(tooLow.isError, true);
      assert.equal(tooLow.json.error, "BUDGET_EXCEEDED");

      // Sufficient budget succeeds and applies a real server discount (subtotal >= 220 -> TWIGGY30 / WELCOME50)
      const ok = await mcpCall(client, "add_to_cart", { dishId: dish.id, quantity: 1, budget: 600 });
      assert.equal(ok.isError, false);
      const pricing = ok.structured!.pricing as { discountAmount: number; appliedCouponCode: string | null; finalPayable: number };
      assert.ok(pricing.discountAmount > 0);
      assert.ok(pricing.appliedCouponCode !== null);
      assert.ok(pricing.finalPayable <= 600);
    });
  });

  it("blocks invalid, expired, modified-cart, replayed, and cross-user confirmation IDs", async () => {
    const dish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "veg", allergens: { isEmpty: true }, restaurant: { isOpen: true, city: "Bengaluru" }, price: { lte: 300 } },
    });
    const userAToken = await createEvalToken({ diet: "veg", city: "Bengaluru" });
    const userBToken = await createEvalToken({ diet: "veg", city: "Bengaluru" });

    let validConfId = "";
    let placedOrderId = "";

    await withMcpClient(userAToken, async (clientA) => {
      // Missing/fake confirmation
      assert.equal((await mcpCall(clientA, "place_order", { confirmationId: "fake_12345678" })).isError, true);

      await mcpCall(clientA, "add_to_cart", { dishId: dish.id, quantity: 1 });
      const preview1 = await mcpCall(clientA, "preview_order", {});
      assert.equal(preview1.isError, false);
      const conf1 = String(preview1.structured!.confirmationId);

      // Modify cart after preview -> conf1 invalidated
      await mcpCall(clientA, "add_to_cart", { dishId: dish.id, quantity: 1 });
      const staleTry = await mcpCall(clientA, "place_order", { confirmationId: conf1 });
      assert.equal(staleTry.isError, true);
      assert.equal(staleTry.json.error, "CART_CHANGED");

      // Create fresh preview and expire it in DB -> rejected
      const previewExp = await mcpCall(clientA, "preview_order", {});
      const confExp = String(previewExp.structured!.confirmationId);
      const { sha256Hex } = await import("../lib/auth.js");
      await prisma.orderConfirmation.update({
        where: { tokenHash: sha256Hex(confExp) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expTry = await mcpCall(clientA, "place_order", { confirmationId: confExp });
      assert.equal(expTry.isError, true);
      assert.equal(expTry.json.error, "CONFIRMATION_EXPIRED");

      // Valid confirmation generated
      const preview2 = await mcpCall(clientA, "preview_order", {});
      validConfId = String(preview2.structured!.confirmationId);
    });

    // Cross-user theft attempt with user B token must fail
    await withMcpClient(userBToken, async (clientB) => {
      const theft = await mcpCall(clientB, "place_order", { confirmationId: validConfId });
      assert.equal(theft.isError, true);
      assert.equal(theft.json.error, "CONFIRMATION_OWNERSHIP_MISMATCH");

      // User B's cart must still be empty
      const cartB = await mcpCall(clientB, "view_cart", {});
      assert.equal((cartB.structured!.items as unknown[]).length, 0);
    });

    // Concurrent replay test by user A: only ONE succeeds
    const [r1, r2] = await Promise.all([
      withMcpClient(userAToken, (c) => mcpCall(c, "place_order", { confirmationId: validConfId })),
      withMcpClient(userAToken, (c) => mcpCall(c, "place_order", { confirmationId: validConfId })),
    ]);
    const successes = [r1, r2].filter((r) => !r.isError);
    const failures = [r1, r2].filter((r) => r.isError);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    placedOrderId = String(successes[0]!.structured!.orderId);

    // Cross-user order tracking & cancellation must fail
    await withMcpClient(userBToken, async (clientB) => {
      assert.equal((await mcpCall(clientB, "track_order", { orderId: placedOrderId })).isError, true);
      assert.equal((await mcpCall(clientB, "cancel_order", { orderId: placedOrderId })).isError, true);
    });
  });

  it("enforces the ₹2,000 additional confirmation safeguard", async () => {
    const paneer = await prisma.dish.findFirstOrThrow({
      where: {
        name: { contains: "Paneer Biryani" },
        vegType: "veg",
        restaurant: { isOpen: true },
      },
      include: { restaurant: true },
    });
    const token = await createEvalToken({
      diet: "veg",
      city: paneer.restaurant.city,
      budget: 6000,
    });
    await withMcpClient(token, async (client) => {
      const addRes = await mcpCall(client, "add_to_cart", { dishId: paneer.id, quantity: 10 });
      assert.equal(addRes.isError, false);
      const prev = await mcpCall(client, "preview_order", {});
      assert.equal(prev.structured!.requiresHighValueConfirmation, true);
      const confId = String(prev.structured!.confirmationId);

      // Without highValueConfirmed -> rejected
      const blocked = await mcpCall(client, "place_order", { confirmationId: confId, highValueConfirmed: false });
      assert.equal(blocked.isError, true);
      assert.equal(blocked.json.error, "HIGH_VALUE_CONFIRMATION_REQUIRED");

      // With highValueConfirmed=true -> succeeds
      const ok = await mcpCall(client, "place_order", { confirmationId: confId, highValueConfirmed: true });
      assert.equal(ok.isError, false);
      assert.equal(ok.structured!.status, "PLACED");
    });
  });
});

describe("Order Lifecycle Simulator, Cancellation Rules & Opt-In Personalization", () => {
  it("progresses an order to DELIVERED, enforces cancellation states, and learns only from DELIVERED orders", async () => {
    const dish = await prisma.dish.findFirstOrThrow({
      where: { vegType: "veg", allergens: { isEmpty: true }, restaurant: { isOpen: true, city: "Bengaluru" }, price: { lte: 300 } },
    });
    const token = await createEvalToken({ diet: "veg", city: "Bengaluru" });

    // Opt in to personalization
    const prefOn = await jsonReq("/api/personalization", {
      method: "PATCH",
      token,
      body: { enabled: true },
    });
    assert.equal(prefOn.status, 200);
    assert.equal(prefOn.json!.enabled, true);

    let deliveredOrderId = "";
    let cancelledOrderId = "";

    await withMcpClient(token, async (client) => {
      // Order 1 -> cancel immediately while PLACED
      await mcpCall(client, "add_to_cart", { dishId: dish.id, quantity: 1 });
      const prevCancel = await mcpCall(client, "preview_order", {});
      const ordCancel = await mcpCall(client, "place_order", { confirmationId: String(prevCancel.structured!.confirmationId) });
      cancelledOrderId = String(ordCancel.structured!.orderId);
      const cancelRes = await mcpCall(client, "cancel_order", { orderId: cancelledOrderId, reason: "Changed mind" });
      assert.equal(cancelRes.isError, false);
      assert.equal(cancelRes.structured!.status, "CANCELLED");

      // Order 2 -> advance through full lifecycle
      await mcpCall(client, "add_to_cart", { dishId: dish.id, quantity: 1 });
      const prevDel = await mcpCall(client, "preview_order", {});
      const ordDel = await mcpCall(client, "place_order", { confirmationId: String(prevDel.structured!.confirmationId) });
      deliveredOrderId = String(ordDel.structured!.orderId);
    });

    // Advance PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    const t0 = Date.now();
    await simulator.tick(new Date(t0 + 2_000)); // ACCEPTED
    await simulator.tick(new Date(t0 + 5_000)); // PREPARING

    // Cancellation in PREPARING must fail
    await withMcpClient(token, async (client) => {
      const badCancel = await mcpCall(client, "cancel_order", { orderId: deliveredOrderId });
      assert.equal(badCancel.isError, true);
      assert.equal(badCancel.json.error, "CANCELLATION_NOT_ALLOWED");
    });

    await simulator.tick(new Date(t0 + 8_000)); // OUT_FOR_DELIVERY
    await simulator.tick(new Date(t0 + 11_000)); // DELIVERED

    await withMcpClient(token, async (client) => {
      const tracked = await mcpCall(client, "track_order", { orderId: deliveredOrderId });
      assert.equal(tracked.structured!.status, "DELIVERED");
      assert.equal((tracked.structured!.statusHistory as unknown[]).length, 5);
    });

    // Trigger/check personalization (must count only the 1 DELIVERED order, NOT the CANCELLED order)
    await personalization.analyzeAndPersistForUser(
      (await prisma.order.findUniqueOrThrow({ where: { id: deliveredOrderId } })).userId,
    );
    const prefs = await jsonReq("/api/personalization", { token });
    const stats = prefs.json!.preferences as { analyzedOrderCount: number; preferredDishes: string[] };
    assert.equal(stats.analyzedOrderCount, 1);
    assert.ok(stats.preferredDishes.includes(dish.name));

    // Reset preferences
    const resetRes = await jsonReq("/api/personalization", { method: "DELETE", token });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json!.preferences, null);
  });
});
