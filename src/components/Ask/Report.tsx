import { createContext, useContext, useState } from "react";
import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang";
import { z } from "zod";
import { labels, links, when, type Field, type Panel, type Result, type Series } from "./data";

function Chart({ series }: { series: Series[] }) {
  const [metric, setMetric] = useState(series[0].metric);
  const [cursor, setCursor] = useState(0);
  const lines = series.filter((s) => s.metric === metric);
  const colors = ["var(--color-accent-text)", "var(--color-success)", "var(--color-info)", "var(--color-warning)"];
  const max = Math.max(1, ...lines.flatMap((s) => s.points.map((p) => p[1] ?? 0)));
  return (
    <div className="ask-chart">
      <div className="ask-actions">
        {Array.from(new Set(series.map((s) => s.metric))).map((m) => (
          <button type="button" key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>
            {m}
          </button>
        ))}
      </div>
      <svg
        viewBox="0 0 600 130"
        preserveAspectRatio="none"
        role="img"
        aria-label={metric + " over time. Peak scale " + max}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setCursor(Math.max(0, Math.min(120, Math.round((120 * (e.clientX - b.left)) / b.width))));
        }}
      >
        {[5, 45, 85, 125].map((y) => (
          <path key={y} stroke="var(--color-border)" d={"M0 " + y + "h600"} />
        ))}
        {lines.map((line, i) => (
          <path
            key={i}
            fill="none"
            stroke={colors[i % 4]}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            d={line.points
              .map(([, v], j) =>
                v == null
                  ? ""
                  : (j && line.points[j - 1][1] != null ? "L" : "M") + j * 5 + " " + (125 - (120 * v) / max),
              )
              .join(" ")}
          />
        ))}
        <path stroke="currentColor" strokeDasharray="4 4" d={"M" + cursor * 5 + " 0v130"} />
      </svg>
      <input
        aria-label="Inspect chart sample"
        type="range"
        min="0"
        max="120"
        value={cursor}
        onChange={(e) => setCursor(Number(e.target.value))}
      />
      <div className="ask-actions">
        {lines[0] && when(lines[0].points[cursor][0])}
        {lines.map((s, i) => (
          <span key={i} style={{ color: colors[i % 4] }}>
            {s.name} · {s.points[cursor][1] ?? "—"}
          </span>
        ))}
      </div>
      {lines.map((s, i) => (
        <small key={i}>
          {s.name} · {when(s.from)} – {when(s.to)}
        </small>
      ))}
    </div>
  );
}

export function DataCard({ field, panel }: { field: Field; panel: Panel }) {
  return (
    <article className="ask-card">
      <h3>
        <a href={links[field]}>{labels[field]} ↗</a>
      </h3>
      {panel.series?.length ? <Chart series={panel.series} /> : null}
      {panel.rows.length ? (
        <div className="ask-table" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {panel.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {panel.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((v, j) => (
                    <td key={j}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{field === "healthFindings" ? "No current findings." : "No matching observations available."}</p>
      )}
      {panel.note && <small>{panel.note}</small>}
    </article>
  );
}

type View = { panels: Result["panels"]; wide: Field[] };
const Source = createContext<View>({ panels: {}, wide: [] });
function Cards({ items }: { items: Field[] }) {
  const { panels, wide } = useContext(Source);
  return (
    <div className="ask-grid">
      {items.map((f) =>
        panels[f] ? (
          <div key={f} className={wide.includes(f) ? "ask-wide" : ""}>
            <DataCard field={f} panel={panels[f]!} />
          </div>
        ) : null,
      )}
    </div>
  );
}

// Only canonical server-approved component names enter the language renderer.
// Prose, readings, and labels remain plain React text outside the program.
const Report = defineComponent({
  name: "Report",
  description: "A measured fleet report",
  props: z.object({ summary: z.string(), fields: z.array(z.enum(Object.keys(labels) as [Field, ...Field[]])) }),
  component: ({ props }) => <Cards items={props.fields} />,
});
export const reportLibrary = createLibrary({ root: "Report", components: [Report] });
export function Visuals({ fields, panels, wide }: { fields: Field[] } & View) {
  const selected = fields.filter((f) => Object.hasOwn(labels, f));
  return (
    <Source.Provider value={{ panels, wide }}>
      <Renderer library={reportLibrary} response={'root = Report("", ' + JSON.stringify(selected) + ")"} />
    </Source.Provider>
  );
}
