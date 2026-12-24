import React from "react";

export function BrandLogo({
  light = false,
  className = "",
}: {
  light?: boolean;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="32"
          height="32"
          rx="8"
          fill={light ? "#FAF6F0" : "#1B2A4A"}
        />
        <rect
          x="6"
          y="6"
          width="8"
          height="8"
          rx="1.5"
          stroke={light ? "#1B2A4A" : "#C8922A"}
          strokeWidth="2"
        />
        <rect
          x="18"
          y="6"
          width="8"
          height="8"
          rx="1.5"
          stroke={light ? "#1B2A4A" : "#FAF6F0"}
          strokeWidth="2"
        />
        <rect
          x="6"
          y="18"
          width="8"
          height="8"
          rx="1.5"
          stroke={light ? "#1B2A4A" : "#FAF6F0"}
          strokeWidth="2"
        />
        <rect
          x="18"
          y="18"
          width="3.5"
          height="3.5"
          rx="0.6"
          fill="#C8922A"
        />
        <rect
          x="22.5"
          y="22.5"
          width="3.5"
          height="3.5"
          rx="0.6"
          fill={light ? "#1B2A4A" : "#FAF6F0"}
        />
        <rect
          x="22.5"
          y="18"
          width="3.5"
          height="3.5"
          rx="0.6"
          fill={light ? "#1B2A4A" : "#FAF6F0"}
        />
        <rect
          x="18"
          y="22.5"
          width="3.5"
          height="3.5"
          rx="0.6"
          fill={light ? "#1B2A4A" : "#FAF6F0"}
        />
      </svg>
      <span
        className={`font-display text-xl font-semibold tracking-tight ${
          light ? "text-warm-sand" : "text-indigo"
        }`}
      >
        Varnam
      </span>
    </span>
  );
}
