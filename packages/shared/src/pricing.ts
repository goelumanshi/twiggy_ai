import {
  DEFAULT_FREE_DELIVERY_THRESHOLD_INR,
  DEFAULT_GST_RATE,
  DEFAULT_PACKAGING_FEE_INR,
  HIGH_VALUE_THRESHOLD_INR,
} from "./constants.js";

export interface PricableCartItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export interface PromotionRule {
  code: string;
  title: string;
  description: string;
  discountType: "FLAT" | "PERCENT";
  discountValue: number; // ₹ for FLAT, 0-100 for PERCENT
  maxDiscount: number | null;
  minOrderAmount: number;
  city: string | null; // null = all cities
  restaurantId: string | null; // null = all restaurants
  isAutoApply: boolean;
  isActive: boolean;
  startsAt: Date;
  expiresAt: Date;
  usageLimitPerUser: number | null;
}

export interface PricingOptions {
  distanceKm: number;
  gstRate?: number;
  packagingFee?: number;
  freeDeliveryThreshold?: number;
  highValueThreshold?: number;
  budget?: number | null;
  now?: Date;
  city?: string;
  restaurantId?: string;
  requestedCouponCode?: string | null;
  userUsageByCode?: Record<string, number>;
}

export interface DiscountEvaluation {
  eligible: boolean;
  code: string;
  title: string;
  discountAmount: number;
  reason?: string;
}

export interface PriceBreakdown {
  subtotal: number;
  discountAmount: number;
  appliedCouponCode: string | null;
  appliedCouponTitle: string | null;
  couponError: string | null;
  packagingFee: number;
  deliveryFee: number;
  taxableAmount: number;
  taxAmount: number;
  otherCharges: number;
  finalPayable: number;
  withinBudget: boolean;
  applicableBudget: number | null;
  budgetDelta: number | null; // negative means under budget, positive means over budget
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  eligiblePromotions: DiscountEvaluation[];
}

export function roundRupees(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Distance-tiered delivery fee in INR.
 * Free delivery for orders meeting the subtotal threshold (after discount).
 */
export function calculateDeliveryFee(
  distanceKm: number,
  netSubtotal: number,
  freeDeliveryThreshold = DEFAULT_FREE_DELIVERY_THRESHOLD_INR,
): number {
  if (netSubtotal <= 0) return 0;
  if (netSubtotal >= freeDeliveryThreshold) return 0;
  if (distanceKm <= 2) return 20;
  if (distanceKm <= 5) return 30;
  if (distanceKm <= 8) return 40;
  return 55;
}

export function evaluatePromotion(
  promo: PromotionRule,
  subtotal: number,
  ctx: {
    now: Date;
    city?: string;
    restaurantId?: string;
    userUsageByCode?: Record<string, number>;
  },
): DiscountEvaluation {
  if (!promo.isActive) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" is inactive.`,
    };
  }
  if (ctx.now < promo.startsAt) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" is not active yet.`,
    };
  }
  if (ctx.now > promo.expiresAt) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" has expired.`,
    };
  }
  if (
    promo.city &&
    (!ctx.city || promo.city.trim().toLowerCase() !== ctx.city.trim().toLowerCase())
  ) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" is only valid in ${promo.city}.`,
    };
  }
  if (promo.restaurantId && promo.restaurantId !== ctx.restaurantId) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" is only valid at restaurant ${promo.restaurantId}.`,
    };
  }
  if (promo.usageLimitPerUser !== null) {
    const used = ctx.userUsageByCode?.[promo.code.toUpperCase()] ?? 0;
    if (used >= promo.usageLimitPerUser) {
      return {
        eligible: false,
        code: promo.code,
        title: promo.title,
        discountAmount: 0,
        reason: `You have already reached the usage limit for coupon "${promo.code}".`,
      };
    }
  }
  if (subtotal < promo.minOrderAmount) {
    return {
      eligible: false,
      code: promo.code,
      title: promo.title,
      discountAmount: 0,
      reason: `Coupon "${promo.code}" requires a minimum order subtotal of ₹${promo.minOrderAmount}.`,
    };
  }

  let discount =
    promo.discountType === "FLAT"
      ? promo.discountValue
      : (subtotal * promo.discountValue) / 100;
  if (promo.maxDiscount !== null) {
    discount = Math.min(discount, promo.maxDiscount);
  }
  discount = Math.min(discount, subtotal);
  discount = roundRupees(Math.max(0, discount));

  return {
    eligible: discount > 0,
    code: promo.code,
    title: promo.title,
    discountAmount: discount,
  };
}

/**
 * Single authoritative server-side pricing & discount calculator.
 * Enforces non-stacking (at most ONE coupon applied per order), minimum order
 * amounts, expiry, usage limits, city/restaurant scope, taxes, delivery fee,
 * packaging fee, and final-payable budget compliance.
 */
