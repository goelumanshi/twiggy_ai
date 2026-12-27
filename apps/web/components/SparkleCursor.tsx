"use client";

import React, { useEffect, useRef } from "react";

interface Sparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  decay: number;
  rot: number;
  vrot: number;
  color: string;
  isStar: boolean;
}

const COLORS = ["#7c5ce6", "#a78bfa", "#d8b4fe", "#f0abfc", "#f5f3ff"];

export function SparkleCursor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const sparkles: Sparkle[] = [];
    let mouseX = -100;
    let mouseY = -100;
    let ringX = -100;
    let ringY = -100;
    let visible = false;
    let hovering = false;
    let lastSpawnX = -100;
    let lastSpawnY = -100;

    const spawn = (x: number, y: number, burst = false) => {
      const count = burst ? 9 : 1;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = burst ? 0.6 + Math.random() * 2.1 : 0.15 + Math.random() * 0.65;
        sparkles.push({
          x: x + (Math.random() - 0.5) * (burst ? 6 : 10),
          y: y + (Math.random() - 0.5) * (burst ? 6 : 10),
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (burst ? 0.2 : 0.28),
          size: (burst ? 3.2 : 2.2) + Math.random() * 3.4,
          life: 1,
          decay: 0.009 + Math.random() * 0.008,
          rot: Math.random() * Math.PI,
          vrot: (Math.random() - 0.5) * 0.08,
          color: COLORS[Math.floor(Math.random() * COLORS.length)] ?? "#a78bfa",
          isStar: Math.random() < 0.62,
        });
      }
      if (sparkles.length > 140) sparkles.splice(0, sparkles.length - 140);
    };

    const drawStar = (cx: number, cy: number, r: number, rot: number, color: string, alpha: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      // Fast glow circle instead of expensive per-particle shadowBlur
      ctx.globalAlpha = alpha * 0.35;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const aMid = a + Math.PI / 4;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.lineTo(Math.cos(aMid) * r * 0.28, Math.sin(aMid) * r * 0.28);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const onMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (!visible) {
        ringX = mouseX;
        ringY = mouseY;
        visible = true;
      }
      const target = e.target as HTMLElement | null;
      hovering = Boolean(target?.closest?.("a, button, input, select, textarea, [role='button']"));
      const dx = mouseX - lastSpawnX;
      const dy = mouseY - lastSpawnY;
      if (dx * dx + dy * dy >= 64) {
        spawn(mouseX, mouseY, false);
        lastSpawnX = mouseX;
        lastSpawnY = mouseY;
      }
    };

    const onDown = (e: MouseEvent) => spawn(e.clientX, e.clientY, true);
    const onLeave = () => {
      visible = false;
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mousedown", onDown, { passive: true });
    window.addEventListener("mouseleave", onLeave);

    let raf = 0;
    let twinkleT = 0;

    const tick = () => {
      raf = requestAnimationFrame(tick);
      twinkleT += 0.09;
      ctx.clearRect(0, 0, w, h);

      for (let i = sparkles.length - 1; i >= 0; i--) {
        const s = sparkles[i]!;
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.008;
        s.rot += s.vrot;
        s.life -= s.decay;
        if (s.life <= 0) {
          sparkles.splice(i, 1);
          continue;
        }
        const twinkle = 0.72 + 0.28 * Math.sin(twinkleT * 2.2 + i);
        const alpha = Math.max(0, s.life * twinkle);
        if (s.isStar) {
          drawStar(s.x, s.y, s.size * (0.45 + s.life * 0.6), s.rot, s.color, alpha);
        } else {
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(s.x, s.y, Math.max(0.9, s.size * 0.45 * s.life), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (visible) {
        ringX += (mouseX - ringX) * 0.55;
        ringY += (mouseY - ringY) * 0.55;
        const r = hovering ? 13.5 : 9.5;
        ctx.save();
        ctx.fillStyle = hovering ? "#5031b0" : "#5e3fd1";
        ctx.shadowColor = "#7c5ce6";
        ctx.shadowBlur = hovering ? 16 : 11;
        ctx.beginPath();
        ctx.arc(ringX, ringY, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = hovering ? "#c4b5fd" : "#3f2496";
        ctx.lineWidth = hovering ? 2.2 : 1.8;
        ctx.stroke();
        ctx.restore();
      }
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[9999] hidden h-screen w-screen [@media(pointer:fine)]:block"
    />
  );
}
