import { useEffect, useState } from "react";
import { getUnitHistory, type UnitMetrics, type HistoryPoint } from "../../api/client";
import { Panel } from "../ui/Panel";

const ranges = ["1h", "6h", "24h", "7d", "30d"];
const metrics = [
  ["gpuUtil", "GPU load", "%"], ["gpuTemp", "GPU temperature", "°C"], ["gpuPower", "GPU power", "W"],
  ["memFreeMB", "Headroom", "GiB"], ["memAvailableMB", "Linux available", "GiB"],
  ["cpuUtil", "CPU load", "%"], ["cpuTemp", "CPU temperature", "°C"],
  ["netRx", "Network in", "MiB/s"], ["netTx", "Network out", "MiB/s"],
];
const rates = [["genTps", "Decode", "tok/s"], ["prefillTps", "Prefill", "tok/s"], ["kvUsage", "KV cache", "%"], ["requestsWaiting", "Waiting requests", ""], ["requestsRunning", "Running requests", ""]];
const stamp = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const number = (x: number) => x.toLocaleString(undefined, {maximumFractionDigits: 2});

function EndpointSummary({endpoint, data, filtered}: {
  endpoint: UnitMetrics["llm"][number]; data: UnitMetrics; filtered: boolean;
}) {
  const stats = endpoint.insights;
  const state = stats?.timeInState;
  const cache = !filtered ? data.cache?.endpoints.find(c => c.port === endpoint.port) : undefined;
  const pool = cache?.points.at(-1)?.pool;
  const records = [
    ["Measured buckets", stats?.sampleBuckets],
    ["Queued buckets", state?.queuedFraction == null ? null : number(state.queuedFraction * 100) + "%"],
    ["Mean running", state?.runningMean],
    ["Highest mean queue", state?.waitingMax],
    ["Prompt reuse", stats?.cache?.hitRate == null ? null : number(stats.cache.hitRate * 100) + "%"],
    ["Preemptions", stats?.kv?.preemptions],
    ["Pool capacity", pool ? number(pool.capacity) + " positions" : null],
    ["Unclaimed", pool ? number(pool.unclaimed) + " positions" : null],
  ].filter(([, value]) => value != null);
  const cacheRows = cache?.points.flatMap(p => p.reusePct == null ? [] :
    [{t: p.t, reuse: {avg: p.reusePct, max: p.reusePct}}]);
  return <>
    {stats?.available && <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
      {records.map(([key,value]) => <div key={key}><dt className="text-muted">{key}</dt><dd className="tabular-nums">{value}</dd></div>)}
    </dl>}
    {cacheRows?.length ? <Trend data={data} step={data.stepMs} rows={cacheRows} metric={["reuse","TensorFold prompt reuse","%"]}/> : null}
  </>;
}

function Trend({ data, rows, metric, step, fahrenheit, changes = [] }: {
  data: UnitMetrics; rows: HistoryPoint[]; metric: string[]; step: number; fahrenheit?: boolean;
  changes?: { t: number; model: string }[];
}) {
  const [key, name, unit] = metric;
  const convert = (n: number) => unit === "GiB" ? n / 1024 : unit === "MiB/s" ? n / 1048576 :
    key === "kvUsage" ? n * 100 : fahrenheit && unit === "°C" ? n * 1.8 + 32 : n;
  const values = rows.flatMap(row => {
    const s = row[key];
    if (!s || typeof s !== "object" || (key === "memFreeMB" && row.memConflict)) return [];
    return [{t: row.t, lo: convert(s.min ?? s.avg), hi: convert(s.max), mid: convert(s.p50 ?? s.avg),
      sum: s.activeSum ?? 0, count: s.activeCount ?? 0}];
  });
  if (!values.length) return null;
  const high = Math.max(...values.map(v => v.hi));
  const max = Math.max(1, high);
  const min = Math.min(0, ...values.map(v => v.lo));
  const x = (t: number) => Math.max(0, 499 * (t - data.from) / (data.to - data.from));
  const y = (v: number) => 86 - 80 * (v - min) / (max - min);
  const last = values[values.length - 1];
  const count = values.reduce((total, v) => total + v.count, 0);
  const bands: typeof values[] = [];
  for (const v of values) {
    const group = bands.at(-1);
    if (!group || v.t - group[group.length - 1].t > step) bands.push([v]);
    else group.push(v);
  }
  return <figure className="min-w-0 rounded-lg border border-white/10 p-3">
    <figcaption className="flex flex-wrap justify-between gap-2 text-xs">
      <span>{name}</span><strong title={stamp(last.t)} className="tabular-nums">{number(last.mid)} {fahrenheit && unit === "°C" ? "°F" : unit}</strong>
    </figcaption>
    <svg viewBox="0 0 500 92" role="img" aria-label={name + " history"} className="my-1 w-full text-teal-400">
      {[6, 46, 86].map(h => <path key={h} d={`M0 ${h}H500`} stroke="currentColor" opacity=".13"/>)}
      {bands.map(group => <g key={group[0].t}>
        <polygon fill="currentColor" opacity=".18" points={[...group.map(v => [x(v.t), y(v.hi)]), ...group.slice().reverse().map(v => [x(v.t), y(v.lo)])].join(" ")}/>
        <polyline points={group.map(v => [x(v.t), y(v.mid)]).join(" ")} stroke="currentColor" fill="none" strokeWidth="2"/>
        {group.length === 1 && <circle cx={x(group[0].t)} cy={y(group[0].mid)} r="3" fill="currentColor"/>}
      </g>)}
      {changes.map(c => <path key={c.t} d={`M${x(c.t)} 0v90`} stroke="#eab308" strokeDasharray="4 3"><title>{stamp(c.t)} · {c.model || "Unknown"}</title></path>)}
    </svg>
    <div className="flex justify-between text-[11px] text-muted tabular-nums">
      <span>Low {number(Math.min(...values.map(v => v.lo)))}</span>
      {count > 0 && <span>Active avg {number(values.reduce((total, v) => total + v.sum, 0) / count)}</span>}
      <span>High {number(high)}</span>
    </div>
  </figure>;
}

