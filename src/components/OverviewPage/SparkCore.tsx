import { memo, useEffect, useRef, useState, type PointerEvent } from "react";
import "./sparkCore.css";

// The top and two vertical faces share an orthographic projection. Keeping the
// layers separate lets them float apart without re-rendering on each frame.
const plane = "matrix(1 .46 -1 .46 0 0)";
const traces = [
  "M0 0h142l56 -26h100l56 -26h90",
  "M0 0h157l56 -26h92l56 -26h100",
  "M0 0h182l48 -22h55",
  "M0 0h90l90 42h99l50 23h90",
  "M0 0h80l90 42h65l50 23h158",
  "M0 0h70l90 42h67l50 23h26",
  "M0 0h59l141 65h40l45 21h140",
  "M0 0h46l182 84h18l130 60",
  "M0 0h36l272 126",
  "M0 0h24l272 126",
];

function Circuit() {
  return (
    <g>
      {traces.map((d, index) => (
        <g key={d} transform={`translate(0 ${index * 10 - 54})`}>
          <path d={d} stroke="#796dff" strokeOpacity=".39" markerEnd="url(#core-terminal)" />
          {index % 3 !== 2 && (
            <path d={d} className="core-current" stroke={index % 2 ? "#908aff" : "#72e5ff"}
              style={{ animationDelay: `-${index * 1.31}s` }} />
          )}
        </g>
      ))}
    </g>
  );
}

function Layer({ size, depth, lid = false }: { size: number; depth: number; lid?: boolean }) {
  const lift = size * .46;
  return (
    <g>
      {[-1, 1].map((side) => (
        <g key={side} transform={`matrix(${side} -.46 0 1 0 ${lift})`}>
          <rect width={size} height={depth} fill={side === -1 ? "url(#core-left)" : "url(#core-right)"} />
          <rect y={depth - 3} width={size} height="2" fill="#928bff" />
          <rect y={depth - 2} width={size} height="1" fill="#dfedff" />
          <rect x="8" y="2" width={size - 16} height={depth - 6} fill="url(#core-pins)" />
          <rect x={size * .65} y="3" width="15" height="2.5" fill="#8dffff" />
        </g>
      ))}
      <g transform={plane}>
        <rect x={-size / 2} y={-size / 2} width={size} height={size}
          fill={lid ? "url(#core-metal)" : "url(#core-board)"} stroke="#cecfff" strokeWidth="1.5" />
        <rect x={5 - size / 2} y={5 - size / 2} width={size - 10} height={size - 10}
          fill="none" stroke="#c1c7ff" strokeOpacity=".85" />
        {lid ? (
          <>
            <rect x="-58" y="-58" width="116" height="116" rx="6" fill="url(#core-glass)" stroke="#a69cff" />
            <rect x="-54" y="-54" width="108" height="108" rx="4" fill="url(#core-grid)" />
            {[-1, 1].map((i) => (
              <g key={i} transform={`scale(${i} ${i})`}>
                <path d="M-50 -39v-11h11 M39 -50h11v11" fill="none" stroke="#e4eaff" strokeWidth="2" />
                <path d="M-37 -63h74 M-63 -37v74" stroke="#d6e6ff" strokeWidth="4" strokeDasharray="1 3" />
              </g>
            ))}
            <g transform="rotate(-35) scale(1 1.12)">
              <path d="M4 -39 L-28 7 H-5 L-12 40 L29 -10 H6 L18 -39 Z" fill="#926eff" transform="translate(2 2)" />
              <path d="M4 -39 L-28 7 H-5 L-12 40 L29 -10 H6 L18 -39 Z" fill="white" className="core-glyph" />
            </g>
          </>
        ) : (
          <rect x={9 - size / 2} y={9 - size / 2} width={size - 18} height={size - 18}
            fill="url(#core-grid)" stroke="#a4ecff" strokeDasharray="1 4" strokeWidth="6" />
        )}
      </g>
    </g>
  );
}

