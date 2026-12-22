import { DragEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toPng } from "html-to-image";
import { api, Bookmark, ShareInfo, ExploreResult, Gallery, Page, PageComponent, Project, Refinement, Snapshot } from "../api";
import Icon from "../components/Icon";
import { formatNumber, filterLabel } from "../analyze/format";
import ItemEditor from "../dashboards/ItemEditor";
import DataDialog from "../dashboards/DataDialog";
import { containerConfig, DropTarget, flatComponents, linkedRefinements, moveComponentTo, PageRefinements, takeComponent, updateTab } from "../dashboards/filters";
import Frame, { ContainerBody } from "../dashboards/Frame";
import { hasRoom, normalise, placeInRows, RowTarget, Side, toRows } from "../dashboards/rows";
import FilterBy from "../dashboards/FilterBy";
import { BookmarkDialog, bookmarkUrl, BookmarksPanel, ExportDialog, GalleryViewer, ShareDialog, SnapshotDialog, SnapshotsPanel } from "../dashboards/share";
import { Names } from "../dashboards/words";
import EmbedDialog from "../dashboards/EmbedDialog";
import { useSession } from "../auth/session";

type LeftTab = "refine" | "bookmarks" | "snapshots";
type Viewer = { gallery: Gallery } | { snapshot: Snapshot };

