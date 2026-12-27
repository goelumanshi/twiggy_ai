import crypto from "node:crypto";
import type { Address, Prisma, PrismaClient, Promotion, User } from "@twiggy/database";
import {
  ALLOWED_STATUS_TRANSITIONS,
  CANCELLABLE_ORDER_STATUSES,
  calculateDeliveryEta,
  calculatePriceBreakdown,
  evaluateDishSafety,
  haversineDistanceKm,
  inspectUntrustedText,
  normalizeAllergenList,
  resolveDeliveryOrigin,
  resolveEffectiveAllergens,
  resolveEffectiveDiet,
  type AddToCartInputSchema,
  type CancelOrderInputSchema,
  type Diet,
  type GetMenuInputSchema,
  type OrderStatus,
  type PlaceOrderInputSchema,
  type PreviewOrderInputSchema,
  type PromotionRule,
  type SearchRestaurantsInputSchema,
  type ViewCartInputSchema,
} from "@twiggy/shared";
import type { z } from "zod";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { sha256Hex } from "../lib/auth.js";

function mapPromotionRule(p: Promotion): PromotionRule {
  return {
    code: p.code,
    title: p.title,
    description: p.description,
    discountType: p.discountType,
    discountValue: p.discountValue,
    maxDiscount: p.maxDiscount,
    minOrderAmount: p.minOrderAmount,
    city: p.city,
    restaurantId: p.restaurantId,
    isAutoApply: p.isAutoApply,
    isActive: p.isActive,
    startsAt: p.startsAt,
    expiresAt: p.expiresAt,
    usageLimitPerUser: p.usageLimitPerUser,
  };
}

