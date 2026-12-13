import { memo, useId } from "react";

/** A vented Spark enclosure or a vertical GPU workstation. */
export const DeviceArt = memo(function DeviceArt({ host, online }: { host: boolean; online: boolean }) {
  const id = useId();
  const height = host ? 43 : 19;
  const width = host ? 23 : 46;
  return (
    <svg viewBox="0 0 88 80" aria-hidden className="device-art">
      <defs>
        <linearGradient id={id} x2=".94" y2=".28">
          <stop stopColor={host ? "#54637c" : "#98734c"} />
          <stop offset=".56" stopColor={host ? "#e4eafe" : "#fff2d4"} />
          <stop offset="1" stopColor={host ? "#8997ae" : "#c29e72"} />
        </linearGradient>
        <pattern id={id + "-mesh"} width="5" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0L5 4M5 0L0 4" stroke={host ? "#c6d6f2" : "#edcf9a"} strokeWidth=".9" />
        </pattern>
      </defs>
      <g transform={host ? "translate(9 18)" : "translate(3 34)"}>
        <g transform="matrix(1 .35 0 1 0 0)">
          <rect width={width} height={height} rx="2" fill={host ? "#354059" : "#604528"} />
          <rect x="1" y="1" width={width - 2} height={height - 2} fill={`url(#${id}-mesh)`} />
          <circle cx={width - 5} cy={height - 4} r="1.8" fill={online ? "#79ffbd" : "#909090"} />
        </g>
        <g transform={`matrix(1 -.5 0 1 ${width} ${width * .35})`}>
          <rect width="35" height={height} rx="2" fill={`url(#${id})`} />
          <rect width="35" height={height} rx="2" fill="#251828" opacity=".28" />
          <path d="M4 4h27" stroke="#fff" strokeOpacity=".3" />
        </g>
        <g transform="matrix(1 .35 1 -.5 0 0)">
          <rect width={width} height="35" rx="2" fill={`url(#${id})`} stroke="#fff" strokeWidth=".8" />
          <path d="M5 5h7v3H5Z" fill="#352e35" />
        </g>
      </g>
    </svg>
  );
});
