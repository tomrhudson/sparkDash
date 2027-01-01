import { fleetExceptions } from "../../shared/fleetExceptions.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SparkSnapshot } from "../../api/types";
import { AlertTriangleIcon, ChevronRightIcon } from "../ui/icons";

type Alert = { key: string; spark: SparkSnapshot; label: string; detail?: string; severity: "critical" | "warning"; throttle?: boolean };

export function deriveAlerts(sparks: SparkSnapshot[], unit: "celsius" | "fahrenheit" = "celsius"): Alert[] {
  return sparks.flatMap((spark) => fleetExceptions(spark, unit).map(({ id, ...alert }) => ({
    key: spark.id + ":" + id, spark, ...alert, ...(id === "throttle" ? { throttle: true } : {}),
  })));
}

/**
 * Fleet exception strip. `showExceptions` is the user setting for the full list
 * (offline, disk, LLM, tailnet); throttle alerts are safety-relevant and always show.
 */
export function FleetAlertStrip({
  sparks,
  onSelect,
  showExceptions = true,
  temperatureUnit = "celsius",
}: {
  sparks: SparkSnapshot[];
  onSelect?: (id: string) => void;
  showExceptions?: boolean;
  temperatureUnit?: "celsius" | "fahrenheit";
}) {
  const alerts = useMemo(() => {
    const all = deriveAlerts(sparks, temperatureUnit);
    return showExceptions ? all : all.filter((a) => a.throttle);
  }, [sparks, showExceptions, temperatureUnit]);
  const firstSeen = useRef(new Map<string, number>());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const active = new Set(alerts.map((alert) => alert.key));
    for (const alert of alerts) if (!firstSeen.current.has(alert.key)) firstSeen.current.set(alert.key, Date.now());
    for (const key of firstSeen.current.keys()) if (!active.has(key)) firstSeen.current.delete(key);
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [alerts]);
  if (alerts.length === 0) return null;
  return (
    <section className="ov-alerts" aria-label="Active fleet exceptions">
      {alerts.map((alert) => {
        const mins = Math.max(0, Math.floor((now - (firstSeen.current.get(alert.key) ?? now)) / 60_000));
        return (
          <div key={alert.key} className={`alert-strip ov-alert ${alert.severity === "critical" ? "ov-alert--bad" : ""}`} role="status">
            <AlertTriangleIcon className="h-[18px] w-[18px] shrink-0" />
            <div className="ov-alert__text">
              <b>{alert.spark.name}</b> {alert.label}.
              <small>{[alert.detail, `${mins}m active`].filter(Boolean).join(" · ")}</small>
            </div>
            <button type="button" className="btn btn--sm" onClick={() => onSelect?.(alert.spark.id)}>
              Open {alert.spark.name}
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
