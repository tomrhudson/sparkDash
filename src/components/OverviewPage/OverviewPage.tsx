import { useEffect, useMemo, useState } from "react";
import type { SparkSnapshot } from "../../api/types";
import { isWorkerSpark } from "../../api/sparkRole";
import { updateAllHermes, wakeAllSparks } from "../../api/client";
import { ShutdownAll } from "../ShutdownAll";
import { FleetEnergyCard } from "./FleetEnergyCard";
import { deriveAlerts, FleetAlertStrip } from "./FleetAlertStrip";
import { FleetTokenTotals } from "./FleetTokenTotals";
import { FleetKpis } from "./FleetKpis";
import { ACTIVITY_ID, ENERGY_ID, TOKENS_ID, idToPath } from "../../constants";
import { SparkCard } from "./SparkCard";
import { ActivityFeed } from "./ActivityFeed";
import { ActivityIcon, PlusIcon, ServerIcon, ChevronRightIcon, PowerOnIcon, RotateIcon } from "../ui/icons";
import { formatMb } from "../../shared/formatBytes";
import { vramContextFor } from "../../shared/vramBreakdown";
import { makeHeadResolver } from "../../shared/sparkHead";
import { SparkCore } from "./SparkCore";
import { AppLink } from "../ui/AppLink";
import "../../styles/overview.css";

interface OverviewPageProps {
  sparks: SparkSnapshot[];
  connection?: "live" | "stale" | "waiting";
  onRetry?: () => void;
  onAdd?: () => void;
  onSettings?: () => void;
  hideOffline?: boolean;
  hideWorkers?: boolean;
  showFleetEnergy?: boolean;
  showFleetExceptions?: boolean;
  showOverviewSearch?: boolean;
  /** Overview LLM token totals card (cumulative tokens per model). */
  showLlmTokenTotals?: boolean;
  /** VRAM bar split by engine / system / free, judged by headroom. On by default. */
  showVramBreakdown?: boolean;
  temperatureUnit?: "celsius" | "fahrenheit";
  onSelectSpark?: (id: string) => void;
  /** Open a dedicated page (Token totals, Fleet energy, Activity). */
  onNavigate?: (id: string) => void;
}

