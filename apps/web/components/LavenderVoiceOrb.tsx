"use client";

import React, { useEffect, useRef } from "react";

export type OrbMode = "idle" | "listening" | "thinking" | "speaking";

export function LavenderVoiceOrb({
  mode,
  active,
  onClick,
}: {
  mode: OrbMode;
  active: boolean;
  onClick?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef<OrbMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const CX = W / 2;
    const CY = H / 2;
    const BASE_R = Math.min(W, H) * 0.34;
    const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

    const points = Array.from({ length: 1650 }, (_, i) => {
      const y = 1 - (i / 1649) * 2;
      const rAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = GOLDEN_ANGLE * i;
      return {
        x: Math.cos(theta) * rAtY,
        y,
        z: Math.sin(theta) * rAtY,
        size: 0.7 + Math.random() * 1.45,
        huePick: Math.random(),
      };
    });

    const sparks = Array.from({ length: 160 }, () => {
      const a = Math.random() * Math.PI * 2;
      const b = Math.acos(2 * Math.random() - 1);
      const r = 1.04 + Math.random() * 0.28;
      return {
        x: r * Math.sin(b) * Math.cos(a),
        y: r * Math.cos(b),
        z: r * Math.sin(b) * Math.sin(a),
        speed: 0.15 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        size: 0.8 + Math.random() * 1.6,
      };
    });

    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    if (navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((s) => {
          stream = s;
          const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioCtx = new AC();
          const src = audioCtx.createMediaStreamSource(s);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 128;
          src.connect(analyser);
          freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        })
        .catch(() => {
          // Graceful animated fallback
        });
    }

    let raf = 0;
    let t = 0;
    let amp = 0;

    const render = () => {
      raf = requestAnimationFrame(render);
      if (document.hidden) return;
      const cur = modeRef.current;
      t += cur === "thinking" ? 0.036 : cur === "speaking" ? 0.024 : 0.014;

      let targetAmp = 0.08;
      if (cur === "listening") {
        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i] ?? 0;
          targetAmp = 0.14 + Math.min(1, sum / (freqData.length * 70)) * 0.9;
        } else {
          targetAmp = 0.25 + 0.16 * Math.sin(t * 5.2);
        }
      } else if (cur === "speaking") {
        targetAmp = 0.28 + 0.26 * Math.abs(Math.sin(t * 4.4)) * (0.65 + 0.35 * Math.sin(t * 9.1));
      } else if (cur === "thinking") {
        targetAmp = 0.35 + 0.14 * Math.sin(t * 6.5);
      }
      amp += (targetAmp - amp) * 0.14;

      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";

      const halo = ctx.createRadialGradient(CX, CY, BASE_R * 0.18, CX, CY, BASE_R * 1.48);
      halo.addColorStop(0, `rgba(196, 181, 253, ${0.14 + amp * 0.18})`);
      halo.addColorStop(0.55, `rgba(124, 92, 230, ${0.18 + amp * 0.15})`);
      halo.addColorStop(1, "rgba(13, 8, 29, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(CX, CY, BASE_R * 1.48, 0, Math.PI * 2);
      ctx.fill();

      const rotY = t * 0.65;
      const rotX = Math.sin(t * 0.35) * 0.32 + 0.18;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      for (let i = 0; i < points.length; i++) {
        const p = points[i]!;
        const wave1 = Math.sin(p.y * 5.2 + t * 2.2 + p.x * 3.1);
        const wave2 = Math.cos(p.z * 4.6 - t * 1.7 + p.y * 2.8);
        const ribbon = Math.pow(Math.max(0, 0.5 + 0.5 * Math.sin(p.x * 3.6 + p.y * 4.4 - t * 1.9)), 3);
        const disp = (wave1 * 0.045 + wave2 * 0.04 + ribbon * 0.12) * (0.65 + amp * 1.65);
        const rad = BASE_R * (1 + disp);

        const px = p.x * rad;
        const py = p.y * rad;
        const pz = p.z * rad;
        const rx = px * cosY + pz * sinY;
        const rz1 = -px * sinY + pz * cosY;
        const ry = py * cosX - rz1 * sinX;
        const rz = py * sinX + rz1 * cosX;

        const depth = (rz + BASE_R * 1.25) / (BASE_R * 2.5);
        const scale = 0.72 + depth * 0.42;
        const edge = 1 - Math.abs(rz / (rad + 1));
        const alpha = Math.min(0.96, (0.1 + depth * 0.34 + edge * 0.28 + ribbon * 0.42) * (0.78 + amp * 0.45));

        ctx.fillStyle =
          ribbon > 0.65
            ? `rgba(245, 224, 255, ${alpha})`
            : p.huePick < 0.36
              ? `rgba(124, 92, 230, ${alpha})`
              : p.huePick < 0.72
                ? `rgba(167, 139, 250, ${alpha})`
                : `rgba(216, 180, 254, ${alpha})`;

        ctx.beginPath();
        ctx.arc(CX + rx * scale, CY + ry * scale, (p.size + ribbon * 0.85) * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i]!;
        const ang = t * s.speed + s.phase;
        const rad = BASE_R * (1 + amp * 0.14);
        const sx0 = s.x * rad;
        const sy0 = s.y * rad;
        const sz0 = s.z * rad;
        const rx = sx0 * Math.cos(ang) + sz0 * Math.sin(ang);
        const rz = -sx0 * Math.sin(ang) + sz0 * Math.cos(ang);
        const depth = (rz + BASE_R * 1.4) / (BASE_R * 2.8);
        const alpha = Math.max(0.08, (0.2 + 0.5 * Math.sin(t * 2.5 + s.phase)) * depth);
        ctx.fillStyle = i % 2 === 0 ? `rgba(216, 180, 254, ${alpha})` : `rgba(167, 139, 250, ${alpha})`;
        ctx.beginPath();
        ctx.arc(CX + rx, CY + sy0, s.size * (0.7 + depth * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = "source-over";
    };

    render();

    return () => {
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
      audioCtx?.close().catch(() => {});
    };
  }, [active]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Tap orb to speak or pause"
      className="relative h-[min(360px,76vw)] w-[min(360px,76vw)] cursor-pointer border-0 bg-transparent p-0"
    >
      <canvas ref={canvasRef} width={740} height={740} className="block h-full w-full" />
    </button>
  );
}
