import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  createLLMProvider,
  resolveLLMConfigFromEnv,
  type LLMConfig,
  type LLMMessage,
  type LLMUsage,
  type ToolDefinition,
} from "./provider.js";
import { buildGenieSystemPrompt, type GenieUserContext } from "./prompts.js";

export interface ToolTraceEntry {
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  resultPreview: string;
  durationMs: number;
  structured?: unknown;
}

export type GenieStreamEvent =
  | { type: "status"; message: string }
  | { type: "tool_call"; toolName: string; args: Record<string, unknown> }
  | { type: "tool_result"; entry: ToolTraceEntry }
  | { type: "cart_updated" }
  | { type: "confirmation_required"; preview: unknown }
  | { type: "token"; text: string }
  | { type: "done"; reply: string; toolTrace: ToolTraceEntry[]; usage: LLMUsage; latencyMs: number }
  | { type: "error"; message: string };

export interface RunGenieOptions {
  mcpServerUrl: string;
  bearerToken: string;
  user: GenieUserContext;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
  llmConfig?: LLMConfig | null;
  maxIterations?: number;
  onEvent?: (event: GenieStreamEvent) => void;
}

export interface RunGenieResult {
  reply: string;
  toolTrace: ToolTraceEntry[];
  usage: LLMUsage;
  latencyMs: number;
}

const CART_MUTATING_TOOLS = new Set([
  "add_to_cart",
  "place_order",
  "cancel_order",
]);

/**
 * Compacts verbose pretty-printed MCP tool outputs before feeding them back to
 * the LLM so free/on-demand Groq tiers stay far under ITPM limits while keeping
 * every safety, pricing, ETA, confirmation, and ID field intact.
 */
function compactToolResultForLLM(toolName: string, rawText: string): string {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return rawText.length > 2500 ? `${rawText.slice(0, 2500)}…` : rawText;
  }
  if (!obj || typeof obj !== "object") return rawText;

  if (toolName === "search_restaurants" && Array.isArray(obj.restaurants)) {
    const slim = {
      city: obj.city,
      effectiveDiet: obj.effectiveDiet,
      effectiveAllergens: obj.effectiveAllergens,
      appliedMaxBudget: obj.appliedMaxBudget,
      totalMatches: obj.totalMatches,
      restaurants: obj.restaurants.slice(0, 5).map((r) => {
        const rest = r as Record<string, unknown>;
        const dishes = Array.isArray(rest.matchingDishes) ? rest.matchingDishes : [];
        return {
          id: rest.id,
          name: rest.name,
          cuisine: rest.cuisine,
          rating: rest.rating,
          isOpen: rest.isOpen,
          etaRange: rest.estimatedEtaRangeMinutes,
          ...(rest.dataNotice ? { dataNotice: rest.dataNotice } : {}),
          matchingDishes: dishes.slice(0, 3).map((d) => {
            const dish = d as Record<string, unknown>;
            return {
              id: dish.id,
              name: dish.name,
              price: dish.price,
              totalIfAlone: dish.estimatedTotalIfOrderedAlone,
              etaMin: dish.estimatedEtaMinutes,
              vegType: dish.vegType,
              jainFriendly: dish.jainFriendly,
              spiceLevel: dish.spiceLevel,
              allergens: dish.allergens,
            };
          }),
        };
      }),
    };
    return JSON.stringify(slim);
  }

  if (toolName === "get_menu" && Array.isArray(obj.dishes)) {
    const rest = (obj.restaurant ?? {}) as Record<string, unknown>;
    const slim = {
      restaurant: {
        id: rest.id,
        name: rest.name,
        cuisine: rest.cuisine,
        rating: rest.rating,
        isOpen: rest.isOpen,
        ...(rest.dataNotice ? { dataNotice: rest.dataNotice } : {}),
      },
      effectiveDiet: obj.effectiveDiet,
      effectiveAllergens: obj.effectiveAllergens,
      totalDishes: obj.totalDishes,
      dishes: obj.dishes.slice(0, 12).map((d) => {
        const dish = d as Record<string, unknown>;
        return {
          id: dish.id,
          name: dish.name,
          price: dish.price,
          totalIfAlone: dish.estimatedTotalIfOrderedAlone,
          etaMin: dish.estimatedEtaMinutes,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          spiceLevel: dish.spiceLevel,
          allergens: dish.allergens,
          isAvailable: dish.isAvailable,
        };
      }),
    };
    return JSON.stringify(slim);
  }

  // Minify whitespace for cart/preview/order/track/cancel/error payloads
  const minified = JSON.stringify(obj);
  return minified.length > 3500 ? `${minified.slice(0, 3500)}…` : minified;
}

/**
 * Runs Genie strictly as an MCP client connected to the SAME remote Streamable HTTP
 * `/mcp` server used by external assistants (Claude, Cursor, Gemini, MCP Inspector).
 * Zero commerce or safety logic is duplicated here.
 */
