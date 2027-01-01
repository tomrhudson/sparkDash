import { useEffect, useRef } from "react";
import type { AlertSnapshot } from "../api/types";

export const desktopKey = "sparkDash.desktopAlerts";
export const badgeKey = "sparkDash.tabBadge";

export function optedIn(key: string) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

// Subscribe only to server-confirmed alerts. A first snapshot (including
// reconnect) establishes a baseline without replaying old notifications.
export function FleetNotifications({ snapshot }: { snapshot?: AlertSnapshot }) {
  const previous = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!snapshot) { previous.current = null; return; }
    const before = previous.current;
    previous.current = new Map(snapshot.active.map(a => [a.key, a.severity]));
    if (!before || !optedIn(desktopKey) || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const alert of snapshot.active) {
      if (alert.ruleId === "llm" && snapshot.maintenanceUntil) continue;
      const old = before.get(alert.key);
      if (!old || (old === "warning" && alert.severity === "critical")) {
        try {
          new Notification("sparkDash · " + alert.severity, {
            body: alert.unitName + " · " + alert.label, tag: alert.key,
          });
        } catch { /* Some browsers require a service worker. Keep the dashboard visible. */ }
      }
    }
  }, [snapshot]);

  const count = snapshot?.active.length ?? 0;
  const badge = optedIn(badgeKey);
  useEffect(() => {
    if (!badge || !count) return;
    const original = document.title;
    document.title = "(" + count + ") " + original;
    return () => { document.title = original; };
  }, [count, badge]);

  if (!snapshot || (!count && !snapshot.maintenanceUntil)) return null;
  return <section className="mb-3 grid gap-1 text-sm" aria-label="Server alerts">
    {snapshot.maintenanceUntil && <p>LLM alerts paused until {new Date(snapshot.maintenanceUntil).toLocaleTimeString()}</p>}
    {snapshot.active.map(a => <p key={a.key}><strong>{a.severity === "critical" ? "Critical" : "Warning"}</strong> · {a.unitName} · {a.label}</p>)}
  </section>;
}
