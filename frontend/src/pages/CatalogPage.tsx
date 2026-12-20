import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, Dataset, formatCount, Project, SearchResult } from "../api";
import { useSession } from "../auth/session";
import AskBar from "../catalog/AskBar";
import AddDataDialog from "../components/AddDataDialog";
import Icon from "../components/Icon";
import PreviewModal from "../components/PreviewModal";
import QuickLook from "../components/QuickLook";
import RefinePanel, { Filters } from "../components/RefinePanel";
import NewProjectDialog from "../discover/NewProjectDialog";
import ProjectList from "../discover/ProjectList";

const FILTER_KEYS = ["q", "source_type", "tag", "has_dates", "has_geo", "min_rows", "max_rows", "min_attributes", "max_attributes", "sort"];
const CARD_MIN_WIDTH = 250;
const NEW_DAYS = 7;

const CHIP_LABELS: Record<string, string> = {
  q: "Search",
  source_type: "Source",
  tag: "Tag",
  has_dates: "Contains dates",
  has_geo: "Contains locations",
  min_rows: "Records ≥",
  max_rows: "Records ≤",
  min_attributes: "Attributes ≥",
  max_attributes: "Attributes ≤",
};

function sourceIcon(t: string) {
  return t === "gcs" ? "file" : t === "view" ? "view" : "table";
}

function isNew(d: Dataset) {
  return Date.now() - new Date(d.created_at).getTime() < NEW_DAYS * 86400_000;
}

