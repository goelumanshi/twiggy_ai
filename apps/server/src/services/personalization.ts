import type { PrismaClient } from "@twiggy/database";
import { createLLMProvider, resolveLLMConfigFromEnv } from "@twiggy/agent";

export interface PreferenceRestaurantStat {
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  orderCount: number;
}

export class PersonalizationService {
  constructor(private readonly prisma: PrismaClient) {}

  async getPreferences(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { personalizationEnabled: true },
    });
    const pref = await this.prisma.userPreference.findUnique({ where: { userId } });
    return {
      enabled: user?.personalizationEnabled ?? false,
      preferences: pref
        ? {
            preferredCuisines: pref.preferredCuisines,
            preferredDishes: pref.preferredDishes,
            preferredFoodCategories: pref.preferredFoodCategories,
            preferredSpiceLevel: pref.preferredSpiceLevel,
            preferredPriceRange:
              pref.preferredPriceMin !== null && pref.preferredPriceMax !== null
                ? { min: pref.preferredPriceMin, max: pref.preferredPriceMax }
                : null,
            typicalOrderValue: pref.typicalOrderValue,
            frequentlyVisitedRestaurants: pref.frequentlyVisitedRestaurants,
            mealTimePatterns: pref.mealTimePatterns,
            repeatedPatterns: pref.repeatedPatterns,
            aiSummary: pref.aiSummary,
            analyzedOrderCount: pref.analyzedOrderCount,
            lastUpdated: pref.lastUpdated.toISOString(),
          }
        : null,
    };
  }

  /**
   * Computes structured food preferences strictly from the user's COMPLETED
   * (DELIVERED) orders. Cancelled or in-progress orders are never used.
   * Never infers or removes allergies or dietary restrictions.
   */
  async analyzeAndPersistForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { personalizationEnabled: true },
    });
    if (!user?.personalizationEnabled) {
      return null;
    }

    const deliveredOrders = await this.prisma.order.findMany({
      where: {
        userId,
        status: "DELIVERED",
      },
      include: {
        restaurant: { select: { id: true, name: true, cuisine: true } },
        items: {
          include: {
            dish: { select: { name: true, spiceLevel: true, vegType: true } },
          },
        },
      },
      orderBy: { placedAt: "desc" },
      take: 100,
    });

    if (deliveredOrders.length === 0) {
      return null;
    }

    const cuisineCounts = new Map<string, number>();
    const dishCounts = new Map<string, number>();
    const restCounts = new Map<string, PreferenceRestaurantStat>();
    const categoryCounts = new Map<string, number>();
    const mealTimes = new Map<string, number>();
    const orderValues: number[] = [];
    const spiceValues: number[] = [];

    for (const order of deliveredOrders) {
      orderValues.push(order.finalPayable);
      cuisineCounts.set(order.restaurant.cuisine, (cuisineCounts.get(order.restaurant.cuisine) ?? 0) + 1);

      const existingRest = restCounts.get(order.restaurantId);
      if (existingRest) {
        existingRest.orderCount += 1;
      } else {
        restCounts.set(order.restaurantId, {
          restaurantId: order.restaurantId,
          restaurantName: order.restaurantName,
          cuisine: order.restaurant.cuisine,
          orderCount: 1,
        });
      }

      const hour = order.placedAt.getHours();
      const bucket =
        hour >= 6 && hour < 11
          ? "breakfast"
          : hour >= 11 && hour < 16
            ? "lunch"
            : hour >= 16 && hour < 19
              ? "snacks"
              : "dinner";
      mealTimes.set(bucket, (mealTimes.get(bucket) ?? 0) + 1);

      for (const item of order.items) {
        dishCounts.set(item.name, (dishCounts.get(item.name) ?? 0) + item.quantity);
        categoryCounts.set(item.vegType, (categoryCounts.get(item.vegType) ?? 0) + item.quantity);
        for (let q = 0; q < item.quantity; q++) {
          spiceValues.push(item.dish.spiceLevel);
        }
      }
    }

    const preferredCuisines = [...cuisineCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k]) => k);

    const preferredDishes = [...dishCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k]) => k);

    const preferredFoodCategories = [...categoryCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => k);

    const avgSpice =
      spiceValues.length > 0
        ? spiceValues.reduce((a, b) => a + b, 0) / spiceValues.length
        : 0;
    const preferredSpiceLevel =
      spiceValues.length === 0
        ? null
        : avgSpice < 1.5
          ? "mild"
          : avgSpice < 3.2
            ? "medium"
            : "spicy";

    const sortedValues = [...orderValues].sort((a, b) => a - b);
    const minVal = Math.round(sortedValues[0] ?? 0);
    const maxVal = Math.round(sortedValues[sortedValues.length - 1] ?? 0);
    const avgVal = Math.round(
      orderValues.reduce((a, b) => a + b, 0) / orderValues.length,
    );

    const frequentlyVisitedRestaurants = [...restCounts.values()]
      .sort((a, b) => b.orderCount - a.orderCount)
      .slice(0, 5);

    const mealTimePatterns = [...mealTimes.entries()]
      .sort((a, b) => b[1] - a[1])
      .filter(([, count]) => count >= 2 || deliveredOrders.length <= 2)
      .map(([label, count]) => `${label} (${count} orders)`);

    const repeatedPatterns = frequentlyVisitedRestaurants
      .filter((r) => r.orderCount >= 2)
      .map((r) => `Frequently orders from ${r.restaurantName} (${r.orderCount}×)`);

    const structuredFacts = {
      preferredCuisines,
      preferredDishes,
      preferredSpiceLevel,
      typicalOrderValue: avgVal,
      preferredPriceRange: { min: minVal, max: maxVal },
      frequentlyVisitedRestaurants,
      mealTimePatterns,
      repeatedPatterns,
      analyzedOrderCount: deliveredOrders.length,
    };

    // Optional AI-generated natural-language insight strictly grounded in trusted stats
    let aiSummary = `Based on ${deliveredOrders.length} delivered order(s): prefers ${preferredCuisines.join(", ")}${preferredSpiceLevel ? `, ${preferredSpiceLevel} spice` : ""}, typical order ~₹${avgVal}. Favourite dishes: ${preferredDishes.slice(0, 4).join(", ")}.`;

    const llmConfig = resolveLLMConfigFromEnv();
    if (llmConfig) {
      try {
        const provider = createLLMProvider(llmConfig);
        const res = await provider.chat(
          [
            {
              role: "system",
              content:
                "Summarize the user's delivered food order statistics in 2 short factual sentences for recommendation context. Never mention or infer allergies or dietary overrides. Do not invent facts.",
            },
            { role: "user", content: JSON.stringify(structuredFacts) },
          ],
          [],
        );
        if (res.content) aiSummary = res.content.slice(0, 400);
      } catch {
        // Keep deterministic summary cleanly if LLM call fails
      }
    }

    const saved = await this.prisma.userPreference.upsert({
      where: { userId },
      create: {
        userId,
        preferredCuisines,
        preferredDishes,
        preferredFoodCategories,
        preferredSpiceLevel,
        preferredPriceMin: minVal,
        preferredPriceMax: maxVal,
        typicalOrderValue: avgVal,
        frequentlyVisitedRestaurants: frequentlyVisitedRestaurants as unknown as object,
        mealTimePatterns,
        repeatedPatterns,
        aiSummary,
        analyzedOrderCount: deliveredOrders.length,
        lastUpdated: new Date(),
      },
      update: {
        preferredCuisines,
        preferredDishes,
        preferredFoodCategories,
        preferredSpiceLevel,
        preferredPriceMin: minVal,
        preferredPriceMax: maxVal,
        typicalOrderValue: avgVal,
        frequentlyVisitedRestaurants: frequentlyVisitedRestaurants as unknown as object,
        mealTimePatterns,
        repeatedPatterns,
        aiSummary,
        analyzedOrderCount: deliveredOrders.length,
        lastUpdated: new Date(),
      },
    });

    return saved;
  }

  async setEnabled(userId: string, enabled: boolean) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { personalizationEnabled: enabled },
    });
    if (enabled) {
      await this.analyzeAndPersistForUser(userId);
    }
    return this.getPreferences(userId);
  }

  async updateStoredPreferences(
    userId: string,
    patch: {
      preferredCuisines?: string[];
      preferredDishes?: string[];
      preferredSpiceLevel?: string | null;
      preferredPriceMin?: number | null;
      preferredPriceMax?: number | null;
    },
  ) {
    await this.prisma.userPreference.upsert({
      where: { userId },
      create: {
        userId,
        preferredCuisines: patch.preferredCuisines ?? [],
        preferredDishes: patch.preferredDishes ?? [],
        preferredSpiceLevel: patch.preferredSpiceLevel ?? null,
        preferredPriceMin: patch.preferredPriceMin ?? null,
        preferredPriceMax: patch.preferredPriceMax ?? null,
        lastUpdated: new Date(),
      },
      update: {
        ...(patch.preferredCuisines !== undefined ? { preferredCuisines: patch.preferredCuisines } : {}),
        ...(patch.preferredDishes !== undefined ? { preferredDishes: patch.preferredDishes } : {}),
        ...(patch.preferredSpiceLevel !== undefined ? { preferredSpiceLevel: patch.preferredSpiceLevel } : {}),
        ...(patch.preferredPriceMin !== undefined ? { preferredPriceMin: patch.preferredPriceMin } : {}),
        ...(patch.preferredPriceMax !== undefined ? { preferredPriceMax: patch.preferredPriceMax } : {}),
        lastUpdated: new Date(),
      },
    });
    return this.getPreferences(userId);
  }

  async resetPreferences(userId: string) {
    await this.prisma.userPreference.deleteMany({ where: { userId } });
    return this.getPreferences(userId);
  }

  async buildPromptSummary(userId: string): Promise<string | null> {
    const { enabled, preferences } = await this.getPreferences(userId);
    if (!enabled || !preferences) return null;
    return [
      preferences.aiSummary,
      preferences.preferredCuisines.length > 0
        ? `Preferred cuisines: ${preferences.preferredCuisines.join(", ")}`
        : null,
      preferences.preferredDishes.length > 0
        ? `Favourite dishes: ${preferences.preferredDishes.join(", ")}`
        : null,
      preferences.preferredSpiceLevel
        ? `Typical spice preference: ${preferences.preferredSpiceLevel}`
        : null,
    ]
      .filter(Boolean)
      .join(" | ");
  }
}
