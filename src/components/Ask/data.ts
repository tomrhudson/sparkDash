import { authHeaders } from "../../api/authToken";

export const labels = {
  fleetStatus: "Fleet status",
  gpuHistory: "GPU history",
  metricsHistory: "Extended metrics",
  modelStatus: "Model performance",
  benchmarkHistory: "Benchmark comparison",
  energySummary: "Fleet energy",
  tokenUsage: "Token usage",
  healthFindings: "Health findings",
  activitySummary: "Recent activity",
};
export type Field = keyof typeof labels;
export const fields = Object.keys(labels) as Field[];
export const links: Record<Field, string> = {
  fleetStatus: "/",
  gpuHistory: "/",
  metricsHistory: "/",
  modelStatus: "/",
  benchmarkHistory: "/bench/decode",
  energySummary: "/energy",
  tokenUsage: "/tokens",
  healthFindings: "/activity",
  activitySummary: "/activity",
};
export interface Layout {
  fields: Field[];
  wide: Field[];
  hours: number;
  node: string;
}
export interface Board extends Layout {
  id?: string;
  title: string;
}
export interface Series {
  name: string;
  metric: string;
  from: number;
  to: number;
  points: [number, number | null][];
}
export interface Panel {
  columns: string[];
  rows: string[][];
  note: string;
  series?: Series[];
}
export interface Result {
  at: number;
  panels: Partial<Record<Field, Panel>>;
}
export interface Turn extends Layout {
  at: number;
  question: string;
  summary: string;
  facts: Result["panels"];
}
export interface Thread {
  id: string;
  turns: Turn[];
}
export interface Status {
  account: string;
  paused: string;
  daily: boolean;
  schedule: boolean;
  nodes: { id: string; name: string }[];
}
export interface Finding {
  id: string;
  node: string;
  title: string;
  detail: string;
  severity: string;
  at?: number;
  resolved?: number;
}
export interface Diagnostics {
  active: Finding[];
  history: Finding[];
  reports: (Pick<Turn, "summary" | "at" | "fields"> & { id: string; facts?: Turn["facts"] })[];
}
export const starters: Board[] = [
  {
    title: "Fleet Operations",
    hours: 2,
    node: "",
    fields: ["fleetStatus", "gpuHistory", "healthFindings", "activitySummary"],
    wide: ["gpuHistory"],
  },
  {
    title: "Inference Performance",
    hours: 8,
    node: "",
    fields: ["modelStatus", "tokenUsage", "energySummary"],
    wide: ["modelStatus"],
  },
  {
    title: "Benchmark Lab",
    hours: 24,
    node: "",
    fields: ["benchmarkHistory", "modelStatus", "healthFindings"],
    wide: ["benchmarkHistory"],
  },
];

let account = "";
export function bindAccount(id: string) {
  account = id;
}
export async function request(path: string, method = "GET", data?: unknown, signal?: AbortSignal) {
  const res = await fetch("/api/ask/" + path, {
    method,
    body: data === undefined ? undefined : JSON.stringify(data),
    signal,
    redirect: "error",
    cache: "no-store",
    headers: {
      ...authHeaders(),
      "X-SparkDash-Ask": "1",
      ...(account && path !== "status" ? { "X-Ask-Account": account } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok)
    throw Error((await res.json().catch(() => null))?.error ?? "Private workspace unavailable. Sign in again.");
  return res;
}
export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const r = await request(path, method, data);
  return r.status === 204 ? (undefined as T) : await r.json();
}
export async function chat(body: unknown, signal: AbortSignal, progress: (s: string) => void) {
  const r = await request("chat", "POST", body, signal);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw Error("Response interrupted. Please retry.");
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.progress || event.summary) progress(event.summary || event.progress);
      if (event.turn) return event as { id: string; turn: Turn };
    }
  }
}
export function layoutOf({ fields, wide, node, hours }: Layout) {
  return { fields, wide, node, hours };
}
export const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
