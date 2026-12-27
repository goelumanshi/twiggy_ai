import {
  CITY_CENTERS,
  DEFAULT_DELIVERY_SPEED_KMPH,
  DEFAULT_PICKUP_BUFFER_MINUTES,
  DEFAULT_ROAD_DETOUR_FACTOR,
  type CityCenter,
} from "./constants.js";

const EARTH_RADIUS_KM = 6371;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two WGS84 coordinates.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function getCityCenter(city: string): CityCenter {
  const key = city.trim().toLowerCase();
  const match = CITY_CENTERS[key];
  if (match) return match;
  // Default gracefully to Bengaluru only if explicitly unknown city is asked?
  // Better: throw so we never fabricate delivery coordinates for unsupported cities.
  throw new Error(
    `No configured reference location for city "${city}". Supported cities: ${Object.values(CITY_CENTERS)
      .map((c) => c.name)
      .join(", ")}.`,
  );
}

export interface DeliveryOrigin {
  lat: number;
  lng: number;
  label: string;
  isCityCenterFallback: boolean;
}

export function resolveDeliveryOrigin(
  city: string,
  address?: { lat?: number | null; lng?: number | null; line1?: string | null; label?: string | null } | null,
): DeliveryOrigin {
  if (
    address &&
    typeof address.lat === "number" &&
    typeof address.lng === "number" &&
    Number.isFinite(address.lat) &&
    Number.isFinite(address.lng)
  ) {
    return {
      lat: address.lat,
      lng: address.lng,
      label: address.line1?.trim() || address.label?.trim() || `${city} (saved coordinates)`,
      isCityCenterFallback: false,
    };
  }
  const center = getCityCenter(city);
  return {
    lat: center.lat,
    lng: center.lng,
    label: center.label,
    isCityCenterFallback: true,
  };
}

export interface EtaConfig {
  speedKmph?: number;
  roadDetourFactor?: number;
  pickupBufferMinutes?: number;
}

export interface EtaEstimate {
  straightLineKm: number;
  roadDistanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  pickupBufferMinutes: number;
  totalEtaMinutes: number;
  estimatedDeliveryAt: string;
  assumptions: string;
}

/**
 * Computes conservative, realistic delivery ETA from restaurant coordinates
 * and preparation time to the user's delivery origin.
 * Never promises an arrival time lower than prep + road travel + buffer.
 */
export function calculateDeliveryEta(
  restaurant: { lat: number; lng: number },
  origin: { lat: number; lng: number },
  prepMinutes: number,
  config: EtaConfig = {},
  now: Date = new Date(),
): EtaEstimate {
  const speedKmph = config.speedKmph ?? DEFAULT_DELIVERY_SPEED_KMPH;
  const roadDetourFactor = config.roadDetourFactor ?? DEFAULT_ROAD_DETOUR_FACTOR;
  const pickupBufferMinutes = config.pickupBufferMinutes ?? DEFAULT_PICKUP_BUFFER_MINUTES;

  const straightLineKm = haversineDistanceKm(
    restaurant.lat,
    restaurant.lng,
    origin.lat,
    origin.lng,
  );
  const roadDistanceKm = Math.round(straightLineKm * roadDetourFactor * 100) / 100;
  const travelMinutes = Math.max(4, Math.ceil((roadDistanceKm / speedKmph) * 60));
  const safePrep = Math.max(0, Math.ceil(prepMinutes));
  const totalEtaMinutes = safePrep + travelMinutes + pickupBufferMinutes;
  const estimatedDeliveryAt = new Date(now.getTime() + totalEtaMinutes * 60_000).toISOString();

  return {
    straightLineKm: Math.round(straightLineKm * 100) / 100,
    roadDistanceKm,
    prepMinutes: safePrep,
    travelMinutes,
    pickupBufferMinutes,
    totalEtaMinutes,
    estimatedDeliveryAt,
    assumptions: `Haversine distance × ${roadDetourFactor} road factor at ${speedKmph} km/h + ${pickupBufferMinutes} min pickup buffer.`,
  };
}