export function OverviewPage({
  sparks,
  connection = "live",
  onRetry,
  onAdd,
  onSettings,
  hideOffline = false,
  hideWorkers = false,
  showFleetEnergy = true,
  showFleetExceptions = false,
  showOverviewSearch = false,
  showLlmTokenTotals = true,
  showVramBreakdown = true,
  temperatureUnit = "celsius",
  onSelectSpark,
  onNavigate,
}: OverviewPageProps) {
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!retrying) return;
    const timer = setTimeout(() => setRetrying(false), 1500);
    return () => clearTimeout(timer);
  }, [retrying]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline" | "issues">("all");
  const withoutWorkers = useMemo(
    () => (hideWorkers ? sparks.filter((s) => !isWorkerSpark(s)) : sparks),
    [sparks, hideWorkers]
  );
  const issueIds = useMemo(() => {
    if (!showOverviewSearch || statusFilter !== "issues") return null;
    return new Set(deriveAlerts(sparks).map((alert) => alert.spark.id));
  }, [sparks, showOverviewSearch, statusFilter]);
  // Stable between renders that change nothing it depends on (a keystroke elsewhere, a dialog).
  const visibleSparks = useMemo(
    () =>
      withoutWorkers.filter((spark) => {
        if (hideOffline && !spark.online && !(showOverviewSearch && statusFilter === "offline")) return false;
        if (showOverviewSearch && query && !spark.name.toLowerCase().includes(query.toLowerCase())) return false;
        if (showOverviewSearch && statusFilter === "online" && !spark.online) return false;
        if (showOverviewSearch && statusFilter === "offline" && spark.online) return false;
        if (issueIds && !issueIds.has(spark.id) && !spark.health?.length) return false;
        return true;
      }),
    [withoutWorkers, hideOffline, showOverviewSearch, query, statusFilter, issueIds]
  );
  // Head lookup and VRAM contexts for the whole fleet in one pass (not one scan per card).
  const cardContext = useMemo(() => {
    const resolveHead = makeHeadResolver(sparks);
    const byId = new Map<string, { head: SparkSnapshot | null; vram: ReturnType<typeof vramContextFor> | null }>();
    for (const spark of sparks) {
      byId.set(spark.id, {
        head: resolveHead(spark),
        vram: showVramBreakdown ? vramContextFor(spark, sparks, resolveHead) : null,
      });
    }
    return byId;
  }, [sparks, showVramBreakdown]);
  const hiddenWorkerCount = hideWorkers ? sparks.filter(isWorkerSpark).length : 0;
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchMsg, setBatchMsg] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  /** Spark ids we started a batch Hermes update on; drives the live progress bar. */
  const [batchRun, setBatchRun] = useState<string[] | null>(null);

  const onlineCount = sparks.filter((s) => s.online).length;
  const hermesMonitoredCount = sparks.filter((s) => s.hermes?.monitoring).length;
  const hermesPendingUpdateCount = sparks.filter((s) => s.hermes?.updateAvailable === true).length;

  // Live batch progress — counted from WS snapshots, not from the one-shot HTTP response.
  const batchProg = (() => {
    if (!batchRun || batchRun.length === 0) return null;
    let done = 0;
    let failed = 0;
    for (const id of batchRun) {
      const h = sparks.find((s) => s.id === id)?.hermes;
      if (!h) continue;
      if (h.status === "error") {
        done += 1;
        failed += 1;
      } else if (h.status === "success" || h.finishedAt != null) {
        done += 1;
      }
    }
    return { total: batchRun.length, done, failed };
  })();

  // A new snapshot arrives more often than this timeout. Only restart it
  // when settlement changes, or when a new batch begins.
  const settled = batchProg != null && batchProg.done === batchProg.total;
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(() => setBatchRun(null), 6000);
    return () => clearTimeout(timer);
  }, [batchRun, settled]);

  async function handleUpdateAllHermes() {
    if (hermesMonitoredCount === 0) return;
    setBatchLoading(true);
    setBatchMsg(null);
    try {
      const res = await updateAllHermes();
      const started = res.results.filter((r) => r.started);
      const skipped = res.results.filter((r) => r.skipped).length;
      const failed = res.results.filter((r) => !r.ok && !r.skipped).length;
      const parts = [`${started.length} update${started.length === 1 ? "" : "s"} started`];
      if (skipped) parts.push(`${skipped} skipped`);
      if (failed) parts.push(`${failed} failed`);
      setBatchMsg({
        text: parts.join(", "),
        tone: failed === 0 ? "ok" : "err",
      });
      // Merge with any in-flight batch instead of replacing (server may skip
      // already-running jobs, which must not clear a live progress bar).
      setBatchRun((prev) => {
        const ids = started.map((r) => r.id);
        if (ids.length === 0) return prev;
        return [...new Set([...(prev ?? []), ...ids])];
      });
    } catch (err: unknown) {
      setBatchMsg({
        text: err instanceof Error ? err.message : "Batch hermes update failed",
        tone: "err",
      });
    } finally {
      setBatchLoading(false);
      setTimeout(() => setBatchMsg(null), 6000);
    }
  }

  async function handleWakeAll() {
    setBatchLoading(true);
    setBatchMsg(null);
    try {
      const res = await wakeAllSparks();
      const ok = res.results.filter((r) => r.ok).length;
      const fail = res.results.filter((r) => !r.ok).length;
      setBatchMsg({
        text: fail === 0 ? `${ok} wake packet(s) sent` : `${ok} sent, ${fail} failed`,
        tone: fail === 0 ? "ok" : "err",
      });
    } catch (err: unknown) {
      setBatchMsg({
        text: err instanceof Error ? err.message : "Batch wake failed",
        tone: "err",
      });
    } finally {
      setBatchLoading(false);
      setTimeout(() => setBatchMsg(null), 6000);
    }
  }

  const waiting = connection === "waiting";
  const empty = sparks.length === 0;
  const allHidden = !empty && withoutWorkers.length === 0;
  const allOffline = hideOffline && withoutWorkers.length > 0 && withoutWorkers.every((s) => !s.online);
  const capacity = sparks.reduce((n, s) => n + (s.metrics.gpu?.vram?.total || s.metrics.unifiedMemory?.total || 0), 0);
  const subtitle = [
    capacity > 0 ? `${formatMb(capacity)} ${sparks.some((s) => s.kind === "host") ? "total GPU memory" : "unified memory"}` : null,
    hiddenWorkerCount ? `${hiddenWorkerCount} worker${hiddenWorkerCount === 1 ? "" : "s"} hidden` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="ov">
      <div className="ov-title">
        <h1>Fleet overview</h1>
        <div className="ov-btns">
          <span className="ov-status" role="status">
            <i className={`sdot ${connection === "live" ? "" : "sdot--warn"}`} />
            {waiting ? "Connecting" : connection === "live" ? "Live" : "Stale data"}
          </span>
          {onAdd && <button type="button" className="btn btn--primary" onClick={onAdd}>
            <PlusIcon className="h-4 w-4" /> Add Spark
          </button>}
        </div>
      </div>
      <section className="ov-hero" aria-label="Fleet status">
        <SparkCore />
        <div className="ov-intro">
          <div className="ov-kicker"><ActivityIcon className="h-4 w-4" /> Fleet status</div>
          <h2>{waiting ? "Waiting for telemetry" : connection === "stale" ? "Telemetry interrupted" :
            empty ? "No Sparks registered" : `${onlineCount} of ${sparks.length} ${sparks.length === 1 ? "unit" : "units"} online`}</h2>
          <p>{waiting ? "Connecting to the server. Retries are automatic." :
            connection === "stale" ? "Showing the last known fleet readings." :
            empty ? "Add a DGX Spark or GPU host to start monitoring." :
            subtitle || "Monitoring GPU, memory and power across your fleet."}</p>
          {connection !== "live" && onRetry ? (
            <button type="button" className="btn" onClick={() => { setRetrying(true); onRetry(); }} disabled={retrying}>
              <RotateIcon className={`h-3.5 w-3.5${retrying ? " animate-spin" : ""}`} />
              {retrying ? "Reconnecting…" : "Retry connection"}
            </button>
          ) : empty && onAdd ? (
            <button type="button" className="btn" onClick={onAdd}><PlusIcon className="h-4 w-4" /> Add first Spark</button>
          ) : onNavigate && (
            <AppLink className="btn" href={idToPath(ACTIVITY_ID)} onNavigate={() => onNavigate(ACTIVITY_ID)}>
              View activity <ChevronRightIcon className="h-3.5 w-3.5" />
            </AppLink>
          )}
        </div>
      </section>
      <FleetAlertStrip sparks={sparks} onSelect={onSelectSpark} showExceptions={showFleetExceptions} temperatureUnit={temperatureUnit} />
      <FleetKpis sparks={sparks} waiting={waiting} />
      {!empty && <div className="ov-units">
        <h2>Sparks <span className="tag">{visibleSparks.length}</span></h2>
        <div className="ov-btns">
          {batchMsg && (
            <span className={`ov-batchmsg ${batchMsg.tone === "ok" ? "is-ok" : "is-err"}`} role="status">
              {batchMsg.text}
            </span>
          )}
          {batchProg && (
            <div className="ov-prog">
              <span className="ov-prog__label">
                <RotateIcon className="h-3 w-3" />
                Updating Hermes {"\u2014"} {batchProg.done}/{batchProg.total}
                {batchProg.failed > 0 && <span className="text-danger">({batchProg.failed} failed)</span>}
                <button type="button" onClick={() => setBatchRun(null)} aria-label="Dismiss update progress" title="Dismiss" className="ov-prog__x">
                  {"\u2715"}
                </button>
              </span>
              <div className="ov-prog__track">
                <div
                  className={`ov-prog__fill ${batchProg.failed > 0 ? "is-err" : ""}`}
                  style={{ width: `${batchProg.total > 0 ? Math.round((batchProg.done / batchProg.total) * 100) : 0}%` }}
                />
              </div>
            </div>
          )}
          {hermesMonitoredCount > 0 && (
            <button
              type="button"
              onClick={() => void handleUpdateAllHermes()}
              disabled={batchLoading}
              title="Run `hermes update` on every Spark with Hermes Agent enabled"
              className={`btn ${hermesPendingUpdateCount > 0 ? "ov-btn--pending" : ""}`}
            >
              <RotateIcon className="h-3.5 w-3.5" />
              Update Hermes
              {hermesPendingUpdateCount > 0 && (
                <span
                  className="ov-badge"
                  title={`${hermesPendingUpdateCount} Spark${hermesPendingUpdateCount === 1 ? "" : "s"} with a Hermes update available`}
                >
                  {hermesPendingUpdateCount}
                </span>
              )}
            </button>
          )}
          {sparks.some((spark) => spark.kind === "host") && (
            <button
              type="button"
              onClick={() => void handleWakeAll()}
              disabled={batchLoading}
              title="Wake dedicated GPU hosts that have a MAC configured. DGX Spark has no Wake-on-LAN."
              className="btn"
            >
              <PowerOnIcon className="h-3.5 w-3.5" />
              Wake all
            </button>
          )}
          <ShutdownAll sparks={sparks} className="ov-shutdown" />
        </div>
      </div>}

      {showOverviewSearch && !empty ? (
        <div className="ov-search" role="search" aria-label="Filter fleet units">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search units by name"
            aria-label="Search units by name"
            className="ov-input"
          />
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
            aria-label="Filter units by status"
            className="ov-input ov-input--select"
          >
            <option value="all">All statuses</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
            <option value="issues">Issues</option>
          </select>
        </div>
      ) : null}

      <div className="ov-grid">
        {!empty && <div className="ov-sparks" data-count={visibleSparks.length}>
          {visibleSparks.length === 0 && (
            <div className="panel ov-empty">
              {allHidden ? "Worker nodes are hidden" : allOffline ? "All visible Sparks are offline" : "No units match these filters."}
              {allHidden || allOffline ? (
                <button className="btn btn--sm" onClick={onSettings}>Open settings</button>
              ) : (
                <button className="btn btn--sm" onClick={() => { setQuery(""); setStatusFilter("all"); }}>Clear filters</button>
              )}
            </div>
          )}
          {visibleSparks.map((spark) => {
            const ctx = cardContext.get(spark.id);
            return (
              <SparkCard
                key={spark.id}
                spark={spark}
                headSpark={ctx?.head ?? null}
                vramContext={ctx?.vram ?? null}
                temperatureUnit={temperatureUnit}
                onSelect={onSelectSpark}
              />
            );
          })}
        </div>}
        <div className={`ov-side${empty ? " is-empty" : ""}`}>
          {empty && <section className="panel ov-card">
            <div className="ov-card__head">
              <h2 className="ov-card__title"><ServerIcon className="h-4 w-4" /> Sparks</h2>
              {onAdd && <button type="button" className="ov-link" onClick={onAdd}><PlusIcon className="h-3.5 w-3.5" /> Add Spark</button>}
            </div>
            <div className="ov-placeholder">
              <ServerIcon className="ov-placeholder__icon" />
              <h3>{waiting ? "Waiting for Spark data" : "No Sparks yet"}</h3>
              <p>{waiting ? "Your devices will appear once connected." : "Connect a DGX Spark or GPU host."}</p>
            </div>
          </section>}
          {!empty && showFleetEnergy ? <FleetEnergyCard nodeCount={sparks.length} nodeNames={Object.fromEntries(sparks.map((s) => [s.id, s.name]))} onOpenDetails={onNavigate ? () => onNavigate(ENERGY_ID) : undefined} /> : null}
          {!empty && showLlmTokenTotals ? <FleetTokenTotals onOpenDetails={onNavigate ? () => onNavigate(TOKENS_ID) : undefined} /> : null}
          <section className="panel ov-card" aria-label="Recent activity">
            <ActivityFeed overview limit={6} onSelectSpark={onSelectSpark} onViewAll={onNavigate ? () => onNavigate(ACTIVITY_ID) : undefined} />
          </section>
        </div>
      </div>
    </div>
  );
}
