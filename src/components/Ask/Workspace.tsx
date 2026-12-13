import { useEffect, useRef, useState } from "react";
import { SparkCore } from "../OverviewPage/SparkCore";
import {
  api,
  bindAccount,
  chat,
  layoutOf,
  when,
  type Board,
  type Diagnostics,
  type Finding,
  type Status,
  type Thread,
  type Turn,
} from "./data";
import Boards from "./Boards";
import { Visuals } from "./Report";
import "./ask.css";

const tabs = ["Ask", "Dashboards", "Diagnostics", "History"] as const;
type Tab = (typeof tabs)[number];
const prompts = [
  "Compare GPU temperature and utilization over the last two hours",
  "Explain current health warnings and check for throttling",
  "Compare recent benchmark runs",
  "Show this month’s fleet energy usage",
];
interface Props {
  compact: boolean;
  context: string;
  expand: () => void;
  close: () => void;
}
const message = (e: unknown) => (e instanceof Error ? e.message : "Request failed");
function Findings({ items, ask }: { items: Finding[]; ask: (text: string) => void }) {
  return (
    <>
      {items.map((item, i) => (
        <article key={i} className="ask-card">
          <small>
            {item.node} · {item.severity} {item.at && " · " + when(item.at)}{" "}
            {item.resolved && " · resolved " + when(item.resolved)}
          </small>
          <h3>{item.title}</h3>
          <p>{item.detail}</p>
          <button
            onClick={() =>
              ask(
                "Explain the " +
                  item.title +
                  " finding on " +
                  item.node +
                  ". Evidence: " +
                  item.detail +
                  ". What should I check?",
              )
            }
          >
            Investigate ↗
          </button>
        </article>
      ))}
    </>
  );
}
function Answer({ turn, save }: { turn: Turn; save: (board: Board) => void }) {
  return (
    <article className="ask-answer">
      <h3>{turn.question}</h3>
      <small>Local analysis · {when(turn.at)}</small>
      <p>{turn.summary}</p>
      {!!turn.fields.length && (
        <>
          <Visuals fields={turn.fields} wide={turn.wide} panels={turn.facts} />
          <button onClick={() => save({ ...layoutOf(turn), title: turn.question.slice(0, 90) })}>
            Open as dashboard ↗
          </button>
        </>
      )}
    </article>
  );
}

