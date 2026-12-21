import { DragEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toPng } from "html-to-image";
import { api, Bookmark, ExploreResult, Gallery, Page, PageComponent, Project, ProjectShare, Refinement, ShareInfo, Snapshot } from "../api";
import { useMappableNames } from "../analyze/maps";
import { useSession } from "../auth/session";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { Dialog, MenuItem, PageHead, Popover } from "../components/ui";
import { DropTarget, flatComponents, placeInTab, takeComponent, updateComponent, updateTab } from "../dashboards/containers";
import DataSection from "../dashboards/DataSection";
import EmbedSection from "../dashboards/EmbedSection";
import EditPanel, { AddItems, PageSettings } from "../dashboards/EditPanel";
import ExportDialog from "../dashboards/ExportDialog";
import Frame, { ItemData, TabsBody } from "../dashboards/Frame";
import GalleryView from "../dashboards/GalleryView";
import ItemEditor from "../dashboards/ItemEditor";
import { ITEMS, makeItem, NewItem } from "../dashboards/items";
import { hasRoom, normalise, placeInRows, RowTarget, Side, toRows } from "../dashboards/rows";
import ShareDrawer from "../dashboards/ShareDrawer";
import SnapshotDialog from "../dashboards/SnapshotDialog";
import { useDashboard } from "../dashboards/useDashboard";
import { bookmarkPath, filtersText, Names } from "../dashboards/words";
import FilterTrail, { useTrail } from "../filters/FilterTrail";
import { filterText, linkedRefinements, PageRefinements } from "../filters/filters";
import { useRecordWork } from "../workspace";

/** How close to an item's side, as a share of its width, a drop goes beside it. */
const SIDE_ZONE = 0.3;

const picture = (el: HTMLElement) => toPng(el, {
  pixelRatio: 2,
  backgroundColor: "#ffffff",
  filter: (node) => !(node instanceof HTMLElement && node.classList.contains("frame-actions")),
});

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** The filters on one data set, with those that arrive through a join. */
function DatasetTrail({ id, name, base, filters, linked, names, onChange }: {
  id: string; name: string; base: ExploreResult; filters: Refinement[]; linked: Refinement[]; names: Names; onChange: (r: Refinement[]) => void;
}) {
  const all = [...linked, ...filters];
  const { trail, loading } = useTrail(`${id}${JSON.stringify(all)}`, () => api.trail(id, all));
  return (
    <FilterTrail start={`All ${name}`} attrs={base.attributes} refinements={filters} trail={trail} loading={loading} onChange={onChange}
      linked={linked.map((r) => {
        const columns = new Map((names.attrs(r.link_dataset!) ?? []).map((a) => [a.name, a]));
        return { refinement: r, text: `${names.name(r.link_dataset!)} where ${(r.link_refinements ?? []).map((x) => filterText(x, columns.get(x.attribute))).join(", ")}` };
      })} />
  );
}

export default function DashboardPage({ shared }: { shared?: ShareInfo } = {}) {
  const { pid = "", pageId } = useParams();
  const projectId = shared ? shared.project_id : Number(pid);
  return <Dashboard key={projectId} projectId={projectId} pageId={pageId} shared={shared} />;
}

