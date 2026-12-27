import { Router } from "express";
import type { PrismaClient } from "@twiggy/database";
import { GetMenuInputSchema, SearchRestaurantsInputSchema, inspectUntrustedText } from "@twiggy/shared";
import { createAuthMiddleware, type AuthenticatedRequest } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import type { CommerceService } from "../services/commerce.js";

export function createRestaurantsRouter(prisma: PrismaClient, commerce: CommerceService) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  // GET /api/restaurants
  router.get("/restaurants", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = req.query;
      const allergensRaw =
        typeof q.allergens === "string"
          ? q.allergens
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const parsed = SearchRestaurantsInputSchema.parse({
        query: typeof q.query === "string" ? q.query : undefined,
        city: typeof q.city === "string" ? q.city : undefined,
        cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
        diet: typeof q.diet === "string" ? q.diet : undefined,
        allergens: allergensRaw,
        maxBudget: q.maxBudget ? Number(q.maxBudget) : undefined,
        minRating: q.minRating ? Number(q.minRating) : undefined,
        minSpiceLevel: q.minSpiceLevel !== undefined ? Number(q.minSpiceLevel) : undefined,
        maxSpiceLevel: q.maxSpiceLevel !== undefined ? Number(q.maxSpiceLevel) : undefined,
        maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
        onlyOpen: q.onlyOpen !== undefined ? q.onlyOpen !== "false" : true,
        limit: q.limit ? Number(q.limit) : 20,
      });
      const result = await commerce.searchRestaurants(req.authUser!, parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/restaurants/:id
  router.get("/restaurants/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const rest = await prisma.restaurant.findUnique({ where: { id } });
      if (!rest) {
        throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant "${id}" not found.`);
      }
      const assessed = inspectUntrustedText(rest.description);
      res.json({
        ...rest,
        description: assessed.sanitizedDisplayText,
        hasSuspiciousText: rest.hasSuspiciousText,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/restaurants/:id/menu
  router.get("/restaurants/:id/menu", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = req.query;
      const parsed = GetMenuInputSchema.parse({
        restaurantId: String(req.params.id),
        vegType: typeof q.vegType === "string" ? q.vegType : undefined,
        jainOnly: q.jainOnly === "true",
        minSpiceLevel: q.minSpiceLevel !== undefined ? Number(q.minSpiceLevel) : undefined,
        maxSpiceLevel: q.maxSpiceLevel !== undefined ? Number(q.maxSpiceLevel) : undefined,
        maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
        includeUnsafe: q.includeUnsafe === "true",
        excludeAllergens:
          typeof q.excludeAllergens === "string"
            ? q.excludeAllergens
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
      });
      const result = await commerce.getMenu(req.authUser!, parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/dishes/:id
  router.get("/dishes/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await commerce.getDishById(req.authUser!, String(req.params.id));
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/promotions (active platform coupons for transparency)
  router.get("/promotions", async (_req, res, next) => {
    try {
      res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      const now = new Date();
      const promos = await prisma.promotion.findMany({
        where: { isActive: true, expiresAt: { gt: now }, startsAt: { lte: now } },
        orderBy: { minOrderAmount: "asc" },
        select: {
          code: true,
          title: true,
          description: true,
          discountType: true,
          discountValue: true,
          maxDiscount: true,
          minOrderAmount: true,
          city: true,
          isAutoApply: true,
          expiresAt: true,
        },
      });
      res.json({ promotions: promos });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
