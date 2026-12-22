import { useEffect, useMemo, useRef, useState } from "react";
import type { ExploreResult, PageComponent, Refinement, RefinementMap } from "../api";
import Icon from "../components/Icon";
import { filterLabel } from "../analyze/format";
import { linkedRefinements } from "../dashboards/filters";
import Frame, { ContainerBody } from "../dashboards/Frame";
import { normalise, toRows } from "../dashboards/rows";
import { Source, SourceProvider } from "../dashboards/source";
import { filterText, Names } from "../dashboards/words";
import { client, EmbedView, tell } from "./client";

type Results = Record<string, ExploreResult>;

/** The filters in use, each with a button to take it off. */
function FilterBar({ view, filters, names, onChange, onClear }: {
  view: EmbedView; filters: RefinementMap; names: Names; onChange: (id: string, next: Refinement[]) => void; onClear: () => void;
}) {
  const all = Object.entries(filters).flatMap(([id, list]) => list.map((r) => ({ id, r })));
  const linked = view.datasets.filter((d) => linkedRefinements(filters, view.links, d.id).length);
  return (
    <div className="refine-bar" role="region" aria-label="Filters">
      <span className="refine-label">Filtered by</span>
      {!all.length && <span className="muted small">Nothing yet. Click a value in any item.</span>}
      {all.map(({ id, r }) => (
        <span key={`${id}${r.attribute}`} className="chip refine-chip">
          <strong>{view.datasets.length > 1 ? `${names.name(id)} · ` : ""}{r.attribute}:</strong>{" "}
          {filterLabel(r, names.attrs(id)?.find((a) => a.name === r.attribute))}
          <button type="button" onClick={() => onChange(id, filters[id].filter((x) => x !== r))} aria-label={`Remove filter on ${r.attribute}`}>×</button>
        </span>
      ))}
      {all.length > 0 && <button type="button" className="link small" onClick={onClear}>Clear all</button>}
      {linked.length > 0 && (
        <span className="muted small linked-note"><Icon name="link" size={13} /> Linked filters also filter {linked.map((d) => d.name).join(", ")}</span>
      )}
    </div>
  );
}

/** A dashboard, or one item from it, inside another application. */
export default function EmbedPage() {
  const [view, setView] = useState<EmbedView | null>(null);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<RefinementMap>({});
  const [base, setBase] = useState<Results>({});
  const [filtered, setFiltered] = useState<Results>({});
  const [pageId, setPageId] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    document.documentElement.classList.add("embed-root");
    const fail = (e: Error) => setError(e.message);
    client.view().then((v) => {
      setView(v);
      document.title = v.title;
      return Promise.all(v.datasets.map((d) => client.columns(d.id, {}).then((r) => setBase((b) => ({ ...b, [d.id]: r })))));
    }).catch(fail);
  }, []);

  const drawn = !!(view || error);
  useEffect(() => {
    if (!root.current || !drawn) return;
    const ro = new ResizeObserver(() => root.current && tell({ type: "wayfinder:height", height: Math.ceil(root.current.getBoundingClientRect().height) }));
    ro.observe(root.current);
    return () => ro.disconnect();
  }, [drawn]);

  // Data sets with filters again, for words and point maps.
  useEffect(() => {
    let live = true;
    const ids = (view?.datasets ?? []).map((d) => d.id).filter((id) => filters[id]?.length || linkedRefinements(filters, view!.links, id).length);
    Promise.all(ids.map((id) => client.columns(id, filters).then((r) => [id, r] as const)))
      .then((pairs) => live && setFiltered(Object.fromEntries(pairs))).catch((e) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, view]);

  // The server adds the filters of joined data sets itself, so an item with none gets none.
  const source = useMemo<Source>(() => ({
    chart: (item, _spec, refs) => client.chart(item.id, refs.length ? filters : {}),
    records: (item, o, refs) => client.records(item.id, refs.length ? filters : {}, { sort: o.sort, descending: o.descending, offset: o.offset }),
  }), [filters]);

  const page = view?.pages.find((p) => p.id === pageId) ?? view?.pages[0];
  const columns = page?.columns ?? 1;
  const components = useMemo(() => normalise(page?.components ?? [], columns), [page, columns]);

  const names: Names = {
    name: (id) => view?.datasets.find((d) => d.id === id)?.name ?? "",
    attrs: (id) => base[id]?.attributes ?? null,
  };
  function change(id: string, next: Refinement[]) {
    const all = { ...filters, [id]: next };
    if (!next.length) delete all[id];
    setError("");
    setFilters(all);
  }
  const draw = (c: PageComponent) => {
    const id = c.dataset_id;
    const isBox = c.type === "container";
    return (
      <Frame key={c.id} component={c} datasetName={names.name(id)} showDataset={(view?.datasets.length ?? 0) > 1} editable={false}
        attrs={isBox ? [] : (filtered[id] ?? base[id])?.attributes ?? null} baseAttrs={isBox ? [] : base[id]?.attributes ?? null}
        refinements={filters[id] ?? []} linked={view && !isBox ? linkedRefinements(filters, view.links, id) : []}
        onRefine={view?.interactive ? (r) => change(id, r) : undefined}
        body={isBox ? <ContainerBody component={c} renderChild={draw} /> : undefined} />
    );
  };

  const fixed = view ? filterText(view.filters, names) : "";
  // One item starts without the filter bar. It appears once there is a filter to see or remove.
  const bar = view?.interactive && (!view.item || Object.keys(filters).length > 0);
  return (
    <div className="embed" ref={root}>
      {error && !view && <div className="empty"><p role="alert">{error}</p></div>}
      {error && view && <p className="inline-error" role="alert">{error}</p>}
      {view && (
        <SourceProvider value={source}>
          {!view.item && (
            <header className="embed-head">
              <h1>{view.title}</h1>
              {fixed && <span className="muted small"><Icon name="filter" size={14} />{fixed}</span>}
            </header>
          )}
          {bar && <FilterBar view={view} filters={filters} names={names} onChange={change} onClear={() => setFilters({})} />}
          <div className="page-grid">
            {toRows(components, columns).map((row) => (
              <div key={row[0].id} className="page-row">{row.map((c) => <div className="drop-slot" key={c.id}>{draw(c)}</div>)}</div>
            ))}
            {!components.length && <div className="empty"><p>This page is empty.</p></div>}
          </div>
          {view.pages.length > 1 && (
            <div className="page-tabs embed-tabs" role="tablist" aria-label="Pages">
              {view.pages.map((p) => (
                <button key={p.id} type="button" role="tab" aria-selected={p.id === page?.id} className={`page-tab${p.id === page?.id ? " active" : ""}`} onClick={() => setPageId(p.id)}>{p.title || "Untitled"}</button>
              ))}
            </div>
          )}
        </SourceProvider>
      )}
    </div>
  );
}
