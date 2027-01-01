import { describe, expect, it } from "vitest";
import type { UnifiedMemoryMetrics } from "../../api/types";
import { makeSpark } from "../../testing/fixtures";
import { render } from "../../testing/render";
import { SparkPage } from "./SparkPage";
import { UnifiedMemoryPanel } from "./UnifiedMemoryPanel";

const pool: UnifiedMemoryMetrics = {
  total: 16_384,
  gpuUsed: 8_192,
  cpuUsed: 2_048,
  used: 10_240,
  available: 6_144,
  percentage: 63,
  oomRisk: "medium",
};

describe("Unified memory on the Spark detail page", () => {
  it("renders the memory split without bandwidth telemetry", () => {
    const { container } = render(<UnifiedMemoryPanel um={pool} gpu={null} llm={[]} />);
    expect(container.textContent).toContain("GPU processes 8.0 GB");
    expect(container.textContent).toContain("System 2.0 GB");
    expect(container.textContent).toContain("Free 6.0 GB");
    expect(container.textContent).not.toContain("GB/s");
  });

  it("still shows reported bandwidth", () => {
    const um = { ...pool, bandwidth: { current: 12.5, peak: 400 } };
    const { container } = render(<UnifiedMemoryPanel um={um} gpu={null} llm={[]} />);
    expect(container.textContent).toContain("12.5 / 400 GB/s");
  });

  it("keeps a valid zero split even when bandwidth is null", () => {
    const spark = makeSpark();
    spark.metrics.unifiedMemory = {
      ...pool, gpuUsed: 0, cpuUsed: 0, used: 0, percentage: 0,
      available: pool.total, oomRisk: "low", bandwidth: null,
    };
    const { container } = render(<SparkPage spark={spark} temperatureUnit="celsius" />);
    expect(container.querySelector(".panel-memory")?.textContent).toContain("Free 16.0 GB");
    expect(container.querySelector("[data-vram-breakdown]")).toBeNull();
  });

  it("shows the GPU fallback exactly once when the pool reports only capacity", () => {
    const spark = makeSpark();
    spark.metrics.unifiedMemory = { total: pool.total } as UnifiedMemoryMetrics;
    spark.metrics.gpu!.vram = { used: 8_192, total: pool.total, available: 6_144, percentage: 50 };
    const { container } = render(<SparkPage spark={spark} temperatureUnit="celsius" />);
    expect(container.querySelectorAll("[data-vram-breakdown]")).toHaveLength(1);
    expect(container.querySelector("[data-headroom]")?.textContent).toBe("6.0 GB free");
    expect(container.querySelector("[data-legend]")?.textContent).toBe("Model 8.0 GB");
    expect(container.querySelector(".panel-memory")).toBeNull();
  });
});
