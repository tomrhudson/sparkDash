import { act } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "../testing/render";
import type { AlertSnapshot } from "../api/types";
import { FleetNotifications, badgeKey, desktopKey } from "./FleetNotifications";

const warning: AlertSnapshot = {
  active: [{ key: "a:llm", unitName: "Head", ruleId: "llm", label: "LLM is unavailable", severity: "warning" }],
  maintenanceUntil: null,
};
const empty: AlertSnapshot = { active: [], maintenanceUntil: null };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(desktopKey);
  localStorage.removeItem(badgeKey);
});

test("server alerts stay visible with browser notifications off", () => {
  const original = document.title;
  const { container } = render(<FleetNotifications snapshot={warning} />);
  expect(container.textContent).toContain("Head");
  expect(document.title).toBe(original);
});

test("opt-in sends only new alerts and escalations, suppresses maintenance, never replays on reconnect", () => {
  const notify = vi.fn();
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    constructor() { notify(); }
  });
  document.title = "sparkDash";
  const original = document.title;
  localStorage.setItem(badgeKey, "1");
  localStorage.setItem(desktopKey, "1");
  const { root } = render(<FleetNotifications snapshot={warning} />);
  const show = (snapshot?: AlertSnapshot) => act(() => root.render(<FleetNotifications snapshot={snapshot} />));
  expect(document.title).toBe("(1) " + original);
  expect(notify).not.toHaveBeenCalled();
  show(empty);
  show({ ...warning, maintenanceUntil: Date.now() + 1000 });
  show(warning);
  expect(notify).not.toHaveBeenCalled();
  show(empty);
  show(warning);
  show({ ...warning });
  expect(notify).toHaveBeenCalledTimes(1);
  show({ ...warning, active: [{ ...warning.active[0], severity: "critical" }] });
  expect(notify).toHaveBeenCalledTimes(2);
  show();
  expect(document.title).toBe(original);
  show(warning);
  expect(notify).toHaveBeenCalledTimes(2);
});
