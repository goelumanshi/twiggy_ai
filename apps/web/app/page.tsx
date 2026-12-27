"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  MapPin,
  Star,
  Sparkles,
  ShoppingBag,
  X,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CartPanel } from "@/components/CartPanel";
import { FoodHeroReel } from "@/components/FoodHeroReel";
import { ToolTrace } from "@/components/ToolTrace";
import { ConfirmOrderModal } from "@/components/ConfirmOrderModal";
import {
  ALL_CUISINES,
  API_URL,
  apiFetch,
  formatINR,
  getCuisineImage,
  type OrderPreview,
  type OrderRecord,
  type RestaurantCardData,
  type ToolTraceItem,
} from "@/lib/api";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceItem[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export default function ZomatoStyleHomePage() {
  const router = useRouter();
  const { user, cart, token, loading, refreshProfile, refreshCart } = useAuth();
  const [activeTab, setActiveTab] = useState<"delivery" | "genie">("delivery");
  const [restaurants, setRestaurants] = useState<RestaurantCardData[]>([]);
  const [restLoading, setRestLoading] = useState(true);
  const [selectedCuisine, setSelectedCuisine] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [minRating, setMinRating] = useState(false);
  const [spicyOnly, setSpicyOnly] = useState(false);
  const [under300, setUnder300] = useState(false);
  const [fast30, setFast30] = useState(false);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [selectedMenu, setSelectedMenu] = useState<{
    restaurant: RestaurantCardData;
    dishes: RestaurantCardData["matchingDishes"];
  } | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Genie state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const loadRestaurants = useCallback(async () => {
    if (!token || !user) return;
    setRestLoading(true);
    try {
      const params = new URLSearchParams({ city: user.city, limit: "24" });
      if (selectedCuisine) params.set("cuisine", selectedCuisine);
      if (searchQuery.trim()) params.set("query", searchQuery.trim());
      if (minRating) params.set("minRating", "4.0");
      if (spicyOnly) params.set("minSpiceLevel", "3");
      if (under300) params.set("maxBudget", "300");
      if (fast30) params.set("maxEtaMinutes", "30");
      const data = await apiFetch<{ restaurants: RestaurantCardData[] }>(
        `/api/restaurants?${params.toString()}`,
      );
      setRestaurants(data.restaurants);
    } catch {
      setRestaurants([]);
    } finally {
      setRestLoading(false);
    }
  }, [token, user, selectedCuisine, searchQuery, minRating, spicyOnly, under300, fast30]);

  useEffect(() => {
    loadRestaurants();
  }, [loadRestaurants]);

  const changeCity = async (city: string) => {
    await apiFetch("/api/profile", { method: "PATCH", body: { city } });
    await Promise.all([refreshProfile(), refreshCart()]);
  };

  const quickDiet = async (target: "veg" | "jain") => {
    if (!user) return;
    const next = user.diet === target ? "nonveg" : target;
    await apiFetch("/api/profile", { method: "PATCH", body: { diet: next } });
    await Promise.all([refreshProfile(), refreshCart()]);
    showToast(`Switched diet filter to ${next.toUpperCase()}`);
  };

  const openMenu = async (rest: RestaurantCardData) => {
    const data = await apiFetch<{
      restaurant: RestaurantCardData;
      dishes: RestaurantCardData["matchingDishes"];
    }>(`/api/restaurants/${rest.id}/menu`);
    setSelectedMenu(data);
  };

  const addDish = async (dishId: string, name: string) => {
    try {
      await apiFetch("/api/cart/items", { method: "POST", body: { dishId, quantity: 1 } });
      await refreshCart();
      showToast(`Added ${name} to cart`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not add dish.";
      if (msg.includes("replaceCart") && window.confirm(`${msg}\n\nClear cart and switch?`)) {
        await apiFetch("/api/cart/items", {
          method: "POST",
          body: { dishId, quantity: 1, replaceCart: true },
        });
        await refreshCart();
        showToast(`Switched cart & added ${name}`);
      } else {
        showToast(msg);
      }
    }
  };

  const sendGenie = async (textToSend?: string) => {
    const content = (textToSend ?? chatInput).trim();
    if (!content || sending || !token) return;
    setActiveTab("genie");
    setChatInput("");
    setSending(true);
    const aid = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content },
      { id: aid, role: "assistant", content: "Searching via MCP tools…" },
    ]);

    try {
      const res = await fetch(`${API_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ conversationId: conversationId ?? undefined, message: content }),
      });
      if (!res.ok || !res.body) throw new Error(`Chat unavailable (${res.status})`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let text = "";
      const trace: ToolTraceItem[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const f of parts) {
          const lines = f.split("\n");
          let ev = "message";
          let data = "";
          for (const l of lines) {
            if (l.startsWith("event:")) ev = l.slice(6).trim();
            if (l.startsWith("data:")) data += l.slice(5).trim();
          }
          if (!data) continue;
          const p = JSON.parse(data) as Record<string, unknown>;
          if (ev === "conversation" && typeof p.conversationId === "string") setConversationId(p.conversationId);
          if (ev === "tool_result" && p.entry) trace.push(p.entry as ToolTraceItem);
          if (ev === "cart_updated") await refreshCart();
          if (ev === "confirmation_required" && p.preview) setPreview(p.preview as OrderPreview);
          if (ev === "token" && typeof p.text === "string") {
            text += p.text;
            setMessages((prev) => prev.map((m) => (m.id === aid ? { ...m, content: text, toolTrace: [...trace] } : m)));
          }
          if (ev === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aid
                  ? { ...m, content: typeof p.reply === "string" ? p.reply : text, toolTrace: [...trace] }
                  : m,
              ),
            );
            await refreshCart();
          }
          if (ev === "error" && typeof p.message === "string") {
            setMessages((prev) => prev.map((m) => (m.id === aid ? { ...m, content: `⚠️ ${p.message}` } : m)));
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach Genie.";
      setMessages((prev) => prev.map((m) => (m.id === aid ? { ...m, content: `⚠️ ${msg}` } : m)));
    } finally {
      setSending(false);
    }
  };

  const handleOrderPlaced = async (order: OrderRecord) => {
    setPreview(null);
    await refreshCart();
    showToast(`Order placed from ${order.restaurantName}!`);
    router.push("/orders");
  };

  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="bg-white pb-24">
      {toast && (
        <div className="fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-lg bg-ink px-5 py-2.5 text-xs font-medium text-white shadow-card">
          {toast}
        </div>
      )}

      {/* Full-bleed Zomato-style animated food hero reel */}
      {activeTab === "delivery" && (
        <FoodHeroReel
          onOrderNow={() => {
            document.getElementById("delivery-anchor")?.scrollIntoView({ behavior: "smooth" });
          }}
          onVoiceOrder={() => {
            const voiceBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Open AI Voice Assistant"]');
            voiceBtn?.click();
          }}
        />
      )}

      {/* Zomato Unified Search Bar & Mode Tabs */}
      <div id="delivery-anchor" className="border-b border-[#f0f0f0] bg-white">
        <div className="mx-auto max-w-[1120px] px-5 pt-4">
          <div className="flex h-[50px] max-w-[700px] items-center gap-3 rounded-[10px] border border-[#e8e8e8] bg-white px-3 shadow-soft">
            <div className="flex min-w-[140px] items-center gap-1.5 border-r border-[#e8e8e8] pr-3">
              <MapPin className="h-4 w-4 shrink-0 text-saffron-500" />
              <select
                value={user?.city || "Bengaluru"}
                onChange={(e) => changeCity(e.target.value)}
                aria-label="Select city"
                className="w-full bg-transparent text-sm text-[#4f4f4f] outline-none"
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-1 items-center gap-2">
              <Search className="h-4 w-4 shrink-0 text-[#828282]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search for restaurant, cuisine or a dish"
                className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-[#9c9c9c]"
              />
            </div>
          </div>

          <div className="mt-4 flex items-center gap-10">
            <button
              type="button"
              onClick={() => setActiveTab("delivery")}
              className={`relative flex items-center gap-3 pb-3.5 text-[18px] font-medium transition ${
                activeTab === "delivery" ? "text-saffron-500" : "text-muted hover:text-ink"
              }`}
            >
              <span
                className={`grid h-12 w-12 place-items-center rounded-full text-xl ${
                  activeTab === "delivery" ? "bg-[#ede6ff]" : "bg-[#f4f4f4]"
                }`}
              >
                🛵
              </span>
              Delivery
              {activeTab === "delivery" && (
                <span className="absolute bottom-0 left-0 right-0 h-[3px] rounded-t bg-saffron-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("genie")}
              className={`relative flex items-center gap-3 pb-3.5 text-[18px] font-medium transition ${
                activeTab === "genie" ? "text-saffron-500" : "text-muted hover:text-ink"
              }`}
            >
              <span
                className={`grid h-12 w-12 place-items-center rounded-full text-xl ${
                  activeTab === "genie" ? "bg-saffron-50" : "bg-[#f4f4f4]"
                }`}
              >
                <Sparkles className={`h-5 w-5 ${activeTab === "genie" ? "text-saffron-500" : "text-muted"}`} />
              </span>
              Genie AI
              {activeTab === "genie" && (
                <span className="absolute bottom-0 left-0 right-0 h-[3px] rounded-t bg-saffron-500" />
              )}
            </button>
          </div>
        </div>
      </div>

      {activeTab === "delivery" ? (
        <>
          {/* Filter Pills */}
          <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-2.5 px-5 py-5">
            <Link href="/profile" className="rounded-lg border border-[#cfcfcf] bg-white px-3.5 py-2 text-[13px] text-[#828282] shadow-sm hover:text-ink">
              ⚙ Filters
            </Link>
            <button
              type="button"
              onClick={() => setMinRating((v) => !v)}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                minRating ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Rating: 4.0+
            </button>
            <button
              type="button"
              onClick={() => quickDiet("veg")}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                user?.diet === "veg" ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Pure Veg
            </button>
            <button
              type="button"
              onClick={() => quickDiet("jain")}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                user?.diet === "jain" ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Jain Friendly
            </button>
            <button
              type="button"
              onClick={() => setSpicyOnly((v) => !v)}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                spicyOnly ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Spicy
            </button>
            <button
              type="button"
              onClick={() => setUnder300((v) => !v)}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                under300 ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Under ₹300
            </button>
            <button
              type="button"
              onClick={() => setFast30((v) => !v)}
              className={`rounded-lg border px-3.5 py-2 text-[13px] transition ${
                fast30 ? "border-saffron-500 bg-saffron-500 text-white" : "border-[#cfcfcf] bg-white text-[#828282] hover:text-ink"
              }`}
            >
              Under 30 mins
            </button>
            {user && (
              <Link
                href="/profile"
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-cardamom-100 bg-cardamom-50 px-3 py-2 text-xs font-semibold text-cardamom-600"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Safe for {user.diet.toUpperCase()}
              </Link>
            )}
          </div>

          {/* Inspiration Band (#F8F8F8) */}
          <section className="bg-sand py-9">
            <div className="mx-auto max-w-[1120px] px-5">
              <h2 className="mb-6 text-[28px] font-medium tracking-tight text-ink">
                Inspiration for your first order
              </h2>
              <div className="flex gap-7 overflow-x-auto pb-2 no-scrollbar">
                {ALL_CUISINES.map((c) => {
                  const active = selectedCuisine === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setSelectedCuisine(active ? "" : c)}
                      className="flex shrink-0 flex-col items-center gap-2.5"
                    >
                      <img
                        src={getCuisineImage(c)}
                        alt={c}
                        className={`h-[144px] w-[144px] rounded-full object-cover shadow-soft transition hover:scale-105 ${
                          active ? "ring-[3px] ring-saffron-500 ring-offset-2" : ""
                        }`}
                      />
                      <span className={`text-[17px] font-medium ${active ? "text-saffron-500" : "text-[#363636]"}`}>
                        {c}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Collections */}
          <section className="mx-auto max-w-[1120px] px-5 pt-9">
            <h2 className="text-[28px] font-medium tracking-tight text-ink">Collections</h2>
            <p className="mt-1 text-[15px] text-muted">
              Curated safe food lists in {user?.city || "Bengaluru"}, verified for your dietary profile
            </p>
            <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
              {[
                { title: "Fiery Favorites Under ₹300", img: "/images/cuisine-chinese.jpg", fn: () => { setSpicyOnly(true); setUnder300(true); } },
                { title: "Lightning Fast (< 30 Mins)", img: "/images/cuisine-south-indian.jpg", fn: () => setFast30(true) },
                { title: "Verified Jain Delights", img: "/images/cuisine-healthy.jpg", fn: () => quickDiet("jain") },
                { title: "Top Rated Near You", img: "/images/hero-feast.jpg", fn: () => setMinRating(true) },
              ].map((col) => (
                <button
                  key={col.title}
                  type="button"
                  onClick={col.fn}
                  className="group relative h-[265px] overflow-hidden rounded-lg text-left"
                >
                  <img src={col.img} alt={col.title} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                  <div className="absolute bottom-3.5 left-4 right-4 text-white">
                    <div className="text-[17px] font-medium leading-snug">{col.title}</div>
                    <div className="mt-1 text-[13px] opacity-90">Explore ›</div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* 3-Column Restaurant Grid */}
          <section className="mx-auto max-w-[1120px] px-5 pt-10">
            <div className="mb-6 flex items-baseline justify-between">
              <h2 className="text-[28px] font-medium tracking-tight text-ink">
                {selectedCuisine ? `${selectedCuisine} in ${user?.city || "Bengaluru"}` : `Food Delivery Restaurants in ${user?.city || "Bengaluru"}`}
              </h2>
              {(selectedCuisine || minRating || spicyOnly || under300 || fast30 || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCuisine("");
                    setSearchQuery("");
                    setMinRating(false);
                    setSpicyOnly(false);
                    setUnder300(false);
                    setFast30(false);
                  }}
                  className="text-sm font-semibold text-saffron-500 hover:underline"
                >
                  Clear all
                </button>
              )}
            </div>

            {loading || restLoading ? (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-80 animate-pulse rounded-2xl bg-sand" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
                {restaurants.map((r) => {
                  const d = r.matchingDishes[0];
                  return (
                    <article
                      key={r.id}
                      className="group flex flex-col rounded-2xl border border-transparent bg-white p-2.5 transition hover:border-[#e8e8e8] hover:shadow-card"
                    >
                      <button
                        type="button"
                        onClick={() => openMenu(r)}
                        className="relative h-[220px] w-full overflow-hidden rounded-[14px] text-left"
                      >
                        <img
                          src={getCuisineImage(r.cuisine)}
                          alt={r.name}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                        <span className="absolute bottom-3.5 left-0 rounded-r bg-zblue px-2.5 py-0.5 text-xs font-semibold text-white shadow">
                          {r.priceBand >= 2 ? "FLAT ₹50 OFF" : "TWIGGY30 AUTO"}
                        </span>
                        <span className="absolute bottom-3.5 right-2.5 rounded bg-white/95 px-2 py-0.5 text-[11px] font-bold text-[#363636]">
                          {r.estimatedEtaRangeMinutes.min} min
                        </span>
                      </button>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openMenu(r)}
                          className="truncate text-[17px] font-semibold text-ink"
                        >
                          {r.name}
                        </button>
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-cardamom-600 px-1.5 py-0.5 text-xs font-bold text-white">
                          {r.rating.toFixed(1)} <Star className="h-2.5 w-2.5 fill-white" />
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between text-sm text-muted">
                        <span className="truncate">{r.cuisine} • {r.distanceKm.toFixed(1)} km</span>
                        <span className="shrink-0">{d ? `${formatINR(d.price)} for one` : ""}</span>
                      </div>

                      {d && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#f0f0f0] pt-2.5">
                          <span className="flex min-w-0 items-center gap-1.5 text-xs text-[#4f4f4f]">
                            <span
                              className={`h-2.5 w-2.5 shrink-0 rounded-sm ${
                                d.vegType === "veg" ? "bg-cardamom-600" : d.vegType === "egg" ? "bg-turmeric-700" : "bg-saffron-500"
                              }`}
                            />
                            <span className="truncate">{d.name}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => addDish(d.id, d.name)}
                            className="shrink-0 rounded-md border border-saffron-500 bg-saffron-50 px-3 py-1 text-xs font-bold text-saffron-500 transition hover:bg-saffron-500 hover:text-white"
                          >
                            Add +
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : (
        /* Dedicated Genie AI Studio */
        <section className="mx-auto max-w-[820px] px-5 py-8">
          <div className="overflow-hidden rounded-xl border border-[#e8e8e8] bg-white shadow-soft">
            <div className="flex items-center justify-between bg-saffron-500 px-6 py-4 text-white">
              <div>
                <h2 className="text-lg font-semibold">Genie AI Food Assistant</h2>
                <p className="text-xs opacity-90">Powered by Twiggy&apos;s live MCP tools — confirms before every order</p>
              </div>
              <button
                type="button"
                onClick={() => { setMessages([]); setConversationId(null); }}
                className="rounded-md border border-white/40 px-3 py-1.5 text-xs font-semibold"
              >
                New chat
              </button>
            </div>
            <div className="flex h-[400px] flex-col gap-3 overflow-y-auto bg-[#fafafa] p-5 scrollbar-thin">
              {messages.length === 0 && (
                <div className="max-w-[78%] rounded-xl border border-[#e8e8e8] bg-white px-4 py-3 text-sm text-ink">
                  Hi! Tell me what you&apos;re craving — diet, allergies, spice level, delivery time, or budget — and I&apos;ll find safe matches through MCP.
                </div>
              )}
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[78%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === "user"
                      ? "self-end bg-saffron-500 text-white"
                      : "self-start border border-[#e8e8e8] bg-white text-ink"
                  }`}
                >
                  {m.content}
                  {m.role === "assistant" && m.toolTrace && m.toolTrace.length > 0 && (
                    <ToolTrace items={m.toolTrace} />
                  )}
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
            <div className="flex flex-wrap gap-2 border-t border-[#f0f0f0] px-5 py-3">
              {["Order something spicy under ₹300 that arrives in 30 minutes", "Show me Jain-friendly dishes", "What is my cart total?"].map((p) => (
                <button key={p} type="button" onClick={() => sendGenie(p)} className="rounded-lg border border-[#cfcfcf] px-3 py-1.5 text-xs text-muted hover:text-ink">
                  {p}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); sendGenie(); }}
              className="flex gap-2.5 border-t border-[#e8e8e8] p-4"
            >
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="e.g. Order something spicy under ₹300 with no peanuts"
                className="h-11 flex-1 rounded-lg border border-[#cfcfcf] px-3.5 text-sm outline-none focus:border-saffron-500"
              />
              <button
                type="submit"
                disabled={sending || !chatInput.trim()}
                className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-saffron-500 px-5 text-sm font-semibold text-white hover:bg-saffron-600 disabled:opacity-50"
              >
                <Send className="h-4 w-4" /> Send
              </button>
            </form>
          </div>
        </section>
      )}

      {/* Sticky Bottom Cart Bar */}
      {itemCount > 0 && (
        <button
          type="button"
          onClick={() => setCartDrawerOpen(true)}
          className="fixed bottom-5 left-1/2 z-40 flex w-[min(640px,calc(100%-32px))] -translate-x-1/2 items-center justify-between rounded-xl bg-saffron-500 px-5 py-3.5 text-white shadow-lift transition hover:bg-saffron-600"
        >
          <div className="text-left">
            <div className="text-sm font-bold">
              {itemCount} item{itemCount > 1 ? "s" : ""} | {formatINR(cart?.pricing.finalPayable ?? 0)}
            </div>
            <div className="text-xs opacity-90">{cart?.restaurant?.name}</div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-sm font-bold">
            <ShoppingBag className="h-4 w-4" /> View Cart ›
          </span>
        </button>
      )}

      {/* Slide-Over Cart Drawer */}
      {cartDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={() => setCartDrawerOpen(false)}>
          <div className="h-full w-full max-w-[420px] bg-white p-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setCartDrawerOpen(false)}
              className="mb-2 ml-auto block rounded-full bg-[#f4f4f4] p-2 text-ink"
              aria-label="Close cart drawer"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="h-[calc(100%-48px)]">
              <CartPanel
                cart={cart}
                onCartChanged={refreshCart}
                onPreviewCreated={(p) => { setCartDrawerOpen(false); setPreview(p); }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Menu Modal */}
      {selectedMenu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" onClick={() => setSelectedMenu(null)}>
          <div className="flex max-h-[88vh] w-full max-w-[680px] flex-col overflow-hidden rounded-xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="relative h-48 shrink-0">
              <img src={getCuisineImage(selectedMenu.restaurant.cuisine)} alt={selectedMenu.restaurant.name} className="h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <button type="button" onClick={() => setSelectedMenu(null)} className="absolute right-3.5 top-3.5 rounded-full bg-white/95 p-2 text-ink">
                <X className="h-4 w-4" />
              </button>
              <div className="absolute bottom-4 left-5 text-white">
                <h3 className="text-2xl font-bold">{selectedMenu.restaurant.name}</h3>
                <p className="text-xs opacity-90">{selectedMenu.restaurant.cuisine} • {selectedMenu.dishes.length} safe dish(es)</p>
              </div>
            </div>
            <div className="flex-1 divide-y divide-[#f0f0f0] overflow-y-auto px-6 py-4 scrollbar-thin">
              {selectedMenu.dishes.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-4 py-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-sm ${d.vegType === "veg" ? "bg-cardamom-600" : d.vegType === "egg" ? "bg-turmeric-700" : "bg-saffron-500"}`} />
                      <strong className="text-[15px] text-ink">{d.name}</strong>
                      {d.jainFriendly && <span className="rounded bg-cardamom-50 px-1.5 py-0.5 text-[10px] font-bold text-cardamom-600">Jain</span>}
                    </div>
                    <div className="mt-1 text-xs text-muted">
                      <strong className="text-ink">{formatINR(d.price)}</strong> • est. {formatINR(d.estimatedTotalIfOrderedAlone)} total • {d.estimatedEtaMinutes} min
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addDish(d.id, d.name)}
                    className="shrink-0 rounded-md border border-saffron-500 bg-saffron-50 px-3.5 py-1.5 text-xs font-bold text-saffron-500 hover:bg-saffron-500 hover:text-white"
                  >
                    Add +
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmOrderModal preview={preview} onClose={() => setPreview(null)} onOrderPlaced={handleOrderPlaced} />
    </div>
  );
}
