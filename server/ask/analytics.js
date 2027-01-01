import fs from "node:fs";
import { atomicWrite } from "../util/atomicWrite.js";

export const DAY = 86400000;
const minute = 60000;
const round = (n) => Math.round(n * 100) / 100;
const fmt = (n, unit = "") => (Number.isFinite(n) ? round(n) + unit : "—");
const date = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const table = (columns, rows, note = "", series = []) => ({ columns, rows, note, series });
const mean = (total, count) => (count ? round(total / count) : null);
const metrics = ["u", "c", "p"];
const blank = (t) => ({ t, n: [0, 0, 0], sum: [0, 0, 0], peak: [null, null, null] });

function addPoint(b, values) {
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    b.n[i]++;
    b.sum[i] += v;
    b.peak[i] = Math.max(b.peak[i] ?? v, v);
  });
}

// Only called from the successful GPU sample path. Gaps remain gaps.
export class Rollups {
  constructor(file) {
    this.file = file;
    this.rows = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []);
  }
  add(id, at, ...values) {
    const rows = this.rows.get(id) ?? [];
    const t = Math.floor(at / 300000) * 300000;
    if (!rows.length || rows.at(-1).t < t) rows.push(blank(t));
    if (rows.at(-1).t === t) addPoint(rows.at(-1), values);
    this.rows.set(id, rows);
  }
  flush(now = Date.now()) {
    for (const [id, rows] of this.rows) {
      const keep = rows.filter((b) => b.t >= now - 30 * DAY);
      if (keep.length) this.rows.set(id, keep);
      else this.rows.delete(id);
    }
    atomicWrite(this.file, JSON.stringify([...this.rows]));
  }
}

export function gpuPanel(nodes, history, rollups, hours, now) {
  const rows = [],
    series = [];
  const since = now - hours * 3600000;
  const width = Math.ceil((now - since) / 120);
  for (const s of nodes) {
    const buckets = new Map();
    const get = (t) => {
      const x = Math.floor((t - since) / width);
      if (!buckets.has(x)) buckets.set(x, blank(since + x * width));
      return buckets.get(x);
    };
    let first = null,
      last = null;
    if (hours <= 8) {
      const h = history.get(s.id, since);
      first = h.t[0];
      last = h.t.at(-1);
      h.t.forEach((t, i) =>
        addPoint(
          get(t),
          metrics.map((k) => h[k][i]),
        ),
      );
    } else {
      for (const b of rollups.rows.get(s.id) ?? []) {
        if (b.t < since) continue;
        first ??= b.t;
        last = b.t;
        const dest = get(b.t);
        for (const [i, n] of b.n.entries()) {
          if (!n) continue;
          dest.sum[i] += b.sum[i];
          dest.n[i] += n;
          dest.peak[i] = Math.max(dest.peak[i] ?? b.peak[i], b.peak[i]);
        }
      }
    }
    if (!buckets.size) continue;
    const bins = [...buckets.values()];
    for (const [i, label] of ["GPU %", "Temp °C", "Power %"].entries()) {
      const count = bins.reduce((n, b) => n + b.n[i], 0);
      if (!count) continue;
      const avg = mean(
        bins.reduce((n, b) => n + b.sum[i], 0),
        count,
      );
      rows.push([
        s.name,
        label,
        fmt(avg),
        fmt(Math.max(...bins.filter((b) => b.n[i]).map((b) => b.peak[i]))),
        String(count),
      ]);
      series.push({
        name: s.name,
        metric: label,
        from: first,
        to: last,
        points: Array.from({ length: 121 }, (_, j) => {
          const b = buckets.get(j);
          return b ? [b.t, mean(b.sum[i], b.n[i])] : [since + j * width, null];
        }),
      });
    }
  }
  return table(
    ["Node", "Metric", "Mean", "Peak", "Samples"],
    rows,
    "Last " +
      hours +
      "h · " +
      (hours > 8 ? "Five-minute rollups since collection began" : "Observed samples") +
      " · Power as % of board limit",
    series,
  );
}

