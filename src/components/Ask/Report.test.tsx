import { describe, it, expect } from "vitest";
import { render, flush } from "../../testing/render";
import { ASK_ID, idToPath, pathToId } from "../../constants";
import { Visuals } from "./Report";
import { fields, layoutOf, starters } from "./data";

describe("Private views", () => {
  it("routes /ask without treating it as a node", () => {
    expect(pathToId("/ask")).toBe(ASK_ID);
    expect(idToPath(ASK_ID)).toBe("/ask");
  });
  it("renders all allowed OpenUI panels with literal, source-backed data", async () => {
    const panels = Object.fromEntries(
      fields.map((f) => [f, { columns: ["Reading"], rows: [[f + " 49°C <b>"]], note: "Sample" }]),
    );
    const { container } = render(<Visuals fields={fields} panels={panels} wide={[]} />);
    await flush();
    expect(fields).toContain("metricsHistory");
    expect(container.querySelectorAll("article")).toHaveLength(fields.length);
    for (const f of fields) expect(container.textContent).toContain(f + " 49°C <b>");
    expect(container.querySelector("b")).toBeNull();
  });
  it("strips identifiers and stored readings when refreshing a dashboard", () => {
    expect(Object.keys(layoutOf(starters[0])).sort()).toEqual(["fields", "hours", "node", "wide"]);
  });
});
