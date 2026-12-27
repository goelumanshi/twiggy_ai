import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  __twiggyPrisma?: PrismaClient;
};

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__twiggyPrisma) {
    globalForPrisma.__twiggyPrisma = new PrismaClient({
      log: process.env.LOG_LEVEL === "debug" ? ["warn", "error"] : ["error"],
    });
  }
  return globalForPrisma.__twiggyPrisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (globalForPrisma.__twiggyPrisma) {
    await globalForPrisma.__twiggyPrisma.$disconnect();
    globalForPrisma.__twiggyPrisma = undefined;
  }
}

export * from "@prisma/client";
export { seedDatabase } from "./seed.js";
