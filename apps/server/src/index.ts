import { disconnectPrisma, getPrisma } from "@twiggy/database";
import { getConfig } from "./config.js";
import { logger } from "./lib/logger.js";
import { createServerApp } from "./app.js";

async function main() {
  const config = getConfig();
  const prisma = getPrisma();

  await prisma.$connect();
  logger.info("Connected to PostgreSQL database");

  const { app, simulator } = createServerApp(prisma, config);

  if (config.ORDER_SIMULATOR_ENABLED) {
    simulator.start();
  }

  const server = app.listen(config.PORT, config.HOST, () => {
    logger.info("Twiggy Genie server started", {
      url: `http://${config.HOST}:${config.PORT}`,
      mcpEndpoint: `http://${config.HOST}:${config.PORT}/mcp`,
      publicUrl: config.PUBLIC_SERVER_URL,
      env: config.NODE_ENV,
    });
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down gracefully...`);
    simulator.stop();
    server.close(async () => {
      await disconnectPrisma();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("Fatal startup error", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
