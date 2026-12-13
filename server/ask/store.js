import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { atomicWrite } from "../util/atomicWrite.js";
import { DAY } from "./analytics.js";

export const ownerId = (uid) => createHash("sha256").update(uid).digest("hex");
const retention = 30 * DAY;

export function prune(user, now) {
  const recent = (r) => r.at > now - retention;
  user.conversations = user.conversations
    .map((c) => ({ ...c, turns: c.turns.filter(recent) }))
    .filter((c) => c.turns.length);
  user.findings = user.findings.filter(recent);
  user.reports = user.reports.filter(recent);
  return user;
}

export class PrivateStore {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  }
  owners() {
    return fs
      .readdirSync(this.root)
      .filter((f) => /^[a-f0-9]{64}\.json$/.test(f))
      .map((f) => f.slice(0, -5));
  }
  file(owner) {
    if (!/^[a-f0-9]{64}$/.test(owner)) throw Error("Invalid owner");
    return path.join(this.root, owner + ".json");
  }
  read(owner, now = Date.now()) {
    const file = this.file(owner);
    if (!fs.existsSync(file))
      return { version: 1, daily: true, dashboards: [], conversations: [], findings: [], reports: [] };
    const user = JSON.parse(fs.readFileSync(file, "utf8"));
    if (user.version !== 1) throw Error("Unsupported private data version");
    return prune(user, now);
  }
  // Synchronous read/modify/write. Never retain a stale user record across inference.
  update(owner, modify, now = Date.now()) {
    const u = this.read(owner, now);
    const result = modify(u);
    atomicWrite(this.file(owner), JSON.stringify(u));
    return result;
  }
  observe(current, now) {
    for (const owner of this.owners()) {
      try {
        const u = this.read(owner, now);
        const open = u.findings.filter((f) => !f.resolved);
        let changed = false;
        for (const f of open) {
          if (!current.some((c) => c.id === f.id && c.node === f.node && c.severity === f.severity)) {
            f.resolved = now;
            changed = true;
          }
        }
        for (const f of current) {
          if (!open.some((c) => !c.resolved && c.id === f.id && c.node === f.node)) {
            u.findings.unshift({ ...f, at: now });
            changed = true;
          }
        }
        if (changed || !u.cleanedAt || now - u.cleanedAt >= 3600000) {
          u.cleanedAt = now;
          atomicWrite(this.file(owner), JSON.stringify(u));
        }
      } catch {
        console.warn("[ask] Could not update private findings");
      }
    }
  }
}

const clock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function reviewDay(now) {
  const { year, month, day, hour, minute } = Object.fromEntries(
    clock.formatToParts(now).map((p) => [p.type, p.value]),
  );
  return hour === "07" && minute === "00" ? [year, month, day].join("-") : null;
}

export async function review(store, now, skip, run) {
  const day = reviewDay(now);
  if (!day) return;
  const pending = [];
  for (const owner of store.owners()) {
    const user = store.read(owner, now);
    if (!user.daily || user.lastReview === day) continue;
    const id = randomUUID();
    // Persist the claim before inference to avoid duplicate jobs after a restart.
    store.update(
      owner,
      (u) => {
        u.lastReview = day;
        u.reports.unshift({ id, at: now, summary: skip || "Review interrupted or still pending.", fields: [] });
      },
      now,
    );
    pending.push({ owner, id });
  }
  if (!pending.length || skip) return;
  let report;
  try {
    report = await run();
  } catch {
    report = { summary: "Review skipped. Local inference unavailable or interrupted.", fields: [] };
  }
  for (const { owner, id } of pending) {
    store.update(
      owner,
      (u) => {
        const entry = u.reports.find((r) => r.id === id);
        if (entry && u.daily) Object.assign(entry, report);
      },
      now,
    );
  }
}
