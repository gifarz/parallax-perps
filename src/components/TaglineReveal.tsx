import React, { useEffect, useRef, useState } from "react";

interface TaglineRevealProps {
  text: string;
}

/**
 * Mandatory Tagline Reveal Section (B11):
 * Words start at 28% opacity and illuminate one by one in reading order
 * as the section scrolls through the viewport, throttled via requestAnimationFrame.
 */
export function TaglineReveal({ text }: TaglineRevealProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const words = text.split(" ");
  const [activeCount, setActiveCount] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) {
      setReducedMotion(true);
      setActiveCount(words.length);
      return;
    }

    let rafId = 0;
    const update = () => {
      rafId = 0;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // Progress goes 0 -> 1 as element moves from 85% viewport height to 28% viewport height
      const start = vh * 0.88;
      const end = vh * 0.25;
      const raw = (start - rect.top) / (start - end);
      const clamped = Math.min(Math.max(raw, 0), 1);
      const nextCount = Math.round(clamped * words.length);
      setActiveCount((prev) => (prev === nextCount ? prev : nextCount));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(update);
      }
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [words.length]);

  return (
    <section
      aria-label="Core protocol statement"
      className="relative py-20 sm:py-24 px-4 sm:px-8 border-y border-white/[0.06]"
    >
      <div ref={containerRef} className="max-w-[680px] mx-auto text-center">
        <p className="caption-4 font-mono uppercase tracking-[0.2em] text-ice mb-6">
          Dynamic Liquidity Architecture
        </p>
        <h2 className="heading-2 leading-tight">
          {words.map((word, idx) => {
            const isLit = reducedMotion || idx < activeCount;
            return (
              <span
                key={`${word}-${idx}`}
                className="inline-block mr-[0.28em] transition-opacity duration-500 ease-parallax"
                style={{ opacity: isLit ? 1 : 0.26 }}
              >
                {word}
              </span>
            );
          })}
        </h2>
      </div>
    </section>
  );
}
