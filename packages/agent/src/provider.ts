export type LLMProviderKind = "gemini" | "groq" | "openrouter" | "openai";

export interface LLMConfig {
  provider: LLMProviderKind;
  apiKey: string;
  model: string;
  baseUrl?: string;
  inputCostPer1MUsd?: number;
  outputCostPer1MUsd?: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: ToolCallRequest[];
}

export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface LLMResponse {
  content: string;
  toolCalls: ToolCallRequest[];
  usage: LLMUsage;
}

export interface LLMProvider {
  readonly kind: LLMProviderKind;
  readonly model: string;
  chat(messages: LLMMessage[], tools: ToolDefinition[]): Promise<LLMResponse>;
}

export function resolveLLMConfigFromEnv(): LLMConfig | null {
  const apiKey = (
    process.env.LLM_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ""
  ).trim();
  if (!apiKey) return null;

  const rawProvider = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  let provider: LLMProviderKind = "gemini";
  if (rawProvider === "groq" || rawProvider === "openrouter" || rawProvider === "openai" || rawProvider === "gemini") {
    provider = rawProvider;
  } else if (process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) {
    provider = "groq";
  } else if (process.env.OPENROUTER_API_KEY && !process.env.GEMINI_API_KEY) {
    provider = "openrouter";
  } else if (process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY) {
    provider = "openai";
  }

  const defaultModels: Record<LLMProviderKind, string> = {
    gemini: "gemini-2.5-flash",
    groq: "llama-3.3-70b-versatile",
    openrouter: "google/gemini-2.5-flash",
    openai: "gpt-4o-mini",
  };

  const inCost = process.env.LLM_INPUT_COST_PER_1M_USD
    ? Number(process.env.LLM_INPUT_COST_PER_1M_USD)
    : undefined;
  const outCost = process.env.LLM_OUTPUT_COST_PER_1M_USD
    ? Number(process.env.LLM_OUTPUT_COST_PER_1M_USD)
    : undefined;

  return {
    provider,
    apiKey,
    model: process.env.LLM_MODEL?.trim() || defaultModels[provider],
    baseUrl: process.env.LLM_BASE_URL?.trim() || undefined,
    inputCostPer1MUsd: Number.isFinite(inCost) ? inCost : undefined,
    outputCostPer1MUsd: Number.isFinite(outCost) ? outCost : undefined,
  };
}

/**
 * Strips JSON Schema keywords rejected by Gemini functionDeclarations.
 */
function sanitizeSchemaForGemini(schema: unknown): unknown {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeSchemaForGemini);
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (
      k === "$schema" ||
      k === "additionalProperties" ||
      k === "exclusiveMinimum" ||
      k === "exclusiveMaximum" ||
      k === "default"
    ) {
      continue;
    }
    if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeSchemaForGemini(pv);
      }
      out.properties = props;
    } else if (k === "items") {
      out.items = sanitizeSchemaForGemini(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

class GeminiProvider implements LLMProvider {
  readonly kind = "gemini" as const;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: LLMConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.baseUrl = config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
  }

  async chat(messages: LLMMessage[], tools: ToolDefinition[]): Promise<LLMResponse> {
    const systemParts: Array<{ text: string }> = [];
    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

    for (const msg of messages) {
      if (msg.role === "system") {
        systemParts.push({ text: msg.content });
      } else if (msg.role === "user") {
        contents.push({ role: "user", parts: [{ text: msg.content }] });
      } else if (msg.role === "assistant") {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content) parts.push({ text: msg.content });
        if (msg.toolCalls) {
          for (const tc of msg.toolCalls) {
            parts.push({ functionCall: { name: tc.name, args: tc.args } });
          }
        }
        if (parts.length > 0) contents.push({ role: "model", parts });
      } else if (msg.role === "tool") {
        let parsed: Record<string, unknown>;
        try {
          const val = JSON.parse(msg.content);
          parsed = val && typeof val === "object" && !Array.isArray(val) ? val : { result: val };
        } catch {
          parsed = { result: msg.content };
        }
        contents.push({
          role: "user",
          parts: [
            {
              functionResponse: {
                name: msg.toolName ?? "tool",
                response: parsed,
              },
            },
          ],
        });
      }
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig: { temperature: 0.2 },
    };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: systemParts };
    }
    if (tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: sanitizeSchemaForGemini(t.inputSchema),
          })),
        },
      ];
    }

    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 400)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const textChunks: string[] = [];
    const toolCalls: ToolCallRequest[] = [];
    let callIdx = 0;
    for (const part of parts) {
      if (part.text) textChunks.push(part.text);
      if (part.functionCall?.name) {
        toolCalls.push({
          id: `call_${Date.now()}_${callIdx++}`,
          name: part.functionCall.name,
          args: part.functionCall.args ?? {},
        });
      }
    }

    const inputTokens = data.usageMetadata?.promptTokenCount ?? 0;
    const outputTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
    return {
      content: textChunks.join("").trim(),
      toolCalls,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: data.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens,
      },
    };
  }
}