export function HistoryPanel({id, temperatureUnit}: {id: string; temperatureUnit: string}) {
  const [range, setRange] = useState("24h");
  const [model, setModel] = useState("");
  const [data, setData] = useState<UnitMetrics>();
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false, busy = false;
    setData(undefined);
    setError(false);
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const result = await getUnitHistory(id, range, model);
        if (!cancelled) {
          setData(result.enabled ? result : undefined);
          setError(!result.enabled);
        }
      } catch { if (!cancelled) setError(true); }
      finally { busy = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [id, range, open, model]);
  const models = [...new Set(data?.llm.flatMap(e => [
    ...e.points.flatMap(p => p.model ? [p.model] : []),
    ...(e.changes ?? []).flatMap(c => c.model ? [c.model] : []),
  ]))];
  return <Panel title="Metrics history" actions={<button className="text-xs text-teal-400" aria-expanded={open}
    onClick={() => setOpen(!open)}>{open ? "Collapse" : "Show trends"}</button>}>
    {open && <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg">{ranges.map(r => <button key={r} type="button" aria-pressed={r === range}
          onClick={() => { setRange(r); setModel(""); }}>{r}</button>)}</div>
        {(models.length > 0 || model) && <select aria-label="Filter endpoint history by model" className="max-w-full rounded bg-slate-900 p-1 text-xs" value={model}
          onChange={e => setModel(e.target.value)}><option value="">All models</option>{models.map(m => <option key={m}>{m}</option>)}</select>}
      </div>
      {error && <p role="status" className="text-xs text-amber-400">{data ? "Stale · last updated " + stamp(data.to) : "History unavailable"}</p>}
      {!data && !error && <p role="status">Loading readings…</p>}
      {data && <>
        <p className="text-xs text-muted">{stamp(data.from)} – {stamp(data.to)} · Median with low–high band · Gaps indicate missing readings</p>
        {!data.points.length && !data.llm.length && <p>Waiting for the first readings.</p>}
        {data.points.some(r => r.memConflict) && <p className="text-xs text-amber-400">Headroom uncertain · conflicting intervals omitted from headroom. Linux availability is shown separately.</p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{metrics.map(m =>
          <Trend key={m[0]} data={data} metric={m} rows={data.points} step={data.stepMs} fahrenheit={temperatureUnit === "fahrenheit"}/>)}</div>
        {data.llm.map(e => {
          const rows = e.points.filter(p => !model || (!p.mixed && p.model === model));
          return <section key={e.port} className="space-y-2">
            <h4 className="text-sm font-medium">Port {e.port} · {model || "All models"}</h4>
            {e.changes?.length ? <p className="text-xs text-amber-400">Model changes · {e.changes.slice(-5).map(c => stamp(c.t) + " → " + (c.model || "Unknown")).join(" · ")}</p> : null}
            {e.points.some(p => p.mixed) && <p className="text-xs text-muted">Mixed buckets are excluded when filtering by model.</p>}
            <EndpointSummary endpoint={e} data={data} filtered={Boolean(model)}/>
            {!rows.length && <p className="text-xs">No matching samples</p>}
            <div className="grid gap-3 md:grid-cols-3">{rates.map(m =>
              <Trend key={m[0]} data={data} metric={m} rows={rows} step={data.llmStepMs} changes={e.changes}/>)}</div>
          </section>;
        })}
      </>}
    </div>}
  </Panel>;
}
