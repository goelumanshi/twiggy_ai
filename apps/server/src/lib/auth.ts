import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { PrismaClient, TokenKind, User } from "@twiggy/database";
import { AppError } from "./errors.js";

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const parts = storedHash.split(":");
    if (parts.length !== 2) return resolve(false);
    const [salt, keyHex] = parts;
    if (!salt || !keyHex) return resolve(false);
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) return reject(err);
      const expected = Buffer.from(keyHex, "hex");
      if (expected.length !== derivedKey.length) return resolve(false);
      resolve(crypto.timingSafeEqual(expected, derivedKey));
    });
  });
}

export function generateOpaqueToken(prefix = "twg"): string {
  return `${prefix}_${crypto.randomBytes(32).toString("base64url")}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export async function issueApiToken(
  prisma: PrismaClient,
  userId: string,
  kind: TokenKind,
  options?: { label?: string; ttlHours?: number },
): Promise<string> {
  const rawToken = generateOpaqueToken(kind === "EVAL" ? "eval" : "twg");
  const tokenHash = sha256Hex(rawToken);
  const expiresAt =
    options?.ttlHours !== undefined
      ? new Date(Date.now() + options.ttlHours * 3_600_000)
      : kind === "EVAL"
        ? new Date(Date.now() + 24 * 3_600_000)
        : new Date(Date.now() + 7 * 24 * 3_600_000);

  await prisma.apiToken.create({
    data: {
      userId,
      tokenHash,
      kind,
      label: options?.label,
      expiresAt,
    },
  });

  return rawToken;
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  if (!match || !match[1]) return null;
  const token = match[1].trim();
  return token.length >= 16 ? token : null;
}

export interface AuthenticatedRequest extends Request {
  authUser?: User;
  rawToken?: string;
  tokenHash?: string;
}

export async function authenticateBearerToken(
  prisma: PrismaClient,
  rawToken: string | null,
): Promise<{ user: User; tokenHash: string } | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.apiToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.expiresAt && record.expiresAt <= new Date()) return null;

  // Update lastUsedAt asynchronously (non-blocking)
  prisma.apiToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return { user: record.user, tokenHash };
}

export function createAuthMiddleware(prisma: PrismaClient) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const rawToken = extractBearerToken(req.headers.authorization);
      if (!rawToken) {
        return next(
          new AppError(
            401,
            "UNAUTHORIZED",
            "Missing or malformed Authorization: Bearer <token> header.",
          ),
        );
      }
      const auth = await authenticateBearerToken(prisma, rawToken);
      if (!auth) {
        return next(
          new AppError(401, "INVALID_TOKEN", "Bearer token is invalid, expired, or revoked."),
        );
      }
      req.authUser = auth.user;
      req.rawToken = rawToken;
      req.tokenHash = auth.tokenHash;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function sanitizeUserProfile(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    city: user.city,
    deliveryAddress: user.deliveryAddress,
    diet: user.diet,
    allergens: user.allergens,
    defaultBudget: user.defaultBudget,
    personalizationEnabled: user.personalizationEnabled,
    isEvalUser: user.isEvalUser,
    createdAt: user.createdAt.toISOString(),
  };
}
