import { useState, useEffect } from "react";
import {
  api,
  labels,
  fields,
  layoutOf,
  starters,
  when,
  type Status,
  type Field,
  type Result,
  type Board,
} from "./data";
import { Visuals } from "./Report";

export default function Boards({
  status,
  initial,
  onAsk,
}: {
  status: Status;
  initial?: Board;
  onAsk: (s: string) => void;
}) {
  const [board, set] = useState<Board>(initial ?? starters[0]);
  const [saved, setSaved] = useState<Board[]>([]);
  const [data, setData] = useState<Result>();
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [editing, edit] = useState(Boolean(initial));
  const [saving, setSaving] = useState(false);
  const spec = JSON.stringify(layoutOf(board));
  useEffect(() => {
    api<Board[]>("dashboards")
      .then(setSaved)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    setData(undefined);
    api<Result>("query", "POST", JSON.parse(spec))
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [spec, revision]);
  function choose(b: Board) {
    set(b);
    edit(false);
    setError("");
  }
  async function persist(op: "save" | "duplicate" | "delete") {
    if (op === "delete" && !confirm("Delete this private dashboard?")) return;
    setSaving(true);
    try {
      const id = op === "duplicate" ? undefined : board.id;
      const url = id ? "dashboards/" + id : "dashboards";
      if (op === "delete") {
        await api(url, "DELETE");
        choose(starters[0]);
      } else {
        const title = (op === "duplicate" ? board.title.slice(0, 82) + " copy" : board.title).trim();
        choose(await api<Board>(url, id ? "PUT" : "POST", { ...layoutOf(board), title }));
      }
      setSaved(await api<Board[]>("dashboards"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function move(f: Field, offset: number) {
    const list = [...board.fields];
    const i = list.indexOf(f);
    list.splice(i, 1);
    list.splice(i + offset, 0, f);
    set({ ...board, fields: list });
  }
  return (
    <>
      <div className="ask-actions">
        {starters.map((b) => (
          <button key={b.title} aria-pressed={!board.id && board.title === b.title} onClick={() => choose(b)}>
            {b.title}
          </button>
        ))}
        <select
          aria-label="My saved dashboards"
          value={board.id ?? ""}
          onChange={(e) => {
            const b = saved.find((d) => d.id === e.target.value);
            if (b) choose(b);
          }}
        >
          <option value="" disabled>
            My dashboards ({saved.length})
          </option>
          {saved.map((b) => (
            <option value={b.id} key={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </div>
      <div className="ask-card">
        <div className="ask-actions">
          {editing ? (
            <input
              aria-label="Dashboard title"
              maxLength={90}
              value={board.title}
              onChange={(e) => set({ ...board, title: e.target.value })}
            />
          ) : (
            <h2>{board.title}</h2>
          )}
          <button onClick={() => edit(!editing)}>{editing ? "Close editor" : "Customize"}</button>
          <button className="ask-primary" disabled={saving || !board.title.trim()} onClick={() => persist("save")}>
            {board.id ? "Save changes" : "Save dashboard"}
          </button>
          {board.id && (
            <>
              <button disabled={saving} onClick={() => persist("duplicate")}>
                Duplicate
              </button>
              <button disabled={saving} onClick={() => persist("delete")}>
                Delete
              </button>
            </>
          )}
        </div>
        <div className="ask-actions">
          <select aria-label="Node" value={board.node} onChange={(e) => set({ ...board, node: e.target.value })}>
            <option value="">All nodes</option>
            {status.nodes.map((n) => (
              <option value={n.id} key={n.id}>
                {n.name}
              </option>
            ))}
          </select>
          <select
            aria-label="GPU and activity window"
            value={board.hours}
            onChange={(e) => set({ ...board, hours: Number(e.target.value) })}
          >
            {Array.from(new Set([1, 2, 4, 8, 24, 168, 720, board.hours]))
              .sort((a, b) => a - b)
              .map((n) => (
                <option value={n} key={n}>
                  {n % 24 ? n + "h" : n / 24 + "d"} history
                </option>
              ))}
          </select>
          <button onClick={() => refresh((n) => n + 1)}>Refresh</button>
          <button
            onClick={() =>
              onAsk(
                "Explain " +
                  board.fields.map((f) => labels[f]).join(", ") +
                  " over the last " +
                  board.hours +
                  " hours for " +
                  (board.node || "the fleet"),
              )
            }
          >
            Ask about this view
          </button>
          {data && <small>Updated {when(data.at)}</small>}
        </div>
        {editing && (
          <div className="ask-editor">
            {board.fields.map((f, i) => (
              <div className="ask-actions" key={f}>
                <strong>{labels[f]}</strong>
                <button disabled={!i} aria-label={"Move up " + labels[f]} onClick={() => move(f, -1)}>
                  ↑
                </button>
                <button
                  disabled={i === board.fields.length - 1}
                  aria-label={"Move down " + labels[f]}
                  onClick={() => move(f, 1)}
                >
                  ↓
                </button>
                <button
                  onClick={() =>
                    set({
                      ...board,
                      wide: board.wide.includes(f) ? board.wide.filter((k) => k !== f) : [...board.wide, f],
                    })
                  }
                >
                  {board.wide.includes(f) ? "Half width" : "Full width"}
                </button>
                <button
                  disabled={board.fields.length === 1}
                  onClick={() => set({ ...board, fields: board.fields.filter((k) => k !== f) })}
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="ask-actions">
              {fields
                .filter((f) => !board.fields.includes(f))
                .map((f) => (
                  <button key={f} onClick={() => set({ ...board, fields: [...board.fields, f] })}>
                    + {labels[f]}
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && <Visuals panels={data.panels} fields={board.fields} wide={board.wide} />}
    </>
  );
}
