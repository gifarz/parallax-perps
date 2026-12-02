import React, { useEffect, useRef } from "react";

interface Star {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  ice: boolean;
}

/**
 * Lightweight 60fps procedural starfield for the Impressive Hero obsidian void.
 * Respects prefers-reduced-motion and cleans up cleanly on unmount.
 */
export function HeroStarfield() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = (canvas.width = canvas.offsetWidth);
    let height = (canvas.height = canvas.offsetHeight);

    const count = 56;
    const stars: Star[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.6 + Math.random() * 1.1,
      vx: (Math.random() - 0.5) * 0.14,
      vy: -0.06 - Math.random() * 0.12,
      alpha: 0.14 + Math.random() * 0.36,
      ice: Math.random() > 0.68,
    }));

    let rafId = 0;
    const render = () => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        if (!reduced) {
          s.x += s.vx;
          s.y += s.vy;
          if (s.y < -4) s.y = height + 4;
          if (s.x < -4) s.x = width + 4;
          if (s.x > width + 4) s.x = -4;
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = s.ice
          ? `rgba(175, 221, 255, ${s.alpha})`
          : `rgba(255, 255, 255, ${s.alpha})`;
        ctx.fill();
      }
      if (!reduced) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    const onResize = () => {
      width = canvas.width = canvas.offsetWidth;
      height = canvas.height = canvas.offsetHeight;
      if (reduced) render();
    };

    render();
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full opacity-75"
    />
  );
}
