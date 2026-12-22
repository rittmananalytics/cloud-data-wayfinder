import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { api, Dataset, FlowSummary, formatCount, Project, SearchResult, SharedProject, WrangleSummary } from "../api";
import { useSession } from "../auth/session";
import AskBar from "../library/AskBar";
import AddDataDialog from "../library/AddDataDialog";
import Icon from "../components/Icon";
import MainTabs from "../components/MainTabs";
import { AnyDashboard, dashboardFilter, flowFilter, wrangleFilter } from "../library/listFilters";
import { useListFilter } from "../library/useListFilter";
import PreviewModal from "../library/PreviewModal";
import QuickLook from "../library/QuickLook";
import FilterPanel, { Filters } from "../library/FilterPanel";
import NewDashboardDialog from "../dashboards/NewDashboardDialog";
import DashboardList from "../dashboards/DashboardList";
import FlowList from "../flows/FlowList";
import NewFlowDialog from "../flows/NewFlowDialog";
import WrangleList from "../wrangle/WrangleList";
import NewWrangleDialog from "../wrangle/NewWrangleDialog";

const FILTER_KEYS = ["q", "source_type", "origin", "tag", "has_dates", "has_geo", "min_rows", "max_rows", "min_attributes", "max_attributes", "sort"];
const CARD_MIN_WIDTH = 250;
const NEW_DAYS = 7;

const CHIP_LABELS: Record<string, string> = {
  q: "Search",
  source_type: "Source",
  origin: "Original source",
  tag: "Tag",
  has_dates: "Contains dates",
  has_geo: "Contains locations",
  min_rows: "Rows ≥",
  max_rows: "Rows ≤",
  min_attributes: "Columns ≥",
  max_attributes: "Columns ≤",
};

function sourceIcon(t: string) {
  return t === "gcs" || t === "upload" ? "file" : t === "view" ? "view" : "table";
}

function isNew(d: Dataset) {
  return Date.now() - new Date(d.created_at).getTime() < NEW_DAYS * 86400_000;
}

type Selection = { section: string; id: string } | null;

function CardGrid({ label, items, columns, section, selected, onSelect, onPreview, onChanged, picked, onPick }: {
  label: string;
  items: Dataset[];
  columns: number;
  section: string;
  selected: Selection;
  onSelect: (s: Selection) => void;
  onPreview: (d: Dataset) => void;
  onChanged: () => void;
  /** In select mode: the ids ticked for bulk removal, and the toggle. */
  picked?: Set<string>;
  onPick?: (id: string) => void;
}) {
  const selectedId = selected?.section === section ? selected.id : null;
  const selectedIndex = items.findIndex((d) => d.id === selectedId);
  const rowEnd = selectedIndex < 0 ? -1 : Math.min(items.length - 1, Math.floor(selectedIndex / columns) * columns + columns - 1);
  const toggle = (id: string) => (onPick ? onPick(id) : onSelect(selectedId === id ? null : { section, id }));
  return (
    <div className="card-grid" role="list" aria-label={label} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {items.map((d, i) => (
        <Fragment key={d.id}>
          <article
            role="listitem"
            className={`card ${selectedId === d.id ? "selected" : ""}${picked?.has(d.id) ? " picked" : ""}`}
            onClick={() => toggle(d.id)}
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && toggle(d.id)}
          >
            {onPick && (
              <input type="checkbox" className="card-pick" aria-label={`Select ${d.name}`}
                checked={picked?.has(d.id) ?? false} onClick={(e) => e.stopPropagation()} onChange={() => onPick(d.id)} />
            )}
            <h3 title={d.name}>{d.name}</h3>
            <p className="desc">{d.description}</p>
            <p className="meta">
              <Icon name={sourceIcon(d.source_type)} size={14} /> <span className="meta-text" title={d.id}>{d.id.split(".").slice(-2).join(".")}</span>
            </p>
            <p className="meta">
              {formatCount(d.num_rows)} rows · {d.num_attributes ?? "?"} columns
              {d.has_dates ? <Icon name="calendar" size={13} className="hint" /> : null}
              {d.has_geo ? <Icon name="pin" size={13} className="hint" /> : null}
            </p>
            <div className="card-foot">
              <button
                className="link"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreview(d);
                }}
              >
                Preview
              </button>
              {d.popularity ? (
                <span className="muted small views-note" title={`${d.popularity} views by ${d.viewers} ${d.viewers === 1 ? "person" : "people"}`}>
                  <Icon name="view" size={13} /> {d.popularity}
                </span>
              ) : null}
              {d.status !== "ready" && <span className={`status ${d.status}`}>{d.status}</span>}
              {d.status === "ready" && isNew(d) && <span className="badge">New</span>}
            </div>
          </article>
          {i === rowEnd && selectedId && (
            <div className="quicklook-row">
              <QuickLook
                id={selectedId}
                listed={`${items[selectedIndex]?.status} ${items[selectedIndex]?.profiled_at}`}
                onClose={() => onSelect(null)}
                onPrev={selectedIndex > 0 ? () => onSelect({ section, id: items[selectedIndex - 1].id }) : undefined}
                onNext={selectedIndex < items.length - 1 ? () => onSelect({ section, id: items[selectedIndex + 1].id }) : undefined}
                onChanged={onChanged}
                onPreview={() => onPreview(items[selectedIndex])}
              />
            </div>
          )}
        </Fragment>
      ))}
    </div>
  );
}

