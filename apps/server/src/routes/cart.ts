import { Router } from "express";
import type { PrismaClient } from "@twiggy/database";
import { AddToCartInputSchema, UpdateCartItemSchema, UpdateCartMetaSchema } from "@twiggy/shared";
import { createAuthMiddleware, type AuthenticatedRequest } from "../lib/auth.js";
import type { CommerceService } from "../services/commerce.js";

export function createCartRouter(prisma: PrismaClient, commerce: CommerceService) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  router.get("/cart", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const couponCode =
        typeof req.query.couponCode === "string" ? req.query.couponCode : undefined;
      const budget = req.query.budget ? Number(req.query.budget) : undefined;
      const result = await commerce.viewCart(req.authUser!, { couponCode, budget });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/cart", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = UpdateCartMetaSchema.parse(req.body);
      const result = await commerce.updateCartMeta(req.authUser!, parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/cart/items", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = AddToCartInputSchema.parse(req.body);
      const result = await commerce.addToCart(req.authUser!, parsed);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/cart/items/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = UpdateCartItemSchema.parse(req.body);
      const result = await commerce.updateCartItem(
        req.authUser!,
        String(req.params.id),
        parsed.quantity,
        parsed.customization,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/cart/items/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await commerce.removeCartItem(req.authUser!, String(req.params.id));
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
