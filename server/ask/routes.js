import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Rollups, query, findings, evidence } from "./analytics.js";
import { PrivateStore, ownerId, review } from "./store.js";
import { tools, layout, generate } from "./model.js";
import { authenticate } from "../auth.js";

const dashboard = layout.extend({ title: z.string().trim().min(1).max(90) });
const input = z
  .object({
    question: z.string().trim().min(1).max(2000),
    context: z.string().max(120).default(""),
    conversation: z.uuid().optional(),
    node: z.string().max(100).optional(),
    hours: z.number().int().min(1).max(720).optional(),
  })
  .strict();

export function identity(req, proxy, origin) {
  const ip = req.socket.remoteAddress?.replace(/^::ffff:/, "");
  const uid = req.get("X-Authentik-Uid");
  if (!proxy || !origin || ip !== proxy || !uid || !/^[0-9a-f]{64}$/i.test(uid)) return null;
  if (req.method !== "GET" && (req.get("origin") !== origin || req.get("X-SparkDash-Ask") !== "1")) return null;
  if (!req.headers.authorization || authenticate(req).mode !== "bearer") return null;
  return ownerId(uid);
}

export function scopeFor(body, nodes, last) {
  const q = body.question.toLowerCase();
  const names = nodes.filter((s) => [s.id, s.name].some((x) => x && q.includes(x.toLowerCase())));
  const fleet = names.length > 1 || /\b(fleet|both|all nodes|all sparks)\b/.test(q);
  const time = q
    .replace(/\b(?:last|past|previous) (hour|day|week)\b/g, "1 $1")
    .replace(
      /\b(one|two|three|four|six|eight|twelve|twenty-four)\b/g,
      (word) => ({ one: 1, two: 2, three: 3, four: 4, six: 6, eight: 8, twelve: 12, "twenty-four": 24 })[word],
    )
    .match(/\b(\d+)\s*(hour|hr|h|day|d|week|w)s?\b/);
  const inferred = time
    ? Number(time[1]) * ({ d: 24, w: 168 }[time[2][0]] ?? 1)
    : /week/.test(q)
      ? 168
      : /day|24h/.test(q)
        ? 24
        : null;
  return {
    node: fleet ? "" : (names[0]?.id ?? body.node ?? last?.node ?? ""),
    hours: Math.min(720, Math.max(1, inferred ?? body.hours ?? last?.hours ?? 2)),
    wide: [],
  };
}

export function createGate(busy) {
  let active;
  return {
    status: () => (busy() ? "Benchmark in progress" : active ? "Local inference busy" : ""),
    cancel: () => active?.abort(),
    async use(run, signal) {
      if (busy() || active) throw Error("Busy");
      const c = new AbortController();
      active = c;
      const combined = AbortSignal.any([c.signal, AbortSignal.timeout(60000), ...(signal ? [signal] : [])]);
      try {
        const result = await run(combined);
        combined.throwIfAborted();
        return result;
      } finally {
        active = null;
      }
    },
  };
}

export function readiness(src, head, scheduled = false, now = Date.now()) {
  const node = src.nodes().find((n) => n.id === head);
  const model = node?.metrics.llm.find((m) => m.via === "ssh-read");
  if (
    !node?.online ||
    !model?.available ||
    !model.sampledAt ||
    now - model.sampledAt > 30000 ||
    model.warming !== false ||
    !/^qwen/i.test(model.modelId)
  )
    return "Local Qwen unavailable";
  if (
    scheduled &&
    (model.requestsRunning !== 0 ||
      model.requestsWaiting !== 0 ||
      model.generationTps !== 0 ||
      model.prefillTps !== 0)
  )
    return "Model activity detected or unknown";
  return "";
}

