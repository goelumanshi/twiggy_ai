"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  Sparkles,
  Trash2,
  RefreshCw,
  MapPin,
  Terminal,
  Check,
  Copy,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { API_URL, MCP_URL, apiFetch } from "@/lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

interface PrefState {
  enabled: boolean;
  preferences: {
    preferredCuisines: string[];
    preferredDishes: string[];
    preferredSpiceLevel: string | null;
    preferredPriceRange: { min: number; max: number } | null;
    typicalOrderValue: number | null;
    aiSummary: string | null;
    analyzedOrderCount: number;
    lastUpdated: string;
  } | null;
}

export default function ProfilePage() {
  const { user, addresses, refreshProfile } = useAuth();
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<"veg" | "jain" | "eggetarian" | "nonveg">("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [prefs, setPrefs] = useState<PrefState | null>(null);
  const [newAddrLabel, setNewAddrLabel] = useState("");
  const [newAddrLine, setNewAddrLine] = useState("");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadPrefs = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiFetch<PrefState>("/api/personalization");
      setPrefs(data);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      setCity(user.city);
      setDiet(user.diet);
      setAllergens(user.allergens);
      setDefaultBudget(user.defaultBudget ? String(user.defaultBudget) : "");
      setDeliveryAddress(user.deliveryAddress || "");
      loadPrefs();
    }
  }, [user, loadPrefs]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    await apiFetch("/api/profile", {
      method: "PATCH",
      body: {
        city,
        diet,
        allergens,
        defaultBudget: defaultBudget ? Number(defaultBudget) : null,
        deliveryAddress: deliveryAddress.trim() || null,
      },
    });
    await refreshProfile();
    setSavedMsg("Profile updated and enforced immediately.");
    setTimeout(() => setSavedMsg(null), 3000);
  };

  const handleTogglePersonalization = async () => {
    if (!prefs) return;
    const next = await apiFetch<PrefState>("/api/personalization", {
      method: "PATCH",
      body: { enabled: !prefs.enabled },
    });
    setPrefs(next);
    await refreshProfile();
  };

  const handleResetPrefs = async () => {
    const next = await apiFetch<PrefState>("/api/personalization", {
      method: "DELETE",
    });
    setPrefs(next);
  };

  const handleRefreshPrefs = async () => {
    const next = await apiFetch<PrefState>("/api/personalization/refresh", {
      method: "POST",
    });
    setPrefs(next);
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAddrLabel.trim() || !newAddrLine.trim()) return;
    await apiFetch("/api/addresses", {
      method: "POST",
      body: { label: newAddrLabel.trim(), line1: newAddrLine.trim(), city, isDefault: true },
    });
    setNewAddrLabel("");
    setNewAddrLine("");
    await refreshProfile();
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: MCP_URL,
          headers: { Authorization: "Bearer YOUR_TOKEN" },
        },
      },
    },
    null,
    2,
  );

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16">
        <div className="rounded-2xl border border-ink/10 bg-white p-6 shadow-soft">
          <h1 className="text-xl font-bold text-ink">Connect External MCP Clients</h1>
          <p className="mt-2 text-xs text-muted">
            Sign in to edit your profile, or call <code>POST {API_URL}/api/eval/token</code> directly to obtain a fresh isolated Bearer token.
          </p>
          <pre className="mt-4 overflow-x-auto rounded-xl bg-ink p-4 text-xs text-ivory">
            {mcpSnippet}
          </pre>
          <Link href="/login" className="mt-4 inline-block rounded-xl bg-saffron-500 px-5 py-2.5 text-sm font-bold text-white">
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Profile, Safety & MCP</h1>
          <p className="mt-1 text-xs text-muted">Signed in as {user.email}</p>
        </div>
        {savedMsg && (
          <div className="rounded-xl bg-cardamom-50 px-3 py-2 text-xs font-bold text-cardamom-700">
            {savedMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Safety & Profile Form */}
        <form
          onSubmit={handleSaveProfile}
          className="space-y-4 rounded-2xl border border-ink/10 bg-white p-5 shadow-soft"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <ShieldCheck className="h-4 w-4 text-cardamom-600" />
            Dietary & Allergen Profile
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Diet</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as typeof diet)}
                className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
              >
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-veg</option>
              </select>
            </div>
          </div>

          <div className="text-sm">
            <label className="mb-1 block text-xs font-semibold text-ink">Default Budget (₹)</label>
            <input
              type="number"
              value={defaultBudget}
              onChange={(e) => setDefaultBudget(e.target.value)}
              placeholder="No default cap"
              className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
            />
          </div>

          <div className="text-sm">
            <label className="mb-1 block text-xs font-semibold text-ink">Delivery Address Note</label>
            <input
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="e.g. Indiranagar 100ft Rd, Bengaluru"
              className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-ink">Restricted Allergens</label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setAllergens((prev) =>
                        prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                      )
                    }
                    className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition ${
                      active
                        ? "bg-red-600 text-white"
                        : "border border-ink/15 bg-ivory text-muted hover:text-ink"
                    }`}
                  >
                    {a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-saffron-500 py-2.5 text-sm font-bold text-white hover:bg-saffron-600"
          >
            Save Profile
          </button>
        </form>

        {/* Opt-in Personalization Card */}
        <div className="space-y-4 rounded-2xl border border-ink/10 bg-white p-5 shadow-soft">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-ink">
              <Sparkles className="h-4 w-4 text-saffron-500" />
              Personalized Food Recommendations
            </div>
            <button
              type="button"
              onClick={handleTogglePersonalization}
              role="switch"
              aria-checked={Boolean(prefs?.enabled)}
              className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                prefs?.enabled
                  ? "bg-cardamom-600 text-white"
                  : "bg-sand text-muted"
              }`}
            >
              {prefs?.enabled ? "Enabled" : "Disabled (opt-in)"}
            </button>
          </div>
          <p className="text-xs text-muted">
            When enabled, Genie learns strictly from your <strong>delivered</strong> orders.
            Cancelled orders are ignored, and historical tastes never override current diet, allergen, or budget rules.
          </p>

          {prefs?.preferences ? (
            <div className="space-y-2.5 rounded-xl bg-ivory p-3.5 text-xs">
              {prefs.preferences.aiSummary && (
                <p className="leading-relaxed text-ink">{prefs.preferences.aiSummary}</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {prefs.preferences.preferredCuisines.map((c) => (
                  <span key={c} className="rounded-full bg-saffron-50 px-2.5 py-0.5 font-semibold text-saffron-600">
                    {c}
                  </span>
                ))}
                {prefs.preferences.preferredSpiceLevel && (
                  <span className="rounded-full bg-sand px-2.5 py-0.5 font-semibold text-ink">
                    Spice: {prefs.preferences.preferredSpiceLevel}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-muted">
                Analyzed {prefs.preferences.analyzedOrderCount} delivered order(s) • Typical order ₹
                {prefs.preferences.typicalOrderValue ?? "—"}
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-sand/50 p-4 text-xs text-muted">
              No inferred preference history stored yet.
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleRefreshPrefs}
              disabled={!prefs?.enabled}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-ink/15 py-2 text-xs font-semibold text-ink hover:bg-sand disabled:opacity-40"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-analyze
            </button>
            <button
              type="button"
              onClick={handleResetPrefs}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              <Trash2 className="h-3.5 w-3.5" /> Reset history
            </button>
          </div>
        </div>
      </div>

      {/* Saved Addresses */}
      <div className="rounded-2xl border border-ink/10 bg-white p-5 shadow-soft">
        <div className="flex items-center gap-2 text-sm font-bold text-ink">
          <MapPin className="h-4 w-4 text-saffron-500" />
          Saved Addresses
        </div>
        {addresses.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {addresses.map((a) => (
              <div key={a.id} className="rounded-xl border border-ink/10 bg-ivory p-3 text-xs">
                <div className="font-bold text-ink">{a.label}</div>
                <div className="text-muted">
                  {a.line1}, {a.city}
                </div>
              </div>
            ))}
          </div>
        )}
        <form onSubmit={handleAddAddress} className="mt-3 flex flex-wrap gap-2 text-xs">
          <input
            value={newAddrLabel}
            onChange={(e) => setNewAddrLabel(e.target.value)}
            placeholder="Label (Home / Office)"
            className="rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
          />
          <input
            value={newAddrLine}
            onChange={(e) => setNewAddrLine(e.target.value)}
            placeholder="Full street address"
            className="flex-1 rounded-xl border border-ink/15 bg-ivory px-3 py-2 outline-none focus:border-saffron-500"
          />
          <button
            type="submit"
            className="rounded-xl bg-ink px-4 py-2 font-bold text-white hover:bg-ink/90"
          >
            Add Address
          </button>
        </form>
      </div>

      {/* MCP Connection Guide */}
      <div className="rounded-2xl border border-ink/10 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <Terminal className="h-4 w-4 text-saffron-500" />
            Connect External MCP Assistants
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(mcpSnippet);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-ink/15 px-2.5 py-1 text-xs font-semibold text-ink hover:bg-sand"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-cardamom-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Endpoint: <code>{MCP_URL}</code> (Streamable HTTP). Obtain an isolated evaluation token via{" "}
          <code>POST {API_URL}/api/eval/token</code>.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-ink p-4 text-xs text-ivory">
          {mcpSnippet}
        </pre>
      </div>
    </div>
  );
}
