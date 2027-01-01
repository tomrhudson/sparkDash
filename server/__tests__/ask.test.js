import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { once } from "node:events";
import { LlmProbe } from "../collectors/LlmProbe.js";
import { parseReport, generate, tools } from "../ask/model.js";
import { createGate, readiness, registerAsk, scopeFor } from "../ask/routes.js";
import { PrivateStore, prune, reviewDay, review, ownerId } from "../ask/store.js";
import { query, gpuPanel, benchmarks, Rollups, DAY } from "../ask/analytics.js";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ask-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const monitors = [
  {
    id: "alpha",
    name: "Alpha",
    online: true,
    metrics: { llm: [], gpu: { usage: 49, temperature: 47, power: { draw: 45 } } },
  },
];
function sources() {
  return {
    nodes: () => monitors,
    busy: () => false,
    success: () => ({ gpu: Date.now() }),
    gpu: { get: () => ({ t: [100, 200], u: [10, 60], c: [46, 54], p: [null, 70] }) },
    energy: { snapshot: () => ({}), history: () => ({ hourly: [] }) },
    tokens: { snapshot: () => ({ series: [] }) },
    events: { list: () => [] },
    decode: { getHistory: () => [] },
    prefill: { getHistory: () => [] },
    quality: { getHistorySummaries: () => [] },
    tool: { list: () => [] },
  };
}
test("private API partitioning and rejected identity, origin and view mutations", async (t) => {
  const app = express();
  app.use(express.json());
  const old = process.env.SPARKDASH_TOKEN;
  process.env.SPARKDASH_TOKEN = "test-auth";
  const root = fixture(t);
  const ask = registerAsk(app, sources(), {
    enabled: true,
    root,
    head: "alpha",
    proxy: "127.0.0.1",
    origin: "https://test.invalid",
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    ask.stop();
    server.close();
    if (old) process.env.SPARKDASH_TOKEN = old;
    else delete process.env.SPARKDASH_TOKEN;
  });
  const call = (user, route, method = "GET", body, headers = {}) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/ask/" + route, {
      method,
      headers: {
        Authorization: "Bearer test-auth",
        "X-Authentik-Uid": user.repeat(64),
        Origin: "https://test.invalid",
        "X-SparkDash-Ask": "1",
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const spec = { title: "Private", fields: ["fleetStatus"] };
  assert.equal((await call("", "status")).status, 403);
  assert.equal((await call("a", "status", "GET", undefined, { Authorization: "Bearer wrong" })).status, 403);
  assert.equal((await call("a", "dashboards", "POST", spec, { Origin: "https://other.invalid" })).status, 403);
  const a = await (await call("a", "dashboards", "POST", spec)).json();
  assert.ok(a.id);
  assert.deepEqual(await (await call("b", "dashboards")).json(), []);
  for (const method of ["PUT", "DELETE"])
    assert.equal((await call("b", "dashboards/" + a.id, method, spec)).status, 404);
  assert.equal((await (await call("a", "dashboards")).json()).length, 1);
  assert.equal((await call("a", "query", "POST", { fields: ["shutdown"] })).status, 400);
  const data = await (await call("a", "query", "POST", { fields: tools })).json();
  assert.equal(data.panels.fleetStatus.rows[0][3], "49%");
  assert.equal((await call("a", "chat", "POST", { question: "Inspect" })).status, 409);
  const store = new PrivateStore(path.join(root, "users"));
  store.update(ownerId("a".repeat(64)), (u) => {
    u.findings.push({ at: Date.now(), detail: "private" });
    u.reports.push({ at: Date.now(), summary: "private" });
    u.conversations.push({ id: "sample", turns: [{ at: Date.now(), question: "private" }] });
  });
  for (const name of ["diagnostics", "conversations"]) {
    assert.match(await (await call("a", name)).text(), /private/);
    assert.doesNotMatch(await (await call("b", name)).text(), /private/);
  }
});
test("OpenUI accepts only registered literal panels", () => {
  assert.deepEqual(parseReport('root = Report("Measured", ["gpuHistory"])').fields, ["gpuHistory"]);
  for (const bad of [
    'Query("fetch", {})',
    'Report("ok", ["shutdown"])',
    'Report("ok", ["gpuHistory"])\\nextra = Action("open_url")',
    'Report("<script>", ["gpuHistory"])',
    'Report("ok",["modelStatus","modelStatus"])',
  ]) {
    assert.throws(() => parseReport("root = " + bad));
  }
});
test("inference sends only local chat and bounds malformed stream retries", async () => {
  let n = 0;
  const r = await generate({
    question: "hello",
    signal: AbortSignal.timeout(2000),
    fetcher: async (url, opt) => {
      n++;
      assert.equal(url, "http://127.0.0.1:4000/v1/chat/completions");
      assert.equal(JSON.parse(opt.body).model, "local-active");
      return new Response('data: {"choices":[{"delta":{"content":"bad"}}]}\n\n');
    },
  });
  assert.equal(n, 2);
  assert.equal(r.fallback, true);
});
test("active jobs block requests and cancel in-flight analysis", async () => {
  let busy = true;
  const gate = createGate(() => busy);
  await assert.rejects(gate.use(() => assert.fail()));
  busy = false;
  const job = gate.use(async (signal) => {
    await Promise.resolve();
    signal.throwIfAborted();
  });
  assert.match(gate.status(), /busy/);
  gate.cancel();
  await assert.rejects(job);
  assert.equal(gate.status(), "");
});
test("DST and persistent once-per-day claims, skipped review and expiry", async (t) => {
  const store = new PrivateStore(fixture(t)),
    a = ownerId("a"),
    b = ownerId("b");
  const now = Date.parse("2026-12-12T12:00:00Z");
  assert.equal(reviewDay(now), "2026-12-12");
  assert.equal(reviewDay(Date.parse("2026-06-12T11:00:00Z")), "2026-06-12");
  assert.equal(reviewDay(now + 60000), null);
  store.update(
    a,
    (u) => {
      u.dashboards.push({ title: "kept" });
    },
    now,
  );
  store.update(
    b,
    (u) => {
      u.daily = false;
    },
    now,
  );
  let calls = 0;
  const run = async () => {
    calls++;
    return { summary: "Healthy" };
  };
  await review(store, now, "", run);
  await review(store, now, "", run);
  await review(store, now + DAY, "Busy", run);
  assert.equal(calls, 1);
  assert.equal(store.read(a, now + DAY).reports[0].summary, "Busy");
  assert.equal(store.read(b, now + DAY).reports.length, 0);
  const u = store.read(a, now + 32 * DAY);
  assert.equal(u.reports.length, 0);
  assert.equal(u.dashboards.length, 1);
  u.conversations = [{ turns: [{ at: now }, { at: now + 31 * DAY }] }];
  assert.equal(prune(u, now + 32 * DAY).conversations[0].turns.length, 1);
});
test("observations, null power, long-term weighted bins and expiry", (t) => {
  const file = path.join(fixture(t), "gpu.json"),
    rollups = new Rollups(file);
  const p = gpuPanel(monitors, sources().gpu, rollups, 2, 300);
  assert.deepEqual(p.rows[0].slice(2), ["35", "60", "2"]);
  assert.equal(p.rows[2][4], "1");
  for (const [i, v] of [10, 20, 90].entries()) rollups.add("alpha", i * 150000, v, 50, null);
  rollups.flush(DAY);
  const q = gpuPanel(monitors, null, new Rollups(file), 24, DAY);
  assert.deepEqual(q.rows[0].slice(2), ["40", "90", "3"]);
  rollups.flush(32 * DAY);
  assert.equal(rollups.rows.size, 0);
});
test("only compare completed runs with matching settings", () => {
  const src = sources();
  const job = (at, tps, maxTokens = 256) => ({
    startedAt: at,
    status: "completed",
    config: { modelId: "A", maxTokens },
    results: [{ totalDecodeTokens: 4, concurrency: 1, aggregateDecodeTps: tps }],
  });
  src.decode.getHistory = () => [job(1, 100), job(2, 60, 128)];
  assert.equal(benchmarks(src, monitors).findings.length, 0);
  src.decode.getHistory = () => [job(1, 100), job(2, 60)];
  assert.equal(benchmarks(src, monitors).findings.length, 1);
  assert.equal(scopeFor({ question: "over the last hour" }, monitors).hours, 1);
  assert.equal(scopeFor({ question: "Compare both over the last two days" }, monitors).hours, 48);
});
test("loopback collector exposes only measurements, reports busy and fails closed", async () => {
  const probe = new LlmProbe({ id: "a", lanIp: "127.0.0.1" });
  const m = await probe.probeLoopback(
    async () =>
      JSON.stringify({
        status: "ok",
        model_ids: ["Qwen"],
        warming: false,
        max_batch_size: 16,
        live: { connections: 1, waiting: 2, decode_tokens_per_second: 45, prefill_tokens_per_second: 0 },
      }) + "\n--metrics--\ntensorfold:generation_tokens_total 900",
  );
  assert.deepEqual([m.modelId, m.generationTps, m.requestsWaiting, m.totalOutputTokens], ["Qwen", 45, 2, 900]);
  const src = { nodes: () => [{ id: "a", online: true, metrics: { llm: [m] } }] };
  assert.equal(readiness(src, "a"), "");
  assert.ok(readiness(src, "a", true));
  assert.equal(
    (
      await probe.probeLoopback(async () => {
        throw Error("sensitive");
      })
    ).available,
    false,
  );
});

test("extended history answers are scoped and never give uncertain intervals a free-memory value", () => {
  const src = { nodes: () => [{id: "a", name: "A"}, {id: "b", name: "B"}],
    metricsHistoryEnabled: () => true,
    gpu: {query: (id, range, now) => {
      assert.equal(id, "b");
      assert.equal(range, "6h");
      return {points: [{t: now, memConflict: {max:1}, memFreeMB: {min: 8000}, cpuUtil: {max: 77}}]};
    }} };
  const scope = {fields: ["metricsHistory"], hours: 4, node: "b"};
  assert.deepEqual(query(src, scope).panels.metricsHistory.rows, [["B","—","Uncertain","77","1"]]);
  src.metricsHistoryEnabled = () => false;
  assert.deepEqual(query(src, scope).panels.metricsHistory.rows, []);
});
