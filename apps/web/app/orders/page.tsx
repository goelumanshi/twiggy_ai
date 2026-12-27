"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, CheckCircle2, Clock, XCircle, ReceiptText } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, formatINR, type OrderRecord } from "@/lib/api";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export default function OrdersPage() {
  const { user, token } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<{ orders: OrderRecord[] }>("/api/orders");
      setOrders(data.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadOrders();
    const timer = setInterval(loadOrders, 4000);
    return () => clearInterval(timer);
  }, [loadOrders]);

  const handleCancel = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      await apiFetch(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        body: { reason: "Cancelled by user from order history" },
      });
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel order.");
    } finally {
      setBusyId(null);
    }
  };

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <p className="text-sm text-muted">Sign in to view your order history and live tracking.</p>
        <Link href="/login" className="mt-4 inline-block rounded-xl bg-saffron-500 px-5 py-2.5 text-sm font-bold text-white">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Order History & Tracking</h1>
          <p className="mt-1 text-xs text-muted">
            Live lifecycle updates auto-refresh every 4 seconds. Cancelled orders are retained here but excluded from personalization.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOrders}
          className="inline-flex items-center gap-1.5 rounded-xl border border-ink/15 bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-sand"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="mt-4 rounded-xl bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 space-y-4">
          <div className="h-44 animate-pulse rounded-2xl bg-sand" />
          <div className="h-44 animate-pulse rounded-2xl bg-sand" />
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-8 flex flex-col items-center rounded-2xl border border-ink/10 bg-white p-12 text-center shadow-soft">
          <ReceiptText className="h-10 w-10 text-muted" />
          <p className="mt-3 text-sm font-bold text-ink">No orders yet</p>
          <p className="mt-1 text-xs text-muted">Ask Genie or browse restaurants to place your first order.</p>
          <Link href="/" className="mt-4 rounded-xl bg-saffron-500 px-4 py-2 text-xs font-bold text-white">
            Open Genie Chat
          </Link>
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {orders.map((ord) => {
            const currentIdx = STEPS.indexOf(ord.status);
            const isCancelled = ord.status === "CANCELLED";
            return (
              <article
                key={ord.orderId}
                className="rounded-2xl border border-ink/10 bg-white p-5 shadow-soft"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-ink">{ord.restaurantName}</h2>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          isCancelled
                            ? "bg-red-50 text-red-700"
                            : ord.status === "DELIVERED"
                              ? "bg-cardamom-50 text-cardamom-700"
                              : "bg-saffron-50 text-saffron-600"
                        }`}
                      >
                        {ord.status.replace(/_/g, " ")}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-muted">
                      {ord.orderId} • {new Date(ord.placedAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-extrabold text-ink">
                      {formatINR(ord.finalPayable)}
                    </div>
                    {ord.discountAmount > 0 && (
                      <div className="text-[11px] font-semibold text-cardamom-700">
                        Saved {formatINR(ord.discountAmount)} ({ord.appliedCouponCode})
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress Stepper */}
                {isCancelled ? (
                  <div className="mt-4 flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>Cancelled: {ord.cancellationReason || "Cancelled by user"}</span>
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-5 gap-1.5">
                    {STEPS.map((step, i) => {
                      const done = i <= currentIdx;
                      return (
                        <div key={step} className="text-center">
                          <div
                            className={`h-1.5 rounded-full transition ${
                              done ? "bg-cardamom-600" : "bg-sand"
                            }`}
                          />
                          <span
                            className={`mt-1 block text-[10px] font-semibold ${
                              done ? "text-cardamom-700" : "text-muted"
                            }`}
                          >
                            {step.replace(/_/g, " ")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <ul className="mt-4 space-y-1 border-t border-ink/10 pt-3 text-xs text-ink">
                  {ord.items.map((it, idx) => (
                    <li key={`${it.dishId}-${idx}`} className="flex justify-between">
                      <span>
                        <strong>{it.quantity}×</strong> {it.name}
                      </span>
                      <span className="text-muted">{formatINR(it.lineTotal)}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 pt-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    {ord.status === "DELIVERED" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-cardamom-600" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-saffron-500" />
                    )}
                    {ord.deliveryAddress} • Est. ETA {ord.estimatedEtaMinutes}m
                  </span>
                  {ord.canCancel && (
                    <button
                      type="button"
                      disabled={busyId === ord.orderId}
                      onClick={() => handleCancel(ord.orderId)}
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      {busyId === ord.orderId ? "Cancelling…" : "Cancel order"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
