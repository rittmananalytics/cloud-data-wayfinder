import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, Attribute, ExploreResult, Page, PageComponent, Project, Refinement } from "../api";
import Icon from "../components/Icon";
import { formatNumber, refinementLabel } from "../explore/format";
import ComponentEditor from "../discover/ComponentEditor";
import { ComponentBody } from "../discover/components";
import ProjectDatasetsDialog from "../discover/ProjectDatasetsDialog";
import { PageRefinements } from "../discover/refine";
import RefineBy from "../discover/RefineBy";

const BODY_HEIGHT: Record<string, number> = { chart: 280, summary: 0, table: 320, pivot: 320, tagcloud: 0, map: 300 };

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface FrameProps {
  component: PageComponent;
  datasetName: string;
  showDataset: boolean;
  attrs: Attribute[] | null;
  baseAttrs: Attribute[] | null;
  refinements: Refinement[];
  maximised: boolean;
  first: boolean;
  last: boolean;
  onRefine: (refs: Refinement[]) => void;
  onEdit: () => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  onMaximise: () => void;
}

function Frame({ component, datasetName, showDataset, attrs, baseAttrs, refinements, maximised, first, last, onRefine, onEdit, onRemove, onMove, onMaximise }: FrameProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const style = getComputedStyle(el);
      setWidth(Math.max(240, el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = maximised ? Math.max(360, window.innerHeight - 220) : BODY_HEIGHT[component.type] || 280;
  return (
    <section className={`frame frame-${component.type}${maximised ? " maximised" : ""}`} aria-label={component.title}>
      <header className="frame-head">
        <h3 title={component.title}>{component.title}</h3>
        {showDataset && <span className="frame-ds">{datasetName}</span>}
        <span className="frame-actions">
          {!maximised && (
            <>
              <button className="icon-btn" onClick={() => onMove(-1)} disabled={first} title="Move earlier" aria-label="Move earlier"><Icon name="chevronLeft" size={15} /></button>
              <button className="icon-btn" onClick={() => onMove(1)} disabled={last} title="Move later" aria-label="Move later"><Icon name="chevronRight" size={15} /></button>
              <button className="icon-btn" onClick={onEdit} title="Edit" aria-label={`Edit ${component.title}`}><Icon name="edit" size={15} /></button>
            </>
          )}
          <button className="icon-btn" onClick={onMaximise} title={maximised ? "Restore" : "Maximise"} aria-label={maximised ? "Restore" : "Maximise"}>
            <Icon name={maximised ? "shrink" : "expand"} size={15} />
          </button>
          {!maximised && <button className="icon-btn" onClick={onRemove} title="Remove" aria-label={`Remove ${component.title}`}><Icon name="trash" size={15} /></button>}
        </span>
      </header>
      <div className="frame-body" ref={ref}>
        {attrs && baseAttrs ? (
          <ComponentBody component={component} attrs={attrs} baseAttrs={baseAttrs} refinements={refinements}
            width={width} height={height} onRefine={onRefine} />
        ) : (
          <div className="muted small">Loading…</div>
        )}
      </div>
    </section>
  );
}

export default function DiscoverPage() {
  const { pid = "", pageId } = useParams();
  const projectId = Number(pid);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const refs = useMemo(() => parse<PageRefinements>(params.get("r"), {}), [params]);
  const refKey = JSON.stringify(refs);

  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState("");
  const [base, setBase] = useState<Record<string, ExploreResult>>({});
  const [refined, setRefined] = useState<Record<string, ExploreResult>>({});
  const [refineDs, setRefineDs] = useState("");
  const [editing, setEditing] = useState<PageComponent | "new" | null>(null);
  const [maximised, setMaximised] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api.project(projectId).then(setProject).catch((e) => setError(String(e.message ?? e)));
  }, [projectId]);
  useEffect(load, [load]);

  const pages = project?.pages ?? [];
  const page: Page | undefined = pages.find((p) => String(p.id) === pageId) ?? pages[0];
  useEffect(() => {
    if (project && page && String(page.id) !== pageId) navigate(`/projects/${projectId}/pages/${page.id}${window.location.search}`, { replace: true });
  }, [project, page, pageId, projectId, navigate]);

  const datasets = useMemo(() => project?.datasets ?? [], [project]);
  const readyIds = datasets.filter((d) => d.status === "ready").map((d) => d.id);
  const readyKey = readyIds.join("|");

  // Unrefined profiles for every data set in the project.
  useEffect(() => {
    readyIds.filter((id) => !base[id]).forEach((id) => {
      api.explore(id, []).then((r) => setBase((b) => ({ ...b, [id]: r }))).catch((e) => setError(String(e.message ?? e)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyKey]);

  // Refined profiles for data sets with refinements: Refine By counts, tag clouds and point maps.
  useEffect(() => {
    let live = true;
    const ids = Object.keys(refs).filter((id) => refs[id]?.length && readyIds.includes(id));
    if (!ids.length) { setRefined({}); return; }
    Promise.all(ids.map((id) => api.explore(id, refs[id]).then((r) => [id, r] as const)))
      .then((pairs) => live && setRefined(Object.fromEntries(pairs)))
      .catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey, readyKey]);

  const used = useMemo(() => [...new Set((page?.components ?? []).map((c) => c.dataset_id))], [page]);
  useEffect(() => {
    if (!refineDs || !datasets.some((d) => d.id === refineDs)) setRefineDs(used[0] ?? datasets[0]?.id ?? "");
  }, [used, datasets, refineDs]);

  function setRefs(datasetId: string, next: Refinement[]) {
    const all = { ...refs, [datasetId]: next };
    if (!next.length) delete all[datasetId];
    const p = new URLSearchParams(params);
    if (Object.keys(all).length) p.set("r", JSON.stringify(all)); else p.delete("r");
    setParams(p);
  }

  function clearAll() {
    const p = new URLSearchParams(params);
    p.delete("r");
    setParams(p);
  }

  async function savePage(patch: Partial<Pick<Page, "title" | "columns" | "components">>) {
    if (!page || !project) return;
    const optimistic = { ...page, ...patch };
    setProject({ ...project, pages: pages.map((p) => (p.id === page.id ? optimistic : p)) });
    setSaving(true);
    try {
      const saved = await api.updatePage(page.id, patch);
      setProject((cur) => cur && { ...cur, pages: (cur.pages ?? []).map((p) => (p.id === saved.id ? saved : p)) });
    } catch (e) {
      setError(String((e as Error).message ?? e));
      load();
    } finally {
      setSaving(false);
    }
  }

  async function addPage() {
    const title = window.prompt("Page title", `Page ${pages.length + 1}`);
    if (!title?.trim() || !project) return;
    const created = await api.createPage(project.id, { title: title.trim(), columns: page?.columns ?? 2 });
    setProject({ ...project, pages: [...pages, created] });
    navigate(`/projects/${project.id}/pages/${created.id}${window.location.search}`);
  }

  async function renamePage(p: Page) {
    const title = window.prompt("Page title", p.title);
    if (!title?.trim() || title === p.title || !project) return;
    const saved = await api.updatePage(p.id, { title: title.trim() });
    setProject({ ...project, pages: pages.map((x) => (x.id === p.id ? saved : x)) });
  }

  async function deletePage(p: Page) {
    if (!project || !window.confirm(`Delete the page "${p.title}" and its ${p.components.length} components?`)) return;
    await api.deletePage(p.id);
    const rest = pages.filter((x) => x.id !== p.id);
    setProject({ ...project, pages: rest });
    if (rest[0]) navigate(`/projects/${project.id}/pages/${rest[0].id}${window.location.search}`);
  }

  async function renameProject() {
    if (!project) return;
    const name = window.prompt("Project name", project.name);
    if (!name?.trim() || name === project.name) return;
    const saved = await api.updateProject(project.id, { name: name.trim() });
    setProject({ ...project, name: saved.name });
  }

  if (error && !project) return <div className="page-message error">{error}</div>;
  if (!project) return <div className="page-message">Loading…</div>;

  const components = page?.components ?? [];
  const columns = page?.columns ?? 2;
  const nameOf = (id: string) => datasets.find((d) => d.id === id)?.name ?? id;
  const attrsFor = (id: string) => (refined[id] ?? base[id])?.attributes ?? null;
  const allRefs = Object.entries(refs).flatMap(([ds, list]) => list.map((r) => ({ ds, r })));
  const refineBase = base[refineDs];
  const shownCounts = (used.length ? used : readyIds.slice(0, 1)).filter((id) => base[id]);

  function moveComponent(i: number, delta: number) {
    const next = [...components];
    const [c] = next.splice(i, 1);
    next.splice(i + delta, 0, c);
    savePage({ components: next });
  }

  const max = components.find((c) => c.id === maximised);

  return (
    <div className="discover">
      <div className="explore-header discover-header">
        <Link to="/?tab=projects" className="back-link"><Icon name="back" size={16} /> Catalog</Link>
        <button className="project-name" onClick={renameProject} title="Rename project"><h1>{project.name}</h1></button>
        <div className="explore-counts">
          {shownCounts.map((id) => {
            const total = base[id].total;
            const count = refined[id]?.count ?? total;
            return (
              <span key={id}>
                <strong>{count.toLocaleString()}</strong> of {total.toLocaleString()} records
                {datasets.length > 1 && <span className="muted"> in {nameOf(id)}</span>}
              </span>
            );
          })}
          {saving && <span className="muted">Saving…</span>}
        </div>
        <div className="mode-tabs">
          {readyIds[0] && (
            <Link to={`/datasets/${encodeURIComponent(refineDs || readyIds[0])}/explore${refs[refineDs]?.length ? `?r=${encodeURIComponent(JSON.stringify(refs[refineDs]))}` : ""}`} className="mode-tab">
              <Icon name="grid" size={15} /> Explore
            </Link>
          )}
          {readyIds[0] && (
            <Link to={`/datasets/${encodeURIComponent(refineDs || readyIds[0])}/transform`} className="mode-tab">
              <Icon name="wrench" size={15} /> Transform
            </Link>
          )}
          <span className="active"><Icon name="layout" size={15} /> Discover</span>
        </div>
      </div>

      <div className="refine-bar">
        <span className="refine-label">Refined by</span>
        {allRefs.length === 0 && <span className="muted small">Nothing yet. Click a value in any component or in the Refine By panel.</span>}
        {allRefs.map(({ ds, r }, i) => (
          <span key={`${ds}${r.attribute}${i}`} className="chip refine-chip">
            <strong>{datasets.length > 1 ? `${nameOf(ds)} · ` : ""}{r.attribute}:</strong>{" "}
            {refinementLabel(r, base[ds]?.attributes.find((a) => a.name === r.attribute))}
            <button onClick={() => setRefs(ds, (refs[ds] ?? []).filter((x) => x !== r))} aria-label={`Remove refinement on ${r.attribute}`}>×</button>
          </span>
        ))}
        {allRefs.length > 0 && <button className="link small" onClick={clearAll}>Clear all</button>}
      </div>

      {error && <div className="error small discover-error">{error} <button className="link small" onClick={() => setError("")}>Dismiss</button></div>}

      <div className="discover-body">
        {refineDs && refineBase ? (
          <RefineBy
            datasets={datasets.filter((d) => d.status === "ready")}
            datasetId={refineDs}
            onDataset={setRefineDs}
            attrs={attrsFor(refineDs) ?? []}
            baseAttrs={refineBase.attributes}
            hidden={new Set(Object.entries(refineBase.prefs ?? {}).filter(([, p]) => p.hidden).map(([n]) => n))}
            refinements={refs[refineDs] ?? []}
            onRefine={(next) => setRefs(refineDs, next)}
          />
        ) : (
          <aside className="refine-panel refine-by"><h2>Refine by</h2><p className="muted small refine-by-empty">{datasets.length ? "Loading…" : "Add a data set to this project."}</p></aside>
        )}

        <section className="discover-main">
          <div className="page-toolbar">
            <h2>{page?.title ?? "No pages"}</h2>
            {page && (
              <>
                <label className="layout-pick">
                  Layout
                  <select value={columns} onChange={(e) => savePage({ columns: Number(e.target.value) })}>
                    <option value={1}>1 column</option>
                    <option value={2}>2 columns</option>
                    <option value={3}>3 columns</option>
                  </select>
                </label>
                <button className="btn" onClick={() => setManaging(true)}><Icon name="database" size={14} /> Data sets ({datasets.length})</button>
                <button className="btn primary" onClick={() => setEditing("new")} disabled={!readyIds.length}>
                  <Icon name="plus" size={14} /> Add component
                </button>
              </>
            )}
          </div>

          {page && components.length === 0 && (
            <div className="empty">
              <p>This page is empty.</p>
              {readyIds.length ? (
                <button className="btn primary" onClick={() => setEditing("new")}>Add a component</button>
              ) : (
                <button className="btn primary" onClick={() => setManaging(true)}>Add a data set</button>
              )}
            </div>
          )}

          <div className="page-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {components.map((c, i) => (
              <div key={c.id} style={{ gridColumn: `span ${Math.min(c.span, columns)}` }}>
                <Frame
                  component={c}
                  datasetName={nameOf(c.dataset_id)}
                  showDataset={datasets.length > 1}
                  attrs={attrsFor(c.dataset_id)}
                  baseAttrs={base[c.dataset_id]?.attributes ?? null}
                  refinements={refs[c.dataset_id] ?? []}
                  maximised={false}
                  first={i === 0}
                  last={i === components.length - 1}
                  onRefine={(next) => setRefs(c.dataset_id, next)}
                  onEdit={() => setEditing(c)}
                  onRemove={() => window.confirm(`Remove "${c.title}" from the page?`) && savePage({ components: components.filter((x) => x.id !== c.id) })}
                  onMove={(d) => moveComponent(i, d)}
                  onMaximise={() => setMaximised(c.id)}
                />
              </div>
            ))}
          </div>
        </section>
      </div>

      <footer className="page-tabs">
        {pages.map((p) => (
          <span key={p.id} className={`page-tab${p.id === page?.id ? " active" : ""}`}>
            <Link to={`/projects/${project.id}/pages/${p.id}${window.location.search}`} onDoubleClick={(e) => { e.preventDefault(); renamePage(p); }} title="Double-click to rename">
              {p.title}
            </Link>
            {p.id === page?.id && pages.length > 1 && (
              <button onClick={() => deletePage(p)} aria-label={`Delete page ${p.title}`} title="Delete page">×</button>
            )}
          </span>
        ))}
        <button className="page-tab add" onClick={addPage} aria-label="Add page" title="Add page"><Icon name="plus" size={14} /></button>
        <span className="muted small page-tabs-note">{components.length} components{project.datasets.length ? ` · ${project.datasets.map((d) => formatNumber(d.num_rows ?? 0)).join(", ")} records in source` : ""}</span>
      </footer>

      {max && (
        <div className="modal-backdrop" onClick={() => setMaximised(null)}>
          <div className="maximised-wrap" onClick={(e) => e.stopPropagation()}>
            <Frame component={max} datasetName={nameOf(max.dataset_id)} showDataset={datasets.length > 1}
              attrs={attrsFor(max.dataset_id)} baseAttrs={base[max.dataset_id]?.attributes ?? null}
              refinements={refs[max.dataset_id] ?? []} maximised first last
              onRefine={(next) => setRefs(max.dataset_id, next)} onEdit={() => {}} onRemove={() => {}} onMove={() => {}}
              onMaximise={() => setMaximised(null)} />
          </div>
        </div>
      )}

      {editing && page && (
        <ComponentEditor
          initial={editing === "new" ? undefined : editing}
          datasets={datasets.filter((d) => d.status === "ready")}
          defaultDataset={refineDs || readyIds[0]}
          columns={columns}
          attrsFor={(id) => base[id]?.attributes ?? null}
          onClose={() => setEditing(null)}
          onSave={(c) => {
            const exists = components.some((x) => x.id === c.id);
            savePage({ components: exists ? components.map((x) => (x.id === c.id ? c : x)) : [...components, c] });
            setEditing(null);
          }}
        />
      )}

      {managing && (
        <ProjectDatasetsDialog project={project} onClose={() => setManaging(false)}
          onChanged={(p) => setProject({ ...project, dataset_ids: p.dataset_ids, datasets: p.datasets })} />
      )}
    </div>
  );
}


