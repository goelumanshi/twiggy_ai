"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, ShieldCheck } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch } from "@/lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export default function LoginPage() {
  const router = useRouter();
  const { loginWithToken } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [diet, setDiet] = useState<"veg" | "jain" | "eggetarian" | "nonveg">("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [firebaseConfig, setFirebaseConfig] = useState<{
    enabled: boolean;
    config: {
      apiKey: string;
      authDomain: string;
      projectId: string;
      appId?: string;
      storageBucket?: string;
      messagingSenderId?: string;
    } | null;
  } | null>(null);
  const [googleConfig, setGoogleConfig] = useState<{ enabled: boolean; clientId: string | null } | null>(null);
  const gsiSlotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void apiFetch<NonNullable<typeof firebaseConfig>>("/api/auth/firebase/config", { token: null })
      .then((cfg) => setFirebaseConfig(cfg))
      .catch(() => setFirebaseConfig({ enabled: false, config: null }));
    void apiFetch<{ enabled: boolean; clientId: string | null }>("/api/auth/google/config", {
      token: null,
    })
      .then((cfg) => setGoogleConfig(cfg))
      .catch(() => setGoogleConfig({ enabled: false, clientId: null }));
  }, []);

  const loadScriptOnce = (src: string) =>
    new Promise<void>((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Could not load ${src}`));
      document.head.appendChild(s);
    });

  const handleGoogleSignIn = async () => {
    setError(null);

    // Preferred: Firebase Authentication (GoogleAuthProvider popup)
    if (firebaseConfig?.enabled && firebaseConfig.config) {
      try {
        setBusy(true);
        await loadScriptOnce("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
        await loadScriptOnce("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js");
        type FirebaseGlobal = {
          apps: unknown[];
          initializeApp: (cfg: Record<string, string>) => void;
          auth: {
            (): {
              signInWithPopup: (provider: unknown) => Promise<{
                user: { getIdToken: (force?: boolean) => Promise<string> };
              }>;
            };
            GoogleAuthProvider: new () => {
              setCustomParameters: (p: Record<string, string>) => void;
            };
          };
        };
        const fb = (window as unknown as { firebase?: FirebaseGlobal }).firebase;
        if (!fb) throw new Error("Firebase SDK failed to initialize.");
        if (!fb.apps.length) fb.initializeApp(firebaseConfig.config as Record<string, string>);
        const provider = new fb.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        const result = await fb.auth().signInWithPopup(provider);
        const idToken = await result.user.getIdToken(true);
        const auth = await apiFetch<{ token: string }>("/api/auth/firebase", {
          method: "POST",
          body: { idToken },
          token: null,
        });
        await loginWithToken(auth.token);
        router.push("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Firebase Google Sign-In failed.");
      } finally {
        setBusy(false);
      }
      return;
    }

    // Fallback: Direct Google Identity Services if GOOGLE_CLIENT_ID is configured
    if (!googleConfig?.enabled || !googleConfig.clientId) {
      setError(
        "Firebase Google Sign-In backend is ready, but Firebase keys are not set in .env yet. Add FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID, and FIREBASE_APP_ID to .env and restart the server.",
      );
      return;
    }
    try {
      setBusy(true);
      type GoogleIdApi = {
        initialize: (opts: {
          client_id: string;
          callback: (r: { credential: string }) => void;
          ux_mode?: string;
        }) => void;
        renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        prompt: () => void;
      };
      await loadScriptOnce("https://accounts.google.com/gsi/client");
      const idApi = (window as unknown as { google?: { accounts?: { id?: GoogleIdApi } } }).google?.accounts?.id;
      if (!idApi) throw new Error("Google Sign-In API unavailable.");
      idApi.initialize({
        client_id: googleConfig.clientId,
        ux_mode: "popup",
        callback: (resp) => {
          void (async () => {
            try {
              const auth = await apiFetch<{ token: string }>("/api/auth/google", {
                method: "POST",
                body: { credential: resp.credential },
                token: null,
              });
              await loginWithToken(auth.token);
              router.push("/");
            } catch (err) {
              setError(err instanceof Error ? err.message : "Google Sign-In failed.");
            } finally {
              setBusy(false);
            }
          })();
        },
      });
      if (gsiSlotRef.current) {
        gsiSlotRef.current.innerHTML = "";
        idApi.renderButton(gsiSlotRef.current, {
          theme: "outline",
          size: "large",
          width: 340,
          text: "continue_with",
          shape: "pill",
        });
      }
      idApi.prompt();
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start Google Sign-In.");
      setBusy(false);
    }
  };

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        const res = await apiFetch<{ token: string }>("/api/auth/login", {
          method: "POST",
          body: { email, password },
          token: null,
        });
        await loginWithToken(res.token);
      } else {
        const res = await apiFetch<{ token: string }>("/api/auth/signup", {
          method: "POST",
          body: {
            name,
            email,
            password,
            city,
            diet,
            allergens,
            deliveryAddress: deliveryAddress.trim() || undefined,
            defaultBudget: defaultBudget ? Number(defaultBudget) : undefined,
          },
          token: null,
        });
        await loginWithToken(res.token);
      }
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-12">
      <div className="rounded-2xl border border-ink/10 bg-white p-6 shadow-card sm:p-8">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-saffron-500 text-white">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-ink">
              {mode === "login" ? "Welcome back" : "Create your Twiggy profile"}
            </h1>
            <p className="text-xs text-muted">
              Your diet & allergen profile is enforced on every order.
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-sand p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === "login" ? "bg-white text-ink shadow-sm" : "text-muted"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === "signup" ? "bg-white text-ink shadow-sm" : "text-muted"
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5 text-sm">
          {mode === "signup" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Full name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Nair"
                className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya@example.com"
              className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Password</label>
            <input
              type="password"
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "At least 8 characters" : "••••••••"}
              className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Diet</label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as typeof diet)}
                    className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Delivery address
                </label>
                <input
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="e.g. 12th Main, Indiranagar"
                  className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Default budget (₹, optional)
                </label>
                <input
                  type="number"
                  min={50}
                  value={defaultBudget}
                  onChange={(e) => setDefaultBudget(e.target.value)}
                  placeholder="e.g. 400"
                  className="w-full rounded-xl border border-ink/15 bg-ivory px-3 py-2.5 outline-none focus:border-saffron-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">
                  Allergens to block
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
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
            </>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-saffron-500 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-saffron-600 disabled:opacity-50"
          >
            {busy
              ? "Please wait…"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3">
          <span className="h-px flex-1 bg-ink/10" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">or</span>
          <span className="h-px flex-1 bg-ink/10" />
        </div>

        <button
          type="button"
          onClick={() => void handleGoogleSignIn()}
          disabled={busy}
          className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-ink/15 bg-white py-2.5 text-sm font-semibold text-ink shadow-sm transition hover:bg-ivory disabled:opacity-50"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
            <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z" />
            <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z" />
            <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
          </svg>
          Continue with Google
        </button>
        <div ref={gsiSlotRef} className="mt-2 flex justify-center" />

        <div className="mt-5 flex items-start gap-2 rounded-xl bg-cardamom-50 p-3 text-[11px] text-cardamom-700">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Passwords are hashed with scrypt and unique random salts. External MCP clients
            can obtain isolated tokens via <code>POST /api/eval/token</code>.
          </span>
        </div>
      </div>
    </div>
  );
}
