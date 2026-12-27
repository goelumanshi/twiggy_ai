import { z } from "zod";
import { DIET_VALUES, ORDER_STATUSES, VEG_TYPES } from "./constants.js";
import { normalizeAllergenList, normalizeDiet } from "./safety.js";

export const DietSchema = z
  .string()
  .min(1)
  .transform((v, ctx) => {
    try {
      return normalizeDiet(v);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid diet "${v}". Allowed values: ${DIET_VALUES.join(", ")}.`,
      });
      return z.NEVER;
    }
  });

export const VegTypeSchema = z.enum(VEG_TYPES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

export const AllergenListSchema = z
  .array(z.string().min(1).max(64))
  .max(30)
  .default([])
  .transform((list) => normalizeAllergenList(list));

// -----------------------------------------------------------------------------
// Auth & Eval Token Schemas
// -----------------------------------------------------------------------------
export const EvalTokenRequestSchema = z.object({
  diet: DietSchema,
  allergens: AllergenListSchema.optional().default([]),
  city: z.string().trim().min(2).max(80),
  budget: z.number().finite().positive().max(100_000).optional(),
});

export const EvalTokenResponseSchema = z.object({
  token: z.string().min(16),
});

export const SignupRequestSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(160).transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(128),
  city: z.string().trim().min(2).max(80).default("Bengaluru"),
  diet: DietSchema.default("veg"),
  allergens: AllergenListSchema.optional().default([]),
  defaultBudget: z.number().finite().positive().max(100_000).nullable().optional(),
  deliveryAddress: z.string().trim().min(3).max(300).nullable().optional(),
});

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  diet: DietSchema.optional(),
  allergens: AllergenListSchema.optional(),
  defaultBudget: z.number().finite().positive().max(100_000).nullable().optional(),
  deliveryAddress: z.string().trim().min(3).max(300).nullable().optional(),
  personalizationEnabled: z.boolean().optional(),
});

export const CreateAddressSchema = z.object({
  label: z.string().trim().min(1).max(60),
  line1: z.string().trim().min(3).max(240),
  city: z.string().trim().min(2).max(80),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  isDefault: z.boolean().optional(),
});

// -----------------------------------------------------------------------------
// MCP Tool Schemas (exact 8 mandatory tools)
// -----------------------------------------------------------------------------
export const SearchRestaurantsInputSchema = z.object({
  query: z.string().trim().max(120).optional().describe("Optional keyword matching restaurant name, cuisine, or dish name."),
  city: z.string().trim().max(80).optional().describe("City filter. Defaults to the authenticated user's profile city."),
  cuisine: z.string().trim().max(80).optional().describe("Cuisine filter, e.g., South Indian, North Indian, Chinese, Biryani, Desserts, Street Food, Healthy, Seafood."),
  diet: z.enum(DIET_VALUES).optional().describe("Optional stricter dietary filter (veg, jain, eggetarian, nonveg). Cannot relax profile dietary restriction."),
  allergens: z.array(z.string()).max(30).optional().describe("Additional allergens to exclude (merged with profile allergens)."),
  maxBudget: z.number().finite().positive().max(100_000).optional().describe("Maximum final payable amount in INR (including GST, packaging, delivery, minus valid discounts)."),
  minRating: z.number().finite().min(0).max(5).optional().describe("Minimum restaurant rating (0-5)."),
  minSpiceLevel: z.number().int().min(0).max(5).optional().describe("Minimum dish spice level (0-5)."),
  maxSpiceLevel: z.number().int().min(0).max(5).optional().describe("Maximum dish spice level (0-5)."),
  maxEtaMinutes: z.number().int().positive().max(180).optional().describe("Maximum estimated delivery time in minutes (prep + road travel + buffer)."),
  onlyOpen: z.boolean().optional().default(true).describe("Filter to currently open restaurants only (defaults to true)."),
  limit: z.number().int().min(1).max(30).optional().default(10).describe("Maximum number of restaurants to return."),
});

export const GetMenuInputSchema = z.object({
  restaurantId: z.string().trim().min(1).max(32).describe("Restaurant ID, e.g. R001."),
  vegType: z.enum(VEG_TYPES).optional().describe("Optional veg_type filter (veg, egg, nonveg)."),
  jainOnly: z.boolean().optional().describe("Only include Jain-friendly dishes."),
  minSpiceLevel: z.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
  maxPrice: z.number().finite().positive().optional(),
  excludeAllergens: z.array(z.string()).max(30).optional(),
  includeUnsafe: z.boolean().optional().default(false).describe("If true, returns dishes marked with compatibility flags (never bypasses add_to_cart safety)."),
});

export const AddToCartInputSchema = z.object({
  dishId: z.string().trim().min(1).max(32).describe("Dish ID, e.g. D0001."),
  quantity: z.number().int().min(1).max(50).default(1).describe("Number of units to add."),
  customization: z.string().trim().max(240).optional().describe("Optional safe preparation note."),
  budget: z.number().finite().positive().max(100_000).optional().describe("Optional explicit maximum final payable budget in INR for this cart session."),
  couponCode: z.string().trim().max(40).optional().describe("Optional coupon code to validate on the server."),
  replaceCart: z.boolean().optional().default(false).describe("If true and cart holds items from a different restaurant, clears the old cart before adding."),
});

export const ViewCartInputSchema = z.object({
  couponCode: z.string().trim().max(40).optional().describe("Optional coupon code to apply/validate."),
  budget: z.number().finite().positive().max(100_000).optional().describe("Optional explicit budget override in INR."),
});

export const PreviewOrderInputSchema = z.object({
  addressId: z.string().trim().min(1).max(80).optional().describe("Optional saved address ID belonging to the user."),
  couponCode: z.string().trim().max(40).optional().describe("Optional coupon code to validate and apply."),
  budget: z.number().finite().positive().max(100_000).optional().describe("Optional explicit maximum final payable budget in INR."),
  highValueConfirmed: z.boolean().optional().default(false).describe("Set to true ONLY after the user explicitly re-confirms an order exceeding ₹2,000."),
});

export const PlaceOrderInputSchema = z.object({
  confirmationId: z.string().trim().min(8).max(160).describe("Single-use confirmation ID returned by preview_order after explicit user confirmation."),
  highValueConfirmed: z.boolean().optional().default(false).describe("Must be true for orders exceeding ₹2,000 after additional explicit user confirmation."),
});

export const TrackOrderInputSchema = z.object({
  orderId: z.string().trim().min(1).max(80).describe("Order ID belonging to the authenticated user."),
});

export const CancelOrderInputSchema = z.object({
  orderId: z.string().trim().min(1).max(80).describe("Order ID belonging to the authenticated user."),
  reason: z.string().trim().max(240).optional().describe("Optional cancellation reason."),
});

// Output schemas for typed MCP structured outputs
export const MatchingDishSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number(),
  vegType: VegTypeSchema,
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int(),
  allergens: z.array(z.string()).nullable(),
  prepMinutes: z.number().int(),
  rating: z.number(),
  isAvailable: z.boolean(),
  estimatedTotalIfOrderedAlone: z.number(),
  estimatedEtaMinutes: z.number().int(),
  dietCompatible: z.boolean(),
  allergenSafe: z.boolean(),
  safetyNotes: z.array(z.string()),
});

export const SearchRestaurantsOutputSchema = z.object({
  city: z.string(),
  effectiveDiet: z.enum(DIET_VALUES),
  effectiveAllergens: z.array(z.string()),
  appliedMaxBudget: z.number().nullable(),
  deliveryOriginLabel: z.string(),
  isCityCenterFallback: z.boolean(),
  totalMatches: z.number().int(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      description: z.string(),
      rating: z.number(),
      openHours: z.string(),
      isOpen: z.boolean(),
      priceBand: z.number().int(),
      distanceKm: z.number(),
      estimatedEtaRangeMinutes: z.object({
        min: z.number().int(),
        max: z.number().int(),
      }),
      dataNotice: z.string().optional(),
      matchingDishes: z.array(MatchingDishSchema),
    }),
  ),
});

export const GetMenuOutputSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    description: z.string(),
    rating: z.number(),
    openHours: z.string(),
    isOpen: z.boolean(),
    priceBand: z.number().int(),
    distanceKm: z.number(),
    dataNotice: z.string().optional(),
  }),
  effectiveDiet: z.enum(DIET_VALUES),
  effectiveAllergens: z.array(z.string()),
  totalDishes: z.number().int(),
  dishes: z.array(MatchingDishSchema),
});

export const CartViewOutputSchema = z.object({
  cartId: z.string(),
  cartVersion: z.number().int(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      isOpen: z.boolean(),
      distanceKm: z.number(),
    })
    .nullable(),
  items: z.array(
    z.object({
      id: z.string(),
      dishId: z.string(),
      name: z.string(),
      vegType: VegTypeSchema,
      jainFriendly: z.boolean(),
      spiceLevel: z.number().int(),
      allergens: z.array(z.string()).nullable(),
      unitPrice: z.number(),
      quantity: z.number().int(),
      lineTotal: z.number(),
      prepMinutes: z.number().int(),
      customization: z.string().nullable(),
    }),
  ),
  pricing: z.object({
    subtotal: z.number(),
    discountAmount: z.number(),
    appliedCouponCode: z.string().nullable(),
    appliedCouponTitle: z.string().nullable(),
    couponError: z.string().nullable(),
    packagingFee: z.number(),
    deliveryFee: z.number(),
    taxAmount: z.number(),
    otherCharges: z.number(),
    finalPayable: z.number(),
    withinBudget: z.boolean(),
    applicableBudget: z.number().nullable(),
    budgetDelta: z.number().nullable(),
    requiresHighValueConfirmation: z.boolean(),
    highValueThreshold: z.number(),
  }),
  eta: z
    .object({
      roadDistanceKm: z.number(),
      prepMinutes: z.number().int(),
      travelMinutes: z.number().int(),
      totalEtaMinutes: z.number().int(),
      estimatedDeliveryAt: z.string(),
      assumptions: z.string(),
    })
    .nullable(),
  deliveryOriginLabel: z.string(),
  safetyWarnings: z.array(z.string()),
  eligiblePromotions: z.array(
    z.object({
      code: z.string(),
      title: z.string(),
      discountAmount: z.number(),
    }),
  ),
});

export const PreviewOrderOutputSchema = CartViewOutputSchema.extend({
  confirmationId: z.string(),
  confirmationExpiresAt: z.string(),
  requiresExplicitUserConfirmation: z.literal(true),
  requiresHighValueConfirmation: z.boolean(),
  confirmationMessage: z.string(),
});

export const OrderOutputSchema = z.object({
  orderId: z.string(),
  status: OrderStatusSchema,
  restaurantId: z.string(),
  restaurantName: z.string(),
  city: z.string(),
  deliveryAddress: z.string(),
  subtotal: z.number(),
  discountAmount: z.number(),
  appliedCouponCode: z.string().nullable(),
  packagingFee: z.number(),
  deliveryFee: z.number(),
  taxAmount: z.number(),
  otherCharges: z.number(),
  finalPayable: z.number(),
  estimatedEtaMinutes: z.number().int(),
  estimatedDeliveryAt: z.string(),
  placedAt: z.string(),
  cancelledAt: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  items: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      unitPrice: z.number(),
      quantity: z.number().int(),
      lineTotal: z.number(),
      vegType: VegTypeSchema,
      customization: z.string().nullable(),
    }),
  ),
  statusHistory: z.array(
    z.object({
      status: OrderStatusSchema,
      note: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  canCancel: z.boolean(),
});

export const CancelOrderOutputSchema = z.object({
  orderId: z.string(),
  status: OrderStatusSchema,
  cancelledAt: z.string(),
  reason: z.string().nullable(),
  message: z.string(),
});

// Cart REST update schema
export const UpdateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
  customization: z.string().trim().max(240).nullable().optional(),
});

export const UpdateCartMetaSchema = z.object({
  budget: z.number().finite().positive().max(100_000).nullable().optional(),
  couponCode: z.string().trim().max(40).nullable().optional(),
});

export const ChatRequestSchema = z.object({
  conversationId: z.string().trim().max(80).optional(),
  message: z.string().trim().min(1).max(2000),
});
