import { memo, useId } from "react";

export type MetricKind = "decode" | "power" | "memory" | "units" | "tokens";

const palette = {
  decode: ["#e6dbff", "#9a76ff", "#5124cf"],
  power: ["#fff5bf", "#ffba56", "#d46112"],
  memory: ["#c4f6ff", "#55bbff", "#2757db"],
  units: ["#d8fff3", "#51e5ba", "#0e8e88"],
  tokens: ["#d8fff3", "#51e5ba", "#0e8e88"],
};

// Small extruded shapes share a light source and a tinted bevel.
export const MetricArt = memo(function MetricArt({ kind }: { kind: MetricKind }) {
  const id = useId();
  const [shine, face, side] = palette[kind];
  const paint = `url(#${id})`;
  const bolt = "M37 4L11 37H29L22 60L53 25H34L44 4Z";
  return (
    <svg className="metric-art" viewBox="0 0 68 68" aria-hidden style={{ color: face }}>
      <defs>
        <linearGradient id={id} x2=".65" y2="1">
          <stop stopColor={shine} /><stop offset=".57" stopColor={face} /><stop offset="1" stopColor={side} />
        </linearGradient>
      </defs>
      {kind === "decode" ? (
        <g transform="translate(0 5) skewY(-8)">
          <path d="M12 50A25 25 0 1 1 60 47" stroke={side} strokeWidth="9" fill="none" />
          <path d="M8 48A25 25 0 1 1 56 45" stroke={paint} strokeWidth="8" fill="none" />
          <path d="M8 44A25 25 0 1 1 55 42" stroke={shine} strokeWidth="1" fill="none" />
          <path d="M6 38H15M12 23L19 28M32 12V22M48 22L43 28M48 38H57" stroke={side} strokeWidth="2" />
          <path d="M29 40L50 18L37 46Z" fill={paint} stroke={shine} />
          <circle cx="32" cy="44" r="6" fill={paint} stroke={shine} />
        </g>
      ) : kind === "power" ? (
        <>
          <path d={bolt} fill={side} transform="translate(5 3)" />
          <path d={bolt} fill={paint} stroke={shine} strokeLinejoin="round" />
          <path d="M12 36L35 31L23 58L29 36Z" fill={shine} opacity=".62" />
        </>
      ) : kind === "units" ? (
        [0, 21].map((y) => (
          <g key={y} transform={`translate(0 ${y})`}>
            <path d="M6 18L40 9L62 17V31L27 42L6 32Z" fill={side} stroke={face} />
            <path d="M6 18L40 7L62 17L27 28Z" fill={paint} stroke={shine} />
            <path d="M27 28L62 17V31L27 42Z" fill={paint} opacity=".66" />
            <path d="M9 25L23 32" stroke={shine} strokeWidth="3" strokeDasharray="2 2" />
            <circle cx="55" cy="26" r="2.3" fill="white" />
          </g>
        ))
      ) : (
        [22, 11, 0].map((y) => (
          <g key={y} transform={`translate(0 ${y})`}>
            <path d="M5 20V25L34 41L63 25V20Z" fill={side} stroke={face} />
            <path d="M5 20L34 5L63 20L34 35Z" fill={paint} stroke={shine} />
            <path d="M34 35L63 20V25L34 41Z" fill={paint} />
            <path d="M19 20L34 12L49 20L34 28Z" fill={side} opacity=".7" />
          </g>
        ))
      )}
    </svg>
  );
});
