import test from "node:test";
import assert from "node:assert/strict";
import { SparkMonitor } from "../SparkMonitor.js";
import { LOW_POWER_STREAK, LOW_POWER_PROGRESS_MS } from "../../health/HealthEvaluator.js";

test("only an explicitly linked worker can borrow recent progress from an online head", () => {
  let clock = 100000;
  const head = new SparkMonitor({ id: "head", role: "head", isLocal: true });
  const worker = new SparkMonitor({ id: "worker", role: "worker", workerHeadId: "head", isLocal: true },
    {resolveHeadLlmProgressAt: id => id === "head" ? head.headLlmProgressAt() : null});
  head._healthNow = worker._healthNow = () => clock;
  head.online = worker.online = true;
  head._metrics.llm = [{ available:true, modelId:"test", port:9000, totalOutputTokens: 10 }];
  head._updateHealth("llm");
  head._metrics.llm[0].totalOutputTokens++;
  head._updateHealth("llm");
  worker._metrics.gpu = {usage:98, power:{draw:9}};
  for (let i=0; i<LOW_POWER_STREAK; i++) worker._updateHealth("gpu");
  assert.equal(worker._healthEval.lowPowerProgressing, true);
  assert.ok(!worker._health.some(f => f.id === "low-power"));
  worker.spark.workerHeadId = "other";
  assert.equal(worker._headLlmProgressAt(), null);
  worker.spark.workerHeadId = "head";
  head.online = false;
  assert.equal(worker._headLlmProgressAt(), null);
  head.online = true;
  clock += LOW_POWER_PROGRESS_MS + 1;
  worker._updateHealth("gpu");
  assert.ok(worker._health.some(f => f.id === "low-power"));
});