export function registerAsk(app, src, config) {
  const { root, enabled, proxy, origin, head, daily } = config;
  if (!enabled) return null;
  const store = new PrivateStore(path.join(root, "users"));
  src.rollups = new Rollups(path.join(root, "rollups.json"));
  const gate = createGate(src.busy);
  const reason = (scheduled = false) =>
    gate.status() ||
    (!process.env.SPARKDASH_ASK_KEY ? "Local inference unconfigured" : readiness(src, head, scheduled));
  const current = () => findings(src, src.nodes(), Date.now());
  const limited = new Map();
  app.use("/api/ask", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const owner = identity(req, proxy, origin);
    if (!owner) return res.status(403).json({ error: "Sign in through the configured Authentik proxy." });
    const now = Date.now();
    if (req.get("X-Ask-Account") && req.get("X-Ask-Account") !== owner.slice(0, 20))
      return res.status(403).json({ error: "Session changed. Reload the workspace." });
    const key = owner + (req.path === "/chat" ? "-chat" : "");
    const recent = (limited.get(key) ?? []).filter((t) => now - t < 60000);
    if (recent.length >= (req.path === "/chat" ? 12 : 120))
      return res.status(429).json({ error: "Please wait before requesting another analysis." });
    limited.set(key, [...recent, now]);
    res.locals.owner = owner;
    next();
  });
  app.get("/api/ask/status", (req, res) => {
    const owner = res.locals.owner;
    const u = store.read(owner);
    res.json({
      account: owner.slice(0, 20),
      daily: u.daily,
      schedule: daily,
      paused: reason(),
      nodes: src.nodes().map((s) => ({ id: s.id, name: s.name })),
    });
  });
  app.post("/api/ask/query", (req, res) => {
    const spec = layout.parse(req.body);
    res.json(query(src, spec));
  });
  app.get("/api/ask/dashboards", (req, res) => res.json(store.read(res.locals.owner).dashboards));
  app.post("/api/ask/dashboards", (req, res) => {
    const item = { ...dashboard.parse(req.body), id: randomUUID() };
    store.update(res.locals.owner, (u) => {
      if (u.dashboards.length >= 100) throw Error("Limit");
      u.dashboards.unshift(item);
    });
    res.status(201).json(item);
  });
  app.put("/api/ask/dashboards/:id", (req, res) => {
    const changes = dashboard.parse(req.body);
    const item = store.update(res.locals.owner, (u) => {
      const item = u.dashboards.find((d) => d.id === req.params.id);
      if (item) return Object.assign(item, changes);
    });
    if (!item) return res.sendStatus(404);
    res.json(item);
  });
  for (const type of ["conversations", "dashboards"]) {
    app.delete("/api/ask/" + type + "/:id", (req, res) => {
      const deleted = store.update(res.locals.owner, (u) => {
        const i = u[type].findIndex((c) => c.id === req.params.id);
        if (i < 0) return false;
        u[type].splice(i, 1);
        return true;
      });
      res.sendStatus(deleted ? 204 : 404);
    });
  }
  app.get("/api/ask/conversations", (req, res) => res.json(store.read(res.locals.owner).conversations));
  app.get("/api/ask/diagnostics", (req, res) => {
    const u = store.read(res.locals.owner);
    res.json({ active: current(), history: u.findings, reports: u.reports });
  });
  app.post("/api/ask/diagnostics", (req, res) => {
    const prefs = z.object({ daily: z.boolean().optional() }).strict().parse(req.body);
    const value = store.update(res.locals.owner, (u) => (u.daily = prefs.daily ?? u.daily));
    res.json({ daily: value });
  });
  app.post("/api/ask/chat", async (req, res) => {
    const body = input.parse(req.body);
    const owner = res.locals.owner;
    const conversation = store.read(owner).conversations.find((c) => c.id === body.conversation);
    if (body.conversation && !conversation) return res.sendStatus(404);
    const paused = reason();
    if (paused) return res.status(409).json({ error: paused });
    const previous = conversation?.turns.slice(-4) ?? [];
    const scope = scopeFor(body, src.nodes(), previous.at(-1));
    const data = query(src, { ...scope, fields: tools });
    const facts = evidence(data);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    res.set({ "Content-Type": "application/x-ndjson", "X-Accel-Buffering": "no" });
    const send = (event) => res.write(JSON.stringify(event) + "\n");
    const notify = (message) => send({ progress: message });
    notify("Reading fleet telemetry");
    try {
      const result = await gate.use(
        (signal) =>
          generate({
            question: body.question,
            context: body.context,
            previous: previous.map((t) => [t.question, t.summary]),
            evidence: facts,
            notify,
            signal,
          }),
        controller.signal,
      );
      const id = conversation?.id ?? randomUUID();
      if (result.fallback) {
        const status = data.panels.fleetStatus;
        result.summary = "Layout unavailable. " + status.rows.map((row) => row.slice(0, 3).join(" · ")).join(". ");
      }
      if (!result.fallback) send({ summary: result.summary });
      const turn = {
        ...result,
        ...scope,
        question: body.question,
        at: data.at,
        facts: Object.fromEntries(result.fields.map((k) => [k, data.panels[k]])),
      };
      store.update(owner, (u) => {
        const thread = u.conversations.find((c) => c.id === id);
        if (!thread && conversation) throw Error("Deleted");
        u.conversations = [
          { id, turns: [...(thread?.turns ?? []), turn] },
          ...u.conversations.filter((c) => c.id !== id),
        ];
      });
      send({ id, turn });
    } catch {
      if (!res.destroyed)
        send({ error: "Analysis interrupted. Check local inference or benchmark status and retry." });
    } finally {
      res.end();
    }
  });
  app.use("/api/ask", (_req, res) => res.sendStatus(404));
  app.use("/api/ask", (err, _req, res, _next) => {
    if (!res.headersSent)
      res
        .status(err instanceof z.ZodError ? 400 : 422)
        .json({ error: "Unable to process this view. Check the selected nodes and fields." });
  });

  let lastSave = 0;
  const tick = async (now = Date.now()) => {
    if (now - lastSave >= 300000) {
      src.rollups.flush(now);
      lastSave = now;
    }
    store.observe(current(), now);
    if (daily)
      await review(store, now, reason(true), () =>
        gate.use(async (signal) => {
          const data = query(src, { fields: tools, hours: 24, node: "" }, now);
          const facts = evidence(data);
          const result = await generate({
            question:
              "Review the last day of fleet health, performance and incidents. Mention gaps and give a next check.",
            context: "Daily review",
            evidence: facts,
            signal,
          });
          return { ...result, facts };
        }),
      );
  };
  const timer = setInterval(() => tick().catch(() => console.warn("[ask] Review tick failed")), 20000);
  timer.unref();
  return {
    rollups: src.rollups,
    cancel: gate.cancel,
    tick,
    stop() {
      clearInterval(timer);
      gate.cancel();
      src.rollups.flush();
    },
  };
}
