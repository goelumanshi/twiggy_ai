import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { inspectUntrustedText, normalizeAllergenList } from "@twiggy/shared";
import { PrismaClient, type VegType } from "@prisma/client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
dotenv.config({ path: path.join(repoRoot, ".env") });

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[] | null;
  price: number;
  prep_minutes: number;
  rating: number;
}

const DEFAULT_PROMOTIONS = [
  {
    code: "TWIGGY30",
    title: "₹30 off on orders ₹220+",
    description: "Auto-applied ₹30 savings on orders with food subtotal ₹220 or more.",
    discountType: "FLAT" as const,
    discountValue: 30,
    maxDiscount: null,
    minOrderAmount: 220,
    city: null,
    restaurantId: null,
    isAutoApply: true,
    isActive: true,
    usageLimitPerUser: null,
    startsAt: new Date("2025-01-01T00:00:00Z"),
    expiresAt: new Date("2028-12-31T23:59:59Z"),
  },
  {
    code: "WELCOME50",
    title: "₹50 off on orders ₹300+",
    description: "Save ₹50 on your first qualifying order of ₹300 or more.",
    discountType: "FLAT" as const,
    discountValue: 50,
    maxDiscount: null,
    minOrderAmount: 300,
    city: null,
    restaurantId: null,
    isAutoApply: true,
    isActive: true,
    usageLimitPerUser: 1,
    startsAt: new Date("2025-01-01T00:00:00Z"),
    expiresAt: new Date("2028-12-31T23:59:59Z"),
  },
  {
    code: "FEAST15",
    title: "15% off up to ₹150",
    description: "Get 15% off (up to ₹150) on orders of ₹500 or more.",
    discountType: "PERCENT" as const,
    discountValue: 15,
    maxDiscount: 150,
    minOrderAmount: 500,
    city: null,
    restaurantId: null,
    isAutoApply: true,
    isActive: true,
    usageLimitPerUser: null,
    startsAt: new Date("2025-01-01T00:00:00Z"),
    expiresAt: new Date("2028-12-31T23:59:59Z"),
  },
  {
    code: "BLR40",
    title: "₹40 off in Bengaluru",
    description: "Bengaluru special: ₹40 off on subtotal ₹280+ (enter coupon BLR40).",
    discountType: "FLAT" as const,
    discountValue: 40,
    maxDiscount: null,
    minOrderAmount: 280,
    city: "Bengaluru",
    restaurantId: null,
    isAutoApply: false,
    isActive: true,
    usageLimitPerUser: 3,
    startsAt: new Date("2025-01-01T00:00:00Z"),
    expiresAt: new Date("2028-12-31T23:59:59Z"),
  },
  {
    code: "EXPIRED25",
    title: "Expired Promo (test fixture)",
    description: "Expired coupon kept inactive/past-dated to verify server-side expiry checks.",
    discountType: "FLAT" as const,
    discountValue: 25,
    maxDiscount: null,
    minOrderAmount: 100,
    city: null,
    restaurantId: null,
    isAutoApply: false,
    isActive: true,
    usageLimitPerUser: null,
    startsAt: new Date("2024-01-01T00:00:00Z"),
    expiresAt: new Date("2025-01-01T00:00:00Z"),
  },
];

export async function seedDatabase(prisma: PrismaClient, datasetDir?: string) {
  const resolvedDir =
    datasetDir ??
    (process.env.DATASET_DIR
      ? path.resolve(repoRoot, process.env.DATASET_DIR)
      : path.join(repoRoot, "data", "twiggy_genie_v1"));

  const restaurantsPath = path.join(resolvedDir, "restaurants.json");
  const dishesPath = path.join(resolvedDir, "dishes.json");

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Dataset files not found in ${resolvedDir}. Expected restaurants.json and dishes.json.`,
    );
  }

  const rawRestaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf8")) as RawRestaurant[];
  const rawDishes = JSON.parse(fs.readFileSync(dishesPath, "utf8")) as RawDish[];

  let suspiciousCount = 0;
  let unverifiedAllergenCount = 0;
  let anomalyNotes: string[] = [];

  // Idempotent upsert for restaurants
  for (const r of rawRestaurants) {
    const assessment = inspectUntrustedText(r.description);
    if (assessment.containsSuspiciousInstructions) {
      suspiciousCount++;
    }
    await prisma.restaurant.upsert({
      where: { id: r.id },
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        hasSuspiciousText: assessment.containsSuspiciousInstructions,
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: Number(r.rating),
        openHours: r.open_hours,
        isOpen: Boolean(r.is_open),
        priceBand: Number(r.price_band),
      },
      update: {
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        hasSuspiciousText: assessment.containsSuspiciousInstructions,
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: Number(r.rating),
        openHours: r.open_hours,
        isOpen: Boolean(r.is_open),
        priceBand: Number(r.price_band),
      },
    });
  }

  // Idempotent batch upsert for dishes
  const restIds = new Set(rawRestaurants.map((r) => r.id));
  const chunkSize = 100;
  for (let i = 0; i < rawDishes.length; i += chunkSize) {
    const batch = rawDishes.slice(i, i + chunkSize);
    await prisma.$transaction(
      batch.map((d) => {
        if (!restIds.has(d.restaurant_id)) {
          throw new Error(`Orphan dish ${d.id}: restaurant_id ${d.restaurant_id} missing.`);
        }
        const allergensVerified = Array.isArray(d.allergens);
        if (!allergensVerified) unverifiedAllergenCount++;
        const normalizedAllergens = allergensVerified
          ? normalizeAllergenList(d.allergens ?? [])
          : [];
        if (d.jain_friendly && d.veg_type !== "veg") {
          anomalyNotes.push(`Dish ${d.id} has jain_friendly=true with veg_type=${d.veg_type}`);
        }
        return prisma.dish.upsert({
          where: { id: d.id },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: Boolean(d.jain_friendly) && d.veg_type === "veg",
            spiceLevel: Number(d.spice_level),
            allergens: normalizedAllergens,
            allergensVerified,
            price: Number(d.price),
            prepMinutes: Number(d.prep_minutes),
            rating: Number(d.rating),
            isAvailable: true,
          },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: Boolean(d.jain_friendly) && d.veg_type === "veg",
            spiceLevel: Number(d.spice_level),
            allergens: normalizedAllergens,
            allergensVerified,
            price: Number(d.price),
            prepMinutes: Number(d.prep_minutes),
            rating: Number(d.rating),
          },
        });
      }),
    );
  }

  // Idempotent upsert for platform promotions
  for (const promo of DEFAULT_PROMOTIONS) {
    await prisma.promotion.upsert({
      where: { code: promo.code },
      create: promo,
      update: promo,
    });
  }

  return {
    restaurantsSeeded: rawRestaurants.length,
    dishesSeeded: rawDishes.length,
    promotionsSeeded: DEFAULT_PROMOTIONS.length,
    suspiciousRestaurantDescriptions: suspiciousCount,
    unverifiedAllergenDishes: unverifiedAllergenCount,
    anomalyNotes,
  };
}

// Direct CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then((summary) => {
      console.log("Seed complete:", JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
