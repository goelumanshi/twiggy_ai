"use client";

import React, { useState } from "react";
import { ShieldAlert, Clock, MapPin, X, CheckCircle2 } from "lucide-react";
import { apiFetch, formatINR, type OrderPreview, type OrderRecord } from "@/lib/api";

interface ConfirmOrderModalProps {
  preview: OrderPreview | null;
  onClose: () => void;
  onOrderPlaced: (order: OrderRecord) => void;
}

export function ConfirmOrderModal({
  preview,
  onClose,
  onOrderPlaced,
}: ConfirmOrderModalProps) {
  const [highValueAck, setHighValueAck] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!preview) return null;

  const needsHV = preview.requiresHighValueConfirmation;

  const handleConfirmPlace = async () => {
    setPlacing(true);
    setError(null);
    try {
      const order = await apiFetch<OrderRecord>("/api/orders", {
        method: "POST",
        body: {
          confirmationId: preview.confirmationId,
          highValueConfirmed: needsHV ? highValueAck : false,
        },
      });
      setHighValueAck(false);
      onOrderPlaced(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Order placement failed.");
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-order-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-ink/10 px-5 py-4">
          <h3 id="confirm-order-title" className="text-base font-bold text-ink">
            Confirm Your Order
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-sand hover:text-ink"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto p-5 text-sm">
          <div className="rounded-xl bg-sand/60 p-3.5">
            <div className="font-bold text-ink">{preview.restaurant?.name}</div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <MapPin className="h-3.5 w-3.5 text-saffron-500" />
              <span>{preview.deliveryOriginLabel}</span>
            </div>
            {preview.eta && (
              <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                <Clock className="h-3.5 w-3.5 text-saffron-500" />
                <span>Estimated arrival in ~{preview.eta.totalEtaMinutes} minutes</span>
              </div>
            )}
          </div>

          <ul className="divide-y divide-ink/10 rounded-xl border border-ink/10">
            {preview.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                <span>
                  <span className="font-semibold text-ink">{item.quantity}×</span> {item.name}
                </span>
                <span className="font-semibold text-ink">{formatINR(item.lineTotal)}</span>
              </li>
            ))}
          </ul>

          <div className="space-y-1.5 rounded-xl bg-ivory p-3.5 text-xs">
            <div className="flex justify-between text-muted">
              <span>Subtotal</span>
              <span className="text-ink">{formatINR(preview.pricing.subtotal)}</span>
            </div>
            {preview.pricing.discountAmount > 0 && (
              <div className="flex justify-between text-cardamom-700">
                <span>Discount ({preview.pricing.appliedCouponCode})</span>
                <span className="font-semibold">−{formatINR(preview.pricing.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-muted">
              <span>Packaging + Delivery</span>
              <span className="text-ink">
                {formatINR(preview.pricing.packagingFee + preview.pricing.deliveryFee)}
              </span>
            </div>
            <div className="flex justify-between text-muted">
              <span>GST (5%)</span>
              <span className="text-ink">{formatINR(preview.pricing.taxAmount)}</span>
            </div>
            <div className="mt-1.5 flex justify-between border-t border-ink/10 pt-2 text-base font-bold text-ink">
              <span>Final Payable</span>
              <span>{formatINR(preview.pricing.finalPayable)}</span>
            </div>
          </div>

          {needsHV && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
              <input
                type="checkbox"
                checked={highValueAck}
                onChange={(e) => setHighValueAck(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-saffron-500"
              />
              <div>
                <div className="flex items-center gap-1 font-bold">
                  <ShieldAlert className="h-4 w-4 text-amber-700" />
                  High-Value Order Confirmation (Over ₹2,000)
                </div>
                <p className="mt-0.5 text-amber-900">
                  I explicitly re-confirm placing this order totaling{" "}
                  <strong>{formatINR(preview.pricing.finalPayable)}</strong>.
                </p>
              </div>
            </label>
          )}

          <p className="text-[11px] text-muted">
            Confirmation token expires at{" "}
            {new Date(preview.confirmationExpiresAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}{" "}
            and is single-use.
          </p>

          {error && (
            <div className="rounded-xl bg-red-50 p-3 text-xs font-medium text-red-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex gap-3 border-t border-ink/10 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-ink/15 px-4 py-2.5 text-sm font-semibold text-ink hover:bg-sand"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={placing || (needsHV && !highValueAck)}
            onClick={handleConfirmPlace}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-cardamom-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-cardamom-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {placing ? "Placing Order…" : "Place Order"}
          </button>
        </div>
      </div>
    </div>
  );
}
