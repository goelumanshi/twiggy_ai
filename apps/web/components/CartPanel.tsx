"use client";

import React, { useState } from "react";
import {
  ShoppingBag,
  Clock,
  Tag,
  Minus,
  Plus,
  Trash2,
  AlertTriangle,
  ShieldCheck,
  CheckCircle2,
  Store,
  Sparkles,
} from "lucide-react";
import { apiFetch, formatINR, getCuisineImage, type CartView, type OrderPreview } from "@/lib/api";

interface CartPanelProps {
  cart: CartView | null;
  onCartChanged: () => Promise<void>;
  onPreviewCreated: (preview: OrderPreview) => void;
}

export function CartPanel({ cart, onCartChanged, onPreviewCreated }: CartPanelProps) {
  const [couponInput, setCouponInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleQty = async (itemId: string, nextQty: number) => {
    setBusy(true);
    setError(null);
    try {
      if (nextQty <= 0) {
        await apiFetch(`/api/cart/items/${itemId}`, { method: "DELETE" });
      } else {
        await apiFetch(`/api/cart/items/${itemId}`, {
          method: "PATCH",
          body: { quantity: nextQty },
        });
      }
      await onCartChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update cart.");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/cart", {
        method: "PATCH",
        body: { couponCode: couponInput.trim() || null },
      });
      await onCartChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply coupon.");
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const preview = await apiFetch<OrderPreview>("/api/orders/preview", {
        method: "POST",
        body: {},
      });
      onPreviewCreated(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to preview order.");
    } finally {
      setBusy(false);
    }
  };

  const isEmpty = !cart || cart.items.length === 0;

  return (
    <aside
      className="flex h-full flex-col overflow-hidden rounded-3xl border border-ink/8 bg-white shadow-card"
      aria-label="Live cart"
    >
      <div className="flex items-center justify-between bg-gradient-to-r from-ink to-[#2F2520] px-5 py-4 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-saffron-500">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold leading-none">Your Cart</h2>
            <p className="mt-1 text-[11px] text-white/70">
              {isEmpty ? "Ready for your cravings" : `${cart.items.reduce((s, i) => s + i.quantity, 0)} item(s) • Live bill`}
            </p>
          </div>
        </div>
        {!isEmpty && cart.eta && (
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold">
            <Clock className="h-3 w-3 text-saffron-400" />
            {cart.eta.totalEtaMinutes}m
          </span>
        )}
      </div>

      {isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          <img
            src="/images/cuisine-south-indian.jpg"
            alt="Fresh Indian food"
            className="h-28 w-28 rounded-3xl object-cover shadow-soft ring-4 ring-sand"
          />
          <p className="mt-4 text-sm font-extrabold text-ink">Good food is one tap away</p>
          <p className="mt-1 max-w-[230px] text-xs leading-relaxed text-muted">
            Tap <strong>+ Add</strong> on any restaurant dish, or ask Genie to build a safe meal under your budget.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto p-4 scrollbar-thin">
            {cart.restaurant && (
              <div className="flex items-center gap-3 rounded-2xl bg-sand/60 p-2.5">
                <img
                  src={getCuisineImage(cart.restaurant.cuisine)}
                  alt={cart.restaurant.cuisine}
                  className="h-12 w-12 shrink-0 rounded-xl object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
                    <Store className="h-3.5 w-3.5 shrink-0 text-saffron-500" />
                    <span className="truncate">{cart.restaurant.name}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    {cart.restaurant.cuisine} • {cart.restaurant.distanceKm.toFixed(1)} km away
                  </div>
                </div>
              </div>
            )}

            {cart.safetyWarnings.length > 0 && (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Safety Check Failed
                </div>
                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                  {cart.safetyWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <ul className="space-y-2.5">
              {cart.items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-ink/8 bg-ivory/60 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                          item.vegType === "veg"
                            ? "border-cardamom-600"
                            : item.vegType === "egg"
                              ? "border-turmeric-700"
                              : "border-red-600"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            item.vegType === "veg"
                              ? "bg-cardamom-600"
                              : item.vegType === "egg"
                                ? "bg-turmeric-700"
                                : "bg-red-600"
                          }`}
                        />
                      </span>
                      <span className="truncate text-xs font-bold text-ink">{item.name}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                      <span>{formatINR(item.unitPrice)}</span>
                      {item.jainFriendly && (
                        <span className="rounded-full bg-cardamom-50 px-1.5 py-0.2 text-[9px] font-bold text-cardamom-700">
                          JAIN
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <div className="inline-flex items-center rounded-xl border border-cardamom-600/25 bg-white shadow-sm">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.id, item.quantity - 1)}
                        className="px-2 py-1 text-cardamom-700 hover:bg-cardamom-50 rounded-l-xl disabled:opacity-40"
                        aria-label={`Decrease ${item.name}`}
                      >
                        {item.quantity === 1 ? <Trash2 className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                      </button>
                      <span className="min-w-[22px] text-center text-xs font-extrabold text-cardamom-700">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.id, item.quantity + 1)}
                        className="px-2 py-1 text-cardamom-700 hover:bg-cardamom-50 rounded-r-xl disabled:opacity-40"
                        aria-label={`Increase ${item.name}`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="text-xs font-extrabold text-ink">{formatINR(item.lineTotal)}</span>
                  </div>
                </li>
              ))}
            </ul>

            <form onSubmit={handleApplyCoupon} className="flex gap-2">
              <div className="relative flex-1">
                <Tag className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-saffron-500" />
                <input
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value)}
                  placeholder="Apply coupon (BLR40)"
                  className="w-full rounded-xl border border-dashed border-ink/20 bg-ivory py-2 pl-8 pr-3 text-xs font-semibold uppercase outline-none focus:border-saffron-500"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-sand px-3.5 py-2 text-xs font-bold text-ink hover:bg-saffron-50 hover:text-saffron-600 disabled:opacity-50"
              >
                Apply
              </button>
            </form>

            {cart.pricing.discountAmount > 0 && (
              <div className="flex items-center gap-2 rounded-2xl bg-cardamom-50 px-3 py-2.5 text-xs font-bold text-cardamom-700">
                <Sparkles className="h-4 w-4 shrink-0" />
                <span>
                  Yay! Saving {formatINR(cart.pricing.discountAmount)} with {cart.pricing.appliedCouponCode}
                </span>
              </div>
            )}

            {cart.pricing.couponError && (
              <p className="text-xs font-medium text-red-600">{cart.pricing.couponError}</p>
            )}

            <div className="space-y-1.5 rounded-2xl border border-ink/8 bg-ivory p-3.5 text-xs">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-muted mb-2">
                Bill Details
              </div>
              <div className="flex justify-between text-muted">
                <span>Item total</span>
                <span className="font-semibold text-ink">{formatINR(cart.pricing.subtotal)}</span>
              </div>
              {cart.pricing.discountAmount > 0 && (
                <div className="flex justify-between text-cardamom-700">
                  <span>Promo discount</span>
                  <span className="font-bold">−{formatINR(cart.pricing.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-muted">
                <span>Restaurant packaging</span>
                <span className="text-ink">{formatINR(cart.pricing.packagingFee)}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Delivery fee</span>
                <span className={cart.pricing.deliveryFee === 0 ? "font-bold text-cardamom-700" : "text-ink"}>
                  {cart.pricing.deliveryFee === 0 ? "FREE" : formatINR(cart.pricing.deliveryFee)}
                </span>
              </div>
              <div className="flex justify-between text-muted">
                <span>GST (5%)</span>
                <span className="text-ink">{formatINR(cart.pricing.taxAmount)}</span>
              </div>
              <div className="mt-2 flex justify-between border-t border-ink/10 pt-2.5 text-sm font-extrabold text-ink">
                <span>To Pay</span>
                <span>{formatINR(cart.pricing.finalPayable)}</span>
              </div>
            </div>

            {cart.pricing.applicableBudget !== null && (
              <div
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${
                  cart.pricing.withinBudget
                    ? "bg-cardamom-50 text-cardamom-700"
                    : "bg-red-50 text-red-700"
                }`}
              >
                {cart.pricing.withinBudget ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {cart.pricing.withinBudget
                    ? `Within your ${formatINR(cart.pricing.applicableBudget)} budget`
                    : `Over budget (${formatINR(cart.pricing.applicableBudget)}) by ${formatINR(Math.abs(cart.pricing.budgetDelta ?? 0))}`}
                </span>
              </div>
            )}

            {cart.pricing.requiresHighValueConfirmation && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  Over <strong>₹2,000</strong> — extra confirmation required before placing.
                </span>
              </div>
            )}

            {error && (
              <p className="rounded-xl bg-red-50 p-2.5 text-xs font-medium text-red-700">{error}</p>
            )}
          </div>

          <div className="border-t border-ink/8 bg-white p-4">
            <button
              type="button"
              disabled={busy || cart.safetyWarnings.length > 0 || !cart.pricing.withinBudget}
              onClick={handlePreview}
              className="flex w-full items-center justify-between rounded-2xl bg-gradient-to-r from-saffron-500 to-saffron-400 px-5 py-3.5 text-sm font-extrabold text-white shadow-lift transition hover:from-saffron-600 hover:to-saffron-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{busy ? "Checking…" : formatINR(cart.pricing.finalPayable)}</span>
              <span>Proceed to Confirm →</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
