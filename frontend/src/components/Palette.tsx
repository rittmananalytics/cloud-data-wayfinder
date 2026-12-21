import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { api, AskAnswer, suggest, Suggestions, Work, workspace } from "../api";
import { useSession } from "../auth/session";
import { datasetIcon } from "../library/source";
import Highlight from "./Highlight";
import Icon from "./Icon";

interface Item { key: string; group: string; icon: string; name: ReactNode; note?: ReactNode; go: string | (() => void) }

const analyze = (id: string, params?: Record<string, string>) =>
  `/datasets/${encodeURIComponent(id)}/analyze${params ? `?${new URLSearchParams(params)}` : ""}`;

const WORK_ICONS: Record<Work["module"], string> = { analyze: "trend", wrangle: "route", project: "dashboard", shared: "users" };

/** Search and ask, in one dialog. Opens with Cmd+K or Ctrl+K from any page. */
export default function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [data, setData] = useState<Suggestions | null>(null);
  const [recent, setRecent] = useState<Work[]>([]);
  const [active, setActive] = useState(0);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState("");
  const { llm, user } = useSession();
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement>(null);
  const term = q.trim();

  useEffect(() => { workspace.recent(5).then(setRecent).catch(() => undefined); }, []);

  useEffect(() => {
    setAnswer(null);
    setError("");
    if (!term) { setData(null); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      suggest(term, ctrl.signal).then(setData).catch(() => undefined);
    }, 150);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [term]);

  async function ask() {
    setAsking(true);
    setError("");
    setAnswer(null);
    try {
      setAnswer(await api.ask(term));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAsking(false);
    }
  }

  const items: Item[] = useMemo(() => {
    const places: Item[] = [
      { key: "go:add", group: "Go to", icon: "plus", name: "Add data", note: "BigQuery, Cloud Storage or a file", go: "/add" },
      { key: "go:new", group: "Go to", icon: "dashboard", name: "New dashboard", go: "/dashboards?new=1" },
      { key: "go:help", group: "Go to", icon: "help", name: "User guide", go: "/help" },
      ...(user?.role === "admin" ? [{ key: "go:admin", group: "Go to", icon: "gear", name: "Administration", go: "/admin" }] : []),
    ];
    if (!term) {
      return [
        ...recent.map((w) => ({ key: `w:${w.module}:${w.ref}`, group: "Recent", icon: WORK_ICONS[w.module], name: w.name, note: w.detail, go: w.path })),
        ...places,
      ];
    }
    const mark = (text: string) => <Highlight text={text} term={term} />;
    return [
      ...(llm ? [{ key: "ask", group: "", icon: "sparkle", name: `Ask: ${term}`, note: "Turn a question into a filtered data set", go: ask }] : []),
      ...(data?.columns ?? []).map((c) => ({
        key: `c:${c.name}`, group: "Columns", icon: "text", name: mark(c.name),
        note: `in ${c.datasets.slice(0, 4).map((d) => d.name).join(", ")}${c.datasets.length > 4 ? ` and ${c.datasets.length - 4} more` : ""}`,
        go: c.datasets.length === 1 ? analyze(c.datasets[0].id, { col: c.name }) : `/?${new URLSearchParams({ q: c.name })}`,
      })),
      ...(data?.datasets ?? []).map((d) => ({
        key: `d:${d.id}`, group: "Data sets", icon: datasetIcon(d), name: mark(d.name),
        note: d.name.toLowerCase().includes(term.toLowerCase()) ? undefined : "matches a column, tag or description", go: analyze(d.id),
      })),
      ...(data?.projects ?? []).map((p) => ({
        key: `p:${p.id}`, group: "Dashboards", icon: "dashboard", name: mark(p.name),
        note: p.datasets.length ? <>uses {p.datasets.map((n, i) => <span key={i}>{i > 0 && ", "}{mark(n)}</span>)}</> : undefined,
        go: `/dashboards/${p.id}`,
      })),
      ...(data?.dataset_refinements ?? []).map((r) => ({
        key: `f:${r.attribute}:${r.value}`, group: "Filter the Library", icon: "filter", name: mark(r.value),
        note: `${r.label.toLowerCase()}, ${r.count} data ${r.count === 1 ? "set" : "sets"}`, go: `/?${new URLSearchParams({ [r.attribute]: r.value })}`,
      })),
      ...(data?.project_refinements ?? []).map((r) => ({
        key: `u:${r.dataset_id}`, group: "Filter dashboards", icon: "filter", name: mark(r.value),
        note: `used in ${r.count} ${r.count === 1 ? "dashboard" : "dashboards"}`, go: `/dashboards?${new URLSearchParams({ dataset: r.dataset_id })}`,
      })),
      { key: "all", group: "Go to", icon: "search", name: `Search the Library for “${term}”`,
        note: data ? `${data.dataset_total} data ${data.dataset_total === 1 ? "set" : "sets"}` : undefined, go: `/?${new URLSearchParams({ q: term })}` },
      places[0],
    ];
  }, [term, data, recent, llm, user]);

  // A question goes to Ask; a word or name goes to the first match.
  useEffect(() => {
    const question = llm && /\s/.test(term);
    setActive(term && llm && !question && items.length > 1 ? 1 : 0);
  }, [data, term, llm]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(item: Item | undefined) {
    if (!item) return;
    if (typeof item.go === "function") { item.go(); return; }
    onClose();
    navigate(item.go);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + items.length) % items.length); }
    else if (e.key === "Enter") { e.preventDefault(); choose(items[active]); }
  }

  const groups = [...new Set(items.map((i) => i.group))];
  const answerLink = answer?.dataset
    ? analyze(answer.dataset.id, answer.refinements.length ? { r: JSON.stringify(answer.refinements) } : undefined) : "";

  return createPortal(
    <div className="palette-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-head">
          <Icon name="search" />
          <input autoFocus role="combobox" aria-label="Search" aria-expanded="true" aria-controls="palette-list" autoComplete="off" maxLength={1000}
            aria-activedescendant={items[active] ? `palette-${active}` : undefined}
            placeholder={llm ? "Search, or ask a question" : "Search data sets, columns, tags and dashboards"}
            value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} />
          <button type="button" className="link" onClick={onClose}>Close</button>
        </div>
        <div className="palette-list" id="palette-list" role="listbox" aria-label="Results" ref={listRef}>
          {groups.map((g) => (
            <section key={g} aria-label={g || "Ask"}>
              {g && <h2>{g}</h2>}
              <ul role="presentation">
                {items.map((it, i) => it.group === g && (
                  <li key={it.key} id={`palette-${i}`} role="option" aria-selected={i === active} className={`palette-item${i === active ? " active" : ""}`}
                    onMouseMove={() => setActive(i)} onClick={() => choose(it)}>
                    <Icon name={it.icon} size={17} />
                    <span className="name">{it.name}</span>
                    <span className="note">{it.note}</span>
                    {i === active && <span className="key">Enter</span>}
                  </li>
                ))}
              </ul>
              {g === "" && (asking || error || answer) && (
                <div className="palette-answer" role="status">
                  {asking && <p className="muted">Thinking…</p>}
                  {error && <p className="error">{error}</p>}
                  {answer && <p>{answer.explanation}</p>}
                  {answer?.dataset && (
                    <>
                      <div className="labels">
                        {answer.labels.map((l) => <span key={l} className="chip">{l}</span>)}
                        {answer.attributes.length > 0 && <span className="muted small">Look at: {answer.attributes.join(", ")}</span>}
                      </div>
                      <Link className="btn primary small" to={answerLink} onClick={onClose}>Open {answer.dataset.name} in Analyze</Link>
                    </>
                  )}
                  {answer && <p className="muted small">Answered by a language model from names, descriptions and common values. Check the filters in Analyze.</p>}
                </div>
              )}
            </section>
          ))}
        </div>
        <div className="palette-foot"><span>↑ ↓ to move</span><span>Enter to open</span><span>Esc to close</span></div>
      </div>
    </div>, document.body);
}