class OpenAICompatibleProvider implements LLMProvider {
  readonly kind: LLMProviderKind;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: LLMConfig) {
    this.kind = config.provider;
    this.model = config.model;
    this.apiKey = config.apiKey;
    const defaults: Record<Exclude<LLMProviderKind, "gemini">, string> = {
      groq: "https://api.groq.com/openai/v1",
      openrouter: "https://openrouter.ai/api/v1",
      openai: "https://api.openai.com/v1",
    };
    this.baseUrl =
      config.baseUrl ?? defaults[config.provider as Exclude<LLMProviderKind, "gemini">];
  }

  async chat(messages: LLMMessage[], tools: ToolDefinition[]): Promise<LLMResponse> {
    const mapped = messages.map((msg) => {
      if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
        return {
          role: "assistant",
          content: msg.content || null,
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
          })),
        };
      }
      if (msg.role === "tool") {
        return {
          role: "tool",
          tool_call_id: msg.toolCallId ?? "unknown",
          content: msg.content,
        };
      }
      return { role: msg.role, content: msg.content };
    });

    const body: Record<string, unknown> = {
      model: this.model,
      messages: mapped,
      temperature: 0.2,
    };
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
      body.tool_choice = "auto";
    }

    const groqFallbacks =
      this.kind === "groq"
        ? [this.model, "openai/gpt-oss-20b", "openai/gpt-oss-120b"].filter(
            (m, i, arr) => arr.indexOf(m) === i,
          )
        : [this.model];

    let data: {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    } = {};

    let lastErr = "";
    let succeeded = false;
    for (const candidateModel of groqFallbacks) {
      const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ ...body, model: candidateModel }),
      });
      if (res.ok) {
        data = (await res.json()) as typeof data;
        succeeded = true;
        break;
      }
      const errText = await res.text();
      lastErr = `${this.kind} API error (${res.status}) on ${candidateModel}: ${errText.slice(0, 400)}`;
      // Rotate to next Groq model bucket only on rate limit / 413 payload limit
      if (res.status !== 429 && res.status !== 413) {
        throw new Error(lastErr);
      }
    }
    if (!succeeded) {
      throw new Error(lastErr);
    }

    const message = data.choices?.[0]?.message;
    const toolCalls: ToolCallRequest[] = (message?.tool_calls ?? []).map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
      } catch {
        args = {};
      }
      return { id: tc.id, name: tc.function.name, args };
    });

    const inputTokens = data.usage?.prompt_tokens ?? 0;
    const outputTokens = data.usage?.completion_tokens ?? 0;
    return {
      content: (message?.content ?? "").trim(),
      toolCalls,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: data.usage?.total_tokens ?? inputTokens + outputTokens,
      },
    };
  }
}

export function createLLMProvider(config: LLMConfig): LLMProvider {
  if (config.provider === "gemini") return new GeminiProvider(config);
  return new OpenAICompatibleProvider(config);
}
