import { Router } from "express";
import type { PrismaClient } from "@twiggy/database";
import { CancelOrderInputSchema, PlaceOrderInputSchema, PreviewOrderInputSchema } from "@twiggy/shared";
import { createAuthMiddleware, type AuthenticatedRequest } from "../lib/auth.js";
import type { CommerceService } from "../services/commerce.js";

export function createOrdersRouter(prisma: PrismaClient, commerce: CommerceService) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  router.post("/orders/preview", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PreviewOrderInputSchema.parse(req.body ?? {});
      const result = await commerce.previewOrder(req.authUser!, parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PlaceOrderInputSchema.parse(req.body);
      const result = await commerce.placeOrder(req.authUser!, parsed);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/orders", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const orders = await commerce.listOrders(req.authUser!, limit);
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.get("/orders/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const order = await commerce.trackOrder(req.authUser!, String(req.params.id));
      res.json(order);
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders/:id/cancel", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = CancelOrderInputSchema.parse({
        orderId: String(req.params.id),
        reason: typeof req.body?.reason === "string" ? req.body.reason : undefined,
      });
      const result = await commerce.cancelOrder(req.authUser!, parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