async function capture(el: HTMLElement): Promise<string> {
  return toPng(el, {
    pixelRatio: 2,
    backgroundColor: "#ffffff",
    filter: (node) => !(node instanceof HTMLElement && node.classList.contains("frame-actions")),
  });
}

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function DashboardPage({ shared }: { shared?: ShareInfo } = {}) {
  const { pid = "", pageId } = useParams();
  const projectId = shared ? shared.project_id : Number(pid);
  const root = shared ? `/shared/${shared.id}` : `/dashboards/${projectId}`;
  const canEdit = !shared || shared.role === "edit";
  const session = useSession();
  const canShare = !shared && session.auth === "google";
  const [sharing, setSharing] = useState(false);
  const embedSites = shared ? null : session.embed_sites;
  /** The item to embed, or "" for the whole dashboard. */
  const [embedding, setEmbedding] = useState<string | null>(null);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const refs = useMemo(() => parse<PageRefinements>(params.get("r"), {}), [params]);
  const refKey = JSON.stringify(refs);

  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState("");
  const [base, setBase] = useState<Record<string, ExploreResult>>({});
  const [refined, setRefined] = useState<Record<string, ExploreResult>>({});
  const [refineDs, setRefineDs] = useState("");
  const [editing, setEditing] = useState<{ component?: PageComponent; container: string | null; tab: number } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const [maximised, setMaximised] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("refine");
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [draft, setDraft] = useState<{ image: string; title: string; componentId: string } | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => {
    api.project(projectId).then(setProject).catch((e) => setError(String(e.message ?? e)));
  }, [projectId]);
  useEffect(load, [load]);

  const loadShare = useCallback(() => {
    const id = Number(projectId);
    if (!id) return;
    api.bookmarks(id).then(setBookmarks).catch(() => {});
    api.snapshots(id).then(setSnapshots).catch(() => {});
    api.galleries(id).then(setGalleries).catch(() => {});
  }, [projectId]);
  useEffect(loadShare, [loadShare]);

  // ?gallery=<id> opens a gallery (from a copied gallery link).
  const galleryParam = params.get("gallery");
  useEffect(() => {
    if (!galleryParam) return;
    const g = galleries.find((x) => String(x.id) === galleryParam);
    if (g) {
      setViewer({ gallery: g });
      setLeftTab("snapshots");
      const p = new URLSearchParams(params);
      p.delete("gallery");
      setParams(p, { replace: true });
    }
  }, [galleryParam, galleries, params, setParams]);

  const pages = project?.pages ?? [];
  const page: Page | undefined = pages.find((p) => String(p.id) === pageId) ?? pages[0];
  useEffect(() => {
    if (project && page && String(page.id) !== pageId) navigate(`${root}/pages/${page.id}${window.location.search}`, { replace: true });
  }, [project, page, pageId, root, navigate]);

  const datasets = useMemo(() => project?.datasets ?? [], [project]);
  const readyIds = datasets.filter((d) => d.status === "ready").map((d) => d.id);
  const readyKey = readyIds.join("|");
  const links = useMemo(() => project?.links ?? [], [project]);
  const linkKey = JSON.stringify(links);
  const queryRefs = useCallback((id: string) => [...(refs[id] ?? []), ...linkedRefinements(refs, links, id)],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refKey, linkKey]);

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
    const ids = readyIds.filter((id) => queryRefs(id).length);
    if (!ids.length) { setRefined({}); return; }
    Promise.all(ids.map((id) => api.explore(id, queryRefs(id)).then((r) => [id, r] as const)))
      .then((pairs) => live && setRefined(Object.fromEntries(pairs)))
      .catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey, readyKey, linkKey]);

  const used = useMemo(() => [...new Set(flatComponents(page?.components ?? []).map((c) => c.dataset_id).filter(Boolean))], [page]);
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
    navigate(`${root}/pages/${created.id}${window.location.search}`);
  }

  async function renamePage(p: Page) {
    const title = window.prompt("Page title", p.title);
    if (!title?.trim() || title === p.title || !project) return;
    const saved = await api.updatePage(p.id, { title: title.trim() });
    setProject({ ...project, pages: pages.map((x) => (x.id === p.id ? saved : x)) });
  }

  async function deletePage(p: Page) {
    if (!project || !window.confirm(`Delete the page "${p.title}" and its ${p.components.length} items?`)) return;
    await api.deletePage(p.id);
    const rest = pages.filter((x) => x.id !== p.id);
    setProject({ ...project, pages: rest });
    if (rest[0]) navigate(`${root}/pages/${rest[0].id}${window.location.search}`);
  }

  async function renameProject() {
    if (!project) return;
    const name = window.prompt("Dashboard name", project.name);
    if (!name?.trim() || name === project.name) return;
    const saved = await api.updateProject(project.id, { name: name.trim() });
    setProject({ ...project, name: saved.name });
  }

  if (error && !project) return <div className="page-message error">{error}</div>;
  if (!project) return <div className="page-message">Loading…</div>;

  const columns = page?.columns ?? 2;
  // Explicit rows, so every change keeps the layout the user sees (older pages are packed by width).
  const components = normalise(page?.components ?? [], columns);
  const nameOf = (id: string) => datasets.find((d) => d.id === id)?.name ?? id;
  const names: Names = { name: nameOf, attrs: (id) => base[id]?.attributes ?? null };
  const attrsFor = (id: string) => (refined[id] ?? base[id])?.attributes ?? null;
  const allRefs = Object.entries(refs).flatMap(([ds, list]) => list.map((r) => ({ ds, r })));
  const refineBase = base[refineDs];
  const shownCounts = (used.length ? used : readyIds.slice(0, 1)).filter((id) => base[id]);

  /** Change the list a component is in: the page, or a container tab. */
  function updateList(container: string | null, tab: number, fn: (list: PageComponent[]) => PageComponent[]) {
    savePage({ components: container ? updateTab(components, container, tab, fn) : fn(components) });
  }

  function moveWithin(container: string | null, tab: number, i: number, delta: number) {
    updateList(container, tab, (list) => {
      const next = [...list];
      const [c] = next.splice(i, 1);
      next.splice(i + delta, 0, c);
      // On the page the two components swap places: the rows keep their shape.
      return container ? next : next.map((x, k) => ({ ...x, beside: list[k].beside }));
    });
  }

  const max = flatComponents(components).find((c) => c.id === maximised);
  const linkedIds = readyIds.filter((id) => linkedRefinements(refs, links, id).length);

  // Drag and drop

  function startDrag(e: DragEvent, id: string) {
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
    setDragId(id);
  }

  function endDrag() {
    setDragId(null);
    setDropAt(null);
  }

  /** Drop on a page component: its left or right edge puts the dragged one beside it, if the row has room; otherwise above or below its row. */
  function rowSide(e: DragEvent, anchor: string): Side {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - box.left) / Math.max(box.width, 1);
    if ((x < 0.3 || x > 0.7) && dragId && hasRoom(components, columns, anchor, dragId)) return x < 0.3 ? "left" : "right";
    return e.clientY < box.top + box.height / 2 ? "above" : "below";
  }

  function rowDropProps(anchor: string) {
    const allowed = () => !!dragged && dragged.id !== anchor;
    return {
      onDragOver: (e: DragEvent) => {
        if (!allowed()) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        const key = `row:${anchor}:${rowSide(e, anchor)}`;
        if (dropAt !== key) setDropAt(key);
      },
      onDrop: (e: DragEvent) => {
        if (!allowed()) return;
        e.preventDefault();
        e.stopPropagation();
        dropOnPage({ anchor, side: rowSide(e, anchor) });
      },
    };
  }

  function dropOnPage(target: RowTarget) {
    const taken = dragId ? takeComponent(components, dragId) : null;
    endDrag();
    if (taken) savePage({ components: placeInRows(taken.without, columns, taken.moving, target) });
  }

  const dragged = dragId ? flatComponents(components).find((c) => c.id === dragId) : undefined;

  function canDrop(target: DropTarget) {
    return !!dragged && !(target.container && dragged.type === "container") && dragged.id !== target.before && dragged.id !== target.container;
  }

  function dropKey(t: DropTarget) {
    return `${t.container ?? ""}/${t.tab}/${t.before ?? ""}`;
  }

  function dropProps(target: DropTarget) {
    return {
      onDragOver: (e: DragEvent) => {
        if (!canDrop(target)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (dropAt !== dropKey(target)) setDropAt(dropKey(target));
      },
      onDrop: (e: DragEvent) => {
        if (!canDrop(target)) return;
        e.preventDefault();
        e.stopPropagation();
        if (!target.container) return dropOnPage({ anchor: null, side: "below" });
        const next = moveComponentTo(components, dragId!, target);
        endDrag();
        if (next) savePage({ components: next });
      },
    };
  }

  function dropZone(container: string | null, tab: number, empty: boolean) {
    const target = { container, tab, before: null };
    const show = (dragged && canDrop(target)) || empty;
    if (!show) return null;
    return (
      <div key="drop-end" className={`drop-zone${dropAt === dropKey(target) ? " over" : ""}${empty ? " empty" : ""}`}
        data-drop={container ? `${container}:${tab}` : "page"} {...dropProps(target)}>
        {dragged ? "Drop here" : container ? (canEdit ? "Empty. Add an item with the plus button, or drag one here." : "Empty") : null}
      </div>
    );
  }

  /** One component on the page or in a container tab. */
  function renderItem(c: PageComponent, container: string | null, tab: number, i: number, list: PageComponent[]): ReactNode {
    const target = { container, tab, before: c.id };
    const isBox = c.type === "container";
    const edge = !container && dropAt?.startsWith(`row:${c.id}:`) ? ` drop-${dropAt.split(":").pop()}` : "";
    return (
      <div key={c.id} className={`drop-slot${dropAt === dropKey(target) ? " drop-before" : ""}${edge}${dragId === c.id ? " dragging" : ""}`}
        {...(canEdit ? (container ? dropProps(target) : rowDropProps(c.id)) : {})}>
        <Frame
          component={c}
          datasetName={nameOf(c.dataset_id)}
          showDataset={datasets.length > 1}
          attrs={isBox ? [] : attrsFor(c.dataset_id)}
          baseAttrs={isBox ? [] : base[c.dataset_id]?.attributes ?? null}
          refinements={refs[c.dataset_id] ?? []}
          linked={isBox ? [] : linkedRefinements(refs, links, c.dataset_id)}
          body={isBox ? (
            <ContainerBody component={c} dragging={!!dragged}
              renderChild={(child, t, j, l) => renderItem(child, c.id, t, j, l)}
              dropZone={(t, empty) => dropZone(c.id, t, empty)}
              tabDrop={(t) => (canEdit ? dropProps({ container: c.id, tab: t, before: null }) : null)} />
          ) : undefined}
          extraActions={isBox ? (
            <button className="icon-btn" title="Add an item to this container" aria-label={`Add item to ${c.title}`}
              onClick={() => {
                const tabEl = document.querySelector(`[data-component-id="${c.id}"] .container-bar > [aria-selected="true"]`);
                const tabs = Array.from(tabEl?.parentElement?.children ?? []);
                setEditing({ container: c.id, tab: Math.max(0, tabs.indexOf(tabEl as Element)) });
              }}><Icon name="plus" size={15} /></button>
          ) : undefined}
          onDragStart={canEdit ? (e) => startDrag(e, c.id) : undefined}
          onDragEnd={endDrag}
          maximised={false}
          first={i === 0}
          last={i === list.length - 1}
          onRefine={(next) => setRefs(c.dataset_id, next)}
          onEdit={() => setEditing({ component: c, container, tab })}
          onRemove={() => window.confirm(isBox && containerConfig(c).tabs.some((t) => t.components.length)
            ? `Remove "${c.title}" and the items in it from the page?`
            : `Remove "${c.title}" from the page?`) && updateList(container, tab, (l) => l.filter((x) => x.id !== c.id))}
          onMove={(d) => moveWithin(container, tab, i, d)}
          onMaximise={() => setMaximised(c.id)}
          onSnapshot={canEdit ? () => snapshot(document.querySelector(`[data-component-id="${c.id}"]`), c.title, c.id) : undefined}
          onEmbed={embedSites ? () => setEmbedding(c.id) : undefined}
          editable={canEdit}
        />
      </div>
    );
  }

  async function snapshot(el: Element | null, title: string, componentId: string) {
    if (!(el instanceof HTMLElement)) return;
    try {
      setDraft({ image: await capture(el), title, componentId });
    } catch (e) {
      setError(`Could not take the snapshot: ${(e as Error).message ?? e}`);
    }
  }

  async function updateGallery(g: Gallery, patch: Partial<Pick<Gallery, "title" | "items">>) {
    if (!Object.keys(patch).length) return;
    const saved = await api.updateGallery(g.id, patch);
    setGalleries((list) => list.map((x) => (x.id === saved.id ? saved : x)));
    setViewer({ gallery: saved });
  }

  async function newGallery(ids: number[]) {
    const title = window.prompt("Gallery title", `${project!.name} gallery`);
    if (!title?.trim()) return;
    const g = await api.addGallery(project!.id, { title: title.trim(), items: ids.map((id) => ({ snapshot_id: id, caption: "" })) });
    setGalleries((list) => [g, ...list]);
    setViewer({ gallery: g });
  }

  const counts = Object.fromEntries(readyIds.filter((id) => base[id]).map((id) => [id, { total: base[id].total, count: refined[id]?.count ?? base[id].total }]));

  return (
    <div className="discover">
      <div className="explore-header discover-header">
        <Link to="/dashboards" className="back-link"><Icon name="back" size={16} /> Library</Link>
        {shared ? <div className="project-name"><h1>{project.name}</h1></div>
          : <button className="project-name" onClick={renameProject} title="Rename dashboard"><h1>{project.name}</h1></button>}
        {shared && <span className="shared-badge" title={shared.owner_email}>Shared by {shared.owner_name || shared.owner_email} · {shared.role === "edit" ? "can edit" : "view only"}</span>}
        <div className="explore-counts">
          {shownCounts.map((id) => {
            const total = base[id].total;
            const count = refined[id]?.count ?? total;
            return (
              <span key={id}>
                <strong>{count.toLocaleString()}</strong> of {total.toLocaleString()} rows
                {datasets.length > 1 && <span className="muted"> in {nameOf(id)}</span>}
              </span>
            );
          })}
          {saving && <span className="muted">Saving…</span>}
        </div>
        <div className="mode-tabs">
          {!shared && readyIds[0] && (
            <Link to={`/datasets/${encodeURIComponent(refineDs || readyIds[0])}/analyze${refs[refineDs]?.length ? `?r=${encodeURIComponent(JSON.stringify(refs[refineDs]))}` : ""}`} className="mode-tab">
              <Icon name="grid" size={15} /> Analyze
            </Link>
          )}
          {!shared && readyIds[0] && (
            <Link to={`/datasets/${encodeURIComponent(refineDs || readyIds[0])}/wrangle`} className="mode-tab">
              <Icon name="wrench" size={15} /> Wrangle
            </Link>
          )}
          <span className="active"><Icon name="layout" size={15} /> Dashboard</span>
        </div>
      </div>

      <div className="refine-bar">
        <span className="refine-label">Filtered by</span>
        {allRefs.length === 0 && <span className="muted small">Nothing yet. Click a value in any item or in the Filter by panel.</span>}
        {allRefs.map(({ ds, r }, i) => (
          <span key={`${ds}${r.attribute}${i}`} className="chip refine-chip">
            <strong>{datasets.length > 1 ? `${nameOf(ds)} · ` : ""}{r.attribute}:</strong>{" "}
            {filterLabel(r, base[ds]?.attributes.find((a) => a.name === r.attribute))}
            <button onClick={() => setRefs(ds, (refs[ds] ?? []).filter((x) => x !== r))} aria-label={`Remove filter on ${r.attribute}`}>×</button>
          </span>
        ))}
        {allRefs.length > 0 && <button className="link small" onClick={clearAll}>Clear all</button>}
        {linkedIds.length > 0 && (
          <span className="muted small linked-note"><Icon name="link" size={13} /> Linked filters also filter {linkedIds.map(nameOf).join(", ")}</span>
        )}
      </div>

      {project.share_warnings?.map((w) => <div key={w} className="notice small discover-error">{w}</div>)}
      {error && <div className="error small discover-error">{error} <button className="link small" onClick={() => setError("")}>Dismiss</button></div>}

      <div className="discover-body">
        <div className="discover-left">
        <div className="left-tabs" role="tablist" aria-label="Side panel">
          {(["refine", "bookmarks", "snapshots"] as LeftTab[]).map((t) => (
            <button key={t} role="tab" aria-selected={leftTab === t} className={leftTab === t ? "active" : ""} onClick={() => setLeftTab(t)}>
              {t === "refine" ? "Filter" : t === "bookmarks" ? `Bookmarks${bookmarks.length ? ` (${bookmarks.length})` : ""}` : `Snapshots${snapshots.length ? ` (${snapshots.length})` : ""}`}
            </button>
          ))}
        </div>
        {leftTab === "bookmarks" && (
          <BookmarksPanel bookmarks={bookmarks} names={names} onAdd={canEdit ? () => setAddingBookmark(true) : undefined} onChanged={loadShare}
            root={root} onOpen={(b) => navigate(bookmarkUrl(b, root))} />
        )}
        {leftTab === "snapshots" && (
          <SnapshotsPanel snapshots={snapshots} galleries={galleries} names={names}
            onSnapshotPage={canEdit ? () => snapshot(document.querySelector(".page-grid"), page?.title ?? project.name, "") : undefined}
            onOpenSnapshot={(s) => setViewer({ snapshot: s })} onOpenGallery={(g) => setViewer({ gallery: g })}
            onNewGallery={canEdit ? newGallery : undefined} />
        )}
        {leftTab === "refine" && (refineDs && refineBase ? (
          <FilterBy
            datasets={datasets.filter((d) => d.status === "ready")}
            datasetId={refineDs}
            onDataset={setRefineDs}
            attrs={attrsFor(refineDs) ?? []}
            baseAttrs={refineBase.attributes}
            hidden={new Set(Object.entries(refineBase.prefs ?? {}).filter(([, p]) => p.hidden).map(([n]) => n))}
            refinements={refs[refineDs] ?? []}
            onRefine={(next) => setRefs(refineDs, next)}
            total={refineBase.total}
            count={refined[refineDs]?.count ?? refineBase.total}
          />
        ) : (
          <aside className="refine-panel refine-by"><h2>Filter by</h2><p className="muted small refine-by-empty">{datasets.length ? "Loading…" : "Add a data set to this dashboard."}</p></aside>
        ))}
        </div>

        <section className="discover-main">
          <div className="page-toolbar">
            <h2>{page?.title ?? "No pages"}</h2>
            {page && (
              <>
                <label className="layout-pick">
                  Layout
                  <select value={columns} disabled={!canEdit}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      savePage({ columns: n, components: normalise(components, n) });
                    }}>
                    <option value={1}>1 per row</option>
                    <option value={2}>Up to 2 per row</option>
                    <option value={3}>Up to 3 per row</option>
                  </select>
                </label>
                {!shared && <button className="btn" onClick={() => setManaging(true)}><Icon name="database" size={14} /> Data sets ({datasets.length})</button>}
                {canEdit && <button className="btn" onClick={() => setAddingBookmark(true)}><Icon name="bookmark" size={14} /> Bookmark</button>}
                <button className="btn" onClick={() => setExporting(true)} disabled={!readyIds.length}><Icon name="download" size={14} /> Export</button>
                {canShare && <button className="btn" onClick={() => setSharing(true)}><Icon name="users" size={14} /> Share</button>}
                {embedSites && <button className="btn" onClick={() => setEmbedding("")}><Icon name="code" size={14} /> Embed</button>}
                {canEdit && <button className="btn primary" onClick={() => setEditing({ container: null, tab: 0 })} disabled={!readyIds.length}>
                  <Icon name="plus" size={14} /> Add item
                </button>}
              </>
            )}
          </div>

          {page && components.length === 0 && (
            <div className="empty">
              <p>This page is empty.</p>
              {!canEdit ? null : readyIds.length ? (
                <button className="btn primary" onClick={() => setEditing({ container: null, tab: 0 })}>Add an item</button>
              ) : (
                <button className="btn primary" onClick={() => setManaging(true)}>Add a data set</button>
              )}
            </div>
          )}

          <div className="page-grid">
            {toRows(components, columns).map((row) => (
              <div key={row[0].id} className="page-row">
                {row.map((c) => renderItem(c, null, 0, components.indexOf(c), components))}
              </div>
            ))}
            {components.length > 0 && dropZone(null, 0, false)}
          </div>
        </section>
      </div>

      <footer className="page-tabs">
        {pages.map((p) => (
          <span key={p.id} className={`page-tab${p.id === page?.id ? " active" : ""}`}>
            <Link to={`${root}/pages/${p.id}${window.location.search}`} onDoubleClick={(e) => { e.preventDefault(); if (canEdit) renamePage(p); }} title={canEdit ? "Double-click to rename" : p.title}>
              {p.title}
            </Link>
            {canEdit && p.id === page?.id && pages.length > 1 && (
              <button onClick={() => deletePage(p)} aria-label={`Delete page ${p.title}`} title="Delete page">×</button>
            )}
          </span>
        ))}
        {canEdit && <button className="page-tab add" onClick={addPage} aria-label="Add page" title="Add page"><Icon name="plus" size={14} /></button>}
        <span className="muted small page-tabs-note">{components.length} items{project.datasets.length ? ` · ${project.datasets.map((d) => formatNumber(d.num_rows ?? 0)).join(", ")} rows in source` : ""}</span>
      </footer>

      {max && (
        <div className="modal-backdrop" onClick={() => setMaximised(null)}>
          <div className="maximised-wrap" onClick={(e) => e.stopPropagation()}>
            <Frame component={max} datasetName={nameOf(max.dataset_id)} showDataset={datasets.length > 1}
              attrs={max.type === "container" ? [] : attrsFor(max.dataset_id)} baseAttrs={max.type === "container" ? [] : base[max.dataset_id]?.attributes ?? null}
              refinements={refs[max.dataset_id] ?? []} linked={linkedRefinements(refs, links, max.dataset_id)}
              body={max.type === "container" ? (
                <ContainerBody component={max} renderChild={(child) => (
                    <Frame key={child.id} component={child} datasetName={nameOf(child.dataset_id)} showDataset={datasets.length > 1}
                      attrs={attrsFor(child.dataset_id)} baseAttrs={base[child.dataset_id]?.attributes ?? null}
                      refinements={refs[child.dataset_id] ?? []} linked={linkedRefinements(refs, links, child.dataset_id)}
                      maximised={false} first last editable={false}
                      onRefine={(next) => setRefs(child.dataset_id, next)} />
                  )} />
              ) : undefined}
              maximised first last
              onRefine={(next) => setRefs(max.dataset_id, next)}
              onMaximise={() => setMaximised(null)} />
          </div>
        </div>
      )}

      {addingBookmark && (
        <BookmarkDialog refinements={refs} names={names} onClose={() => setAddingBookmark(false)}
          onSave={async (name, description) => {
            const b = await api.addBookmark(project.id, { name, description, page_id: page?.id ?? null, refinements: refs });
            setBookmarks((list) => [b, ...list]);
            setAddingBookmark(false);
            setLeftTab("bookmarks");
          }} />
      )}

      {draft && (
        <SnapshotDialog image={draft.image} defaultTitle={draft.title} refinements={refs} names={names}
          onClose={() => setDraft(null)}
          onSave={async (title, comment) => {
            const s = await api.addSnapshot(project.id, { title, comment, page_id: page?.id ?? null, component_id: draft.componentId, image: draft.image, refinements: refs });
            setSnapshots((list) => [s, ...list]);
            setDraft(null);
            setLeftTab("snapshots");
          }} />
      )}

      {viewer && "gallery" in viewer && (
        <GalleryViewer key={viewer.gallery.id} gallery={viewer.gallery} snapshots={snapshots} names={names}
          onClose={() => setViewer(null)}
          onChange={canEdit ? (patch) => updateGallery(viewer.gallery, patch) : undefined}
          onDelete={!canEdit ? undefined : async () => {
            if (!window.confirm(`Delete the gallery "${viewer.gallery.title}"? Its snapshots are kept.`)) return;
            await api.deleteGallery(viewer.gallery.id);
            setGalleries((list) => list.filter((g) => g.id !== viewer.gallery.id));
            setViewer(null);
          }} />
      )}
      {viewer && "snapshot" in viewer && (
        <GalleryViewer key={`s${viewer.snapshot.id}`} gallery={{ id: 0, title: viewer.snapshot.title, items: [{ snapshot_id: viewer.snapshot.id, caption: "" }] }}
          snapshots={snapshots} names={names} onClose={() => setViewer(null)}
          onChange={canEdit ? async () => loadShare() : undefined}
          onDelete={!canEdit ? undefined : async () => {
            if (!window.confirm(`Delete the snapshot "${viewer.snapshot.title}"?`)) return;
            await api.deleteSnapshot(viewer.snapshot.id);
            setViewer(null);
            loadShare();
          }} />
      )}

      {sharing && <ShareDialog projectId={project.id} projectName={project.name} onClose={() => setSharing(false)} />}

      {embedding !== null && embedSites && (
        <EmbedDialog projectId={project.id} projectName={project.name} items={pages.flatMap((p) => flatComponents(p.components))} sites={embedSites}
          filters={refs} names={names} start={embedding} onClose={() => setEmbedding(null)} />
      )}

      {exporting && (
        <ExportDialog datasets={datasets.filter((d) => d.status === "ready")} defaultDataset={refineDs || readyIds[0]}
          refinements={Object.fromEntries(readyIds.map((id) => [id, queryRefs(id)]).filter(([, l]) => l.length))}
          names={names} counts={counts} onClose={() => setExporting(false)} />
      )}

      {editing && page && (
        <ItemEditor
          initial={editing.component}
          allowContainer={!editing.container}
          datasets={datasets.filter((d) => d.status === "ready")}
          defaultDataset={refineDs || readyIds[0]}
          attrsFor={(id) => base[id]?.attributes ?? null}
          onClose={() => setEditing(null)}
          onSave={(c) => {
            // An edited component keeps its place; a new one starts a row at the end of the page.
            updateList(editing.container, editing.tab, (list) =>
              list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? { ...c, beside: x.beside } : x))
                : [...list, { ...c, beside: editing.container ? null : false }]);
            setEditing(null);
          }}
        />
      )}

      {managing && (
        <DataDialog project={project} attrsFor={(id) => base[id]?.attributes ?? null} onClose={() => setManaging(false)}
          onChanged={(p) => setProject({ ...project, dataset_ids: p.dataset_ids, datasets: p.datasets, links: p.links ?? [] })} />
      )}
    </div>
  );
}