function Dashboard({ projectId, pageId, shared }: { projectId: number; pageId?: string; shared?: ShareInfo }) {
  const root = shared ? `/shared/${shared.id}` : `/dashboards/${projectId}`;
  const canEdit = !shared || shared.role === "edit";
  const { auth, user, embed_sites } = useSession();
  const canEmbed = !shared && !!embed_sites;
  const canShare = !shared && auth === "google";
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parse<PageRefinements>(params.get("r"), {}), [params]);
  const filterKey = JSON.stringify(filters);
  const editing = canEdit && params.get("edit") === "1";

  const { project, setProject, error, setError, fail, saving, savePage, undo, canUndo, forget } = useDashboard(projectId);
  const [base, setBase] = useState<Record<string, ExploreResult>>({});
  const [filtered, setFiltered] = useState<Record<string, ExploreResult>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ item: PageComponent; isNew: boolean } | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const [large, setLarge] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [embedding, setEmbedding] = useState<string | undefined>();
  const [exporting, setExporting] = useState(false);
  const [taken, setTaken] = useState<{ image: string; title: string; id: string } | null>(null);
  const [people, setPeople] = useState<ProjectShare[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null);
  const [galleries, setGalleries] = useState<Gallery[] | null>(null);

  const loadShare = useCallback(() => {
    api.bookmarks(projectId).then(setBookmarks).catch(() => undefined);
    api.snapshots(projectId).then(setSnapshots).catch(() => setSnapshots([]));
    api.galleries(projectId).then(setGalleries).catch(() => setGalleries([]));
    if (canShare) api.projectShares(projectId).then(setPeople).catch(() => undefined);
  }, [projectId, canShare]);
  useEffect(loadShare, [loadShare]);

  const pages = project?.pages ?? [];
  const page: Page | undefined = pages.find((p) => String(p.id) === pageId) ?? pages[0];
  useEffect(() => {
    if (project && page && String(page.id) !== pageId) navigate(`${root}/pages/${page.id}${window.location.search}`, { replace: true });
  }, [project, page, pageId, root, navigate]);
  useEffect(() => setSelected(null), [pageId]);

  const datasets = useMemo(() => project?.datasets ?? [], [project]);
  const ready = useMemo(() => datasets.filter((d) => d.status === "ready"), [datasets]);
  const readyKey = ready.map((d) => d.id).join("|");
  const links = useMemo(() => project?.links ?? [], [project]);
  const linkKey = JSON.stringify(links);
  const allFilters = (id: string) => [...(filters[id] ?? []), ...linkedRefinements(filters, links, id)];

  // Every data set over all its rows: columns for the trail, the editor and new items.
  useEffect(() => {
    ready.filter((d) => !base[d.id]).forEach((d) => {
      api.explore(d.id, []).then((r) => setBase((b) => ({ ...b, [d.id]: r }))).catch(fail);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyKey]);

  // Data sets with filters again, for words, point maps and exports.
  useEffect(() => {
    let live = true;
    const ids = ready.map((d) => d.id).filter((id) => allFilters(id).length);
    if (!ids.length) { setFiltered({}); return; }
    Promise.all(ids.map((id) => api.explore(id, allFilters(id)).then((r) => [id, r] as const)))
      .then((pairs) => live && setFiltered(Object.fromEntries(pairs))).catch((e) => live && fail(e));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, readyKey, linkKey]);

  const columns = page?.columns ?? 2;
  // Rows are made explicit, so a change keeps the layout on screen. Pages from before rows are packed by width.
  const components = useMemo(() => normalise(page?.components ?? [], columns), [page, columns]);
  const flat = flatComponents(components);
  const used = [...new Set([...flat.map((c) => c.dataset_id), ...Object.keys(filters)])].filter((id) => ready.some((d) => d.id === id));
  const chosen = flat.find((c) => c.id === selected);
  // New items use the chosen item's data set, or the first one on the page.
  const newId = chosen?.dataset_id || used[0] || ready[0]?.id || "";
  const newAttrs = base[newId]?.attributes ?? [];
  const mappable = useMappableNames(newAttrs);

  const names: Names = {
    name: (id) => datasets.find((d) => d.id === id)?.name ?? id,
    attrs: (id) => base[id]?.attributes ?? null,
  };
  const nowText = filtersText(filters, names);
  const search = new URLSearchParams(params);
  ["edit", "gallery", "snapshot"].forEach((k) => search.delete(k));
  const keep = search.toString() ? `?${search}` : "";
  useRecordWork(project && page ? {
    module: shared ? "shared" : "project", ref: String(shared ? shared.id : projectId),
    detail: nowText || (pages.length > 1 ? page.title : ""), path: `${root}/pages/${page.id}${keep}`,
  } : null);

  const setParam = (key: string, value: string | null, replace = false) => setParams((old) => {
    const p = new URLSearchParams(old);
    if (value) p.set(key, value); else p.delete(key);
    return p;
  }, { replace });
  function setFilters(id: string, next: Refinement[]) {
    const all = { ...filters, [id]: next };
    if (!next.length) delete all[id];
    setParam("r", Object.keys(all).length ? JSON.stringify(all) : null);
  }

  if (!project) return <div className={`page-message${error ? " error" : ""}`}>{error || "Loading…"}</div>;

  const save = (next: PageComponent[]) => page && savePage(page, { components: next });
  const changeList = (container: string | null, tab: number, fn: (list: PageComponent[]) => PageComponent[]) =>
    save(container ? updateTab(components, container, tab, fn) : fn(components));

  async function addPage() {
    try {
      const made = await api.createPage(projectId, { title: `Page ${pages.length + 1}`, columns });
      setProject((p) => p && { ...p, pages: [...(p.pages ?? []), made] });
      const p = new URLSearchParams(params);
      p.set("edit", "1");
      navigate(`${root}/pages/${made.id}?${p}`);
    } catch (e) { fail(e); }
  }
  async function deletePage(p: Page) {
    const n = p.components.length;
    if (!window.confirm(`Delete the page "${p.title}"${n ? ` and the ${n === 1 ? "item" : `${n} items`} on it` : ""}?`)) return;
    try {
      forget(p.id);
      await api.deletePage(p.id);
      const rest = pages.filter((x) => x.id !== p.id);
      setProject((cur) => cur && { ...cur, pages: rest });
      navigate(`${root}/pages/${rest[0].id}?${params}`, { replace: true });
    } catch (e) { fail(e); }
  }
  async function rename() {
    const next = name?.trim();
    if (!next || next === project!.name) { setName(null); return; }
    await api.updateProject(projectId, { name: next }).then((p) => setProject((cur) => cur && { ...cur, name: p.name })).catch(fail);
    setName(null);
  }

  function add(what: NewItem, container: string | null = null, tab = 0) {
    const item = { ...makeItem(what, newId, newAttrs, mappable), beside: container ? null : false };
    changeList(container, tab, (list) => [...list, item]);
    setSelected(item.id);
    // The new item is at the end of the page, often out of sight.
    window.setTimeout(() => document.querySelector(`[data-component-id="${item.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
  }

  // Drag and drop

  function startDrag(e: DragEvent, item: PageComponent, isNew: boolean) {
    e.stopPropagation();
    e.dataTransfer.setData("text/plain", item.id);
    e.dataTransfer.effectAllowed = "copyMove";
    // Changing the page during dragstart cancels the drag in Chrome.
    window.setTimeout(() => setDrag({ item, isNew }), 0);
  }
  function endDrag() { setDrag(null); setDropAt(null); }
  function finish(place: (list: PageComponent[], moving: PageComponent) => PageComponent[]) {
    const now = drag && (drag.isNew ? { without: components, moving: drag.item } : takeComponent(components, drag.item.id));
    endDrag();
    if (!now) return;
    save(place(now.without, now.moving));
    setSelected(now.moving.id);
  }
  const over = (e: DragEvent, key: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = drag?.isNew ? "copy" : "move";
    if (dropAt !== key) setDropAt(key);
  };
  const dropped = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); };

  /** The sides of an item put the dragged one beside it when the row has room. Elsewhere it goes above or below the row. */
  function sideOf(e: DragEvent, anchor: string): Side {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / Math.max(box.width, 1);
    if ((x < SIDE_ZONE || x > 1 - SIDE_ZONE) && hasRoom(components, columns, anchor, drag!.item.id)) return x < SIDE_ZONE ? "left" : "right";
    return e.clientY < box.top + box.height / 2 ? "above" : "below";
  }
  const toPage = (target: RowTarget) => finish((list, moving) => placeInRows(list, columns, moving, target));
  const onItem = (anchor: string) => ({
    onDragOver: (e: DragEvent) => { if (drag && drag.item.id !== anchor) over(e, `row:${anchor}:${sideOf(e, anchor)}`); },
    onDrop: (e: DragEvent) => { if (drag && drag.item.id !== anchor) { dropped(e); toPage({ anchor, side: sideOf(e, anchor) }); } },
  });
  const tabKey = (t: DropTarget) => `tab:${t.container}:${t.tab}:${t.before ?? ""}`;
  const fits = (t: DropTarget) => !!drag && drag.item.type !== "container" && drag.item.id !== t.before;
  const onTab = (target: DropTarget) => ({
    onDragOver: (e: DragEvent) => { if (fits(target)) over(e, tabKey(target)); },
    onDrop: (e: DragEvent) => { if (fits(target)) { dropped(e); finish((list, moving) => placeInTab(list, moving, target)); } },
  });

  // Items

  const dataFor = (id: string): ItemData => ({
    attrs: (filtered[id] ?? base[id])?.attributes ?? null, baseAttrs: base[id]?.attributes ?? null,
    filters: filters[id] ?? [], linked: linkedRefinements(filters, links, id), onFilter: (r) => setFilters(id, r),
  });

  async function snapshot(el: Element | null, title: string, id = "") {
    if (!(el instanceof HTMLElement)) return;
    try {
      setTaken({ image: await picture(el), title, id });
    } catch (e) {
      setError(`Could not take the snapshot: ${(e as Error).message ?? e}`);
    }
  }

  function menuFor(c: PageComponent) {
    const f = filters[c.dataset_id];
    return (
      <Popover className="icon-btn" role="menu" align="right" label={`More for ${c.title}`} button={<Icon name="more" size={17} />}>
        <MenuItem icon="expand" onClick={() => setLarge(c.id)}>Make larger</MenuItem>
        {canEdit && <MenuItem icon="camera" onClick={() => snapshot(document.querySelector(`[data-component-id="${c.id}"]`), c.title, c.id)}>Take a snapshot</MenuItem>}
        {!shared && c.dataset_id && <MenuItem icon="trend" to={`/datasets/${encodeURIComponent(c.dataset_id)}/analyze${f?.length ? `?r=${encodeURIComponent(JSON.stringify(f))}` : ""}`}>Open in Analyze</MenuItem>}
        {canEmbed && <MenuItem icon="code" onClick={() => { setEmbedding(c.id); setSharing(true); }}>Embed</MenuItem>}
        {canEdit && <MenuItem icon="edit" onClick={() => { setSelected(c.id); setParam("edit", "1"); }}>Edit</MenuItem>}
      </Popover>
    );
  }

  /** An item on the page or in a tab, with its place to drop others. */
  function renderItem(c: PageComponent, container: string | null, tab: number, i: number, list: PageComponent[]): ReactNode {
    const target = container ? { container, tab, before: c.id } : null;
    const edge = target ? (dropAt === tabKey(target) ? " drop-above" : "") : dropAt?.startsWith(`row:${c.id}:`) ? ` drop-${dropAt.split(":").pop()}` : "";
    const box = c.type === "container";
    return (
      <div key={c.id} className={`slot${edge}${drag?.item.id === c.id ? " dragging" : ""}`} {...(editing ? (target ? onTab(target) : onItem(c.id)) : {})}>
        <Frame item={c} data={dataFor(c.dataset_id)} datasetName={datasets.length > 1 && !box ? names.name(c.dataset_id) : undefined}
          menu={menuFor(c)}
          body={box ? (
            <TabsBody item={c} renderItem={(child, t, j, l) => renderItem(child, c.id, t, j, l)}
              onTabOver={editing ? (e, t) => { const at = { container: c.id, tab: t, before: null }; if (!fits(at)) return false; over(e, tabKey(at)); return true; } : undefined}
              onTabDrop={editing ? (e, t) => onTab({ container: c.id, tab: t, before: null }).onDrop(e) : undefined}
              after={editing ? (t) => {
                const at = { container: c.id, tab: t, before: null };
                if (drag) return fits(at) ? <div className={`drop-zone${dropAt === tabKey(at) ? " over" : ""}`} data-drop={`${c.id}:${t}`} {...onTab(at)}>Drop here</div> : null;
                return (
                  <Popover className="btn small ghost start" role="menu" label={`Add an item to ${c.title}`} button={<><Icon name="plus" size={15} />Add an item</>}>
                    {ITEMS.filter((x) => x.id !== "container" && x.id !== "timeline").map((x) => <MenuItem key={x.id} icon={x.icon} onClick={() => add(x.id, c.id, t)}>{x.label}</MenuItem>)}
                  </Popover>
                );
              } : undefined} />
          ) : undefined}
          edit={editing ? {
            selected: selected === c.id, first: i === 0, last: i === list.length - 1,
            onSelect: () => setSelected(c.id),
            onDragStart: (e) => startDrag(e, c, false), onDragEnd: endDrag,
            onRemove: () => {
              const without = takeComponent(components, c.id)?.without;
              if (without) save(without);
              if (selected === c.id) setSelected(null);
            },
            onMove: (by) => changeList(container, tab, (l) => {
              const next = [...l];
              const [it] = next.splice(i, 1);
              next.splice(i + by, 0, it);
              // On the page the two items swap places, so the rows keep their shape.
              return container ? next : next.map((x, k) => ({ ...x, beside: l[k].beside }));
            }),
          } : undefined} />
      </div>
    );
  }

  const inQuery = <T extends { id: number }>(key: string, list: T[] | null) => list?.find((x) => String(x.id) === params.get(key));
  const gallery = inQuery("gallery", galleries);
  const single = inQuery("snapshot", snapshots);
  const closeView = () => setParams((old) => { const p = new URLSearchParams(old); p.delete("gallery"); p.delete("snapshot"); return p; });
  if ((gallery || single) && snapshots) {
    return (
      <GalleryView key={gallery ? `g${gallery.id}` : `s${single!.id}`} gallery={gallery} snapshot={single} snapshots={snapshots} names={names} onClose={closeView}
        onChange={canEdit && gallery ? (patch) => {
          setGalleries((l) => l && l.map((g) => (g.id === gallery.id ? { ...g, ...patch } : g)));
          api.updateGallery(gallery.id, patch).catch(fail);
        } : undefined}
        onSaved={canEdit ? loadShare : undefined}
        onDelete={!canEdit ? undefined : async () => {
          const what = gallery ? `the gallery "${gallery.title}"? Its snapshots are kept` : `the snapshot "${single!.title}"`;
          if (!window.confirm(`Delete ${what}${gallery ? "." : "?"}`)) return;
          await (gallery ? api.deleteGallery(gallery.id) : api.deleteSnapshot(single!.id)).then(loadShare).catch(fail);
          closeView();
        }} />
    );
  }

  const enlarged = flat.find((c) => c.id === large);
  const exportFilters = Object.fromEntries(ready.map((d) => [d.id, allFilters(d.id)]).filter(([, l]) => l.length)) as PageRefinements;
  const shown = used.length ? used : ready.slice(0, 1).map((d) => d.id);

  return (
    <>
      <PageHead
        left={<Link to="/dashboards" className="btn icon" aria-label="All dashboards" title="All dashboards"><Icon name="back" size={16} /></Link>}
        title={editing && !shared ? (
          <input className="title-input" aria-label="Dashboard name" value={name ?? project.name} onChange={(e) => setName(e.target.value)} onBlur={rename}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setName(null); }} />
        ) : project.name}
        sub={shared ? `Shared by ${shared.owner_name || shared.owner_email}` : undefined}
        below={
          <div className="page-tabs-row">
            <nav className="page-tabs" aria-label="Pages">
              {pages.map((p) => (
                <Link key={p.id} to={`${root}/pages/${p.id}${params.size ? `?${params}` : ""}`} className={p.id === page?.id ? "active" : ""} aria-current={p.id === page?.id ? "page" : undefined}>{p.title || "Untitled"}</Link>
              ))}
            </nav>
            {canEdit && <button type="button" className="icon-btn" onClick={addPage} aria-label="Add a page" title="Add a page"><Icon name="plus" size={16} /></button>}
          </div>
        }>
        {editing ? (
          <>
            <span className="muted small" role="status">{saving === "saving" ? "Saving…" : saving === "saved" ? "Changes saved" : ""}</span>
            <button type="button" className="btn icon ghost" disabled={!canUndo} aria-label="Undo" title="Undo"
              onClick={() => { const p = undo(); if (p && p.id !== page?.id) navigate(`${root}/pages/${p.id}?${params}`); }}><Icon name="undo" size={16} /></button>
            <button type="button" className="btn primary" onClick={() => { setSelected(null); setParam("edit", null); }}>Done</button>
          </>
        ) : (
          <>
            {people.length > 0 && (
              <span className="faces" title={`Shared with ${people.map((p) => p.name || p.email).join(", ")}`}>
                {user && <Avatar name={user.name || user.email} picture={user.picture} me />}
                {people.slice(0, 3).map((p) => <Avatar key={p.id} name={p.name || p.email} />)}
              </span>
            )}
            <button type="button" className="btn" onClick={() => setSharing(true)}><Icon name="users" size={16} />Share</button>
            {canEdit && <button type="button" className="btn primary" onClick={() => setParam("edit", "1")}><Icon name="edit" size={16} />Edit</button>}
          </>
        )}
      </PageHead>

      <div className="page-body dashboard">
        {project.share_warnings?.map((w) => <p key={w} className="inline-error">{w}</p>)}
        {error && <p className="inline-error" role="alert">{error} <button type="button" className="link" onClick={() => setError("")}>Dismiss</button></p>}
        {shown.filter((id) => base[id]).map((id) => (
          <DatasetTrail key={id} id={id} name={names.name(id)} base={base[id]} filters={filters[id] ?? []} linked={linkedRefinements(filters, links, id)}
            names={names} onChange={(r) => setFilters(id, r)} />
        ))}
        <div className={editing ? "edit-split" : undefined}>
          <div className="page-grid" onClick={editing ? () => setSelected(null) : undefined}>
            {toRows(components, columns).map((row) => (
              <div key={row[0].id} className="page-row">{row.map((c) => renderItem(c, null, 0, components.indexOf(c), components))}</div>
            ))}
            {drag && (
              <div className={`drop-zone${dropAt === "page" ? " over" : ""}`} data-drop="page"
                onDragOver={(e) => over(e, "page")} onDrop={(e) => { dropped(e); toPage({ anchor: null, side: "below" }); }}>Drop here</div>
            )}
            {page && !components.length && !drag && (
              <div className="empty panel">
                {!ready.length && canEdit ? <p>{editing ? "Add a data set under Data on this dashboard, then add charts and tables." : "This dashboard has no data yet. Choose Edit to add a data set."}</p>
                  : <p>{editing ? "This page is empty. Choose something to add from the panel." : "This page is empty."}</p>}
                {!editing && canEdit && <button type="button" className="btn primary" onClick={() => setParam("edit", "1")}>Edit this page</button>}
              </div>
            )}
          </div>
          {editing && page && (
            <EditPanel>
              {chosen ? (
                <ItemEditor key={chosen.id} item={chosen} datasets={ready} attrsFor={names.attrs} onClose={() => setSelected(null)}
                  onChange={(next) => save(updateComponent(components, chosen.id, () => next))} />
              ) : (
                <PageSettings page={page} only={pages.length < 2} onTitle={(title) => savePage(page, { title })} onDelete={() => deletePage(page)}
                  onColumns={(n) => savePage(page, { columns: n, components: normalise(components, n) })} />
              )}
              <AddItems disabled={!newAttrs.length} dates={newAttrs.some((a) => a.kind === "date")} onAdd={(i) => add(i)}
                onDragStart={(e, i) => startDrag(e, makeItem(i, newId, newAttrs, mappable), true)} onDragEnd={endDrag} />
              {!shared && <DataSection project={project} attrsFor={names.attrs}
                onChanged={(p: Project) => setProject((cur) => cur && { ...cur, dataset_ids: p.dataset_ids, datasets: p.datasets, links: p.links ?? [] })} />}
            </EditPanel>
          )}
        </div>
      </div>

      {enlarged && (
        <Dialog title={enlarged.title} className="large" onClose={() => setLarge(null)}>
          <Frame large item={enlarged} data={dataFor(enlarged.dataset_id)} body={enlarged.type === "container" ? (
            <TabsBody item={enlarged} renderItem={(child) => <Frame key={child.id} item={child} data={dataFor(child.dataset_id)} />} />
          ) : undefined} />
        </Dialog>
      )}
      {taken && (
        <SnapshotDialog image={taken.image} defaultTitle={taken.title} filters={nowText} onClose={() => setTaken(null)}
          onSave={async (title, comment) => {
            const s = await api.addSnapshot(projectId, { title, comment, page_id: page?.id ?? null, component_id: taken.id, image: taken.image, refinements: filters });
            setSnapshots((l) => [s, ...(l ?? [])]);
            setTaken(null);
            setSharing(true);
          }} />
      )}
      {sharing && (
        <ShareDrawer projectId={projectId} projectName={project.name} root={root} share={shared} people={canShare ? people : null} bookmarks={bookmarks}
          snapshots={snapshots ?? []} galleries={galleries ?? []} filters={filters} names={names} canEdit={canEdit} onShares={setPeople} onClose={() => { setSharing(false); setEmbedding(undefined); }}
          embed={canEmbed && <EmbedSection projectId={projectId} items={pages.flatMap((p) => flatComponents(p.components))} sites={embed_sites!} filters={filters} names={names} start={embedding} />}
          onBookmarks={async (b) => {
            if (b) await api.addBookmark(projectId, { ...b, page_id: page?.id ?? null, refinements: filters });
            setBookmarks(await api.bookmarks(projectId));
          }}
          onOpenBookmark={(b) => { setSharing(false); navigate(bookmarkPath(b, root)); }}
          onSnapshotPage={() => snapshot(document.querySelector(".page-grid"), page?.title ?? project.name)}
          onOpenSnapshot={(s) => { setSharing(false); setParam("snapshot", String(s.id)); }}
          onOpenGallery={(g) => { setSharing(false); setParam("gallery", String(g.id)); }}
          onNewGallery={async (title, ids) => {
            const g = await api.addGallery(projectId, { title, items: ids.map((id) => ({ snapshot_id: id, caption: "" })) });
            setGalleries((l) => [g, ...(l ?? [])]);
            setSharing(false);
            setParam("gallery", String(g.id));
          }}
          onExport={ready.length ? () => setExporting(true) : undefined}
          onPrint={() => { setSharing(false); window.setTimeout(() => window.print(), 100); }} />
      )}
      {exporting && (
        <ExportDialog datasets={ready} defaultDataset={shown[0]} filters={exportFilters} names={names} onClose={() => setExporting(false)}
          counts={Object.fromEntries(ready.filter((d) => base[d.id]).map((d) => [d.id, { total: base[d.id].total, count: filtered[d.id]?.count ?? base[d.id].total }]))} />
      )}
    </>
  );
}
