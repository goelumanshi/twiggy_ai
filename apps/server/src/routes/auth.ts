import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@twiggy/database";
import {
  CreateAddressSchema,
  EvalTokenRequestSchema,
  LoginRequestSchema,
  SignupRequestSchema,
  UpdateProfileSchema,
} from "@twiggy/shared";
import {
  createAuthMiddleware,
  hashPassword,
  issueApiToken,
  sanitizeUserProfile,
  verifyPassword,
  type AuthenticatedRequest,
} from "../lib/auth.js";
import { AppError } from "../lib/errors.js";

export function createAuthRouter(prisma: PrismaClient) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  // POST /api/auth/signup
  router.post("/auth/signup", async (req, res, next) => {
    try {
      const input = SignupRequestSchema.parse(req.body);
      const existing = await prisma.user.findUnique({ where: { email: input.email } });
      if (existing) {
        throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists.");
      }
      const passwordHash = await hashPassword(input.password);
      const user = await prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          city: input.city,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudget: input.defaultBudget ?? null,
          deliveryAddress: input.deliveryAddress ?? null,
          personalizationEnabled: false,
          isEvalUser: false,
          cart: { create: {} },
        },
      });
      const token = await issueApiToken(prisma, user.id, "SESSION", { label: "web-signup" });
      res.status(201).json({ token, user: sanitizeUserProfile(user) });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/auth/login
  router.post("/auth/login", async (req, res, next) => {
    try {
      const input = LoginRequestSchema.parse(req.body);
      const user = await prisma.user.findUnique({ where: { email: input.email } });
      if (!user || user.isEvalUser) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const ok = await verifyPassword(input.password, user.passwordHash);
      if (!ok) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const token = await issueApiToken(prisma, user.id, "SESSION", { label: "web-login" });
      res.json({ token, user: sanitizeUserProfile(user) });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/auth/firebase/config — public Firebase Web config for Google Sign-In
  router.get("/auth/firebase/config", (_req, res) => {
    const apiKey = (process.env.FIREBASE_API_KEY || process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "").trim();
    const authDomain = (process.env.FIREBASE_AUTH_DOMAIN || process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "").trim();
    const projectId = (process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "").trim();
    const appId = (process.env.FIREBASE_APP_ID || process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "").trim();
    const storageBucket = (process.env.FIREBASE_STORAGE_BUCKET || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "").trim();
    const messagingSenderId = (process.env.FIREBASE_MESSAGING_SENDER_ID || process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "").trim();
    const enabled = Boolean(apiKey && authDomain && projectId);
    res.json({
      enabled,
      config: enabled
        ? {
            apiKey,
            authDomain,
            projectId,
            ...(appId ? { appId } : {}),
            ...(storageBucket ? { storageBucket } : {}),
            ...(messagingSenderId ? { messagingSenderId } : {}),
          }
        : null,
    });
  });

  // POST /api/auth/firebase — verifies a real Firebase ID token (Google Sign-In) server-side
  router.post("/auth/firebase", async (req, res, next) => {
    try {
      const apiKey = (process.env.FIREBASE_API_KEY || process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "").trim();
      const projectId = (process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "").trim();
      if (!apiKey || !projectId) {
        throw new AppError(
          503,
          "FIREBASE_AUTH_NOT_CONFIGURED",
          "Firebase Google Sign-In is not configured yet. Add FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID, and FIREBASE_APP_ID to .env and restart the server.",
        );
      }

      const { idToken } = z
        .object({ idToken: z.string().min(20).max(8192) })
        .parse(req.body);

      // Decode claims only for audience/issuer check; signature + revocation are verified by Firebase API below
      const parts = idToken.split(".");
      if (parts.length !== 3 || !parts[1]) {
        throw new AppError(401, "INVALID_FIREBASE_TOKEN", "Malformed Firebase ID token.");
      }
      let claims: { iss?: string; aud?: string; exp?: number } = {};
      try {
        claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as typeof claims;
      } catch {
        throw new AppError(401, "INVALID_FIREBASE_TOKEN", "Unreadable Firebase ID token payload.");
      }

      const expectedIss = `https://securetoken.google.com/${projectId}`;
      if (
        claims.iss !== expectedIss ||
        claims.aud !== projectId ||
        !claims.exp ||
        claims.exp * 1000 <= Date.now()
      ) {
        throw new AppError(
          401,
          "INVALID_FIREBASE_CLAIMS",
          "Firebase token failed project audience, issuer, or expiry verification.",
        );
      }

      // Official Google Firebase Identity Toolkit verification (checks cryptographic signature & revocation)
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken }),
        },
      );
      if (!lookupRes.ok) {
        throw new AppError(401, "INVALID_FIREBASE_TOKEN", "Firebase ID token verification failed.");
      }

      const lookup = (await lookupRes.json()) as {
        users?: Array<{
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
          providerUserInfo?: Array<{ providerId?: string }>;
        }>;
      };
      const fbUser = lookup.users?.[0];
      if (!fbUser?.email || !fbUser.emailVerified) {
        throw new AppError(
          401,
          "EMAIL_NOT_VERIFIED",
          "Firebase account must have a verified email address.",
        );
      }

      const email = fbUser.email.trim().toLowerCase();
      let user = await prisma.user.findUnique({ where: { email } });
      let isNewUser = false;

      if (user && user.isEvalUser) {
        throw new AppError(409, "EMAIL_RESERVED", "This email is reserved for an evaluation session.");
      }

      if (!user) {
        isNewUser = true;
        const randomHash = await hashPassword(crypto.randomBytes(32).toString("hex"));
        user = await prisma.user.create({
          data: {
            name: (fbUser.displayName || email.split("@")[0] || "Twiggy User").trim().slice(0, 100),
            email,
            passwordHash: randomHash,
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
            defaultBudget: null,
            deliveryAddress: null,
            personalizationEnabled: false,
            isEvalUser: false,
            cart: { create: {} },
          },
        });
      }

      const token = await issueApiToken(prisma, user.id, "SESSION", { label: "firebase-google" });
      res.status(isNewUser ? 201 : 200).json({
        token,
        user: sanitizeUserProfile(user),
        isNewUser,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/auth/google/config — public runtime discovery for Google Identity Services
  router.get("/auth/google/config", (_req, res) => {
    const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    res.json({
      enabled: Boolean(clientId),
      clientId: clientId || null,
    });
  });

  // POST /api/auth/google — verifies a real Google Identity Services ID token server-side
  router.post("/auth/google", async (req, res, next) => {
    try {
      const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
      if (!clientId) {
        throw new AppError(
          503,
          "GOOGLE_OAUTH_NOT_CONFIGURED",
          "Google Sign-In is not configured yet. Set GOOGLE_CLIENT_ID in .env (from Google Cloud Console) and restart the server.",
        );
      }

      const { credential } = z
        .object({ credential: z.string().min(20).max(4096) })
        .parse(req.body);

      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
      );
      if (!verifyRes.ok) {
        throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Google ID token could not be verified.");
      }

      const claims = (await verifyRes.json()) as {
        iss?: string;
        aud?: string;
        exp?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
      };

      const validIssuer =
        claims.iss === "accounts.google.com" || claims.iss === "https://accounts.google.com";
      const emailVerified = claims.email_verified === true || claims.email_verified === "true";
      const expiresAtSec = Number(claims.exp || 0);
      const notExpired = Number.isFinite(expiresAtSec) && expiresAtSec * 1000 > Date.now();

      if (!validIssuer || claims.aud !== clientId || !emailVerified || !notExpired || !claims.email) {
        throw new AppError(
          401,
          "INVALID_GOOGLE_CLAIMS",
          "Google sign-in token failed audience, issuer, expiry, or email verification checks.",
        );
      }

      const email = claims.email.trim().toLowerCase();
      let user = await prisma.user.findUnique({ where: { email } });
      let isNewUser = false;

      if (user && user.isEvalUser) {
        throw new AppError(409, "EMAIL_RESERVED", "This email is reserved for an evaluation session.");
      }

      if (!user) {
        isNewUser = true;
        const randomHash = await hashPassword(crypto.randomBytes(32).toString("hex"));
        user = await prisma.user.create({
          data: {
            name: (claims.name || email.split("@")[0] || "Twiggy User").trim().slice(0, 100),
            email,
            passwordHash: randomHash,
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
            defaultBudget: null,
            deliveryAddress: null,
            personalizationEnabled: false,
            isEvalUser: false,
            cart: { create: {} },
          },
        });
      }

      const token = await issueApiToken(prisma, user.id, "SESSION", { label: "google-oauth" });
      res.status(isNewUser ? 201 : 200).json({
        token,
        user: sanitizeUserProfile(user),
        isNewUser,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/auth/logout
  router.post("/auth/logout", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (req.tokenHash) {
        await prisma.apiToken.updateMany({
          where: { tokenHash: req.tokenHash, userId: req.authUser!.id },
          data: { revokedAt: new Date() },
        });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/eval/token — MANDATORY COMPETITION CONTRACT
  // Every request creates a FRESH isolated evaluation user + profile + bearer token.
  router.post("/eval/token", async (req, res, next) => {
    try {
      const input = EvalTokenRequestSchema.parse(req.body);
      const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
      const evalPasswordHash = await hashPassword(crypto.randomBytes(24).toString("hex"));

      const user = await prisma.user.create({
        data: {
          name: `Eval User (${input.city})`,
          email: `eval_${uniqueSuffix}@twiggy.local`,
          passwordHash: evalPasswordHash,
          city: input.city,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudget: input.budget ?? null,
          deliveryAddress: null, // Uses documented city-centre reference; never fabricates street address
          personalizationEnabled: false,
          isEvalUser: true,
          cart: {
            create: {
              activeBudget: input.budget ?? null,
            },
          },
        },
      });

      const token = await issueApiToken(prisma, user.id, "EVAL", {
        label: `eval-${input.city}-${input.diet}`,
        ttlHours: 24,
      });

      // Exact required response contract: { "token": "..." }
      res.status(200).json({ token });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/profile
  router.get("/profile", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const addresses = await prisma.address.findMany({
        where: { userId: req.authUser!.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      });
      res.json({
        user: sanitizeUserProfile(req.authUser!),
        addresses,
      });
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/profile
  router.patch("/profile", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = UpdateProfileSchema.parse(req.body);
      const updated = await prisma.user.update({
        where: { id: req.authUser!.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.diet !== undefined ? { diet: input.diet } : {}),
          ...(input.allergens !== undefined ? { allergens: input.allergens } : {}),
          ...(input.defaultBudget !== undefined ? { defaultBudget: input.defaultBudget } : {}),
          ...(input.deliveryAddress !== undefined ? { deliveryAddress: input.deliveryAddress } : {}),
          ...(input.personalizationEnabled !== undefined
            ? { personalizationEnabled: input.personalizationEnabled }
            : {}),
        },
      });
      res.json({ user: sanitizeUserProfile(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Address management
  router.get("/addresses", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const addresses = await prisma.address.findMany({
        where: { userId: req.authUser!.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      });
      res.json({ addresses });
    } catch (err) {
      next(err);
    }
  });

  router.post("/addresses", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = CreateAddressSchema.parse(req.body);
      const created = await prisma.$transaction(async (tx) => {
        if (input.isDefault) {
          await tx.address.updateMany({
            where: { userId: req.authUser!.id },
            data: { isDefault: false },
          });
        }
        return tx.address.create({
          data: {
            userId: req.authUser!.id,
            label: input.label,
            line1: input.line1,
            city: input.city,
            lat: input.lat ?? null,
            lng: input.lng ?? null,
            isDefault: Boolean(input.isDefault),
          },
        });
      });
      res.status(201).json({ address: created });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/addresses/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const addrId = String(req.params.id);
      const deleted = await prisma.address.deleteMany({
        where: { id: addrId, userId: req.authUser!.id },
      });
      if (deleted.count === 0) {
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found.");
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
