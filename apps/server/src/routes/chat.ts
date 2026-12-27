import { Router } from "express";
import type { Prisma, PrismaClient } from "@twiggy/database";
import { resolveLLMConfigFromEnv, runGenieTurn } from "@twiggy/agent";
import { ChatRequestSchema, type Diet } from "@twiggy/shared";
import type { AppConfig } from "../config.js";
import { createAuthMiddleware, type AuthenticatedRequest } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import type { PersonalizationService } from "../services/personalization.js";

export function createChatRouter(
  prisma: PrismaClient,
  config: AppConfig,
  personalization: PersonalizationService,
) {
  const router = Router();
  const requireAuth = createAuthMiddleware(prisma);

  router.get("/chat/status", requireAuth, (_req, res) => {
    const llm = resolveLLMConfigFromEnv();
    res.json({
      llmConfigured: Boolean(llm),
      provider: llm?.provider ?? null,
      model: llm?.model ?? null,
      mcpServerUrl: config.resolvedMcpUrl,
    });
  });

  router.get("/conversations", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const conversations = await prisma.conversation.findMany({
        where: { userId: req.authUser!.id },
        orderBy: { updatedAt: "desc" },
        take: 25,
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            take: 60,
          },
        },
      });
      res.json({ conversations });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/conversations/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const deleted = await prisma.conversation.deleteMany({
        where: { id: String(req.params.id), userId: req.authUser!.id },
      });
      if (deleted.count === 0) {
        throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/chat — SSE streaming Genie connected STRICTLY to /mcp with user's Bearer token
  router.post("/chat", requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const rawToken = req.rawToken!;
      const input = ChatRequestSchema.parse(req.body);

      let conversation = input.conversationId
        ? await prisma.conversation.findFirst({
            where: { id: input.conversationId, userId: user.id },
            include: { messages: { orderBy: { createdAt: "asc" }, take: 30 } },
          })
        : null;

      if (!conversation) {
        conversation = await prisma.conversation.create({
          data: {
            userId: user.id,
            title: input.message.slice(0, 60),
          },
          include: { messages: true },
        });
      }

      const history = conversation.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        }));

      await prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: "user",
          content: input.message,
        },
      });

      const personalizationSummary = user.personalizationEnabled
        ? await personalization.buildPromptSummary(user.id)
        : null;

      // Switch response to Server-Sent Events (SSE)
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const writeEvent = (event: string, data: unknown) => {
        if (!res.writableEnded) {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      writeEvent("conversation", { conversationId: conversation.id });

      try {
        const result = await runGenieTurn({
          mcpServerUrl: config.resolvedMcpUrl,
          bearerToken: rawToken,
          user: {
            name: user.name,
            city: user.city,
            diet: user.diet as Diet,
            allergens: user.allergens,
            defaultBudget: user.defaultBudget,
            deliveryAddress: user.deliveryAddress,
            personalizationEnabled: user.personalizationEnabled,
            personalizationSummary,
          },
          history,
          userMessage: input.message,
          onEvent: (ev) => writeEvent(ev.type, ev),
        });

        await prisma.message.create({
          data: {
            conversationId: conversation.id,
            role: "assistant",
            content: result.reply,
            toolTrace: result.toolTrace.map((t) => ({
              toolName: t.toolName,
              args: t.args,
              isError: t.isError,
              resultPreview: t.resultPreview,
              durationMs: t.durationMs,
            })) as unknown as Prisma.InputJsonValue,
          },
        });

        await prisma.conversation.update({
          where: { id: conversation.id },
          data: { updatedAt: new Date() },
        });
      } catch (agentErr) {
        writeEvent("error", {
          message: agentErr instanceof Error ? agentErr.message : "Genie failed to process your request.",
        });
      } finally {
        res.end();
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
