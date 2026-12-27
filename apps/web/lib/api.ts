export const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:4000";
export const MCP_URL =
  process.env.NEXT_PUBLIC_MCP_URL || `${API_URL}/mcp`;

const TOKEN_KEY = "twiggy_genie_token";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  city: string;
  deliveryAddress: string | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  defaultBudget: number | null;
  personalizationEnabled: boolean;
  isEvalUser: boolean;
  createdAt: string;
}

export interface Address {
  id: string;
  label: string;
  line1: string;
  city: string;
  lat: number | null;
  lng: number | null;
  isDefault: boolean;
}

export interface CartItemView {
  id: string;
  dishId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[] | null;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
  customization: string | null;
}

export interface CartView {
  cartId: string;
  cartVersion: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    distanceKm: number;
  } | null;
  items: CartItemView[];
  pricing: {
    subtotal: number;
    discountAmount: number;
    appliedCouponCode: string | null;
    appliedCouponTitle: string | null;
    couponError: string | null;
    packagingFee: number;
    deliveryFee: number;
    taxAmount: number;
    otherCharges: number;
    finalPayable: number;
    withinBudget: boolean;
    applicableBudget: number | null;
    budgetDelta: number | null;
    requiresHighValueConfirmation: boolean;
    highValueThreshold: number;
  };
  eta: {
    roadDistanceKm: number;
    prepMinutes: number;
    travelMinutes: number;
    totalEtaMinutes: number;
    estimatedDeliveryAt: string;
    assumptions: string;
  } | null;
  deliveryOriginLabel: string;
  safetyWarnings: string[];
  eligiblePromotions: Array<{ code: string; title: string; discountAmount: number }>;
}

export interface OrderPreview extends CartView {
  confirmationId: string;
  confirmationExpiresAt: string;
  requiresExplicitUserConfirmation: true;
  requiresHighValueConfirmation: boolean;
  confirmationMessage: string;
}

export interface OrderRecord {
  orderId: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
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
  estimatedDeliveryAt: string;
  placedAt: string;
  cancelledAt: string | null;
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
    status: string;
    note: string | null;
    createdAt: string;
  }>;
  canCancel: boolean;
}

export interface ToolTraceItem {
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  resultPreview: string;
  durationMs: number;
}

export interface RestaurantCardData {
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
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string) {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(TOKEN_KEY, token);
  }
}

export function clearStoredToken() {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const token = options.token !== undefined ? options.token : getStoredToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errObj = (json && typeof json === "object" ? json : {}) as {
      message?: string;
      error?: string;
    };
    throw new Error(errObj.message || errObj.error || `Request failed (${res.status})`);
  }
  return json as T;
}

export const CUISINE_IMAGE_MAP: Record<string, string> = {
  Biryani: "/images/cuisine-biryani.jpg",
  "South Indian": "/images/cuisine-south-indian.jpg",
  "North Indian": "/images/cuisine-north-indian.jpg",
  Chinese: "/images/cuisine-chinese.jpg",
  "Street Food": "/images/cuisine-street-food.jpg",
  Healthy: "/images/cuisine-healthy.jpg",
  Seafood: "/images/cuisine-seafood.jpg",
  Desserts: "/images/cuisine-desserts.jpg",
};

export function getCuisineImage(cuisine: string): string {
  return CUISINE_IMAGE_MAP[cuisine] || "/images/hero-feast.jpg";
}

export const ALL_CUISINES = Object.keys(CUISINE_IMAGE_MAP);

export function formatINR(amount: number): string {
  return `₹${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
}
