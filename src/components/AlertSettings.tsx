import { useState } from "react";
import { apiFetch } from "../api/client";
import { badgeKey, desktopKey, optedIn } from "./FleetNotifications";

type Timing = { enabled: boolean; forSec: number };
type Rule = { id: string; name: string; description: string; defaults: Timing; overrides: Partial<Timing> };
type Channel = {
  id?: string; type: string; name: string; url: string; enabled: boolean;
  minSeverity: string; status?: { lastError?: string | null };
};
type Config = { enabled: boolean; rules: Rule[]; channels: Channel[]; repeatIntervalMin: number };

export function AlertSettings() {
  const [config, setConfig] = useState<Config>();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [desktop, setDesktop] = useState(() => optedIn(desktopKey));
  const [badge, setBadge] = useState(() => optedIn(badgeKey));

  async function run(action: () => Promise<string>) {
    setMessage("");
    setBusy(true);
    try { setMessage(await action()); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Alert settings unavailable"); }
    finally { setBusy(false); }
  }

  function write<T>(path: string, body: unknown) {
    return apiFetch<T>("/api/alerts/" + path, {
      method: "PUT", headers: { "X-SparkDash-Alert-Admin": token },
      body: JSON.stringify(body), redirect: "error",
    });
  }

  function mute(minutes: number) {
    void run(async () => {
      const { maintenanceUntil } = await write<{ maintenanceUntil: number | null }>("maintenance", { minutes });
      setToken("");
      return maintenanceUntil ? "LLM notifications paused until " + new Date(maintenanceUntil).toLocaleTimeString() : "LLM notifications resumed";
    });
  }

  function save(current: Config) {
    void run(async () => {
      const rules = Object.fromEntries(current.rules.map(r => [r.id, r.overrides]));
      setConfig(await write<Config>("config", { rules, channels: current.channels, repeatIntervalMin: current.repeatIntervalMin }));
      setToken("");
      return "Saved alert rules and channels";
    });
  }

  function changeRule(id: string, change: Partial<Timing>) {
    if (config) setConfig({ ...config, rules: config.rules.map(r => r.id === id
      ? { ...r, overrides: { ...r.overrides, ...change } } : r) });
  }
  function changeChannel(index: number, patch: Partial<Channel> | null) {
    if (config) setConfig({ ...config, channels: config.channels.flatMap((c, i) =>
      i !== index ? [c] : patch ? [{ ...c, ...patch }] : []) });
  }

  return <details className="my-3 text-sm" onToggle={e => {
    if (!e.currentTarget.open) { setToken(""); setConfig(undefined); setMessage(""); return; }
    void run(async () => { setConfig(await apiFetch<Config>("/api/alerts/config")); return ""; });
  }}>
    <summary className="cursor-pointer font-semibold">Alerts</summary>
    {busy && <p>Working…</p>}
    {message && <p role="status">{message}</p>}
    {config && !config.enabled && <p>Server alerts are off. Set SPARKDASH_ALERTS=1 on the server to enable them.</p>}
    {config?.enabled && <fieldset disabled={busy} className="grid min-w-0 gap-3 py-3">
      <p className="text-xs text-muted">Browser preferences apply immediately on this device while the dashboard is open.</p>
      <label><input type="checkbox" checked={badge} onChange={() => void run(async () => {
        localStorage.setItem(badgeKey, badge ? "0" : "1"); setBadge(!badge); return "";
      })} /> Show active count in tab title</label>
      <label><input type="checkbox" checked={desktop} onChange={() => void run(async () => {
        if (!desktop && (typeof Notification === "undefined" || await Notification.requestPermission() !== "granted"))
          return "Browser notification permission unavailable";
        localStorage.setItem(desktopKey, desktop ? "0" : "1"); setDesktop(!desktop); return "";
      })} /> Desktop notifications</label>
      <label>Alert administrator token
        <input className="field-input" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn--sm" disabled={!token} onClick={() => mute(15)}>Pause LLM alerts for 15 min</button>
        <button type="button" className="btn btn--sm" disabled={!token} onClick={() => mute(0)}>Resume LLM alerts</button>
      </div>
      <strong>Rules and delay in seconds</strong>
      {config.rules.map(r => {
        const timing = { ...r.defaults, ...r.overrides };
        return <div key={r.id} className="flex items-center justify-between gap-2">
          <label><input type="checkbox" checked={timing.enabled} onChange={e => changeRule(r.id, { enabled: e.target.checked })} /> {r.name}
            <span className="block text-xs text-muted">{r.description}</span>
          </label>
          <input className="field-input" style={{ width: 84 }} type="number" aria-label={r.name + " delay in seconds"} min={0} max={86400}
            value={timing.forSec} onChange={e => changeRule(r.id, { forSec: Number(e.target.value) })} />
        </div>;
      })}
      <label>Repeat interval in minutes (0 disables reminders)
        <input className="field-input" type="number" min={0} max={10080} value={config.repeatIntervalMin}
          onChange={e => setConfig({ ...config, repeatIntervalMin: Number(e.target.value) })} />
      </label>
      <strong>Delivery channels</strong>
      {config.channels.map((c, i) => <fieldset key={c.id ?? i} className="grid min-w-0 gap-2">
        <legend>Channel {i + 1}</legend>
        <input className="field-input" aria-label="Channel name" placeholder="Name" value={c.name} onChange={e => changeChannel(i, { name: e.target.value })} />
        <select className="field-input" aria-label="Channel type" value={c.type} onChange={e => changeChannel(i, { type: e.target.value })}>
          {["ntfy", "gotify", "slack", "discord", "webhook"].map(type => <option key={type}>{type}</option>)}
        </select>
        <input className="field-input" type="password" autoComplete="off" aria-label="Channel URL" placeholder="Destination URL" value={c.url}
          onFocus={e => e.target.select()} onChange={e => changeChannel(i, { url: e.target.value })} />
        <select className="field-input" aria-label="Minimum severity" value={c.minSeverity} onChange={e => changeChannel(i, { minSeverity: e.target.value })}>
          <option value="warning">Warning and critical</option><option value="critical">Critical only</option>
        </select>
        {c.status?.lastError && <p>{c.status.lastError}</p>}
        <label><input type="checkbox" checked={c.enabled} onChange={e => changeChannel(i, { enabled: e.target.checked })} /> Enable delivery</label>
        <button type="button" className="btn btn--sm" onClick={() => changeChannel(i, null)}>Remove channel</button>
      </fieldset>)}
      <button type="button" className="btn btn--sm" disabled={config.channels.length >= 20} onClick={() =>
        setConfig({ ...config, channels: [...config.channels, { name: "", type: "ntfy", url: "", enabled: false, minSeverity: "critical" }] })}>Add channel</button>
      <button type="button" className="btn btn--primary" disabled={!token} onClick={() => save(config)}>Save alert rules and channels</button>
    </fieldset>}
  </details>;
}