export async function runGenieTurn(options: RunGenieOptions): Promise<RunGenieResult> {
  const startedAt = Date.now();
  const emit = options.onEvent ?? (() => {});
  const config = options.llmConfig === undefined ? resolveLLMConfigFromEnv() : options.llmConfig;
  if (!config) {
    throw new Error(
      "LLM provider is not configured. Set LLM_API_KEY (and LLM_PROVIDER / LLM_MODEL) in your environment. Note: all REST APIs and the /mcp server work independently without an LLM key.",
    );
  }

  const provider = createLLMProvider(config);
  const maxIterations = options.maxIterations ?? 8;

  emit({ type: "status", message: "Connecting to Twiggy MCP server..." });

  const transport = new StreamableHTTPClientTransport(new URL(options.mcpServerUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
      },
    },
  });

  const mcpClient = new Client(
    { name: "twiggy-genie-web-agent", version: "1.0.0" },
    { capabilities: {} },
  );

  const toolTrace: ToolTraceEntry[] = [];
  const totalUsage: LLMUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  try {
    await mcpClient.connect(transport);
    const listRes = await mcpClient.listTools();
    const stripSchemaNoise = (node: unknown): unknown => {
      if (!node || typeof node !== "object") return node;
      if (Array.isArray(node)) return node.map(stripSchemaNoise);
      const src = node as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(src)) {
        if (k === "$schema" || k === "additionalProperties" || k === "title" || k === "default") continue;
        out[k] = k === "properties" && v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, stripSchemaNoise(pv)]))
          : stripSchemaNoise(v);
      }
      return out;
    };

    const tools: ToolDefinition[] = listRes.tools.map((t) => ({
      name: t.name,
      description: (t.description ?? "").slice(0, 140),
      inputSchema: stripSchemaNoise(
        (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
      ) as Record<string, unknown>,
    }));

    const messages: LLMMessage[] = [
      { role: "system", content: buildGenieSystemPrompt(options.user) },
      ...options.history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: options.userMessage },
    ];

    let finalReply = "";

    for (let iter = 0; iter < maxIterations; iter++) {
      emit({
        type: "status",
        message: iter === 0 ? "Thinking through your request..." : "Reviewing tool results...",
      });

      const response = await provider.chat(messages, tools);
      totalUsage.inputTokens += response.usage.inputTokens;
      totalUsage.outputTokens += response.usage.outputTokens;
      totalUsage.totalTokens += response.usage.totalTokens;

      if (response.toolCalls.length === 0) {
        finalReply = response.content || "I couldn't generate a response. Please try again.";
        break;
      }

      messages.push({
        role: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
      });

      for (const tc of response.toolCalls) {
        emit({ type: "tool_call", toolName: tc.name, args: tc.args });
        const toolStart = Date.now();
        let resultText = "";
        let isError = false;
        let structured: unknown = undefined;

        try {
          const callResult = await mcpClient.callTool({
            name: tc.name,
            arguments: tc.args,
          });
          isError = Boolean(callResult.isError);
          structured = callResult.structuredContent;
          const contentArr = Array.isArray(callResult.content) ? callResult.content : [];
          resultText = contentArr
            .filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
            .map((c) => c.text)
            .join("\n");
          if (!resultText && structured !== undefined) {
            resultText = JSON.stringify(structured);
          }
        } catch (err) {
          isError = true;
          resultText = JSON.stringify({
            error: err instanceof Error ? err.message : "MCP tool call failed",
          });
        }

        const entry: ToolTraceEntry = {
          toolName: tc.name,
          args: tc.args,
          isError,
          resultPreview:
            resultText.length > 600 ? `${resultText.slice(0, 600)}…` : resultText,
          durationMs: Date.now() - toolStart,
          structured,
        };
        toolTrace.push(entry);
        emit({ type: "tool_result", entry });

        if (!isError && CART_MUTATING_TOOLS.has(tc.name)) {
          emit({ type: "cart_updated" });
        }
        if (!isError && tc.name === "preview_order" && structured) {
          emit({ type: "confirmation_required", preview: structured });
        }

        messages.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: compactToolResultForLLM(tc.name, resultText || "{}"),
        });
      }
    }

    if (!finalReply) {
      finalReply =
        "I completed several lookups but hit the step limit. Please check your cart or ask a follow-up question.";
    }

    // Stream response chunks for smooth UX
    const chunks = finalReply.match(/.{1,48}(\s|$)|\S+/g) ?? [finalReply];
    for (const chunk of chunks) {
      emit({ type: "token", text: chunk });
    }

    const latencyMs = Date.now() - startedAt;
    emit({ type: "done", reply: finalReply, toolTrace, usage: totalUsage, latencyMs });
    return { reply: finalReply, toolTrace, usage: totalUsage, latencyMs };
  } finally {
    await mcpClient.close().catch(() => {});
  }
}
