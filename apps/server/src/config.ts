import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
import {
  DEFAULT_CONFIRMATION_TTL_SECONDS,
  DEFAULT_DELIVERY_SPEED_KMPH,
  DEFAULT_FREE_DELIVERY_THRESHOLD_INR,
  DEFAULT_GST_RATE,
  DEFAULT_PACKAGING_FEE_INR,
  DEFAULT_PICKUP_BUFFER_MINUTES,
  DEFAULT_ROAD_DETOUR_FACTOR,
  HIGH_VALUE_THRESHOLD_INR,
} from "@twiggy/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  PUBLIC_SERVER_URL: z.string().default("http://localhost:4000"),
  MCP_SERVER_URL: z.string().optional(),
  DATABASE_URL: z.string().min(1).default("postgresql://postgres:postgres@127.0.0.1:5433/twiggy_genie?schema=public"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(180),
  AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(40),
  DELIVERY_SPEED_KMPH: z.coerce.number().positive().default(DEFAULT_DELIVERY_SPEED_KMPH),
  ROAD_DETOUR_FACTOR: z.coerce.number().positive().default(DEFAULT_ROAD_DETOUR_FACTOR),
  PICKUP_BUFFER_MINUTES: z.coerce.number().nonnegative().default(DEFAULT_PICKUP_BUFFER_MINUTES),
  GST_RATE: z.coerce.number().min(0).max(0.5).default(DEFAULT_GST_RATE),
  PACKAGING_FEE_INR: z.coerce.number().min(0).default(DEFAULT_PACKAGING_FEE_INR),
  FREE_DELIVERY_THRESHOLD_INR: z.coerce.number().min(0).default(DEFAULT_FREE_DELIVERY_THRESHOLD_INR),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(DEFAULT_CONFIRMATION_TTL_SECONDS),
  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().positive().default(HIGH_VALUE_THRESHOLD_INR),
  ORDER_SIMULATOR_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false" && v !== "0"),
  ORDER_SIMULATOR_POLL_MS: z.coerce.number().int().min(200).default(2000),
  ORDER_STAGE_DURATION_SECONDS: z.coerce.number().int().min(1).default(20),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  corsOriginsList: string[];
  resolvedMcpUrl: string;
};

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    const parsed = EnvSchema.parse(process.env);
    cachedConfig = {
      ...parsed,
      corsOriginsList: parsed.CORS_ORIGINS.split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      resolvedMcpUrl:
        parsed.MCP_SERVER_URL?.trim() || `http://127.0.0.1:${parsed.PORT}/mcp`,
    };
  }
  return cachedConfig;
}
