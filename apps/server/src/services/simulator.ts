import type { PrismaClient } from "@twiggy/database";
import {
  ALLOWED_STATUS_TRANSITIONS,
  ORDER_LIFECYCLE_SEQUENCE,
  type OrderStatus,
} from "@twiggy/shared";
import { logger } from "../lib/logger.js";
import type { PersonalizationService } from "./personalization.js";

const STAGE_NOTES: Record<OrderStatus, string> = {
  PLACED: "Order received by Twiggy.",
  ACCEPTED: "Restaurant accepted your order.",
  PREPARING: "Kitchen is freshly preparing your meal.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Order delivered successfully. Enjoy your meal!",
  CANCELLED: "Order cancelled.",
};

/**
 * Durable PostgreSQL-backed order lifecycle simulator.
 * Survives server restarts because every pending transition is persisted in
 * `Order.nextTransitionAt` and claimed with conditional `updateMany`.
 */
export class OrderLifecycleSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly personalization: PersonalizationService,
    private readonly options: { pollMs: number; stageDurationSeconds: number },
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        logger.error("Order simulator tick error", { error: String(err) });
      });
    }, this.options.pollMs);
    this.timer.unref?.();
    logger.info("Order lifecycle simulator started", {
      pollMs: this.options.pollMs,
      stageDurationSeconds: this.options.stageDurationSeconds,
    });
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Advances all due orders exactly one lifecycle stage atomically.
   * Exposed publicly so tests can drive transitions deterministically.
   */
  async tick(now: Date = new Date()): Promise<number> {
    if (this.isTicking) return 0;
    this.isTicking = true;
    let advancedCount = 0;

    try {
      const dueOrders = await this.prisma.order.findMany({
        where: {
          status: { in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] },
          nextTransitionAt: { lte: now },
        },
        take: 50,
      });

      for (const order of dueOrders) {
        const currentStatus = order.status as OrderStatus;
        const seqIdx = ORDER_LIFECYCLE_SEQUENCE.indexOf(currentStatus);
        const nextStatus = ORDER_LIFECYCLE_SEQUENCE[seqIdx + 1];
        if (!nextStatus) continue;

        const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? [];
        if (!allowed.includes(nextStatus)) continue;

        const nextTransitionAt =
          nextStatus === "DELIVERED"
            ? null
            : new Date(now.getTime() + this.options.stageDurationSeconds * 1000);

        const updated = await this.prisma.$transaction(async (tx) => {
          const res = await tx.order.updateMany({
            where: {
              id: order.id,
              status: currentStatus,
            },
            data: {
              status: nextStatus,
              nextTransitionAt,
              ...(nextStatus === "DELIVERED" ? { deliveredAt: now } : {}),
            },
          });
          if (res.count !== 1) return false;

          await tx.orderStatusHistory.create({
            data: {
              orderId: order.id,
              status: nextStatus,
              note: STAGE_NOTES[nextStatus],
              createdAt: now,
            },
          });
          return true;
        });

        if (updated) {
          advancedCount++;
          if (nextStatus === "DELIVERED") {
            // Trigger opt-in personalization update cleanly outside the order tx
            this.personalization
              .analyzeAndPersistForUser(order.userId)
              .catch((err) => {
                logger.warn("Personalization analysis skipped/failed", {
                  userId: order.userId,
                  error: String(err),
                });
              });
          }
        }
      }
    } finally {
      this.isTicking = false;
    }

    return advancedCount;
  }
}