export default function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const filters: Filters = useMemo(() => {
    const f: Filters = {};
    FILTER_KEYS.forEach((k) => {
      const v = params.get(k);
      if (v) f[k] = v;
    });
    return f;
  }, [params]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Dataset | null>(null);
  const [adding, setAdding] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [newProject, setNewProject] = useState(false);
  const tab = params.get("tab") === "projects" ? "projects" : "datasets";
  const [columns, setColumns] = useState(4);
  const gridRef = useRef<HTMLDivElement>(null);
  const { llm } = useSession();

  const load = useCallback(() => {
    api.search(filters).then(setResult).catch((e) => setError(String(e.message ?? e)));
  }, [filters]);

  useEffect(load, [load]);

  const loadProjects = useCallback(() => {
    api.projects().then(setProjects).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(loadProjects, [loadProjects]);

  function setTab(t: "projects" | "datasets") {
    const next = new URLSearchParams(params);
    if (t === "projects") next.set("tab", "projects"); else next.delete("tab");
    setParams(next);
    setSelected(null);
  }

  // Poll while any data set is still being profiled.
  useEffect(() => {
    if (!result?.items.some((d) => d.status === "profiling" || d.status === "registered")) return;
    const t = window.setTimeout(load, 3000);
    return () => window.clearTimeout(t);
  }, [result, load]);

  // The Quick Look panel opens under the row of the selected card, so track the column count.
  useLayoutEffect(() => {
    // Measure the panel the grid sits in, not the grid, so the column count follows the window
    // and cannot widen the grid it is measured from.
    const panel = gridRef.current?.parentElement;
    if (!panel) return;
    const ro = new ResizeObserver(() => {
      const style = getComputedStyle(panel);
      const width = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setColumns(Math.max(1, Math.floor((width + 14) / (CARD_MIN_WIDTH + 14))));
    });
    ro.observe(panel);
    return () => ro.disconnect();
  }, []);

  function update(patch: Filters) {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next);
    setSelected(null);
  }

  const items = result?.items ?? [];
  const selectedIndex = items.findIndex((d) => d.id === selected);
  const rowEnd = selectedIndex < 0 ? -1 : Math.min(items.length - 1, Math.floor(selectedIndex / columns) * columns + columns - 1);
  const chips = Object.entries(filters).filter(([k]) => k !== "sort");

  return (
    <div className="catalog">
      {tab === "datasets" && <RefinePanel facets={result?.facets ?? {}} filters={filters} onChange={update} />}
      <section className="catalog-main">
        <div className="catalog-tabs">
          <button className={`catalog-tab${tab === "projects" ? " active" : ""}`} onClick={() => setTab("projects")}>
            <span className="big">{projects?.length ?? "…"}</span> Projects
          </button>
          <button className={`catalog-tab${tab === "datasets" ? " active" : ""}`} onClick={() => setTab("datasets")}>
            <span className="big">{result?.total ?? "…"}</span> Data Sets
          </button>
          {tab === "projects" ? (
            <button className="btn primary add" onClick={() => setNewProject(true)}>
              <Icon name="plus" size={14} /> Project
            </button>
          ) : (
            <button className="btn primary add" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} /> Data set
            </button>
          )}
          {tab === "datasets" && <label className="sort">
            Sort
            <select value={filters.sort ?? "name"} onChange={(e) => update({ sort: e.target.value })}>
              <option value="name">Name</option>
              <option value="updated">Last updated</option>
              <option value="views">Most viewed</option>
              <option value="rows">Most records</option>
            </select>
          </label>}
        </div>

        {tab === "projects" && <ProjectList projects={projects} onChanged={loadProjects} onNew={() => setNewProject(true)} />}
        {tab === "datasets" && <>
        {llm && <AskBar initial={filters.q && filters.q.trim().includes(" ") ? filters.q : undefined} />}

        {chips.length > 0 && (
          <div className="chip-bar">
            {chips.map(([k, v]) => (
              <span key={k} className="chip">
                {CHIP_LABELS[k] ?? k}
                {k.startsWith("has_") ? "" : `: ${v}`}
                <button onClick={() => update({ [k]: "" })} aria-label={`Remove ${CHIP_LABELS[k] ?? k}`}>×</button>
              </span>
            ))}
            <button className="link" onClick={() => setParams(new URLSearchParams())}>Clear all</button>
          </div>
        )}

        {error && <p className="error">{error}</p>}
        {result && items.length === 0 && (
          <div className="empty">
            <p>No data sets match.</p>
            {chips.length === 0 && (
              <button className="btn primary" onClick={() => setAdding(true)}>Add your first data set</button>
            )}
          </div>
        )}

        <div className="card-grid" ref={gridRef} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {items.map((d, i) => (
            <Fragment key={d.id}>
              <article
                className={`card ${selected === d.id ? "selected" : ""}`}
                onClick={() => setSelected(selected === d.id ? null : d.id)}
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setSelected(selected === d.id ? null : d.id)}
              >
                <h3 title={d.name}>{d.name}</h3>
                <p className="desc">{d.description}</p>
                <p className="meta">
                  <Icon name={sourceIcon(d.source_type)} size={14} /> <span className="meta-text" title={d.id}>{d.id.split(".").slice(-2).join(".")}</span>
                </p>
                <p className="meta">
                  {formatCount(d.num_rows)} records · {d.num_attributes ?? "?"} attributes
                  {d.has_dates ? <Icon name="calendar" size={13} className="hint" /> : null}
                  {d.has_geo ? <Icon name="pin" size={13} className="hint" /> : null}
                </p>
                <div className="card-foot">
                  <button
                    className="link"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreview(d);
                    }}
                  >
                    Preview
                  </button>
                  {d.status !== "ready" && <span className={`status ${d.status}`}>{d.status}</span>}
                  {d.status === "ready" && isNew(d) && <span className="badge">New</span>}
                </div>
              </article>
              {i === rowEnd && selected && (
                <div className="quicklook-row">
                  <QuickLook
                    id={selected}
                    onClose={() => setSelected(null)}
                    onPrev={selectedIndex > 0 ? () => setSelected(items[selectedIndex - 1].id) : undefined}
                    onNext={selectedIndex < items.length - 1 ? () => setSelected(items[selectedIndex + 1].id) : undefined}
                    onChanged={load}
                    onPreview={() => setPreview(items[selectedIndex])}
                  />
                </div>
              )}
            </Fragment>
          ))}
        </div>
        </>}
      </section>
      {newProject && <NewProjectDialog onClose={() => setNewProject(false)} />}
      {preview && <PreviewModal id={preview.id} name={preview.name} onClose={() => setPreview(null)} />}
      {adding && <AddDataDialog onClose={() => setAdding(false)} onAdded={load} />}
    </div>
  );
}