export default function Workspace({ compact, context, expand, close }: Props) {
  const [status, setStatus] = useState<Status>();
  const [tab, select] = useState<Tab>("Ask");
  const [question, setQuestion] = useState("");
  const [thread, setThread] = useState<Thread>();
  const [history, setHistory] = useState<Thread[]>([]);
  const [filter, search] = useState("");
  const [diagnostics, setDiagnostics] = useState<Diagnostics>();
  const [board, setBoard] = useState<Board>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const pending = useRef<AbortController | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const account = useRef("");
  const latest = useRef<HTMLDivElement>(null);
  const [refresh, update] = useState(0);
  const previousContext = useRef(context);
  useEffect(() => {
    if (compact) {
      drawer.current?.showModal();
      input.current?.focus();
    } else drawer.current?.close();
  }, [compact]);
  useEffect(() => {
    let live = true;
    async function check() {
      try {
        const s = await api<Status>("status");
        if (!live) return;
        if (account.current && account.current !== s.account) {
          setStatus(undefined);
          location.reload();
          return;
        }
        bindAccount(s.account);
        if (!account.current) await api("diagnostics", "POST", {});
        account.current = s.account;
        if (live) {
          setStatus(s);
          setError((old) => (old.startsWith("Private workspace unavailable.") ? "" : old));
        }
      } catch {
        if (live) {
          setStatus(undefined);
          setError("Private workspace unavailable. Sign in through Authentik and try again.");
          pending.current?.abort();
        }
      }
    }
    void check();
    const timer = setInterval(check, 15000);
    window.addEventListener("focus", check);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!status) return;
    let live = true;
    if (tab === "Diagnostics" || tab === "History") {
      api<Diagnostics>("diagnostics")
        .then((d) => {
          if (live) setDiagnostics(d);
        })
        .catch((e) => setError(message(e)));
      if (tab === "History")
        api<Thread[]>("conversations")
          .then((d) => {
            if (live) setHistory(d);
          })
          .catch((e) => setError(message(e)));
    }
    return () => {
      live = false;
    };
  }, [tab, status, refresh]);
  useEffect(() => {
    if (thread && tab === "Ask") latest.current?.scrollIntoView({ block: "nearest" });
  }, [thread, tab]);
  function switchTo(t: Tab) {
    setError("");
    select(t);
    if (t === "Dashboards") setBoard(undefined);
  }
  function save(b: Board) {
    setBoard(b);
    select("Dashboards");
    if (compact) expand();
  }
  async function send(text: string) {
    if (!text.trim() || pending.current || !status) return;
    if (status.paused) {
      setError(status.paused);
      return;
    }
    select("Ask");
    setError("");
    setQuestion(text);
    setProgress("Connecting to local Qwen");
    const ctrl = new AbortController();
    pending.current = ctrl;
    const page = previousContext.current;
    const node = status.nodes.find((n) => n.id === page)?.id;
    try {
      const { id, turn } = await chat(
        { question: text, context: page, node, conversation: thread?.id },
        ctrl.signal,
        setProgress,
      );
      setThread({ id, turns: [...(thread?.turns ?? []), turn] });
      setQuestion("");
    } catch (e) {
      if (!ctrl.signal.aborted) setError(message(e));
    } finally {
      pending.current = null;
      setProgress("");
    }
  }
  const reports = diagnostics?.reports.filter((r) =>
    (r.summary + " " + when(r.at)).toLowerCase().includes(filter.toLowerCase()),
  );
  const body = (
    <section className="ask-work" aria-label="Ask sparkDash">
      <div className="ask-actions ask-heading">
        <h1>
          Ask <span>sparkDash</span>
        </h1>
        {compact && (
          <>
            <button onClick={expand}>Expand ↗</button>
            <button onClick={close} aria-label="Close assistant">
              ✕
            </button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {status ? (
        <>
          <div className="ask-actions ask-tabs">
            {tabs.map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => switchTo(t)}>
                {t}
              </button>
            ))}
          </div>
          <div className="ask-actions">
            <small className={status.paused ? "ask-warn" : "ask-ready"}>● {status.paused || "Local Qwen"}</small>
            <small>Read only · Private</small>
            {tab === "Ask" && thread && (
              <button
                disabled={!!progress}
                onClick={() => {
                  setThread(undefined);
                  setQuestion("");
                  input.current?.focus();
                }}
              >
                + New chat
              </button>
            )}
          </div>
          {tab === "Ask" && (
            <>
              {!thread && (
                <div className="ask-hero">
                  <div>
                    <small>FLEET ANALYSIS</small>
                    <h2>
                      What would you like
                      <br />
                      to investigate?
                    </h2>
                    <p>Compare nodes, explore recent runs or turn a question into a live dashboard.</p>
                  </div>
                  {!compact && <SparkCore />}
                </div>
              )}
              {thread?.turns.map((turn, i) => (
                <div key={turn.at} ref={i === thread.turns.length - 1 ? latest : null}>
                  <Answer turn={turn} save={save} />
                </div>
              ))}
              {!thread && (
                <div className="ask-prompts">
                  {prompts.map((p) => (
                    <button key={p} disabled={!!progress || !!status.paused} onClick={() => send(p)}>
                      {p}
                      <span>↗</span>
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(question);
                }}
              >
                <textarea
                  ref={input}
                  aria-label="Question"
                  rows={2}
                  maxLength={2000}
                  value={question}
                  disabled={!!progress}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask about your fleet…"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                <div className="ask-actions">
                  <small role="status">{progress || "Enter to send · Shift + Enter for a new line"}</small>
                  {progress ? (
                    <button type="button" onClick={() => pending.current?.abort()}>
                      Stop
                    </button>
                  ) : (
                    <button type="submit" className="ask-primary" disabled={!question.trim() || !!status.paused}>
                      Ask ↗
                    </button>
                  )}
                </div>
              </form>
              <small>
                Conversations expire after 30 days. AI interpretations can be wrong. Check the source readings.
              </small>
            </>
          )}
          {tab === "Dashboards" && <Boards initial={board} status={status} onAsk={send} />}
          {tab === "Diagnostics" && (
            <>
              <div className="ask-actions">
                <h2>Current findings</h2>
                <button onClick={() => update((n) => n + 1)}>Refresh</button>
                <button
                  disabled={!!status.paused}
                  onClick={() =>
                    send(
                      "Review fleet health over the last 24 hours. Explain the evidence and suggest read-only checks.",
                    )
                  }
                >
                  Analyze now
                </button>
              </div>
              {diagnostics && !diagnostics.active.length && (
                <p>No active findings. Continuous checks are running.</p>
              )}
              <Findings items={diagnostics?.active ?? []} ask={send} />
              <label>
                <input
                  type="checkbox"
                  checked={status.daily && status.schedule}
                  disabled={!status.schedule}
                  onChange={async (e) => {
                    const daily = e.target.checked;
                    try {
                      await api("diagnostics", "POST", { daily });
                      setStatus({ ...status, daily });
                    } catch (e) {
                      setError(message(e));
                    }
                  }}
                />{" "}
                Daily private report at 7 AM New York time · Skips busy periods
              </label>
              <h2>Finding history · 30 days</h2>
              <Findings items={diagnostics?.history ?? []} ask={send} />
              {!diagnostics?.history.length && <small>No recorded incidents.</small>}
            </>
          )}
          {tab === "History" && (
            <>
              <input
                type="search"
                placeholder="Search conversations and daily reports"
                aria-label="Search history"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              <h2>Daily reports</h2>
              {!reports?.length && <small>No matching reports yet.</small>}
              {reports?.map((r) => (
                <details key={r.id} className="ask-card">
                  <summary>
                    {when(r.at)} · {r.summary}
                  </summary>
                  {r.facts && (
                    <Visuals fields={Object.keys(r.facts) as Turn["fields"]} wide={[]} panels={r.facts} />
                  )}
                </details>
              ))}
              <h2>Recent conversations</h2>
              {!history.length && <small>No conversations yet.</small>}
              {history
                .filter((c) =>
                  c.turns.some((t) => (t.summary + " " + t.question).toLowerCase().includes(filter.toLowerCase())),
                )
                .map((c) => (
                  <div key={c.id} className="ask-actions">
                    <button
                      disabled={!!progress}
                      onClick={() => {
                        setThread(c);
                        select("Ask");
                        setQuestion("");
                      }}
                    >
                      {c.turns[0].question}
                    </button>
                    <small>{when(c.turns.at(-1)!.at)}</small>
                    <button
                      disabled={!!progress}
                      onClick={async () => {
                        if (!confirm("Delete this private conversation?")) return;
                        try {
                          await api("conversations/" + c.id, "DELETE");
                          if (thread?.id === c.id) setThread(undefined);
                          update((n) => n + 1);
                        } catch (e) {
                          setError(message(e));
                        }
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ))}
            </>
          )}
        </>
      ) : (
        !error && <p>Opening your private workspace…</p>
      )}
    </section>
  );
  return compact ? (
    <dialog className="ask-drawer" ref={drawer} onCancel={close} aria-label="Fleet assistant">
      {body}
    </dialog>
  ) : (
    body
  );
}
