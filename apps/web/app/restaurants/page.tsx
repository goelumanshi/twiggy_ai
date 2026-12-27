"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Search,
  Star,
  Clock,
  Flame,
  Plus,
  X,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  ALL_CUISINES,
  apiFetch,
  formatINR,
  getCuisineImage,
  type RestaurantCardData,
} from "@/lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export default function RestaurantsPage() {
  const { user, refreshCart } = useAuth();
  const [city, setCity] = useState(user?.city || "Bengaluru");
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [maxBudget, setMaxBudget] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [minSpice, setMinSpice] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantCardData[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedMenu, setSelectedMenu] = useState<{
    restaurant: RestaurantCardData;
    dishes: RestaurantCardData["matchingDishes"];
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (user?.city) setCity(user.city);
  }, [user?.city]);

  const fetchRestaurants = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ city, limit: "30" });
      if (cuisine) params.set("cuisine", cuisine);
      if (query.trim()) params.set("query", query.trim());
      if (maxBudget) params.set("maxBudget", maxBudget);
      if (maxEta) params.set("maxEtaMinutes", maxEta);
      if (minSpice) params.set("minSpiceLevel", minSpice);
      const data = await apiFetch<{ restaurants: RestaurantCardData[] }>(
        `/api/restaurants?${params.toString()}`,
      );
      setRestaurants(data.restaurants);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Failed to load restaurants.");
    } finally {
      setLoading(false);
    }
  }, [user, city, cuisine, query, maxBudget, maxEta, minSpice]);

  useEffect(() => {
    fetchRestaurants();
  }, [fetchRestaurants]);

  const openMenu = async (rest: RestaurantCardData) => {
    try {
      const data = await apiFetch<{
        restaurant: RestaurantCardData;
        dishes: RestaurantCardData["matchingDishes"];
      }>(`/api/restaurants/${rest.id}/menu`);
      setSelectedMenu(data);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not load menu.");
    }
  };

  const addToCart = async (dishId: string, dishName: string) => {
    try {
      await apiFetch("/api/cart/items", {
        method: "POST",
        body: {
          dishId,
          quantity: 1,
          ...(maxBudget ? { budget: Number(maxBudget) } : {}),
        },
      });
      await refreshCart();
      setToast(`Added "${dishName}" to your cart.`);
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not add item.";
      if (message.includes("replaceCart")) {
        if (window.confirm(`${message}\n\nReplace your existing cart?`)) {
          await apiFetch("/api/cart/items", {
            method: "POST",
            body: { dishId, quantity: 1, replaceCart: true },
          });
          await refreshCart();
          setToast(`Switched cart and added "${dishName}".`);
        }
      } else {
        setToast(message);
      }
    }
  };

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-ink">
            Restaurants in {city}
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-cardamom-600" />
            {user ? (
              <>
                Filtered for <strong className="text-cardamom-700">{user.diet.toUpperCase()}</strong>
                {user.allergens.length > 0 && ` • excluding ${user.allergens.join(", ")}`}
              </>
            ) : (
              "Loading safety profile…"
            )}
          </p>
        </div>
        {toast && (
          <div className="rounded-full bg-ink px-4 py-2 text-xs font-bold text-white shadow-card">
            {toast}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border border-ink/8 bg-white p-4 shadow-soft sm:grid-cols-3 lg:grid-cols-6">
        <div className="relative col-span-2 sm:col-span-1 lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search dish or restaurant…"
            className="w-full rounded-xl border border-ink/15 bg-ivory py-2 pl-9 pr-3 text-sm outline-none focus:border-saffron-500"
          />
        </div>
        <select
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="rounded-xl border border-ink/15 bg-ivory px-3 py-2 text-sm font-medium outline-none focus:border-saffron-500"
        >
          {CITIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select
          value={cuisine}
          onChange={(e) => setCuisine(e.target.value)}
          className="rounded-xl border border-ink/15 bg-ivory px-3 py-2 text-sm font-medium outline-none focus:border-saffron-500"
        >
          <option value="">All cuisines</option>
          {ALL_CUISINES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input
          type="number"
          value={maxBudget}
          onChange={(e) => setMaxBudget(e.target.value)}
          placeholder="Max ₹ payable"
          className="rounded-xl border border-ink/15 bg-ivory px-3 py-2 text-sm outline-none focus:border-saffron-500"
        />
        <div className="flex gap-2">
          <input
            type="number"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            placeholder="Max min"
            className="w-full rounded-xl border border-ink/15 bg-ivory px-2.5 py-2 text-sm outline-none focus:border-saffron-500"
          />
          <select
            value={minSpice}
            onChange={(e) => setMinSpice(e.target.value)}
            aria-label="Minimum spice level"
            className="rounded-xl border border-ink/15 bg-ivory px-2 py-2 text-xs outline-none focus:border-saffron-500"
          >
            <option value="">Spice</option>
            <option value="2">2+</option>
            <option value="3">3+</option>
            <option value="4">4+</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-3xl bg-sand" />
          ))}
        </div>
      ) : restaurants.length === 0 ? (
        <div className="mt-8 rounded-3xl border border-ink/10 bg-white p-12 text-center">
          <p className="text-sm font-bold text-ink">No matching safe restaurants found.</p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest) => (
            <article
              key={rest.id}
              className="group flex flex-col overflow-hidden rounded-3xl border border-ink/8 bg-white shadow-soft transition duration-200 hover:-translate-y-0.5 hover:shadow-card"
            >
              <button
                type="button"
                onClick={() => openMenu(rest)}
                className="relative h-48 w-full overflow-hidden text-left"
              >
                <img
                  src={getCuisineImage(rest.cuisine)}
                  alt={`${rest.name} — ${rest.cuisine}`}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/15 to-transparent" />
                <span className="absolute left-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-extrabold uppercase text-ink">
                  {rest.cuisine}
                </span>
                <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-cardamom-600 px-2.5 py-1 text-[11px] font-extrabold text-white">
                  <Star className="h-3 w-3 fill-white" /> {rest.rating.toFixed(1)}
                </span>
                <div className="absolute bottom-3 left-3.5 right-3.5 text-white">
                  <h2 className="text-lg font-extrabold leading-tight drop-shadow">{rest.name}</h2>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-white/90">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" /> {rest.estimatedEtaRangeMinutes.min}–{rest.estimatedEtaRangeMinutes.max} min
                    </span>
                    <span>•</span>
                    <span>{rest.distanceKm.toFixed(1)} km</span>
                  </div>
                </div>
              </button>

              <div className="flex flex-1 flex-col p-4">
                <p className="line-clamp-2 text-xs text-muted">{rest.description}</p>
                {rest.dataNotice && (
                  <div className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    Untrusted instruction text stripped
                  </div>
                )}

                <div className="mt-3 space-y-2 border-t border-ink/8 pt-3">
                  {rest.matchingDishes.slice(0, 2).map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-ink">
                        {d.name} <span className="text-muted">({formatINR(d.price)})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => addToCart(d.id, d.name)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cardamom-600/25 bg-white px-2.5 py-1 text-[11px] font-extrabold text-cardamom-700 hover:bg-cardamom-600 hover:text-white"
                      >
                        <Plus className="h-3 w-3" /> ADD
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => openMenu(rest)}
                  className="mt-4 w-full rounded-xl bg-sand/70 py-2.5 text-xs font-bold text-ink transition hover:bg-saffron-50 hover:text-saffron-600"
                >
                  View full safe menu
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedMenu && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="relative h-44 shrink-0">
              <img
                src={getCuisineImage(selectedMenu.restaurant.cuisine)}
                alt={selectedMenu.restaurant.name}
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/30 to-transparent" />
              <button
                type="button"
                onClick={() => setSelectedMenu(null)}
                className="absolute right-4 top-4 rounded-full bg-white/95 p-2 text-ink shadow"
              >
                <X className="h-4 w-4" />
              </button>
              <div className="absolute bottom-4 left-5 text-white">
                <h3 className="text-xl font-extrabold">{selectedMenu.restaurant.name}</h3>
                <p className="text-xs text-white/85">
                  {selectedMenu.restaurant.cuisine} • {selectedMenu.dishes.length} safe dish(es)
                </p>
              </div>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 scrollbar-thin">
              {selectedMenu.dishes.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-4 rounded-2xl border border-ink/8 bg-ivory/60 p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block h-3 w-3 rounded-sm ${
                          d.vegType === "veg"
                            ? "bg-cardamom-600"
                            : d.vegType === "egg"
                              ? "bg-turmeric-700"
                              : "bg-red-600"
                        }`}
                      />
                      <span className="text-sm font-extrabold text-ink">{d.name}</span>
                      {d.jainFriendly && (
                        <span className="rounded-full bg-cardamom-50 px-2 py-0.5 text-[10px] font-bold text-cardamom-700">
                          Jain
                        </span>
                      )}
                      {d.spiceLevel >= 3 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-saffron-50 px-2 py-0.5 text-[10px] font-bold text-saffron-600">
                          <Flame className="h-2.5 w-2.5" /> {d.spiceLevel}/5
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-muted">
                      <strong>{formatINR(d.price)}</strong> • ~{formatINR(d.estimatedTotalIfOrderedAlone)} est. payable • {d.estimatedEtaMinutes}m ETA
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addToCart(d.id, d.name)}
                    className="shrink-0 rounded-xl border border-cardamom-600/30 bg-white px-4 py-2 text-xs font-extrabold text-cardamom-700 hover:bg-cardamom-600 hover:text-white"
                  >
                    + ADD
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