export function benchmarks(src, nodes) {
  const runs = [];
  for (const s of nodes) {
    const add = (type, j, model, shape, value, unit) => {
      if (j.status !== "completed" || !Number.isFinite(value)) return;
      runs.push({
        node: s.name,
        id: s.id,
        type,
        at: j.startedAt,
        model: model || "Unknown",
        shape,
        value,
        unit,
        key:
          model &&
          JSON.stringify([
            s.id,
            type,
            model,
            shape,
            unit,
            j.config?.host,
            j.config?.maxTokens,
            j.config?.promptType,
            j.config?.suiteVersion,
            j.config?.scoringVersion ?? 1,
            j.config?.longSizes,
            j.config?.longItems,
            j.config?.concurrency,
            j.options,
          ]),
      });
    };
    for (const j of src.decode.getHistory(s.id)) {
      for (const r of j.results ?? []) {
        if (!(r.totalDecodeTokens > 0 || r.totalCompletionTokens > 0)) continue;
        const agg = r.aggregateDecodeTps > 0;
        add(
          "Decode",
          j,
          j.config.modelId || r.model,
          "×" + r.concurrency,
          agg ? r.aggregateDecodeTps : r.meanDecodeTps,
          agg ? " tok/s" : " tok/s per stream",
        );
      }
    }
    for (const j of src.prefill.getHistory(s.id)) {
      for (const r of j.results ?? [])
        if (r.prefillTps > 0)
          add(
            "Prefill",
            j,
            j.config.modelId || r.model,
            String(r.targetTokens ?? r.promptTokens ?? "—") + " tokens " + (r.method ?? ""),
            r.prefillTps,
            " tok/s",
          );
    }
    for (const j of src.quality.getHistorySummaries(s.id)) {
      add("Quality", j, j.config.modelId, j.config.categories?.join(", ") || "Suite", j.results?.overallPct, "%");
    }
    for (const j of src.tool.list({ sparkId: s.id })) {
      add(
        "Tool Eval",
        j,
        j.summary?.model || j.model,
        j.type + " " + (j.summary?.toolVersion ?? ""),
        j.summary?.finalScore,
        " pts",
      );
    }
  }
  const seen = new Map();
  for (const run of runs.sort((a, b) => a.at - b.at)) {
    const prev = run.key && seen.get(run.key);
    if (prev?.value > 0 && prev.at !== run.at) run.change = round((100 * (run.value - prev.value)) / prev.value);
    if (run.key) seen.set(run.key, run);
  }
  return [...seen.values()]
    .filter((r) => r.change <= -10)
    .map((r) => ({
      id: "regression-" + r.type + "-" + r.shape + "-" + r.at,
      node: r.id,
      severity: "warn",
      title: r.type + " score dropped",
      detail:
        r.node +
        " · " +
        r.model +
        " · " +
        r.shape +
        " · " +
        r.change +
        "% vs previous run. Check workload and settings.",
    }))
    .reduce(
      (v, f) => {
        v.findings.push(f);
        return v;
      },
      {
        findings: [],
        panel: table(
          ["UTC run", "Node", "Test", "Model", "Shape", "Result", "Δ"],
          runs
            .reverse()
            .slice(0, 60)
            .map((r) => [date(r.at), r.node, r.type, r.model, r.shape, fmt(r.value, r.unit), fmt(r.change, "%")]),
          runs.some((r) => Number.isFinite(r.change))
            ? "Change vs previous matching model, node and test shape."
            : "Insufficient comparable completed runs to infer a trend.",
        ),
      },
    );
}

export function findings(src, nodes, now) {
  const list = [];
  for (const s of nodes) {
    const warn = (id, title, detail) => list.push({ id, node: s.id, title, detail, severity: "warn" });
    const age = now - (src.success(s.id)?.gpu ?? 0);
    if (!s.online || age > 60000)
      warn("stale", "Telemetry interrupted", "Check node connectivity and the latest successful GPU sample.");
    if (!s.online) continue;
    for (const h of s.health ?? [])
      list.push({ node: s.id, id: h.id, title: h.title, detail: h.detail, severity: h.severity });
    if (s.llmMonitoring && !s.metrics.llm.some((l) => l.available))
      warn(
        "model",
        "Model probe unavailable",
        "Check head telemetry. A failed probe cannot establish a model outage.",
      );
    if (s.role === "worker" && !src.nodes().some((n) => n.id === s.workerHeadId && n.online))
      warn("worker", "Head unavailable", "Verify the linked head and the worker connection.");
  }
  return [...list, ...benchmarks(src, nodes).findings];
}

