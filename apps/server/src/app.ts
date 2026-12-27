import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import type { PrismaClient } from "@twiggy/database";
import type { AppConfig } from "./config.js";
import { isAppError } from "./lib/errors.js";
import { logger } from "./lib/logger.js";
import { CommerceService } from "./services/commerce.js";
import { PersonalizationService } from "./services/personalization.js";
import { OrderLifecycleSimulator } from "./services/simulator.js";
import { createMcpHttpHandler } from "./mcp/server.js";
import { createAuthRouter } from "./routes/auth.js";
import { createRestaurantsRouter } from "./routes/restaurants.js";
import { createCartRouter } from "./routes/cart.js";
import { createOrdersRouter } from "./routes/orders.js";
import { createPersonalizationRouter } from "./routes/personalization.js";
import { createChatRouter } from "./routes/chat.js";

export interface ServerBundle {
  app: express.Express;
  commerce: CommerceService;
  personalization: PersonalizationService;
  simulator: OrderLifecycleSimulator;
}

export function createServerApp(prisma: PrismaClient, config: AppConfig): ServerBundle {
  const app = express();
  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (origin === "null" && config.NODE_ENV !== "production") {
          return callback(null, true);
        }
        if (config.corsOriginsList.includes("*") || config.corsOriginsList.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "Accept", "Mcp-Session-Id", "Last-Event-ID"],
      exposedHeaders: ["Mcp-Session-Id"],
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  // Rate limiting
  const generalLimiter = rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: config.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: (req) => req.path === "/health" || config.NODE_ENV === "test",
  });

  const authLimiter = rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: config.AUTH_RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => config.NODE_ENV === "test",
  });

  app.use("/api/auth", authLimiter);
  app.use("/api", generalLimiter);

  const commerce = new CommerceService(prisma, config);
  const personalization = new PersonalizationService(prisma);
  const simulator = new OrderLifecycleSimulator(prisma, personalization, {
    pollMs: config.ORDER_SIMULATOR_POLL_MS,
    stageDurationSeconds: config.ORDER_STAGE_DURATION_SECONDS,
  });

  // Health & metadata endpoints (allow public read-only health check from local file:// index.html launcher)
  app.get("/health", cors({ origin: "*" }), async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        status: "ok",
        service: "twiggy-genie-server",
        mcpEndpoint: `${config.PUBLIC_SERVER_URL.replace(/\/$/, "")}/mcp`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({ status: "error", error: "Database unavailable" });
    }
  });

  app.get("/", (_req, res) => {
    res.json({
      name: "Twiggy Genie Commerce & MCP API",
      version: "1.0.0",
      mcp: "/mcp (Streamable HTTP, Authorization: Bearer <token>)",
      evalToken: "POST /api/eval/token",
      health: "/health",
    });
  });

  // Official MCP Streamable HTTP endpoint (independent of frontend!)
  app.all("/mcp", createMcpHttpHandler(prisma, commerce));

  // REST API routers
  app.use("/api", createAuthRouter(prisma));
  app.use("/api", createRestaurantsRouter(prisma, commerce));
  app.use("/api", createCartRouter(prisma, commerce));
  app.use("/api", createOrdersRouter(prisma, commerce));
  app.use("/api", createPersonalizationRouter(prisma, personalization));
  app.use("/api", createChatRouter(prisma, config, personalization));

  // 404 handler
  app.use((_req, res) => {
    res.status(404).json({ error: "NOT_FOUND", message: "Endpoint not found." });
  });

  // Global error handler (never leaks secrets or stack traces in prod)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Request validation failed.",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
      return;
    }

    if (isAppError(err)) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
      return;
    }

    logger.error("Unhandled server error", {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({
      error: "INTERNAL_SERVER_ERROR",
      message: "An unexpected internal error occurred.",
    });
  });

  return { app, commerce, personalization, simulator };
}
