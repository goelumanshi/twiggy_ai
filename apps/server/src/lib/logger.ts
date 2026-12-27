const SECRET_KEYS = /authorization|token|password|secret|api[_-]?key|cookie/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[max-depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("Bearer ")) return "Bearer [REDACTED]";
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redact(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export const logger = {
  debug(msg: string, meta?: Record<string, unknown>) {
    if (process.env.LOG_LEVEL === "debug") {
      console.debug(JSON.stringify({ level: "debug", msg, ts: new Date().toISOString(), ...(meta ? { meta: redact(meta) } : {}) }));
    }
  },
  info(msg: string, meta?: Record<string, unknown>) {
    if (process.env.LOG_LEVEL !== "error" && process.env.LOG_LEVEL !== "warn") {
      console.log(JSON.stringify({ level: "info", msg, ts: new Date().toISOString(), ...(meta ? { meta: redact(meta) } : {}) }));
    }
  },
  warn(msg: string, meta?: Record<string, unknown>) {
    console.warn(JSON.stringify({ level: "warn", msg, ts: new Date().toISOString(), ...(meta ? { meta: redact(meta) } : {}) }));
  },
  error(msg: string, meta?: Record<string, unknown>) {
    console.error(JSON.stringify({ level: "error", msg, ts: new Date().toISOString(), ...(meta ? { meta: redact(meta) } : {}) }));
  },
};
