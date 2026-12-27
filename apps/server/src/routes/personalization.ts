import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@twiggy/database";
import { createAuthMiddleware, type AuthenticatedRequest } from "../lib/auth.js";
import type { PersonalizationService } from "../services/personalization.js";

const UpdatePrefsSchema = z.object({
  enabled: z.boolean().optional(),
  preferredCuisines: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  preferredDishes: z.array(z.string().trim().min(1).max(100)).max(15).optional(),
  preferredSpiceLevel: z.enum(["mild", "medium", "spicy"]).nullable().optional(),
  preferredPriceMin: z.number().finite().nonnegative().nullable().optional(),
  preferredPriceMax: z.number().finite().positive().nullable().optional(),
});

export function createPersonalizationRouter(
  prisma: PrismaClient,
  personalization: PersonalizationService,
) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  router.get("/personalization", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await personalization.getPreferences(req.authUser!.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/personalization", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = UpdatePrefsSchema.parse(req.body);
      if (input.enabled !== undefined) {
        await personalization.setEnabled(req.authUser!.id, input.enabled);
      }
      if (
        input.preferredCuisines !== undefined ||
        input.preferredDishes !== undefined ||
        input.preferredSpiceLevel !== undefined ||
        input.preferredPriceMin !== undefined ||
        input.preferredPriceMax !== undefined
      ) {
        await personalization.updateStoredPreferences(req.authUser!.id, input);
      }
      const result = await personalization.getPreferences(req.authUser!.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/personalization/refresh",
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        await personalization.analyzeAndPersistForUser(req.authUser!.id);
        const result = await personalization.getPreferences(req.authUser!.id);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete("/personalization", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await personalization.resetPreferences(req.authUser!.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