export const SparkCore = memo(function SparkCore() {
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem("sparkdash.core.paused") === "1"; }
    catch { return false; }
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      entry.target.classList.toggle("is-offscreen", !entry.isIntersecting);
    });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  function toggleAnimation() {
    setPaused(!paused);
    try { localStorage.setItem("sparkdash.core.paused", paused ? "0" : "1"); }
    catch { /* The local switch still works when storage is blocked. */ }
  }

  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || paused) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - .5;
    const y = (event.clientY - box.top) / box.height - .5;
    event.currentTarget.style.setProperty("--tilt", `rotateY(${x * 20}deg) rotateX(${-y * 18}deg)`);
  }
  return (
    <div ref={root} className={`spark-core${paused ? " is-paused" : ""}`} onPointerMove={tilt}
      onPointerLeave={(event) => event.currentTarget.style.removeProperty("--tilt")}>
      <svg viewBox="-360 -135 720 270" aria-hidden="true">
        <defs>
          <radialGradient id="core-aura">
            <stop stopColor="#8158ff" stopOpacity=".93" />
            <stop offset=".6" stopColor="#5537ed" stopOpacity=".28" />
            <stop offset="1" stopColor="#532bdf" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="core-board" x2="1" y2="1">
            <stop stopColor="#19184e" /><stop offset=".53" stopColor="#42389e" /><stop offset=".8" stopColor="#26197b" /><stop offset="1" stopColor="#55d6ff" />
          </linearGradient>
          <linearGradient id="core-metal" x2="1" y2=".35">
            <stop stopColor="#e4dbff" /><stop offset=".24" stopColor="#6151d5" /><stop offset=".48" stopColor="#c7d4ff" /><stop offset=".86" stopColor="#5042b6" /><stop offset="1" stopColor="#c1efff" />
          </linearGradient>
          <linearGradient id="core-glass" x2=".28" y2="1">
            <stop stopColor="#161438" /><stop offset=".45" stopColor="#38257c" /><stop offset=".46" stopColor="#241854" /><stop offset="1" stopColor="#8464fe" />
          </linearGradient>
          <linearGradient id="core-left">
            <stop stopColor="#907bff" /><stop offset=".06" stopColor="#33227a" /><stop offset=".7" stopColor="#141339" /><stop offset="1" stopColor="#664aff" />
          </linearGradient>
          <linearGradient id="core-right">
            <stop stopColor="#796eff" /><stop offset=".18" stopColor="#201e6e" /><stop offset=".7" stopColor="#434ccc" /><stop offset="1" stopColor="#72e8ff" />
          </linearGradient>
          <pattern id="core-pins" width="5" height="20" patternUnits="userSpaceOnUse">
            <rect width="3" height="20" fill="#0d092f" /><rect width="1" height="20" fill="#c4cbff" />
          </pattern>
          <pattern id="core-grid" width="9" height="9" patternUnits="userSpaceOnUse">
            <path d="M0 9V0H9" fill="none" stroke="#bbc8ff" strokeOpacity=".23" />
          </pattern>
          <pattern id="core-field" width="64" height="30" patternUnits="userSpaceOnUse">
            <path d="M0 0L64 30M64 0L0 30" stroke="#807aff" strokeOpacity=".14" strokeWidth=".7" />
            <circle cx="32" cy="15" r="1" fill="#ada7ff" opacity=".45" />
          </pattern>
          <marker id="core-terminal" markerWidth="6" markerHeight="6" refX="3" refY="3">
            <circle cx="3" cy="3" r="2" stroke="#9c87ff" fill="#271772" />
          </marker>
        </defs>
        <rect x="-460" y="-200" width="920" height="400" fill="url(#core-field)" />
        <ellipse rx="340" ry="177" fill="url(#core-aura)" />
        <g fill="none" transform="translate(0 25)">
          <Circuit /><g transform="scale(-1 1)"><Circuit /></g>
          <g transform="scale(1 -1)" opacity=".65"><Circuit /><g transform="scale(-1 1)"><Circuit /></g></g>
        </g>
        <g className="core-chip">
          <g transform="translate(0 30)">
            <Layer size={162} depth={10} />
          </g>
          <g transform="translate(0 9)">
            <g className="core-mid"><Layer size={151} depth={12} /></g>
          </g>
          <g transform="translate(0 -5)">
            <path className="core-glyph" d="M-137 0L0 63 137 0 0 -63Z" fill="#a08aff" stroke="#fff" strokeWidth="2" />
          </g>
          <g transform="translate(0 -40)">
            <g className="core-lid"><Layer size={140} depth={16} lid /></g>
          </g>
        </g>
        {Array.from({ length: 42 }, (_, i) => (
          <circle key={i} className="core-spark" cx={((i * 97) % 516) - 258} cy={125 - (i * 43) % 218}
            r={i % 3 === 0 ? 1.7 : .9} fill={i % 2 ? "#96faff" : "#e8deff"} style={{ animationDelay: `-${i * .71}s` }} />
        ))}
      </svg>
      <button type="button" className="core-pause" onClick={toggleAnimation}
        aria-label={paused ? "Play animation" : "Pause animation"} title={paused ? "Play animation" : "Pause animation"}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <path d={paused ? "M4 2L14 8L4 14Z" : "M4 3h3v10H4z M9 3h3v10H9z"} />
        </svg>
      </button>
    </div>
  );
});
