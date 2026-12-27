import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.PGLITE_DATA_DIR
  ? path.resolve(process.env.PGLITE_DATA_DIR)
  : path.resolve(__dirname, "../.pglite-data");
const port = Number(process.env.PGLITE_PORT ?? 5433);
const host = process.env.PGLITE_HOST ?? "127.0.0.1";

async function main() {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = await PGlite.create({ dataDir });
  const server = new PGLiteSocketServer({
    db,
    port,
    host,
    inspect: false,
  });

  await server.start();
  console.log(
    `Local PostgreSQL (PGlite wire-protocol server) listening on postgresql://postgres:postgres@${host}:${port}/postgres?schema=public&sslmode=disable&connection_limit=1&pgbouncer=true`,
  );
  console.log(`Data directory: ${dataDir}`);

  const shutdown = async () => {
    console.log("Shutting down local PostgreSQL server...");
    await server.stop();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start local PGlite server:", err);
  process.exit(1);
});
