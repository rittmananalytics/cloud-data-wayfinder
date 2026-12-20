import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { suggest, Suggestions } from "../api";
import Icon from "./Icon";

/** Wraps each case-insensitive match of ``term`` in <mark>. */
export function Highlight({ text, term }: { text: string; term: string }) {
  const t = term.trim();
  if (!t) return <>{text}</>;
  const parts = text.split(new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return <>{parts.map((p, i) => (i % 2 === 1 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</>;
}

function day(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

type Item = { key: string; go: string };

/** Header search box with a typeahead panel: refinements, keyword search, projects and data sets. */
export default function SearchSuggest() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Suggestions | null>(null);
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLFormElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => setOpen(false), [location]);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setData(null);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      suggest(term, ctrl.signal).then((d) => { setData(d); setActive(-1); }).catch(() => undefined);
    }, 150);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [q]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const term = q.trim();
  const keywordUrl = `/?${new URLSearchParams({ q: term })}`;

  // Every row in the panel, in reading order, for the arrow keys.
  const items: Item[] = useMemo(() => {
    if (!data || !term) return [];
    return [
      ...data.dataset_refinements.map((r) => ({ key: `dr:${r.attribute}:${r.value}`, go: `/?${new URLSearchParams({ view: "all", [r.attribute]: r.value })}` })),
      ...data.project_refinements.map((r) => ({ key: `pr:${r.dataset_id}`, go: `/?${new URLSearchParams({ tab: "projects", dataset: r.dataset_id })}` })),
      { key: "kw", go: keywordUrl },
      ...data.projects.map((p) => ({ key: `p:${p.id}`, go: `/projects/${p.id}` })),
      ...data.datasets.map((d) => ({ key: `d:${d.id}`, go: `/datasets/${encodeURIComponent(d.id)}/explore` })),
    ];
  }, [data, term, keywordUrl]);
  const index = (key: string) => items.findIndex((i) => i.key === key);

  function go(url: string) {
    setOpen(false);
    navigate(url);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!open || items.length === 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a <= 0 ? items.length - 1 : a - 1)); }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (active >= 0 && items[active]) go(items[active].go);
    else go(term ? keywordUrl : "/");
  }

  const row = (key: string, children: React.ReactNode, className = "") => {
    const i = index(key);
    return (
      <li key={key} role="option" aria-selected={i === active}
        className={`suggest-item ${className}${i === active ? " active" : ""}`}
        onMouseEnter={() => setActive(i)}
        onMouseDown={(e) => { e.preventDefault(); go(items[i].go); }}>
        {children}
      </li>
    );
  };

  const showPanel = open && term && data;
  return (
    <form className="header-search" onSubmit={submit} role="search" ref={boxRef}>
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder="Search data sets, attributes and tags"
        aria-label="Search"
        aria-expanded={Boolean(showPanel)}
        aria-controls="search-suggest"
        role="combobox"
        autoComplete="off"
      />
      <button type="submit" aria-label="Search">
        <Icon name="search" size={16} />
      </button>
      {showPanel && (
        <div className="suggest-panel" id="search-suggest" role="listbox" aria-label="Search suggestions">
          <section>
            <h4>Data sets refinements</h4>
            <ul>
              {data.dataset_refinements.map((r) => row(`dr:${r.attribute}:${r.value}`, <>
                <span className="muted">{r.label}:</span> <Highlight text={r.value} term={term} /> <span className="count">({r.count})</span>
              </>))}
              {data.dataset_refinements.length === 0 && <li className="none">No matches</li>}
            </ul>
            <h4>Projects refinements</h4>
            <ul>
              {data.project_refinements.map((r) => row(`pr:${r.dataset_id}`, <>
                <span className="muted">{r.label}:</span> <Highlight text={r.value} term={term} /> <span className="count">({r.count})</span>
              </>))}
              {data.project_refinements.length === 0 && <li className="none">No matches</li>}
            </ul>
            <h4>Keyword search</h4>
            <ul>
              {row("kw", <><Icon name="search" size={13} /> <strong>{term}</strong> <span className="muted">in all data sets</span></>)}
            </ul>
          </section>
          <section>
            <h4>Projects</h4>
            <ul>
              {data.projects.map((p) => row(`p:${p.id}`, <>
                <div className="suggest-title"><Icon name="layout" size={14} /> <span><Highlight text={p.name} term={term} /></span></div>
                <div className="muted small">Created {day(p.created_at)}{p.author ? ` by ${p.author}` : ""}</div>
                <div className="muted small">
                  {p.dataset_count} data {p.dataset_count === 1 ? "set" : "sets"}
                  {p.datasets.length > 0 && <>: {p.datasets.map((n, i) => <Fragment key={i}>{i > 0 && ", "}<Highlight text={n} term={term} /></Fragment>)}</>}
                </div>
              </>, "two-line"))}
              {data.projects.length === 0 && <li className="none">No matching projects</li>}
            </ul>
          </section>
          <section>
            <h4>Data sets {data.dataset_total > data.datasets.length && <span className="count">({data.dataset_total})</span>}</h4>
            <ul>
              {data.datasets.map((d) => row(`d:${d.id}`, <>
                <div className="suggest-title"><Icon name={d.source_type === "gcs" || d.source_type === "upload" ? "file" : "table"} size={14} /> <span><Highlight text={d.name} term={term} /></span></div>
                <div className="muted small">Last modified {day(d.updated_at)}</div>
              </>, "two-line"))}
              {data.datasets.length === 0 && <li className="none">No matching data sets</li>}
            </ul>
          </section>
        </div>
      )}
    </form>
  );
}
