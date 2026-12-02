import React from "react";

interface BrandLogoProps {
  size?: number;
  showWordmark?: boolean;
  compact?: boolean;
}

/**
 * Unified PARALLAX geometric brand mark — exact vector match with /favicon.svg.
 * Dual offset chamfered planes symbolize Continuous Perps (white) + Binary pm-AMM Outcomes (ice-cyan).
 */
export function BrandLogo({ size = 28, showWordmark = true, compact = false }: BrandLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="64" height="64" rx="14" fill="#0A0A0A" />
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="12.5"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1.5"
        />
        <path
          d="M24 14H46L52 20V36L46 42H24V14Z"
          stroke="#AFDDFF"
          strokeWidth="2.5"
          fill="rgba(175,221,255,0.12)"
        />
        <path
          d="M15 50V20L20 15H37L42 20V33L37 38H22V50H15Z"
          fill="#FFFFFF"
        />
        <path d="M22 22H34L35.5 23.5V29.5L34 31H22V22Z" fill="#000000" />
        <rect x="44" y="44" width="6" height="6" rx="1" fill="#AFDDFF" />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span
            className={`${
              compact ? "caption-3" : "title-3"
            } font-semibold tracking-[0.16em] text-white`}
          >
            PARALLAX
          </span>
          {!compact && (
            <span className="font-mono text-[9px] tracking-[0.18em] text-ice/80 mt-0.5">
              PERPS // pm-AMM
            </span>
          )}
        </span>
      )}
    </span>
  );
}
