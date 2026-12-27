export const DIET_VALUES = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIET_VALUES)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_LIFECYCLE_SEQUENCE: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

/** Orders may only be cancelled while in these states. */
export const CANCELLABLE_ORDER_STATUSES: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
];

export const ALLOWED_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const DEFAULT_CONFIRMATION_TTL_SECONDS = 300; // 5 minutes
export const DEFAULT_GST_RATE = 0.05; // 5% restaurant GST in India
export const DEFAULT_PACKAGING_FEE_INR = 15;
export const DEFAULT_FREE_DELIVERY_THRESHOLD_INR = 499;
export const DEFAULT_DELIVERY_SPEED_KMPH = 22;
export const DEFAULT_ROAD_DETOUR_FACTOR = 1.35;
export const DEFAULT_PICKUP_BUFFER_MINUTES = 5;

export const CANONICAL_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

/**
 * Documented city-centre reference coordinates computed from the competition
 * dataset bounding boxes (used ONLY when a user or eval token provides a city
 * without a specific delivery address). Never presented as a street address.
 */
export interface CityCenter {
  name: string;
  lat: number;
  lng: number;
  label: string;
}

export const CITY_CENTERS: Record<string, CityCenter> = {
  bengaluru: {
    name: "Bengaluru",
    lat: 12.968,
    lng: 77.5871,
    label: "Bengaluru city-centre reference (approximate)",
  },
  mumbai: {
    name: "Mumbai",
    lat: 19.059,
    lng: 72.8782,
    label: "Mumbai city-centre reference (approximate)",
  },
  delhi: {
    name: "Delhi",
    lat: 28.6225,
    lng: 77.2146,
    label: "Delhi city-centre reference (approximate)",
  },
  hyderabad: {
    name: "Hyderabad",
    lat: 17.3892,
    lng: 78.4804,
    label: "Hyderabad city-centre reference (approximate)",
  },
  chennai: {
    name: "Chennai",
    lat: 13.0689,
    lng: 80.2747,
    label: "Chennai city-centre reference (approximate)",
  },
  pune: {
    name: "Pune",
    lat: 18.5116,
    lng: 73.8745,
    label: "Pune city-centre reference (approximate)",
  },
};

export const SUPPORTED_CITIES = Object.values(CITY_CENTERS).map((c) => c.name);