export default function LibraryPage() {
  const [params, setParams] = useSearchParams();
  // Rebuilt only when a Library filter changes, not for the filters of the other tabs.
  const filterKey = JSON.stringify(FILTER_KEYS.flatMap((k) => (params.get(k) ? [[k, params.get(k)]] : [])));
  const filters: Filters = useMemo(() => Object.fromEntries(JSON.parse(filterKey)), [filterKey]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Selection>(null);
  const [home, setHome] = useState<{ recent: Dataset[]; popular: Dataset[] } | null>(null);
  const [morePopular, setMorePopular] = useState(false);
  const [preview, setPreview] = useState<Dataset | null>(null);
  const [adding, setAdding] = useState(params.has("add"));
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [newProject, setNewProject] = useState(false);
  const [flows, setFlows] = useState<FlowSummary[] | null>(null);
  const [newFlow, setNewFlow] = useState(false);
  const [wrangles, setWrangles] = useState<WrangleSummary[] | null>(null);
  const [newWrangle, setNewWrangle] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { pathname } = useLocation();
  const tab = pathname === "/dashboards" ? "dashboards" : pathname === "/flows" ? "flows" : pathname === "/wrangles" ? "wrangles" : "datasets";
  const [columns, setColumns] = useState(4);
  const mainRef = useRef<HTMLElement>(null);
  const showAll = params.get("view") === "all";
  const { llm, auth } = useSession();

  const load = useCallback(() => {
    api.search(filters).then(setResult).catch((e) => setError(String(e.message ?? e)));
  }, [filters]);

  useEffect(load, [load]);

  const loadHome = useCallback(() => {
    api.catalogHome().then(setHome).catch(() => setHome({ recent: [], popular: [] }));
  }, []);
  // Reload the overview each time it is shown: views since then change both lists.
  const overviewWanted = tab === "datasets" && !showAll && Object.keys(filters).length === 0;
  useEffect(() => {
    if (overviewWanted) loadHome();
  }, [overviewWanted, loadHome]);

  const loadProjects = useCallback(() => {
    api.projects().then(setProjects).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(loadProjects, [loadProjects]);

  const loadFlows = useCallback(() => {
    api.flows().then(setFlows).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(loadFlows, [loadFlows]);

  const loadWrangles = useCallback(() => {
    api.wrangles().then(setWrangles).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(loadWrangles, [loadWrangles]);

  const [shared, setShared] = useState<SharedProject[]>([]);
  useEffect(() => {
    if (auth === "google") api.sharedWithMe().then(setShared).catch(() => {});
  }, [auth]);

  const dashboards = useMemo<AnyDashboard[] | null>(
    () => projects && [...projects.map((own) => ({ own })), ...shared.map((s) => ({ shared: s }))], [projects, shared]);
  const wrangleList = useListFilter(wrangles, wrangleFilter);
  const dashboardList = useListFilter(dashboards, dashboardFilter);
  const flowList = useListFilter(flows, flowFilter);

  // /?ds=<id> opens the details of one data set, for links from assistants.
  const wanted = params.get("ds");
  useEffect(() => {
    if (!wanted || !result) return;
    setSelected({ section: "all", id: wanted });
    const next = new URLSearchParams(params);
    next.delete("ds");
    next.set("view", "all");
    setParams(next, { replace: true });
  }, [wanted, result, params, setParams]);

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
    const panel = mainRef.current;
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
  const chips = Object.entries(filters).filter(([k]) => k !== "sort");
  // The overview (recently viewed, most popular) shows until the user searches, refines or asks for all.
  const overview = overviewWanted && home !== null && (home.recent.length > 0 || home.popular.length > 0);
  const popularShown = home ? home.popular.slice(0, morePopular ? home.popular.length : columns * 2) : [];

  function setView(all: boolean) {
    const next = new URLSearchParams(params);
    if (all) next.set("view", "all"); else next.delete("view");
    setParams(next);
    setSelected(null);
  }

  function reload() {
    load();
    if (overviewWanted) loadHome();
  }

  const grid = (label: string, section: string, list: Dataset[]) => (
    <CardGrid label={label} section={section} items={list} columns={columns} selected={selected}
      onSelect={setSelected} onPreview={setPreview} onChanged={reload}
      picked={picking ? picked : undefined} onPick={picking ? pick : undefined} />
  );

  function pick(id: string) {
    setConfirmRemove(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function startPicking() {
    // Select mode works on the full list (or the current search), not the overview.
    if (overview) setView(true);
    setSelected(null);
    setPicked(new Set());
    setConfirmRemove(false);
    setPicking(true);
  }

  function stopPicking() {
    setPicking(false);
    setPicked(new Set());
    setConfirmRemove(false);
  }

  async function removePicked() {
    setRemoving(true);
    try {
      await api.removeMany([...picked]);
      stopPicking();
      reload();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setRemoving(false);
    }
  }

  const allShownPicked = items.length > 0 && items.every((d) => picked.has(d.id));

  const listed = tab === "wrangles" ? wrangleList : tab === "dashboards" ? dashboardList : flowList;

  return (
    <div className="catalog">
      {tab === "datasets" && <FilterPanel facets={result?.facets ?? {}} filters={filters} onChange={update} />}
      {tab !== "datasets" && listed.panel}
      <section className="catalog-main" ref={mainRef}>
        <MainTabs active={tab} onOpen={() => setSelected(null)}
          counts={{ datasets: result?.total, wrangles: wrangles?.length, dashboards: projects?.length, flows: flows?.length }}>
          {tab === "wrangles" ? (
            <button className="btn primary add" onClick={() => setNewWrangle(true)}>
              <Icon name="plus" size={14} /> Wrangle
            </button>
          ) : tab === "dashboards" ? (
            <button className="btn primary add" onClick={() => setNewProject(true)}>
              <Icon name="plus" size={14} /> Dashboard
            </button>
          ) : tab === "flows" ? (
            <button className="btn primary add" onClick={() => setNewFlow(true)}>
              <Icon name="plus" size={14} /> Flow
            </button>
          ) : (
            <button className="btn primary add" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} /> Data set
            </button>
          )}
          {tab === "datasets" && !picking && (result?.total ?? 0) > 0 && (
            <button className="btn add" onClick={startPicking}>Select</button>
          )}
          {tab === "datasets" && overview && (
            <button className="link view-all" onClick={() => setView(true)}>View all data sets</button>
          )}
          {tab === "datasets" && showAll && Object.keys(filters).length === 0 && (
            <button className="link view-all" onClick={() => setView(false)}>Back to overview</button>
          )}
          {tab === "datasets" && !overview && <label className="sort">
            Sort
            <select value={filters.sort ?? "name"} onChange={(e) => update({ sort: e.target.value })}>
              <option value="name">Name</option>
              <option value="updated">Last updated</option>
              <option value="views">Most viewed</option>
              <option value="rows">Most rows</option>
            </select>
          </label>}
        </MainTabs>

        {tab !== "datasets" && listed.chips}
        {tab !== "datasets" && error && <p className="error">{error}</p>}
        {tab !== "datasets" && listed.shown?.length === 0 && listed.chips ? (
          <div className="empty"><p>No {tab} match.</p></div>
        ) : tab === "wrangles" ? (
          <WrangleList wrangles={wrangleList.shown} columns={columns} onChanged={loadWrangles} onNew={() => setNewWrangle(true)} />
        ) : tab === "dashboards" ? (
          <DashboardList filtered={!!dashboardList.chips} projects={dashboardList.shown && dashboardList.shown.flatMap((d) => d.own ?? [])} columns={columns}
            shared={dashboardList.shown?.flatMap((d) => d.shared ?? []) ?? []} onChanged={loadProjects} onNew={() => setNewProject(true)} />
        ) : tab === "flows" ? (
          <FlowList flows={flowList.shown} columns={columns} onChanged={loadFlows} onNew={() => setNewFlow(true)} />
        ) : null}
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

        {picking && (
          <div className="pick-bar" role="toolbar" aria-label="Bulk actions">
            <label>
              <input type="checkbox" checked={allShownPicked}
                onChange={() => { setConfirmRemove(false); setPicked(allShownPicked ? new Set() : new Set(items.map((d) => d.id))); }} />
              Select all {items.length} shown
            </label>
            <span className="muted" aria-live="polite">{picked.size} selected</span>
            <span className="spacer" />
            {confirmRemove ? (
              <>
                <span>Remove {picked.size} data {picked.size === 1 ? "set" : "sets"} from the Library? Source tables and files are not changed; tables made from uploaded files are deleted.</span>
                <button className="btn danger" disabled={removing} onClick={removePicked}>{removing ? "Removing…" : "Confirm remove"}</button>
                <button className="btn" onClick={() => setConfirmRemove(false)}>Keep</button>
              </>
            ) : (
              <button className="btn danger" disabled={picked.size === 0} onClick={() => setConfirmRemove(true)}>
                Remove {picked.size || ""} from Library
              </button>
            )}
            <button className="btn" onClick={stopPicking}>Done</button>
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

        {overview && home && !picking && <>
          {home.recent.length > 0 && <>
            <h2 className="catalog-section">Recently viewed data sets</h2>
            {grid("Recently viewed data sets", "recent", home.recent.slice(0, columns))}
          </>}
          {home.popular.length > 0 && <>
            <h2 className="catalog-section">
              Most popular data sets
              {home.popular.length > columns * 2 && (
                <button className="link" onClick={() => setMorePopular(!morePopular)}>{morePopular ? "View less" : "View more"}</button>
              )}
            </h2>
            {grid("Most popular data sets", "popular", popularShown)}
          </>}
          <p className="catalog-more">
            <button className="link" onClick={() => setView(true)}>View all {result?.total ?? ""} data sets</button>
          </p>
        </>}
        {(!overview || picking) && grid("Data sets", "all", items)}
        </>}
      </section>
      {newWrangle && <NewWrangleDialog onClose={() => setNewWrangle(false)} />}
      {newFlow && <NewFlowDialog onClose={() => setNewFlow(false)} />}
      {newProject && <NewDashboardDialog onClose={() => setNewProject(false)} />}
      {preview && <PreviewModal ds={preview} onClose={() => setPreview(null)} />}
      {adding && <AddDataDialog onClose={() => setAdding(false)} onAdded={load} />}
    </div>
  );
}
