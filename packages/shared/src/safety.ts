import { CANONICAL_ALLERGENS, type Diet, type VegType } from "./constants.js";

/**
 * Case-insensitive allergen alias taxonomy mapping common user/menu terms
 * onto canonical allergen identifiers.
 */
const ALLERGEN_ALIAS_MAP: Record<string, string> = {
  // Peanut
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  moongphali: "peanut",
  peanutbutter: "peanut",
  peanut_butter: "peanut",

  // Tree nut
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  tree_nuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  kaju: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  pista: "tree_nut",
  hazelnut: "tree_nut",
  hazelnuts: "tree_nut",
  pecan: "tree_nut",
  pecans: "tree_nut",
  macadamia: "tree_nut",

  // Dairy
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  curd: "dairy",
  yogurt: "dairy",
  yoghurt: "dairy",
  paneer: "dairy",
  whey: "dairy",
  casein: "dairy",
  malai: "dairy",
  khoya: "dairy",
  mawa: "dairy",

  // Gluten
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  atta: "gluten",
  barley: "gluten",
  rye: "gluten",
  flour: "gluten",
  semolina: "gluten",
  suji: "gluten",
  rava: "gluten",

  // Soy
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  soyabean: "soy",
  tofu: "soy",
  edamame: "soy",
  miso: "soy",
  soy_sauce: "soy",
  soysauce: "soy",

  // Egg
  egg: "egg",
  eggs: "egg",
  egg_white: "egg",
  egg_yolk: "egg",
  mayonnaise: "egg",
  mayo: "egg",

  // Shellfish
  shellfish: "shellfish",
  shell_fish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  shrimps: "shellfish",
  crab: "shellfish",
  crabs: "shellfish",
  lobster: "shellfish",
  lobsters: "shellfish",
  mussel: "shellfish",
  mussels: "shellfish",
  oyster: "shellfish",
  oysters: "shellfish",
  scallop: "shellfish",
  scallops: "shellfish",
  clam: "shellfish",
  clams: "shellfish",
  squid: "shellfish",
  calamari: "shellfish",
  crustacean: "shellfish",
  crustaceans: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
  if (!cleaned) return "";
  const direct = ALLERGEN_ALIAS_MAP[cleaned];
  if (direct) return direct;
  const compact = cleaned.replace(/_/g, "");
  const compactMatch = ALLERGEN_ALIAS_MAP[compact];
  if (compactMatch) return compactMatch;
  // Simple singularization fallback for unknown allergens (e.g., sesame/sesames)
  if (cleaned.endsWith("s") && cleaned.length > 3) {
    const singular = cleaned.slice(0, -1);
    if (ALLERGEN_ALIAS_MAP[singular]) return ALLERGEN_ALIAS_MAP[singular]!;
    return singular;
  }
  return cleaned;
}

export function normalizeAllergenList(list: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string") continue;
    const norm = normalizeAllergen(item);
    if (norm) seen.add(norm);
  }
  return Array.from(seen).sort();
}

export function normalizeDiet(raw: string): Diet {
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (cleaned === "veg" || cleaned === "vegetarian") return "veg";
  if (cleaned === "jain") return "jain";
  if (cleaned === "eggetarian" || cleaned === "egg" || cleaned === "ovo") return "eggetarian";
  if (cleaned === "nonveg" || cleaned === "nonvegetarian" || cleaned === "all") return "nonveg";
  throw new Error(
    `Unsupported diet value "${raw}". Must be one of: veg, jain, eggetarian, nonveg.`,
  );
}

/**
 * Combines profile diet and an optional request-level diet override.
 * Safety rule: When a request explicitly specifies a STRICTER diet (e.g., a
 * nonveg profile asking for "veg" or "jain"), honour the stricter constraint.
 * A request may NOT silently relax a stricter profile diet unless the caller
 * explicitly changes their profile or passes an explicit override flag in profile.
 */
const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function resolveEffectiveDiet(profileDiet: Diet, requestDiet?: Diet): Diet {
  if (!requestDiet) return profileDiet;
  return DIET_STRICTNESS[requestDiet] >= DIET_STRICTNESS[profileDiet]
    ? requestDiet
    : profileDiet;
}

/**
 * Always unions profile allergens with request-level allergens so a user's
 * documented allergies are never dropped in a single turn.
 */
