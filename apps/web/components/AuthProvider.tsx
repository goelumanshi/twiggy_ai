"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  apiFetch,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  type Address,
  type CartView,
  type UserProfile,
} from "@/lib/api";

interface AuthContextValue {
  user: UserProfile | null;
  addresses: Address[];
  cart: CartView | null;
  token: string | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  refreshCart: () => Promise<void>;
  loginWithToken: (token: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async (explicitToken?: string | null) => {
    const t = explicitToken !== undefined ? explicitToken : getStoredToken();
    if (!t) {
      setUser(null);
      setAddresses([]);
      return;
    }
    const data = await apiFetch<{ user: UserProfile; addresses: Address[] }>("/api/profile", {
      token: t,
    });
    setUser(data.user);
    setAddresses(data.addresses);
  }, []);

  const refreshCart = useCallback(async (explicitToken?: string | null) => {
    const t = explicitToken !== undefined ? explicitToken : getStoredToken();
    if (!t) {
      setCart(null);
      return;
    }
    try {
      const data = await apiFetch<CartView>("/api/cart", { token: t });
      setCart(data);
    } catch {
      // ignore transient errors
    }
  }, []);

  const createGuestSession = useCallback(async () => {
    const res = await apiFetch<{ token: string }>("/api/eval/token", {
      method: "POST",
      body: {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 600,
      },
      token: null,
    });
    setStoredToken(res.token);
    setToken(res.token);
    await Promise.all([refreshProfile(res.token), refreshCart(res.token)]);
  }, [refreshProfile, refreshCart]);

  useEffect(() => {
    const stored = getStoredToken();
    if (!stored) {
      createGuestSession()
        .catch(() => {
          setUser(null);
          setCart(null);
        })
        .finally(() => setLoading(false));
      return;
    }
    setToken(stored);
    Promise.all([refreshProfile(stored), refreshCart(stored)])
      .catch(async () => {
        clearStoredToken();
        try {
          await createGuestSession();
        } catch {
          setToken(null);
          setUser(null);
          setCart(null);
        }
      })
      .finally(() => setLoading(false));
  }, [refreshProfile, refreshCart, createGuestSession]);

  const loginWithToken = useCallback(
    async (newToken: string) => {
      setStoredToken(newToken);
      setToken(newToken);
      await Promise.all([refreshProfile(newToken), refreshCart(newToken)]);
    },
    [refreshProfile, refreshCart],
  );

  const logout = useCallback(async () => {
    try {
      const t = getStoredToken();
      if (t) {
        await apiFetch("/api/auth/logout", { method: "POST", token: t });
      }
    } catch {
      // ignore
    }
    clearStoredToken();
    setToken(null);
    setUser(null);
    setAddresses([]);
    setCart(null);
    // Spin up a clean guest browsing session immediately so the storefront stays rich
    try {
      await createGuestSession();
    } catch {
      // ignore
    }
  }, [createGuestSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        addresses,
        cart,
        token,
        loading,
        refreshProfile: () => refreshProfile(),
        refreshCart: () => refreshCart(),
        loginWithToken,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