export function query(src, { fields, hours, node }, now = Date.now()) {
  const nodes = src.nodes().filter((s) => !node || node === s.id);
  if (node && !nodes.length) throw Error("Unknown node");
  const energy = () => {
    const e = src.energy.snapshot(now);
    const calendar = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
    });
    const start = calendar.format(now);
    const month = src.energy
      .history(now)
      .hourly.filter((r) => calendar.format(r.t) === start && r.fleetCoverageMs);
    return table(
      ["Window", "Estimated fleet energy", "Covered"],
      [
        ["24h", fmt(e.energy24hKwh, " kWh"), fmt(e.coverage24hMs / 3600000, " h")],
        [
          "Month to date",
          month.length ? fmt(month.reduce((n, r) => n + r.fleetEnergyWh, 0) / 1000, " kWh") : "—",
          fmt(month.reduce((n, r) => n + r.fleetCoverageMs, 0) / 3600000, " h"),
        ],
        ["31d", fmt(e.energy31dKwh, " kWh"), fmt(e.coverage31dMs / 3600000, " h")],
      ],
      "Fleet-wide · " +
        fmt(e.currentWatts30s, " W") +
        " now · " +
        fmt(e.whPerOutputToken24h, " Wh/output token") +
        " over 24h",
    );
  };
  const providers = {
    fleetStatus: () =>
      table(
        ["Node", "Role", "Status", "GPU", "Temp", "Draw", "Free memory"],
        nodes.map((s) => {
          const ok = s.online && now - src.success(s.id)?.gpu < 60000;
          const g = ok ? s.metrics.gpu : null;
          return [
            s.name,
            s.role ?? "standalone",
            !s.online ? "Offline" : ok ? "Online" : "Stale",
            fmt(g?.usage, "%"),
            fmt(g?.temperature, "°C"),
            fmt(g?.power?.draw, " W"),
            fmt(ok ? s.metrics.unifiedMemory?.available : null, " MB"),
          ];
        }),
      ),
    metricsHistory: () => {
      const columns = ["Node", "Peak GPU W", "Low headroom MB", "Peak CPU %", "Conflicting buckets"];
      if (!src.metricsHistoryEnabled?.()) return table(columns, [], "Extended history is disabled.");
      const range = hours <= 1 ? "1h" : hours <= 6 ? "6h" : hours <= 24 ? "24h" : hours <= 168 ? "7d" : "30d";
      const rows = nodes.map((s) => {
        const { points } = src.gpu.query(s.id, range, now);
        const recent = points.filter(p => p.t >= now - hours * 3600000);
        const extremum = (field, stat, fn) => {
          const values = recent.map(p => p[field]?.[stat]).filter(Number.isFinite);
          return values.length ? fmt(fn(...values)) : "—";
        };
        const conflicts = recent.filter(p => p.memConflict).length;
        return [s.name, extremum("gpuPower", "max", Math.max),
          conflicts ? "Uncertain" : extremum("memFreeMB", "min", Math.min),
          extremum("cpuUtil", "max", Math.max), String(conflicts)];
      });
      return table(columns, rows, "Recorded buckets only. Missing readings are excluded.");
    },
    gpuHistory: () => gpuPanel(nodes, src.gpu, src.rollups, hours, now),
    modelStatus: () =>
      table(
        ["Node", "Model", "Decode", "Prefill", "Running", "Waiting"],
        nodes.flatMap((s) =>
          s.role === "worker"
            ? [[s.name, s.workerDerivedLabel ?? "Linked worker", "—", "—", "—", "—"]]
            : s.metrics.llm.map((l) =>
                s.online && l.available && (!l.sampledAt || now - l.sampledAt < 60000)
                  ? [
                      s.name,
                      l.modelId ?? "Unknown",
                      fmt(l.generationTps, " tok/s"),
                      fmt(l.prefillTps, " tok/s"),
                      fmt(l.requestsRunning),
                      fmt(l.requestsWaiting),
                    ]
                  : [s.name, "Unavailable", "—", "—", "—", "—"],
              ),
        ),
      ),
    benchmarkHistory: () => benchmarks(src, nodes).panel,
    energySummary: energy,
    tokenUsage: () =>
      table(
        ["Node", "Model", "Prompt", "Generated", "Cached"],
        src.tokens
          .snapshot("30d", now)
          .series.filter((r) => nodes.some((n) => n.id === r.sparkId))
          .flatMap((r) =>
            r.models.map((m) => [
              r.sparkId,
              m.modelId,
              fmt(m.promptTokens),
              fmt(m.completionTokens),
              fmt(m.cachedTokens),
            ]),
          ),
        "Trailing 30 UTC days · Recorded tokens only",
      ),
    healthFindings: () =>
      table(
        ["Node", "Severity", "Finding", "Evidence"],
        findings(src, nodes, now).map((f) => [f.node, f.severity, f.title, f.detail]),
        "Current rules and latest comparable results",
      ),
    activitySummary: () =>
      table(
        ["Time", "Node", "Event", "Level"],
        src.events
          .list({ limit: 100, sparkId: node || undefined })
          .filter((e) => e.ts >= now - hours * 3600000)
          .slice(0, 20)
          .map((e) => [date(e.ts), e.sparkId ?? "Fleet", e.type, e.severity ?? "info"]),
        "Recent events · Last " + hours + "h",
      ),
  };
  return { at: now, panels: Object.fromEntries(fields.map((key) => [key, providers[key]()])) };
}

// Send bounded tabular evidence, never a raw snapshot, request log or benchmark body.
export function evidence(data) {
  return Object.fromEntries(
    Object.entries(data.panels).map(([key, p]) => [
      key,
      {
        columns: p.columns,
        rows: p.rows.slice(0, 12).map((row) => row.map((value) => String(value).slice(0, 150))),
        note: p.note,
      },
    ]),
  );
}