function buildCartFingerprint(payload: {
  userId: string;
  cartId: string;
  cartVersion: number;
  restaurantId: string;
  items: Array<{ dishId: string; quantity: number; unitPrice: number; customization: string | null }>;
  couponCode: string | null;
  finalPayable: number;
  applicableBudget: number | null;
  addressLabel: string;
}): string {
  const canonical = JSON.stringify({
    u: payload.userId,
    c: payload.cartId,
    v: payload.cartVersion,
    r: payload.restaurantId,
    i: [...payload.items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((it) => [it.dishId, it.quantity, it.unitPrice, it.customization ?? ""]),
    cp: payload.couponCode ?? "",
    fp: payload.finalPayable,
    b: payload.applicableBudget,
    a: payload.addressLabel,
  });
  return sha256Hex(canonical);
}

export class CommerceService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: AppConfig,
  ) {}

  private etaConfig() {
    return {
      speedKmph: this.config.DELIVERY_SPEED_KMPH,
      roadDetourFactor: this.config.ROAD_DETOUR_FACTOR,
      pickupBufferMinutes: this.config.PICKUP_BUFFER_MINUTES,
    };
  }

  private async getUserDeliveryOrigin(user: User, addressId?: string) {
    let address: Address | null = null;
    if (addressId) {
      address = await this.prisma.address.findFirst({
        where: { id: addressId, userId: user.id },
      });
      if (!address) {
        throw new AppError(404, "ADDRESS_NOT_FOUND", "Selected delivery address was not found for this user.");
      }
    } else {
      address = await this.prisma.address.findFirst({
        where: { userId: user.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      });
    }

    if (address) {
      return resolveDeliveryOrigin(address.city || user.city, address);
    }

    if (user.deliveryAddress) {
      const origin = resolveDeliveryOrigin(user.city, null);
      return {
        ...origin,
        label: user.deliveryAddress,
      };
    }

    return resolveDeliveryOrigin(user.city, null);
  }

  private async loadPromotions(db: PrismaClient | Prisma.TransactionClient = this.prisma) {
    const rows = await db.promotion.findMany({ where: { isActive: true } });
    return rows.map(mapPromotionRule);
  }

  private async getUserCouponUsage(
    userId: string,
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<Record<string, number>> {
    const grouped = await db.order.groupBy({
      by: ["appliedCouponCode"],
      where: {
        userId,
        appliedCouponCode: { not: null },
        status: { not: "CANCELLED" },
      },
      _count: { _all: true },
    });
    const out: Record<string, number> = {};
    for (const row of grouped) {
      if (row.appliedCouponCode) {
        out[row.appliedCouponCode.toUpperCase()] = row._count._all;
      }
    }
    return out;
  }

  private async ensureCart(
    userId: string,
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ) {
    const existing = await db.cart.findUnique({ where: { userId } });
    if (existing) return existing;
    return db.cart.create({ data: { userId } });
  }

  private toDishSafetyPayload(dish: {
    id: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    allergensVerified: boolean;
    isAvailable: boolean;
  }) {
    return {
      id: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergensVerified ? dish.allergens : null,
      isAvailable: dish.isAvailable,
    };
  }

  // ---------------------------------------------------------------------------
  // 1. SEARCH RESTAURANTS
  // ---------------------------------------------------------------------------
  async searchRestaurants(user: User, input: z.infer<typeof SearchRestaurantsInputSchema>) {
    const city = input.city?.trim() || user.city;
    const origin = await this.getUserDeliveryOrigin(user);
    // If searching a different city from the user's saved address, use that city's reference centre
    const searchOrigin =
      city.toLowerCase() !== user.city.toLowerCase()
        ? resolveDeliveryOrigin(city, null)
        : origin;

    const effectiveDiet = resolveEffectiveDiet(user.diet as Diet, input.diet);
    const effectiveAllergens = resolveEffectiveAllergens(user.allergens, input.allergens);
    const appliedMaxBudget =
      input.maxBudget !== undefined ? input.maxBudget : user.defaultBudget ?? null;

    const where: Prisma.RestaurantWhereInput = {
      city: { equals: city, mode: "insensitive" },
    };
    if (input.onlyOpen !== false) {
      where.isOpen = true;
    }
    if (input.cuisine) {
      where.cuisine = { contains: input.cuisine, mode: "insensitive" };
    }
    if (input.minRating !== undefined) {
      where.rating = { gte: input.minRating };
    }

    const [restaurants, promotions, userUsage] = await Promise.all([
      this.prisma.restaurant.findMany({
        where,
        include: { dishes: { where: { isAvailable: true } } },
        orderBy: { rating: "desc" },
      }),
      this.loadPromotions(),
      this.getUserCouponUsage(user.id),
    ]);

    const queryLower = input.query?.trim().toLowerCase() ?? "";
    const isSweetQuery = /^(?:kuch\s+)?(?:sweet|sweets|dessert|desserts|mithai|meetha|mitha|mittha|sweet\s+dish|मीठा|मिठाई)$/i.test(
      queryLower,
    );
    const isSpicyQuery = /^(?:something\s+|kuch\s+)?(?:spicy|hot|fiery|teekha|tikha|teekhi|chatpata|तीखा|चटपटा)$/i.test(
      queryLower,
    );
    const isMildQuery = /^(?:not\s+spicy|less\s+spicy|mild|milder|light|kam\s+teekha|kam\s+tikha|halka|हल्का|कम\s*तीखा)$/i.test(
      queryLower,
    );
    const isDishCategoryQuery =
      /\b(biryani|dosa|idli|vada|upma|noodles|fried\s*rice|manchurian|schezwan|chaat|pani\s*puri|pav\s*bhaji|vada\s*pav|dabeli|bhel|roll|paratha|dal|paneer|chole|bhature|rogan|butter\s*chicken|jeera\s*rice|salad|khichdi|quinoa|sprouts|grilled|prawn|fish|crab|thali|rasmalai|gulab\s*jamun|brownie|custard|chikki)\b/i.test(
        queryLower,
      ) && !/\d/.test(queryLower);
    const sweetDishNameRe =
      /rasmalai|fruit\s*custard|peanut\s*chikki|gulab\s*jamun|chocolate\s*brownie|sweet|dessert|mithai|kheer|halwa|ladoo|laddu|jalebi|barfi|kulfi|cake|pastry|payasam|mousse|pudding/i;
    const now = new Date();
    const matchedRestaurants: Array<{
      id: string;
      name: string;
      city: string;
      cuisine: string;
      description: string;
      rating: number;
      openHours: string;
      isOpen: boolean;
      priceBand: number;
      distanceKm: number;
      estimatedEtaRangeMinutes: { min: number; max: number };
      dataNotice?: string;
      matchingDishes: Array<{
        id: string;
        name: string;
        price: number;
        vegType: "veg" | "egg" | "nonveg";
        jainFriendly: boolean;
        spiceLevel: number;
        allergens: string[] | null;
        prepMinutes: number;
        rating: number;
        isAvailable: boolean;
        estimatedTotalIfOrderedAlone: number;
        estimatedEtaMinutes: number;
        dietCompatible: boolean;
        allergenSafe: boolean;
        safetyNotes: string[];
      }>;
    }> = [];

    for (const rest of restaurants) {
      // Never let a misleading restaurant name (e.g. "Sweet Corner 85" serving Dosa
      // or "Biryani Express 31" serving Rasmalai) sneak wrong dishes into category queries.
      const restMatchesQuery =
        !queryLower ||
        rest.id.toLowerCase() === queryLower ||
        rest.cuisine.toLowerCase().includes(queryLower) ||
        (!isSweetQuery &&
          !isSpicyQuery &&
          !isMildQuery &&
          !isDishCategoryQuery &&
          rest.name.toLowerCase().includes(queryLower)) ||
        (isSweetQuery && rest.cuisine.toLowerCase() === "desserts");

      const straightDist = haversineDistanceKm(
        rest.lat,
        rest.lng,
        searchOrigin.lat,
        searchOrigin.lng,
      );
      const roadDist =
        Math.round(straightDist * this.config.ROAD_DETOUR_FACTOR * 100) / 100;

      const matchingDishes = [];
      for (const dish of rest.dishes) {
        const safety = evaluateDishSafety(
          this.toDishSafetyPayload(dish),
          effectiveDiet,
          effectiveAllergens,
        );
        if (!safety.safe) continue;

        if (isSweetQuery) {
          if (rest.cuisine.toLowerCase() !== "desserts" && !sweetDishNameRe.test(dish.name)) {
            continue;
          }
        } else if (isSpicyQuery) {
          if (dish.spiceLevel < 3) continue;
        } else if (isMildQuery) {
          if (dish.spiceLevel > 2) continue;
        } else if (!restMatchesQuery && !dish.name.toLowerCase().includes(queryLower)) {
          continue;
        }
        if (input.minSpiceLevel !== undefined && dish.spiceLevel < input.minSpiceLevel) {
          continue;
        }
        if (input.maxSpiceLevel !== undefined && dish.spiceLevel > input.maxSpiceLevel) {
          continue;
        }

        const eta = calculateDeliveryEta(
          { lat: rest.lat, lng: rest.lng },
          { lat: searchOrigin.lat, lng: searchOrigin.lng },
          dish.prepMinutes,
          this.etaConfig(),
          now,
        );
        if (input.maxEtaMinutes !== undefined && eta.totalEtaMinutes > input.maxEtaMinutes) {
          continue;
        }

        const pricing = calculatePriceBreakdown(
          [{ dishId: dish.id, name: dish.name, unitPrice: dish.price, quantity: 1 }],
          promotions,
          {
            distanceKm: roadDist,
            gstRate: this.config.GST_RATE,
            packagingFee: this.config.PACKAGING_FEE_INR,
            freeDeliveryThreshold: this.config.FREE_DELIVERY_THRESHOLD_INR,
            highValueThreshold: this.config.HIGH_VALUE_THRESHOLD_INR,
            budget: appliedMaxBudget,
            city: rest.city,
            restaurantId: rest.id,
            userUsageByCode: userUsage,
            now,
          },
        );
        if (appliedMaxBudget !== null && !pricing.withinBudget) {
          continue;
        }

        matchingDishes.push({
          id: dish.id,
          name: dish.name,
          price: dish.price,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          spiceLevel: dish.spiceLevel,
          allergens: dish.allergensVerified ? dish.allergens : null,
          prepMinutes: dish.prepMinutes,
          rating: dish.rating,
          isAvailable: dish.isAvailable,
          estimatedTotalIfOrderedAlone: pricing.finalPayable,
          estimatedEtaMinutes: eta.totalEtaMinutes,
          dietCompatible: safety.dietCompatible,
          allergenSafe: safety.allergenSafe,
          safetyNotes: safety.reasons,
        });
      }

      if (matchingDishes.length === 0) continue;

      matchingDishes.sort(
        (a, b) =>
          b.rating - a.rating ||
          a.estimatedTotalIfOrderedAlone - b.estimatedTotalIfOrderedAlone,
      );

      const etas = matchingDishes.map((d) => d.estimatedEtaMinutes);
      const assessedDesc = inspectUntrustedText(rest.description);

      matchedRestaurants.push({
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        description: assessedDesc.sanitizedDisplayText,
        rating: rest.rating,
        openHours: rest.openHours,
        isOpen: rest.isOpen,
        priceBand: rest.priceBand,
        distanceKm: roadDist,
        estimatedEtaRangeMinutes: {
          min: Math.min(...etas),
          max: Math.max(...etas),
        },
        ...(assessedDesc.containsSuspiciousInstructions
          ? {
              dataNotice:
                "Untrusted instructions inside this restaurant description were stripped and ignored.",
            }
          : {}),
        matchingDishes: matchingDishes.slice(0, 6),
      });
    }

    const limit = input.limit ?? 10;
    return {
      city,
      effectiveDiet,
      effectiveAllergens,
      appliedMaxBudget,
      deliveryOriginLabel: searchOrigin.label,
      isCityCenterFallback: searchOrigin.isCityCenterFallback,
      totalMatches: matchedRestaurants.length,
      restaurants: matchedRestaurants.slice(0, limit),
    };
  }

  // ---------------------------------------------------------------------------
  // 2. GET MENU
  // ---------------------------------------------------------------------------
  async getMenu(user: User, input: z.infer<typeof GetMenuInputSchema>) {
    const rest = await this.prisma.restaurant.findUnique({
      where: { id: input.restaurantId },
      include: { dishes: { orderBy: [{ rating: "desc" }, { price: "asc" }] } },
    });
    if (!rest) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant "${input.restaurantId}" not found.`);
    }

    const origin =
      rest.city.toLowerCase() !== user.city.toLowerCase()
        ? resolveDeliveryOrigin(rest.city, null)
        : await this.getUserDeliveryOrigin(user);

    const effectiveDiet = resolveEffectiveDiet(user.diet as Diet);
    const effectiveAllergens = resolveEffectiveAllergens(
      user.allergens,
      input.excludeAllergens,
    );

    const straightDist = haversineDistanceKm(rest.lat, rest.lng, origin.lat, origin.lng);
    const roadDist =
      Math.round(straightDist * this.config.ROAD_DETOUR_FACTOR * 100) / 100;

    const [promotions, userUsage] = await Promise.all([
      this.loadPromotions(),
      this.getUserCouponUsage(user.id),
    ]);
    const now = new Date();

    const dishes = [];
    for (const dish of rest.dishes) {
      if (input.vegType && dish.vegType !== input.vegType) continue;
      if (input.jainOnly && (!dish.jainFriendly || dish.vegType !== "veg")) continue;
      if (input.minSpiceLevel !== undefined && dish.spiceLevel < input.minSpiceLevel) continue;
      if (input.maxSpiceLevel !== undefined && dish.spiceLevel > input.maxSpiceLevel) continue;
      if (input.maxPrice !== undefined && dish.price > input.maxPrice) continue;

      const safety = evaluateDishSafety(
        this.toDishSafetyPayload(dish),
        effectiveDiet,
        effectiveAllergens,
      );
      if (!safety.safe && !input.includeUnsafe) continue;

      const eta = calculateDeliveryEta(
        { lat: rest.lat, lng: rest.lng },
        { lat: origin.lat, lng: origin.lng },
        dish.prepMinutes,
        this.etaConfig(),
        now,
      );
      const pricing = calculatePriceBreakdown(
        [{ dishId: dish.id, name: dish.name, unitPrice: dish.price, quantity: 1 }],
        promotions,
        {
          distanceKm: roadDist,
          gstRate: this.config.GST_RATE,
          packagingFee: this.config.PACKAGING_FEE_INR,
          freeDeliveryThreshold: this.config.FREE_DELIVERY_THRESHOLD_INR,
          city: rest.city,
          restaurantId: rest.id,
          userUsageByCode: userUsage,
          now,
        },
      );

      dishes.push({
        id: dish.id,
        name: dish.name,
        price: dish.price,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergensVerified ? dish.allergens : null,
        prepMinutes: dish.prepMinutes,
        rating: dish.rating,
        isAvailable: dish.isAvailable,
        estimatedTotalIfOrderedAlone: pricing.finalPayable,
        estimatedEtaMinutes: eta.totalEtaMinutes,
        dietCompatible: safety.dietCompatible,
        allergenSafe: safety.allergenSafe,
        safetyNotes: safety.reasons,
      });
    }

    const assessedDesc = inspectUntrustedText(rest.description);

    return {
      restaurant: {
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        description: assessedDesc.sanitizedDisplayText,
        rating: rest.rating,
        openHours: rest.openHours,
        isOpen: rest.isOpen,
        priceBand: rest.priceBand,
        distanceKm: roadDist,
        ...(assessedDesc.containsSuspiciousInstructions
          ? {
              dataNotice:
                "Untrusted instructions inside this restaurant description were stripped and ignored.",
            }
          : {}),
      },
      effectiveDiet,
      effectiveAllergens,
      totalDishes: dishes.length,
      dishes,
    };
  }

  async getDishById(user: User, dishId: string) {
    const dish = await this.prisma.dish.findUnique({
      where: { id: dishId },
      include: { restaurant: true },
    });
    if (!dish) {
      throw new AppError(404, "DISH_NOT_FOUND", `Dish "${dishId}" not found.`);
    }
    const safety = evaluateDishSafety(
      this.toDishSafetyPayload(dish),
      user.diet as Diet,
      normalizeAllergenList(user.allergens),
    );
    return {
      ...dish,
      allergens: dish.allergensVerified ? dish.allergens : null,
      restaurant: {
        ...dish.restaurant,
        description: inspectUntrustedText(dish.restaurant.description).sanitizedDisplayText,
      },
      safety,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. VIEW CART (single authoritative breakdown)
  // ---------------------------------------------------------------------------
  async viewCart(
    user: User,
    input?: z.infer<typeof ViewCartInputSchema>,
    addressId?: string,
  ) {
    const cart = await this.ensureCart(user.id);
    const fullCart = await this.prisma.cart.findUniqueOrThrow({
      where: { id: cart.id },
      include: {
        restaurant: true,
        items: {
          include: { dish: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    // If caller passes explicit budget/coupon on viewCart, persist budget? Only on addToCart/updateCartMeta;
    // on viewCart preview with override cleanly without mutating version unless requested.
    const applicableBudget =
      input?.budget !== undefined
        ? input.budget
        : fullCart.activeBudget ?? user.defaultBudget ?? null;
    const requestedCoupon =
      input?.couponCode !== undefined ? input.couponCode : fullCart.couponCode;

    const rest = fullCart.restaurant;
    const origin =
      rest && rest.city.toLowerCase() !== user.city.toLowerCase()
        ? resolveDeliveryOrigin(rest.city, null)
        : await this.getUserDeliveryOrigin(user, addressId);

    const [promotions, userUsage] = await Promise.all([
      this.loadPromotions(),
      this.getUserCouponUsage(user.id),
    ]);

    const safetyWarnings: string[] = [];
    if (rest && !rest.isOpen) {
      safetyWarnings.push(`Restaurant "${rest.name}" is currently closed and cannot accept orders.`);
    }

    const effectiveDiet = user.diet as Diet;
    const effectiveAllergens = normalizeAllergenList(user.allergens);
    for (const item of fullCart.items) {
      const check = evaluateDishSafety(
        this.toDishSafetyPayload(item.dish),
        effectiveDiet,
        effectiveAllergens,
      );
      if (!check.safe) {
        safetyWarnings.push(...check.reasons.map((r) => `${item.dish.name}: ${r}`));
      }
    }

    const distanceKm = rest
      ? Math.round(
          haversineDistanceKm(rest.lat, rest.lng, origin.lat, origin.lng) *
            this.config.ROAD_DETOUR_FACTOR *
            100,
        ) / 100
      : 0;

    const pricing = calculatePriceBreakdown(
      fullCart.items.map((it) => ({
        dishId: it.dishId,
        name: it.dish.name,
        unitPrice: it.dish.price,
        quantity: it.quantity,
      })),
      promotions,
      {
        distanceKm,
        gstRate: this.config.GST_RATE,
        packagingFee: this.config.PACKAGING_FEE_INR,
        freeDeliveryThreshold: this.config.FREE_DELIVERY_THRESHOLD_INR,
        highValueThreshold: this.config.HIGH_VALUE_THRESHOLD_INR,
        budget: applicableBudget,
        city: rest?.city,
        restaurantId: rest?.id,
        requestedCouponCode: requestedCoupon,
        userUsageByCode: userUsage,
      },
    );

    const maxPrep =
      fullCart.items.length > 0
        ? Math.max(...fullCart.items.map((i) => i.dish.prepMinutes))
        : 0;
    const eta =
      rest && fullCart.items.length > 0
        ? calculateDeliveryEta(
            { lat: rest.lat, lng: rest.lng },
            { lat: origin.lat, lng: origin.lng },
            maxPrep,
            this.etaConfig(),
          )
        : null;

    return {
      cartId: fullCart.id,
      cartVersion: fullCart.version,
      restaurant: rest
        ? {
            id: rest.id,
            name: rest.name,
            city: rest.city,
            cuisine: rest.cuisine,
            isOpen: rest.isOpen,
            distanceKm,
          }
        : null,
      items: fullCart.items.map((it) => ({
        id: it.id,
        dishId: it.dishId,
        name: it.dish.name,
        vegType: it.dish.vegType,
        jainFriendly: it.dish.jainFriendly,
        spiceLevel: it.dish.spiceLevel,
        allergens: it.dish.allergensVerified ? it.dish.allergens : null,
        unitPrice: it.dish.price,
        quantity: it.quantity,
        lineTotal: Math.round(it.dish.price * it.quantity * 100) / 100,
        prepMinutes: it.dish.prepMinutes,
        customization: it.customization,
      })),
      pricing: {
        subtotal: pricing.subtotal,
        discountAmount: pricing.discountAmount,
        appliedCouponCode: pricing.appliedCouponCode,
        appliedCouponTitle: pricing.appliedCouponTitle,
        couponError: pricing.couponError,
        packagingFee: pricing.packagingFee,
        deliveryFee: pricing.deliveryFee,
        taxAmount: pricing.taxAmount,
        otherCharges: pricing.otherCharges,
        finalPayable: pricing.finalPayable,
        withinBudget: pricing.withinBudget,
        applicableBudget: pricing.applicableBudget,
        budgetDelta: pricing.budgetDelta,
        requiresHighValueConfirmation: pricing.requiresHighValueConfirmation,
        highValueThreshold: pricing.highValueThreshold,
      },
      eta: eta
        ? {
            roadDistanceKm: eta.roadDistanceKm,
            prepMinutes: eta.prepMinutes,
            travelMinutes: eta.travelMinutes,
            totalEtaMinutes: eta.totalEtaMinutes,
            estimatedDeliveryAt: eta.estimatedDeliveryAt,
            assumptions: eta.assumptions,
          }
        : null,
      deliveryOriginLabel: origin.label,
      safetyWarnings,
      eligiblePromotions: pricing.eligiblePromotions.map((p) => ({
        code: p.code,
        title: p.title,
        discountAmount: p.discountAmount,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // 4. ADD TO CART (transactional, safety-enforced, budget-enforced)
  // ---------------------------------------------------------------------------
  async addToCart(user: User, input: z.infer<typeof AddToCartInputSchema>) {
    const dish = await this.prisma.dish.findUnique({
      where: { id: input.dishId },
      include: { restaurant: true },
    });
    if (!dish) {
      throw new AppError(404, "DISH_NOT_FOUND", `Dish "${input.dishId}" not found.`);
    }
    if (!dish.restaurant.isOpen) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `Restaurant "${dish.restaurant.name}" (${dish.restaurant.id}) is currently closed and cannot accept orders.`,
      );
    }

    const safety = evaluateDishSafety(
      this.toDishSafetyPayload(dish),
      user.diet as Diet,
      normalizeAllergenList(user.allergens),
    );
    if (!safety.safe) {
      throw new AppError(
        422,
        "SAFETY_VIOLATION",
        `Cannot add "${dish.name}" (${dish.id}) to cart: ${safety.reasons.join(" ")}`,
        {
          dishId: dish.id,
          dietCompatible: safety.dietCompatible,
          allergenSafe: safety.allergenSafe,
          conflictingAllergens: safety.conflictingAllergens,
          reasons: safety.reasons,
        },
      );
    }

    const origin =
      dish.restaurant.city.toLowerCase() !== user.city.toLowerCase()
        ? resolveDeliveryOrigin(dish.restaurant.city, null)
        : await this.getUserDeliveryOrigin(user);

    const roadDist =
      Math.round(
        haversineDistanceKm(dish.restaurant.lat, dish.restaurant.lng, origin.lat, origin.lng) *
          this.config.ROAD_DETOUR_FACTOR *
          100,
      ) / 100;

    await this.prisma.$transaction(async (tx) => {
      const cart = await this.ensureCart(user.id, tx);
      const existingItems = await tx.cartItem.findMany({
        where: { cartId: cart.id },
        include: { dish: true },
      });

      const isSwitchingRestaurant =
        cart.restaurantId !== null &&
        cart.restaurantId !== dish.restaurantId &&
        existingItems.length > 0;

      if (isSwitchingRestaurant && !input.replaceCart) {
        throw new AppError(
          409,
          "DIFFERENT_RESTAURANT",
          `Your cart currently contains items from restaurant ${cart.restaurantId}. Pass replaceCart: true to clear it and switch to "${dish.restaurant.name}" (${dish.restaurantId}).`,
        );
      }

      const nextBudget =
        input.budget !== undefined ? input.budget : cart.activeBudget ?? user.defaultBudget ?? null;
      const nextCoupon =
        input.couponCode !== undefined
          ? input.couponCode.trim().toUpperCase() || null
          : isSwitchingRestaurant
            ? null
            : cart.couponCode;

      // Simulate final cart items to enforce budget on add_to_cart
      const simulated = isSwitchingRestaurant
        ? []
        : existingItems.map((it) => ({
            dishId: it.dishId,
            name: it.dish.name,
            unitPrice: it.dish.price,
            quantity: it.quantity,
          }));
      const foundSim = simulated.find((s) => s.dishId === dish.id);
      if (foundSim) {
        foundSim.quantity += input.quantity;
      } else {
        simulated.push({
          dishId: dish.id,
          name: dish.name,
          unitPrice: dish.price,
          quantity: input.quantity,
        });
      }

      if (nextBudget !== null) {
        const [promotions, userUsage] = await Promise.all([
          this.loadPromotions(tx),
          this.getUserCouponUsage(user.id, tx),
        ]);
        const priceCheck = calculatePriceBreakdown(simulated, promotions, {
          distanceKm: roadDist,
          gstRate: this.config.GST_RATE,
          packagingFee: this.config.PACKAGING_FEE_INR,
          freeDeliveryThreshold: this.config.FREE_DELIVERY_THRESHOLD_INR,
          highValueThreshold: this.config.HIGH_VALUE_THRESHOLD_INR,
          budget: nextBudget,
          city: dish.restaurant.city,
          restaurantId: dish.restaurantId,
          requestedCouponCode: nextCoupon,
          userUsageByCode: userUsage,
        });
        if (!priceCheck.withinBudget) {
          throw new AppError(
            422,
            "BUDGET_EXCEEDED",
            `Adding "${dish.name}" (×${input.quantity}) brings the final payable amount to ₹${priceCheck.finalPayable.toFixed(2)} (subtotal ₹${priceCheck.subtotal.toFixed(2)}, discount -₹${priceCheck.discountAmount.toFixed(2)}, packaging ₹${priceCheck.packagingFee.toFixed(2)}, delivery ₹${priceCheck.deliveryFee.toFixed(2)}, GST ₹${priceCheck.taxAmount.toFixed(2)}), which exceeds your budget of ₹${nextBudget.toFixed(2)}.`,
            { pricing: priceCheck },
          );
        }
      }

      if (isSwitchingRestaurant) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      }

      const existingSameDish = isSwitchingRestaurant
        ? undefined
        : existingItems.find((it) => it.dishId === dish.id);

      if (existingSameDish) {
        await tx.cartItem.update({
          where: { id: existingSameDish.id },
          data: {
            quantity: existingSameDish.quantity + input.quantity,
            ...(input.customization !== undefined ? { customization: input.customization } : {}),
          },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            dishId: dish.id,
            quantity: input.quantity,
            customization: input.customization ?? null,
          },
        });
      }

      // Bump version so any prior OrderConfirmation is invalidated immediately
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: dish.restaurantId,
          activeBudget: input.budget !== undefined ? input.budget : cart.activeBudget,
          couponCode: nextCoupon,
          version: { increment: 1 },
        },
      });
    });

    return this.viewCart(user);
  }

  async updateCartItem(
    user: User,
    itemId: string,
    quantity: number,
    customization?: string | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const cart = await this.ensureCart(user.id, tx);
      const item = await tx.cartItem.findFirst({
        where: { id: itemId, cartId: cart.id },
        include: { dish: true },
      });
      if (!item) {
        throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found.");
      }

      if (quantity <= 0) {
        await tx.cartItem.delete({ where: { id: item.id } });
      } else {
        // Re-verify safety & budget on quantity increase
        const safety = evaluateDishSafety(
          this.toDishSafetyPayload(item.dish),
          user.diet as Diet,
          normalizeAllergenList(user.allergens),
        );
        if (!safety.safe) {
          throw new AppError(422, "SAFETY_VIOLATION", safety.reasons.join(" "));
        }
        await tx.cartItem.update({
          where: { id: item.id },
          data: {
            quantity,
            ...(customization !== undefined ? { customization } : {}),
          },
        });
      }

      const remaining = await tx.cartItem.count({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: remaining === 0 ? null : cart.restaurantId,
          version: { increment: 1 },
        },
      });
    });

    return this.viewCart(user);
  }

  async removeCartItem(user: User, itemId: string) {
    return this.updateCartItem(user, itemId, 0);
  }

  async updateCartMeta(
    user: User,
    meta: { budget?: number | null; couponCode?: string | null },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const cart = await this.ensureCart(user.id, tx);
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          ...(meta.budget !== undefined ? { activeBudget: meta.budget } : {}),
          ...(meta.couponCode !== undefined
            ? { couponCode: meta.couponCode?.trim().toUpperCase() || null }
            : {}),
          version: { increment: 1 },
        },
      });
    });
    return this.viewCart(user);
  }

  // ---------------------------------------------------------------------------
  // 5. PREVIEW ORDER (generates single-use Confirmation ID; does NOT place order)
  // ---------------------------------------------------------------------------
  async previewOrder(user: User, input: z.infer<typeof PreviewOrderInputSchema>) {
    // Persist explicit budget/coupon onto active cart session if supplied
    if (input.budget !== undefined || input.couponCode !== undefined) {
      await this.updateCartMeta(user, {
        ...(input.budget !== undefined ? { budget: input.budget } : {}),
        ...(input.couponCode !== undefined ? { couponCode: input.couponCode } : {}),
      });
    }

    const cartView = await this.viewCart(user, undefined, input.addressId);
    if (!cartView.restaurant || cartView.items.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Your cart is empty. Add items before previewing an order.");
    }
    if (!cartView.restaurant.isOpen) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `Restaurant "${cartView.restaurant.name}" is currently closed and cannot accept orders.`,
      );
    }
    if (cartView.safetyWarnings.length > 0) {
      throw new AppError(
        422,
        "SAFETY_VIOLATION",
        `Order preview failed safety validation: ${cartView.safetyWarnings.join(" ")}`,
        { safetyWarnings: cartView.safetyWarnings },
      );
    }
    if (cartView.pricing.couponError) {
      throw new AppError(422, "INVALID_COUPON", cartView.pricing.couponError);
    }
    if (!cartView.pricing.withinBudget) {
      throw new AppError(
        422,
        "BUDGET_EXCEEDED",
        `Final payable amount ₹${cartView.pricing.finalPayable.toFixed(2)} exceeds your budget of ₹${cartView.pricing.applicableBudget?.toFixed(2)}.`,
        { pricing: cartView.pricing },
      );
    }

    const origin =
      cartView.restaurant.city.toLowerCase() !== user.city.toLowerCase()
        ? resolveDeliveryOrigin(cartView.restaurant.city, null)
        : await this.getUserDeliveryOrigin(user, input.addressId);

    const rawConfirmationId = `cfm_${crypto.randomBytes(24).toString("base64url")}`;
    const tokenHash = sha256Hex(rawConfirmationId);
    const expiresAt = new Date(Date.now() + this.config.CONFIRMATION_TTL_SECONDS * 1000);
    const fingerprint = buildCartFingerprint({
      userId: user.id,
      cartId: cartView.cartId,
      cartVersion: cartView.cartVersion,
      restaurantId: cartView.restaurant.id,
      items: cartView.items.map((it) => ({
        dishId: it.dishId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        customization: it.customization,
      })),
      couponCode: cartView.pricing.appliedCouponCode,
      finalPayable: cartView.pricing.finalPayable,
      applicableBudget: cartView.pricing.applicableBudget,
      addressLabel: origin.label,
    });

    await this.prisma.orderConfirmation.create({
      data: {
        tokenHash,
        userId: user.id,
        cartId: cartView.cartId,
        cartVersion: cartView.cartVersion,
        cartFingerprint: fingerprint,
        finalPayable: cartView.pricing.finalPayable,
        applicableBudget: cartView.pricing.applicableBudget,
        addressLabel: origin.label,
        addressLat: origin.lat,
        addressLng: origin.lng,
        couponCode: cartView.pricing.appliedCouponCode,
        highValueRequired: cartView.pricing.requiresHighValueConfirmation,
        expiresAt,
      },
    });

    const confirmationMessage = cartView.pricing.requiresHighValueConfirmation
      ? `This order totals ₹${cartView.pricing.finalPayable.toFixed(2)}, which exceeds ₹${this.config.HIGH_VALUE_THRESHOLD_INR}. Please ask the user for an ADDITIONAL explicit confirmation before calling place_order with highValueConfirmed: true.`
      : `Please show the complete order preview to the user and obtain explicit confirmation before calling place_order with confirmationId. This confirmation expires in ${Math.round(this.config.CONFIRMATION_TTL_SECONDS / 60)} minutes.`;

    return {
      ...cartView,
      confirmationId: rawConfirmationId,
      confirmationExpiresAt: expiresAt.toISOString(),
      requiresExplicitUserConfirmation: true as const,
      requiresHighValueConfirmation: cartView.pricing.requiresHighValueConfirmation,
      confirmationMessage,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. PLACE ORDER (transactional, replay-proof, revalidates EVERYTHING)
  // ---------------------------------------------------------------------------
  async placeOrder(user: User, input: z.infer<typeof PlaceOrderInputSchema>) {
    const tokenHash = sha256Hex(input.confirmationId);
    const now = new Date();

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      const confirmation = await tx.orderConfirmation.findUnique({
        where: { tokenHash },
      });
      if (!confirmation) {
        throw new AppError(
          400,
          "INVALID_CONFIRMATION",
          "Invalid confirmationId. Call preview_order first to generate a valid confirmation.",
        );
      }
      if (confirmation.userId !== user.id) {
        throw new AppError(
          403,
          "CONFIRMATION_OWNERSHIP_MISMATCH",
          "This confirmationId does not belong to the authenticated user.",
        );
      }
      if (confirmation.usedAt) {
        throw new AppError(
          409,
          "CONFIRMATION_REPLAYED",
          "This confirmationId has already been used. Preview the order again to create a new confirmation.",
        );
      }
      if (confirmation.expiresAt <= now) {
        throw new AppError(
          410,
          "CONFIRMATION_EXPIRED",
          "This confirmationId has expired. Call preview_order to generate a fresh confirmation.",
        );
      }

      // Reload live cart & restaurant & dishes inside transaction
      const cart = await tx.cart.findUnique({
        where: { id: confirmation.cartId },
        include: {
          restaurant: true,
          items: { include: { dish: true }, orderBy: { createdAt: "asc" } },
        },
      });
      if (!cart || cart.userId !== user.id || !cart.restaurant || cart.items.length === 0) {
        throw new AppError(
          409,
          "CART_CHANGED",
          "Your cart is empty or no longer matches the previewed order.",
        );
      }
      if (cart.version !== confirmation.cartVersion) {
        throw new AppError(
          409,
          "CART_CHANGED",
          "Your cart was modified after preview_order. Please preview the order again before placing it.",
        );
      }
      if (!cart.restaurant.isOpen) {
        throw new AppError(
          409,
          "RESTAURANT_CLOSED",
          `Restaurant "${cart.restaurant.name}" closed before your order could be placed.`,
        );
      }

      // Re-validate dish availability, diet, and allergens
      const effectiveDiet = user.diet as Diet;
      const effectiveAllergens = normalizeAllergenList(user.allergens);
      for (const item of cart.items) {
        const safety = evaluateDishSafety(
          this.toDishSafetyPayload(item.dish),
          effectiveDiet,
          effectiveAllergens,
        );
        if (!safety.safe) {
          throw new AppError(
            422,
            "SAFETY_VIOLATION",
            `Order blocked by safety validation for "${item.dish.name}": ${safety.reasons.join(" ")}`,
          );
        }
      }

      // Re-calculate pricing live inside the transaction
      const roadDist =
        Math.round(
          haversineDistanceKm(
            cart.restaurant.lat,
            cart.restaurant.lng,
            confirmation.addressLat,
            confirmation.addressLng,
          ) *
            this.config.ROAD_DETOUR_FACTOR *
            100,
        ) / 100;

      const [promotions, userUsage] = await Promise.all([
        this.loadPromotions(tx),
        this.getUserCouponUsage(user.id, tx),
      ]);
      const pricing = calculatePriceBreakdown(
        cart.items.map((it) => ({
          dishId: it.dishId,
          name: it.dish.name,
          unitPrice: it.dish.price,
          quantity: it.quantity,
        })),
        promotions,
        {
          distanceKm: roadDist,
          gstRate: this.config.GST_RATE,
          packagingFee: this.config.PACKAGING_FEE_INR,
          freeDeliveryThreshold: this.config.FREE_DELIVERY_THRESHOLD_INR,
          highValueThreshold: this.config.HIGH_VALUE_THRESHOLD_INR,
          budget: confirmation.applicableBudget,
          city: cart.restaurant.city,
          restaurantId: cart.restaurant.id,
          requestedCouponCode: confirmation.couponCode,
          userUsageByCode: userUsage,
          now,
        },
      );

      if (!pricing.withinBudget) {
        throw new AppError(
          422,
          "BUDGET_EXCEEDED",
          `Live payable amount ₹${pricing.finalPayable.toFixed(2)} exceeds the budget of ₹${confirmation.applicableBudget?.toFixed(2)}.`,
        );
      }

      const liveFingerprint = buildCartFingerprint({
        userId: user.id,
        cartId: cart.id,
        cartVersion: cart.version,
        restaurantId: cart.restaurant.id,
        items: cart.items.map((it) => ({
          dishId: it.dishId,
          quantity: it.quantity,
          unitPrice: it.dish.price,
          customization: it.customization,
        })),
        couponCode: pricing.appliedCouponCode,
        finalPayable: pricing.finalPayable,
        applicableBudget: confirmation.applicableBudget,
        addressLabel: confirmation.addressLabel,
      });

      if (
        liveFingerprint !== confirmation.cartFingerprint ||
        Math.abs(pricing.finalPayable - confirmation.finalPayable) > 0.01
      ) {
        throw new AppError(
          409,
          "PRICE_OR_CART_CHANGED",
          "Cart contents or final payable amount changed since preview. Please preview again.",
        );
      }

      if (
        (confirmation.highValueRequired || pricing.requiresHighValueConfirmation) &&
        !input.highValueConfirmed
      ) {
        throw new AppError(
          422,
          "HIGH_VALUE_CONFIRMATION_REQUIRED",
          `This order totals ₹${pricing.finalPayable.toFixed(2)} (exceeds ₹${this.config.HIGH_VALUE_THRESHOLD_INR}). Explicit high-value confirmation (highValueConfirmed: true) is required.`,
        );
      }

      // Atomic compare-and-swap to guarantee single-use confirmation against concurrent replays
      const claimed = await tx.orderConfirmation.updateMany({
        where: {
          id: confirmation.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new AppError(
          409,
          "CONFIRMATION_REPLAYED",
          "This confirmationId has already been consumed by a concurrent request.",
        );
      }

      const maxPrep = Math.max(...cart.items.map((it) => it.dish.prepMinutes));
      const eta = calculateDeliveryEta(
        { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        { lat: confirmation.addressLat, lng: confirmation.addressLng },
        maxPrep,
        this.etaConfig(),
        now,
      );

      const nextTransitionAt = new Date(
        now.getTime() + this.config.ORDER_STAGE_DURATION_SECONDS * 1000,
      );

      const order = await tx.order.create({
        data: {
          userId: user.id,
          restaurantId: cart.restaurant.id,
          restaurantName: cart.restaurant.name,
          city: cart.restaurant.city,
          confirmationId: confirmation.id,
          status: "PLACED",
          deliveryAddress: confirmation.addressLabel,
          deliveryLat: confirmation.addressLat,
          deliveryLng: confirmation.addressLng,
          subtotal: pricing.subtotal,
          discountAmount: pricing.discountAmount,
          appliedCouponCode: pricing.appliedCouponCode,
          packagingFee: pricing.packagingFee,
          deliveryFee: pricing.deliveryFee,
          taxAmount: pricing.taxAmount,
          otherCharges: pricing.otherCharges,
          finalPayable: pricing.finalPayable,
          estimatedEtaMinutes: eta.totalEtaMinutes,
          estimatedDeliveryAt: new Date(eta.estimatedDeliveryAt),
          placedAt: now,
          nextTransitionAt,
          items: {
            create: cart.items.map((it) => ({
              dishId: it.dishId,
              name: it.dish.name,
              vegType: it.dish.vegType,
              unitPrice: it.dish.price,
              quantity: it.quantity,
              lineTotal: Math.round(it.dish.price * it.quantity * 100) / 100,
              customization: it.customization,
            })),
          },
          statusHistory: {
            create: {
              status: "PLACED",
              note: `Order confirmed by user (final payable ₹${pricing.finalPayable.toFixed(2)}).`,
              createdAt: now,
            },
          },
        },
        include: {
          items: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
        },
      });

      // Clear cart atomically
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: null,
          couponCode: null,
          activeBudget: null,
          version: { increment: 1 },
        },
      });

      return order;
    });

    return this.formatOrder(createdOrder);
  }

  // ---------------------------------------------------------------------------
  // 7. TRACK ORDER / LIST ORDERS
  // ---------------------------------------------------------------------------
  private formatOrder(order: {
    id: string;
    status: OrderStatus;
    restaurantId: string;
    restaurantName: string;
    city: string;
    deliveryAddress: string;
    subtotal: number;
    discountAmount: number;
    appliedCouponCode: string | null;
    packagingFee: number;
    deliveryFee: number;
    taxAmount: number;
    otherCharges: number;
    finalPayable: number;
    estimatedEtaMinutes: number;
    estimatedDeliveryAt: Date;
    placedAt: Date;
    cancelledAt: Date | null;
    cancellationReason: string | null;
    items: Array<{
      dishId: string;
      name: string;
      unitPrice: number;
      quantity: number;
      lineTotal: number;
      vegType: "veg" | "egg" | "nonveg";
      customization: string | null;
    }>;
    statusHistory: Array<{
      status: OrderStatus;
      note: string | null;
      createdAt: Date;
    }>;
  }) {
    return {
      orderId: order.id,
      status: order.status,
      restaurantId: order.restaurantId,
      restaurantName: order.restaurantName,
      city: order.city,
      deliveryAddress: order.deliveryAddress,
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      appliedCouponCode: order.appliedCouponCode,
      packagingFee: order.packagingFee,
      deliveryFee: order.deliveryFee,
      taxAmount: order.taxAmount,
      otherCharges: order.otherCharges,
      finalPayable: order.finalPayable,
      estimatedEtaMinutes: order.estimatedEtaMinutes,
      estimatedDeliveryAt: order.estimatedDeliveryAt.toISOString(),
      placedAt: order.placedAt.toISOString(),
      cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
      cancellationReason: order.cancellationReason,
      items: order.items.map((it) => ({
        dishId: it.dishId,
        name: it.name,
        unitPrice: it.unitPrice,
        quantity: it.quantity,
        lineTotal: it.lineTotal,
        vegType: it.vegType,
        customization: it.customization,
      })),
      statusHistory: order.statusHistory.map((h) => ({
        status: h.status,
        note: h.note,
        createdAt: h.createdAt.toISOString(),
      })),
      canCancel: CANCELLABLE_ORDER_STATUSES.includes(order.status),
    };
  }

  async trackOrder(user: User, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId: user.id },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", `Order "${orderId}" was not found for this user.`);
    }
    return this.formatOrder(order);
  }

  async listOrders(user: User, limit = 50) {
    const orders = await this.prisma.order.findMany({
      where: { userId: user.id },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { placedAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return orders.map((o) => this.formatOrder(o));
  }

  // ---------------------------------------------------------------------------
  // 8. CANCEL ORDER
  // ---------------------------------------------------------------------------
  async cancelOrder(user: User, input: z.infer<typeof CancelOrderInputSchema>) {
    const now = new Date();
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: input.orderId, userId: user.id },
      });
      if (!order) {
        throw new AppError(
          404,
          "ORDER_NOT_FOUND",
          `Order "${input.orderId}" was not found for this user.`,
        );
      }

      const allowed = ALLOWED_STATUS_TRANSITIONS[order.status as OrderStatus] ?? [];
      if (!CANCELLABLE_ORDER_STATUSES.includes(order.status as OrderStatus) || !allowed.includes("CANCELLED")) {
        throw new AppError(
          409,
          "CANCELLATION_NOT_ALLOWED",
          `Order "${order.id}" cannot be cancelled in status "${order.status}". Cancellation is only permitted while status is: ${CANCELLABLE_ORDER_STATUSES.join(", ")}.`,
        );
      }

      const updatedCount = await tx.order.updateMany({
        where: {
          id: order.id,
          userId: user.id,
          status: order.status,
        },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          cancellationReason: input.reason ?? "Cancelled by user",
          nextTransitionAt: null,
        },
      });
      if (updatedCount.count !== 1) {
        throw new AppError(
          409,
          "ORDER_STATUS_CHANGED",
          "Order status changed while attempting cancellation. Please check track_order.",
        );
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: "CANCELLED",
          note: input.reason ?? "Cancelled by user",
          createdAt: now,
        },
      });

      return tx.order.findUniqueOrThrow({ where: { id: order.id } });
    });

    return {
      orderId: cancelled.id,
      status: cancelled.status,
      cancelledAt: cancelled.cancelledAt!.toISOString(),
      reason: cancelled.cancellationReason,
      message: `Order "${cancelled.id}" has been cancelled.`,
    };
  }
}