export function calculatePriceBreakdown(
  items: readonly PricableCartItem[],
  promotions: readonly PromotionRule[],
  options: PricingOptions,
): PriceBreakdown {
  const now = options.now ?? new Date();
  const gstRate = options.gstRate ?? DEFAULT_GST_RATE;
  const basePackagingFee = options.packagingFee ?? DEFAULT_PACKAGING_FEE_INR;
  const freeDeliveryThreshold =
    options.freeDeliveryThreshold ?? DEFAULT_FREE_DELIVERY_THRESHOLD_INR;
  const highValueThreshold = options.highValueThreshold ?? HIGH_VALUE_THRESHOLD_INR;
  const applicableBudget =
    options.budget !== undefined && options.budget !== null ? roundRupees(options.budget) : null;

  const subtotal = roundRupees(
    items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
  );

  if (subtotal <= 0 || items.length === 0) {
    return {
      subtotal: 0,
      discountAmount: 0,
      appliedCouponCode: null,
      appliedCouponTitle: null,
      couponError: null,
      packagingFee: 0,
      deliveryFee: 0,
      taxableAmount: 0,
      taxAmount: 0,
      otherCharges: 0,
      finalPayable: 0,
      withinBudget: true,
      applicableBudget,
      budgetDelta: applicableBudget !== null ? roundRupees(-applicableBudget) : null,
      requiresHighValueConfirmation: false,
      highValueThreshold,
      eligiblePromotions: [],
    };
  }

  const evaluations = promotions.map((promo) =>
    evaluatePromotion(promo, subtotal, {
      now,
      city: options.city,
      restaurantId: options.restaurantId,
      userUsageByCode: options.userUsageByCode,
    }),
  );

  const eligiblePromotions = evaluations
    .filter((e) => e.eligible)
    .sort((a, b) => b.discountAmount - a.discountAmount);

  let applied: DiscountEvaluation | null = null;
  let couponError: string | null = null;

  const requestedCode = options.requestedCouponCode?.trim().toUpperCase();
  if (requestedCode) {
    const targetPromo = promotions.find((p) => p.code.toUpperCase() === requestedCode);
    if (!targetPromo) {
      couponError = `Coupon "${requestedCode}" does not exist.`;
    } else {
      const evalRes = evaluatePromotion(targetPromo, subtotal, {
        now,
        city: options.city,
        restaurantId: options.restaurantId,
        userUsageByCode: options.userUsageByCode,
      });
      if (evalRes.eligible) {
        applied = evalRes;
      } else {
        couponError = evalRes.reason ?? `Coupon "${requestedCode}" is not eligible.`;
      }
    }
  } else {
    // Automatically apply the single best eligible auto-apply promotion (no stacking!)
    const autoEligible = promotions
      .filter((p) => p.isAutoApply)
      .map((p) =>
        evaluatePromotion(p, subtotal, {
          now,
          city: options.city,
          restaurantId: options.restaurantId,
          userUsageByCode: options.userUsageByCode,
        }),
      )
      .filter((e) => e.eligible)
      .sort((a, b) => b.discountAmount - a.discountAmount);
    applied = autoEligible[0] ?? null;
  }

  const discountAmount = applied ? applied.discountAmount : 0;
  const netFoodSubtotal = roundRupees(Math.max(0, subtotal - discountAmount));
  const packagingFee = roundRupees(basePackagingFee);
  const deliveryFee = roundRupees(
    calculateDeliveryFee(options.distanceKm, netFoodSubtotal, freeDeliveryThreshold),
  );
  const taxableAmount = roundRupees(netFoodSubtotal + packagingFee);
  const taxAmount = roundRupees(taxableAmount * gstRate);
  const otherCharges = 0;

  // Final Payable = Subtotal - Discount + Packaging + Delivery + Tax + Other
  const finalPayable = roundRupees(
    netFoodSubtotal + packagingFee + deliveryFee + taxAmount + otherCharges,
  );

  const withinBudget = applicableBudget === null ? true : finalPayable <= applicableBudget;
  const budgetDelta =
    applicableBudget === null ? null : roundRupees(finalPayable - applicableBudget);

  return {
    subtotal,
    discountAmount,
    appliedCouponCode: applied ? applied.code : null,
    appliedCouponTitle: applied ? applied.title : null,
    couponError,
    packagingFee,
    deliveryFee,
    taxableAmount,
    taxAmount,
    otherCharges,
    finalPayable,
    withinBudget,
    applicableBudget,
    budgetDelta,
    requiresHighValueConfirmation: finalPayable > highValueThreshold,
    highValueThreshold,
    eligiblePromotions,
  };
}
