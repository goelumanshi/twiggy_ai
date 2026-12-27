"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MapPin, ShieldCheck, ShoppingBag, LogOut } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { VoiceAssistant } from "./VoiceAssistant";

const NAV_ITEMS = [
  { href: "/", label: "Delivery" },
  { href: "/restaurants", label: "Restaurants" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Safety & MCP" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, cart, logout } = useAuth();
  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <header className="sticky top-0 z-30 border-b border-[#f0f0f0] bg-white">
        <div className="mx-auto flex h-[74px] max-w-[1120px] items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-baseline gap-1.5">
              <span className="text-[28px] font-black italic tracking-tighter text-ink leading-none">
                twiggy<span className="text-saffron-500">.</span>
              </span>
              <span className="rounded bg-saffron-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-saffron-500">
                genie
              </span>
            </Link>

            {user && (
              <Link
                href="/profile"
                className="hidden items-center gap-2 rounded-lg border border-[#e8e8e8] bg-white px-3 py-2 text-xs text-ink shadow-soft transition hover:border-saffron-400 md:flex"
              >
                <MapPin className="h-3.5 w-3.5 text-saffron-500" />
                <span className="font-medium">{user.city}</span>
                <span className="text-[#e0e0e0]">|</span>
                <ShieldCheck className="h-3.5 w-3.5 text-cardamom-600" />
                <span className="font-semibold uppercase text-cardamom-600">{user.diet}</span>
              </Link>
            )}
          </div>

          <nav className="flex items-center gap-6" aria-label="Primary navigation">
            {NAV_ITEMS.map(({ href, label }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`relative py-2 text-[15px] transition ${
                    active ? "font-semibold text-saffron-500" : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                  {active && (
                    <span className="absolute -bottom-[21px] left-0 right-0 h-[3px] rounded-t bg-saffron-500" />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e8e8e8] bg-white px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-saffron-500 hover:text-saffron-500"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Cart</span>
              <span className="rounded-full bg-saffron-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {itemCount}
              </span>
            </Link>
            {user && !user.isEvalUser ? (
              <button
                onClick={async () => {
                  await logout();
                  router.push("/");
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e8e8e8] text-muted hover:text-ink"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <Link
                href="/login"
                className="text-sm font-medium text-muted hover:text-ink"
              >
                Log in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>
      <VoiceAssistant />
    </div>
  );
}
