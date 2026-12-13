import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SparkSnapshot } from "../../api/types";
import { fetchLlmTokenTotals } from "../../api/llmTokenClient";
import { formatTokensCompact } from "../../shared/tokenFormat";
import { MetricArt, type MetricKind } from "./MetricArt";
import { TrendLine } from "../ui/TrendLine";
import { aggregateModelTotals } from "./FleetTokenTotals";
import { computeFleetTotals, pushRolling } from "./fleetStats";

interface Trends {
  decode: number[];
  power: number[];
  mem: number[];
}

// Survives leaving and re-entering the Overview within one browser session.
let persisted: Trends = { decode: [], power: [], mem: [] };

/** Test helper: forget the samples kept across mounts. */
export function _resetFleetKpiTrends(): void {
  persisted = { decode: [], power: [], mem: [] };
}

function Kpi({
  kind,
  label,
  value,
  unit,
  right,
  trend,
  color,
  foot,
}: {
  kind: MetricKind;
  label: string;
  value: string;
  unit: string;
  right?: ReactNode;
  trend?: readonly number[];
  color: string;
  foot?: ReactNode;
}) {
  return (
    <div className="panel ov-kpi">
      <MetricArt kind={kind} />
      <div className="ov-kpi__row">
        <span className="eyebrow">{label}</span>
        {right}
      </div>
      <div className="big-num">
        {value}
        <small>{unit}</small>
      </div>
      {trend ? <TrendLine className="ov-trend" data={trend} height={24} color={color} min={0} /> : <div className="ov-kpi__foot">{foot}</div>}
    </div>
  );
}

/** Four fleet-wide KPI tiles computed from live snapshots. */
export function FleetKpis({
  sparks,
  snapshotKey = sparks,
  waiting = false,
}: {
  sparks: SparkSnapshot[];
  /**
   * Identity of the snapshot the sparks came from. A trend sample is added when this changes
   * (a snapshot arrived), not when `sparks` is merely re-filtered by the search box.
   */
  snapshotKey?: unknown;
  waiting?: boolean;
}) {
  const totals = useMemo(() => computeFleetTotals(sparks), [sparks]);
  const totalsRef = useRef(totals);
  totalsRef.current = totals;
  const [trends, setTrends] = useState<Trends>(persisted);
  const [tokens, setTokens] = useState<{ completion: number; prompt: number } | null>(null);

  useEffect(() => {
    const t = totalsRef.current;
    if (!t.total || waiting) return;
    setTrends((prev) => {
      const next = {
        decode: pushRolling(prev.decode, t.decodeTps),
        power: pushRolling(prev.power, t.powerW),
        mem: pushRolling(prev.mem, t.memUsedMb / 1024),
      };
      persisted = next;
      return next;
    });
  }, [snapshotKey, waiting]);

  useEffect(() => {
    if (waiting || !totals.total) return;
    let cancelled = false;
    const load = () =>
      fetchLlmTokenTotals("today")
        .then((res) => {
          if (cancelled) return;
          const agg = aggregateModelTotals(res.series || []);
          setTokens(agg.totalCompletion + agg.totalPrompt > 0 ? { completion: agg.totalCompletion, prompt: agg.totalPrompt } : null);
        })
        .catch(() => {
          if (!cancelled) setTokens(null);
        });
    void load();
    const t = window.setInterval(load, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [waiting, totals.total]);

  const available = !waiting && totals.total > 0;
  const memGb = totals.memUsedMb / 1024;
  const memPct = totals.memTotalMb > 0 ? Math.round((totals.memUsedMb / totals.memTotalMb) * 100) : null;
  const tokensCompact = tokens ? formatTokensCompact(tokens.completion).match(/^([\d.,]+)\s*(.*)$/) : null;

  return (
    <div className="ov-kpis">
      <Kpi
        kind="decode"
        label="Fleet decode"
        value={available ? totals.decodeTps.toFixed(1) : "—"}
        unit="tok/s"
        trend={available ? trends.decode : undefined}
        color="var(--color-accent)"
      />
      <Kpi
        kind="power"
        label="Fleet power"
        value={available ? totals.powerW.toFixed(0) : "—"}
        unit="W"
        trend={available ? trends.power : undefined}
        color="var(--color-chart-alt)"
      />
      <Kpi
        kind="memory"
        label="Memory in use"
        value={available ? memGb.toFixed(0) : "—"}
        unit="GB"
        right={memPct != null ? <span className="ov-delta mono">{memPct}%</span> : undefined}
        trend={available ? trends.mem : undefined}
        color="var(--color-info)"
      />
      {available && tokens && tokensCompact ? (
        <Kpi
          kind="tokens"
          label="Tokens today"
          value={tokensCompact[1]}
          unit={tokensCompact[2] || "tok"}
          foot={`generated · ${formatTokensCompact(tokens.prompt)} prefill`}
          color="var(--color-success)"
        />
      ) : (
        <Kpi
          kind="units"
          label="Online"
          value={waiting ? "—" : String(totals.online)}
          unit={waiting ? "units" : `/ ${totals.total} units`}
          foot={!available ? null : totals.online === totals.total ? "all units reachable" : `${totals.total - totals.online} offline`}
          color="var(--color-success)"
        />
      )}
    </div>
  );
}
