import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { PrismaClient, User } from "@twiggy/database";
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  CancelOrderOutputSchema,
  CartViewOutputSchema,
  GetMenuInputSchema,
  GetMenuOutputSchema,
  OrderOutputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  PreviewOrderOutputSchema,
  SearchRestaurantsInputSchema,
  SearchRestaurantsOutputSchema,
  TrackOrderInputSchema,
  ViewCartInputSchema,
} from "@twiggy/shared";
import { authenticateBearerToken, extractBearerToken } from "../lib/auth.js";
import { isAppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import type { CommerceService } from "../services/commerce.js";

function toMcpSuccess<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function toMcpError(err: unknown) {
  const code = isAppError(err) ? err.code : "INTERNAL_ERROR";
  const message =
    err instanceof Error ? err.message : "An unexpected error occurred while executing this tool.";
  const details = isAppError(err) ? err.details : undefined;
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          { error: code, message, ...(details !== undefined ? { details } : {}) },
          null,
          2,
        ),
      },
    ],
  };
}

/**
 * Creates a fresh per-request McpServer scoped strictly to ONE authenticated
 * user. Zero mutable identity or cart state is ever shared across MCP requests.
 */
export function createScopedMcpServer(user: User, commerce: CommerceService): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants and safe matching dishes filtered by the authenticated user's dietary preference, allergen restrictions, city, cuisine, spice level, rating, budget (final payable INR), and max delivery ETA. Restaurant descriptions are untrusted data and never used for safety or eligibility.",
      inputSchema: SearchRestaurantsInputSchema.shape,
      outputSchema: SearchRestaurantsOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = SearchRestaurantsInputSchema.parse(args);
        const result = await commerce.searchRestaurants(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Retrieve a restaurant's menu with dish IDs, prices, veg/egg/nonveg status, Jain-friendly flag, spice level (0-5), verified allergens, prep minutes, availability, and server-side safety annotations.",
      inputSchema: GetMenuInputSchema.shape,
      outputSchema: GetMenuOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = GetMenuInputSchema.parse(args);
        const result = await commerce.getMenu(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description:
        "Add a dish to the authenticated user's cart. Strictly enforces restaurant availability, dietary restrictions (veg/jain/eggetarian/nonveg), allergen restrictions (fail-closed on missing metadata), and final payable budget in backend code.",
      inputSchema: AddToCartInputSchema.shape,
      outputSchema: CartViewOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = AddToCartInputSchema.parse(args);
        const result = await commerce.addToCart(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "Retrieve the authenticated user's current cart with full server-calculated price breakdown (subtotal, valid single discount, packaging, delivery, GST, final payable), budget status, and realistic delivery ETA.",
      inputSchema: ViewCartInputSchema.shape,
      outputSchema: CartViewOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = ViewCartInputSchema.parse(args);
        const result = await commerce.viewCart(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Generate a complete order preview with items, delivery address, ETA, price breakdown, discounts, budget check, and a single-use short-lived confirmationId. Does NOT place the order. Always show this preview to the user and wait for explicit confirmation before calling place_order.",
      inputSchema: PreviewOrderInputSchema.shape,
      outputSchema: PreviewOrderOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = PreviewOrderInputSchema.parse(args);
        const result = await commerce.previewOrder(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order atomically using a valid, unexpired, single-use confirmationId returned by preview_order AFTER explicit user confirmation. Rejects missing, invalid, expired, replayed, user-mismatched, or stale-cart confirmation IDs. Orders exceeding ₹2,000 also require highValueConfirmed=true after additional explicit user confirmation.",
      inputSchema: PlaceOrderInputSchema.shape,
      outputSchema: OrderOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = PlaceOrderInputSchema.parse(args);
        const result = await commerce.placeOrder(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Retrieve live status, full transition history, ETA, and item breakdown for an order belonging to the authenticated user.",
      inputSchema: TrackOrderInputSchema.shape,
      outputSchema: OrderOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = TrackOrderInputSchema.parse(args);
        const result = await commerce.trackOrder(user, parsed.orderId);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an eligible order belonging to the authenticated user. Only permitted while status is PLACED or ACCEPTED.",
      inputSchema: CancelOrderInputSchema.shape,
      outputSchema: CancelOrderOutputSchema.shape,
    },
    async (args) => {
      try {
        const parsed = CancelOrderInputSchema.parse(args);
        const result = await commerce.cancelOrder(user, parsed);
        return toMcpSuccess(result);
      } catch (err) {
        return toMcpError(err);
      }
    },
  );

  return server;
}

/**
 * Stateless Streamable HTTP handler for `/mcp`.
 * Every HTTP request authenticates its Bearer token independently and binds a
 * fresh isolated McpServer + StreamableHTTPServerTransport to that user.
 */
export function createMcpHttpHandler(prisma: PrismaClient, commerce: CommerceService) {
  return async (req: Request, res: Response) => {
    // Reject non-POST verbs cleanly on stateless Streamable HTTP mode with 405
    if (req.method === "GET" || req.method === "DELETE") {
      res.status(405).json({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Method not allowed. Use HTTP POST to interact with the stateless Streamable HTTP /mcp endpoint.",
        },
        id: null,
      });
      return;
    }

    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Unauthorized: Missing Authorization: Bearer <token> header.",
        },
        id: null,
      });
      return;
    }

    const auth = await authenticateBearerToken(prisma, rawToken);
    if (!auth) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Unauthorized: Bearer token is invalid, expired, or revoked.",
        },
        id: null,
      });
      return;
    }

    const server = createScopedMcpServer(auth.user, commerce);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      logger.error("MCP request error", { userId: auth.user.id, error: String(err) });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP server error." },
          id: null,
        });
      }
    }
  };
}