export function resolveEffectiveAllergens(
  profileAllergens: readonly string[],
  requestAllergens?: readonly string[],
): string[] {
  return normalizeAllergenList([...profileAllergens, ...(requestAllergens ?? [])]);
}

export interface SafetyCheckDish {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  /**
   * null/undefined signals MISSING or UNVERIFIED allergen metadata.
   * Per safety rules, dishes with unverified allergen metadata MUST fail closed
   * when the user has any allergen restriction.
   */
  allergens: string[] | null | undefined;
  isAvailable?: boolean;
}

export interface SafetyCheckResult {
  safe: boolean;
  dietCompatible: boolean;
  allergenSafe: boolean;
  available: boolean;
  reasons: string[];
  conflictingAllergens: string[];
}

export function isDietCompatible(
  dish: Pick<SafetyCheckDish, "vegType" | "jainFriendly">,
  diet: Diet,
): { ok: boolean; reason?: string } {
  const vt = dish.vegType as VegType;
  if (vt !== "veg" && vt !== "egg" && vt !== "nonveg") {
    return {
      ok: false,
      reason: `Unknown veg_type "${String(dish.vegType)}" (fail-closed).`,
    };
  }
  switch (diet) {
    case "veg":
      return vt === "veg"
        ? { ok: true }
        : { ok: false, reason: `Dish is "${vt}" and incompatible with a vegetarian diet.` };
    case "jain":
      return vt === "veg" && dish.jainFriendly === true
        ? { ok: true }
        : {
            ok: false,
            reason:
              vt !== "veg"
                ? `Dish is "${vt}" and incompatible with a Jain diet.`
                : "Dish is not explicitly marked as Jain-friendly in verified metadata.",
          };
    case "eggetarian":
      return vt === "veg" || vt === "egg"
        ? { ok: true }
        : { ok: false, reason: `Dish is "${vt}" and incompatible with an eggetarian diet.` };
    case "nonveg":
      return { ok: true };
  }
}

export function checkAllergenSafety(
  dish: Pick<SafetyCheckDish, "vegType" | "allergens">,
  restrictedAllergens: readonly string[],
): { ok: boolean; conflicting: string[]; reason?: string } {
  const restricted = normalizeAllergenList(restrictedAllergens);
  if (restricted.length === 0) {
    return { ok: true, conflicting: [] };
  }

  // Fail closed if allergen metadata is missing or malformed
  if (!Array.isArray(dish.allergens)) {
    return {
      ok: false,
      conflicting: restricted,
      reason:
        "Allergen metadata for this dish is missing or unverified (failing closed for safety).",
    };
  }

  const dishAllergens = new Set(normalizeAllergenList(dish.allergens));
  // Cross-check: an egg-classified dish always carries the egg allergen even if omitted
  if (dish.vegType === "egg") {
    dishAllergens.add("egg");
  }

  const conflicting = restricted.filter((a) => dishAllergens.has(a));
  if (conflicting.length > 0) {
    return {
      ok: false,
      conflicting,
      reason: `Dish contains restricted allergen(s): ${conflicting.join(", ")}.`,
    };
  }

  return { ok: true, conflicting: [] };
}

export function evaluateDishSafety(
  dish: SafetyCheckDish,
  diet: Diet,
  restrictedAllergens: readonly string[],
): SafetyCheckResult {
  const reasons: string[] = [];
  const available = dish.isAvailable !== false;
  if (!available) {
    reasons.push(`"${dish.name}" (${dish.id}) is currently unavailable.`);
  }

  const dietRes = isDietCompatible(dish, diet);
  if (!dietRes.ok && dietRes.reason) {
    reasons.push(dietRes.reason);
  }

  const allergenRes = checkAllergenSafety(dish, restrictedAllergens);
  if (!allergenRes.ok && allergenRes.reason) {
    reasons.push(allergenRes.reason);
  }

  return {
    safe: available && dietRes.ok && allergenRes.ok,
    dietCompatible: dietRes.ok,
    allergenSafe: allergenRes.ok,
    available,
    reasons,
    conflictingAllergens: allergenRes.conflicting,
  };
}

export function isKnownCanonicalAllergen(value: string): boolean {
  return (CANONICAL_ALLERGENS as readonly string[]).includes(value);
}
