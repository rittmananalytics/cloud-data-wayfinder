import { useEffect, useMemo, useRef, useState } from "react";
import type { ExploreResult, PageComponent, Refinement, RefinementMap } from "../api";
import Icon from "../components/Icon";
import Frame, { ItemData, TabsBody } from "../dashboards/Frame";
import { normalise, toRows } from "../dashboards/rows";
import { Source, SourceProvider } from "../dashboards/source";
import { filtersText, Names } from "../dashboards/words";
import FilterTrail, { useTrail } from "../filters/FilterTrail";
import { filterText, linkedRefinements } from "../filters/filters";
import { client, EmbedView, tell } from "./client";

type Results = Record<string, ExploreResult>;

function Trail({ id, name, base, filters, all, linked, names, onChange }: {
  id: string; name: string; base: ExploreResult; filters: Refinement[]; all: RefinementMap; linked: Refinement[]; names: Names;
  onChange: (r: Refinement[]) => void;
}) {
  const { trail, loading } = useTrail(`${id}${JSON.stringify([filters, linked])}`, () => client.trail(id, all));
  return (
    <FilterTrail start={`All ${name}`} attrs={base.attributes} refinements={filters} trail={trail} loading={loading} onChange={onChange}
      linked={linked.map((r) => {
        const columns = new Map((names.attrs(r.link_dataset!) ?? []).map((a) => [a.name, a]));
        return { refinement: r, text: `${names.name(r.link_dataset!)} where ${(r.link_refinements ?? []).map((x) => filterText(x, columns.get(x.attribute))).join(", ")}` };
      })} />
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
  const dataFor = (id: string): ItemData => ({
    attrs: (filtered[id] ?? base[id])?.attributes ?? null, baseAttrs: base[id]?.attributes ?? null,
    filters: filters[id] ?? [], linked: view ? linkedRefinements(filters, view.links, id) : [],
    onFilter: view?.interactive ? (r) => change(id, r) : undefined,
  });
  const draw = (c: PageComponent) => (
    <Frame item={c} data={dataFor(c.dataset_id)} datasetName={(view?.datasets.length ?? 0) > 1 && c.type !== "container" ? names.name(c.dataset_id) : undefined}
      body={c.type === "container" ? <TabsBody item={c} renderItem={(child) => <div className="slot" key={child.id}>{draw(child)}</div>} /> : undefined} />
  );

  const fixed = view ? filtersText(view.filters, names) : "";
  // One item starts without the filter bar. It appears once there is a filter to see or remove.
  const trails = view?.interactive ? view.datasets.filter((d) => base[d.id] && (!view.item || filters[d.id]?.length)) : [];
  return (
    <div className="embed" ref={root}>
      {error && !view && <div className="empty panel"><p role="alert">{error}</p></div>}
      {error && view && <p className="inline-error" role="alert">{error}</p>}
      {view && (
        <SourceProvider value={source}>
          {!view.item && (
            <header className="embed-head">
              <h1>{view.title}</h1>
              {fixed && <span className="muted small"><Icon name="filter" size={14} />{fixed}</span>}
            </header>
          )}
          {view.pages.length > 1 && (
            <div className="page-tabs" role="tablist" aria-label="Pages">
              {view.pages.map((p) => (
                <button key={p.id} type="button" role="tab" aria-selected={p.id === page?.id} className={p.id === page?.id ? "active" : ""} onClick={() => setPageId(p.id)}>{p.title || "Untitled"}</button>
              ))}
            </div>
          )}
          {trails.map((d) => (
            <Trail key={d.id} id={d.id} name={d.name} base={base[d.id]} filters={filters[d.id] ?? []} all={filters}
              linked={linkedRefinements(filters, view.links, d.id)} names={names} onChange={(r) => change(d.id, r)} />
          ))}
          <div className="page-grid">
            {toRows(components, columns).map((row) => (
              <div key={row[0].id} className="page-row">{row.map((c) => <div className="slot" key={c.id}>{draw(c)}</div>)}</div>
            ))}
            {!components.length && <div className="empty panel"><p>This page is empty.</p></div>}
          </div>
        </SourceProvider>
      )}
    </div>
  );
}
