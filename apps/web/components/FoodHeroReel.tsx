"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Mic } from "lucide-react";

const SLIDES = [
  { src: "/images/hero-feast.jpg", alt: "Steaming Indian feast with biryani", caption: "Royal Hyderabadi Biryani Feast" },
  { src: "/images/cuisine-north-indian.jpg", alt: "Creamy Paneer Butter Masala & Naan", caption: "Paneer Butter Masala & Garlic Naan" },
  { src: "/images/cuisine-south-indian.jpg", alt: "Crispy Mysore Masala Dosa", caption: "Crispy Mysore Masala Dosa" },
  { src: "/images/cuisine-chinese.jpg", alt: "Spicy Indo-Chinese Chilli Paneer", caption: "Fiery Indo-Chinese Bowls" },
  { src: "/images/cuisine-street-food.jpg", alt: "Indian Street Food Spread", caption: "Mumbai Street Food Chaat" },
  { src: "/images/cuisine-seafood.jpg", alt: "Coastal Prawn Curry & Fish Fry", caption: "Coastal Seafood Platter" },
  { src: "/images/cuisine-desserts.jpg", alt: "Gulab Jamun and Saffron Rasmalai", caption: "Warm Gulab Jamun & Rasmalai" },
];

export function FoodHeroReel({
  onOrderNow,
  onVoiceOrder,
}: {
  onOrderNow: () => void;
  onVoiceOrder?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const sectionRef = React.useRef<HTMLElement>(null);

  useEffect(() => {
    let inView = true;
    let id: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (id || document.hidden || !inView) return;
      id = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), 4600);
    };
    const stop = () => {
      if (id) { clearInterval(id); id = null; }
    };
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVis);

    const observer =
      typeof IntersectionObserver !== "undefined" && sectionRef.current
        ? new IntersectionObserver((entries) => {
            inView = Boolean(entries[0]?.isIntersecting);
            if (inView) start();
            else stop();
          }, { threshold: 0.05 })
        : null;
    if (observer && sectionRef.current) observer.observe(sectionRef.current);

    start();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
      observer?.disconnect();
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-label="Featured dishes showcase"
      className="relative h-[86vh] min-h-[540px] max-h-[780px] w-full overflow-hidden bg-[#14110f]"
    >
      {/* Crossfading Ken Burns food slides */}
      {SLIDES.map((slide, i) => {
        const active = i === index;
        return (
          <div
            key={slide.src}
            className={`absolute inset-0 transition-opacity duration-[1200ms] ease-in-out ${
              active ? "opacity-100 z-[1]" : "opacity-0 z-0"
            }`}
          >
            <img
              src={slide.src}
              alt={slide.alt}
              loading={i === 0 ? "eager" : "lazy"}
              fetchPriority={i === 0 ? "high" : "auto"}
              decoding="async"
              className={`h-full w-full object-cover transition-transform duration-[5200ms] ease-out ${
                active ? "scale-[1.12] translate-x-1" : "scale-100"
              }`}
            />
          </div>
        );
      })}

      {/* Warm cinematic vignette overlay */}
      <div
        className="pointer-events-none absolute inset-0 z-[2]"
        style={{
          background:
            "radial-gradient(circle at center, rgba(16,12,10,0.42) 0%, rgba(16,12,10,0.68) 65%, rgba(16,12,10,0.84) 100%)",
        }}
      />

      {/* Top subtle gradient fade */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[2] h-28 bg-gradient-to-b from-black/55 to-transparent" />

      {/* Centered Zomato-style Brand Hero Copy */}
      <div className="relative z-[3] flex h-full flex-col items-center justify-center px-6 text-center text-white">
        <div className="text-[48px] font-black italic leading-none tracking-[-0.04em] drop-shadow-lg sm:text-[62px]">
          twiggy<span className="text-[#b49bff]">.</span>
        </div>

        <h1 className="mt-4 max-w-3xl text-3xl font-extrabold leading-tight tracking-tight drop-shadow sm:text-5xl md:text-[54px]">
          India&apos;s #1 AI food delivery app
        </h1>

        <p className="mt-3 max-w-xl text-sm font-medium text-white/90 drop-shadow sm:text-lg">
          Experience safe, voice-powered &amp; budget-aware ordering with Twiggy Genie
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOrderNow}
            className="inline-flex items-center gap-2 rounded-xl bg-[#8c6ff0] px-7 py-3.5 text-base font-bold text-white shadow-[0_10px_28px_rgba(124,92,230,0.48)] transition hover:scale-[1.03] hover:bg-[#7c5ce6]"
          >
            Order Now <ArrowRight className="h-4 w-4" />
          </button>

          {onVoiceOrder && (
            <button
              type="button"
              onClick={onVoiceOrder}
              className="inline-flex items-center gap-2 rounded-xl border border-white/40 bg-white/15 px-6 py-3.5 text-base font-semibold text-white backdrop-blur-md transition hover:bg-white/25"
            >
              <Mic className="h-4 w-4 text-[#c8b6ff]" />
              Order by Voice
            </button>
          )}
        </div>

        {/* Active dish pill */}
        <div className="mt-8 inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/30 px-4 py-1.5 text-xs font-semibold text-white/95 backdrop-blur-md">
          <span className="h-2 w-2 rounded-full bg-[#b49bff] animate-pulse" />
          <span>Now featuring: {SLIDES[index]?.caption}</span>
        </div>

        {/* Progress bars */}
        <div className="mt-4 flex items-center gap-2">
          {SLIDES.map((s, i) => (
            <button
              key={s.src}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Show ${s.caption}`}
              className={`h-1 rounded-full transition-all duration-500 ${
                i === index ? "w-9 bg-white" : "w-3 bg-white/40 hover:bg-white/70"
              }`}
            />
          ))}
        </div>
      </div>

      {/* Animated scroll-down chevron */}
      <button
        type="button"
        onClick={onOrderNow}
        aria-label="Scroll down to restaurants"
        className="absolute bottom-5 left-1/2 z-[3] flex -translate-x-1/2 flex-col items-center gap-0.5 text-[11px] font-semibold tracking-wider text-white/85 uppercase animate-bounce"
      >
        <span>Scroll down</span>
        <ChevronDown className="h-4 w-4" />
      </button>
    </section>
  );
}
