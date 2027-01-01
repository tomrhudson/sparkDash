import { act } from "react";
import { it, expect, vi } from "vitest";
import { flush, render } from "../../testing/render";
import { getUnitHistory } from "../../api/client";
import { HistoryPanel } from "./HistoryPanel";

vi.mock("../../api/client", () => ({getUnitHistory: vi.fn()}));

it("loads on demand and filters mixed buckets without filling headroom gaps", async () => {
  const stat = {avg: 33, min: 12, max: 48};
  vi.mocked(getUnitHistory).mockResolvedValue({
    enabled: true, from: 0, to: 900000, stepMs: 60000, llmStepMs: 300000,
    points: [{ t: 0, memConflict: stat, memFreeMB: stat, memAvailableMB: stat }],
    cache: {events: [], endpoints: [{port: 9000, points: [{t:0, pool: {capacity: 2048, active:512, unclaimed:128}}]}]},
    llm: [{port: 9000, insights: {available: true, sampleBuckets: 3, cache: {hitRate: 0.73}}, changes: [{t: 350000, model: "B"}], points: [
      {t: 0, model: "A", genTps: stat}, {t: 300000, mixed: true, genTps: {avg: 800, max: 800}},
      {t: 600000, model: "B", genTps: {avg: 56, max: 56}},
    ]}],
  });
  const {container} = render(<HistoryPanel id="demo" temperatureUnit="celsius"/>);
  expect(getUnitHistory).not.toHaveBeenCalled();
  act(() => container.querySelector("button")!.click());
  await flush();
  expect(container.textContent).toContain("Headroom uncertain");
  expect(container.querySelector('[aria-label="Headroom history"]')).toBeNull();
  expect(container.textContent).toContain("High 800");
  expect(container.textContent).toContain("73%");
  expect(container.textContent).toContain("128 positions");
  const filter = container.querySelector("select")!;
  act(() => { filter.value = "A"; filter.dispatchEvent(new Event("change", {bubbles: true})); });
  await flush();
  expect(getUnitHistory).toHaveBeenLastCalledWith("demo", "24h", "A");
  expect(container.textContent).not.toContain("128 positions");
  expect(container.textContent).toContain("High 48");
  expect(container.textContent).not.toContain("High 800");
});
