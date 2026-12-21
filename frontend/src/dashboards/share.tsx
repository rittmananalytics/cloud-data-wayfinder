import { FormEvent, useEffect, useState } from "react";
import { api, Bookmark, Gallery, ProjectDataset, ProjectShare, Refinement, RefinementMap, Snapshot } from "../api";
import Icon from "../components/Icon";

/** "city: London, Leeds · price: 10 to 20", for bookmark and snapshot lists. */
export function refinementText(refs: RefinementMap, nameOf?: (id: string) => string): string {
  const parts: string[] = [];
  for (const [ds, list] of Object.entries(refs)) {
    for (const r of list) {
      const prefix = nameOf && Object.keys(refs).length > 1 ? `${nameOf(ds)} · ` : "";
      parts.push(`${prefix}${r.attribute}: ${describe(r)}`);
    }
  }
  return parts.join(" · ");
}

function describe(r: Refinement): string {
  if (r.op === "range") return `${r.lo ?? "…"} to ${r.hi ?? "…"}`;
  if (r.op === "null") return "empty";
  if (r.op === "not_null") return "not empty";
  if (r.op === "linked") return `matches ${r.link_attribute} in the linked data set (${(r.link_refinements ?? []).map((x) => `${x.attribute}: ${describe(x)}`).join(", ")})`;
  return (r.values ?? []).map(String).join(", ");
}

const shortDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => window.prompt("Copy this link", text));
}

export function bookmarkUrl(b: Bookmark, root = `/projects/${b.project_id}`): string {
  const r = Object.keys(b.refinements).length ? `?r=${encodeURIComponent(JSON.stringify(b.refinements))}` : "";
  return `${root}${b.page_id ? `/pages/${b.page_id}` : ""}${r}`;
}

// Bookmarks

export function BookmarksPanel({ bookmarks, nameOf, onOpen, onAdd, onChanged, root }: {
  bookmarks: Bookmark[]; nameOf: (id: string) => string;
  onOpen: (b: Bookmark) => void; onAdd?: () => void; onChanged: () => void;
  /** Path of the project, for copied links. */
  root?: string;
}) {
  async function remove(b: Bookmark) {
    if (!window.confirm(`Delete the bookmark "${b.name}"?`)) return;
    await api.deleteBookmark(b.id);
    onChanged();
  }
  return (
    <div className="share-panel" aria-label="Bookmarks">
      {onAdd && <button className="btn small share-new" onClick={onAdd}><Icon name="bookmark" size={13} /> Add bookmark</button>}
      {bookmarks.length === 0 && <p className="muted small share-empty">No bookmarks yet. A bookmark saves this page with its refinements.</p>}
      <ul className="share-list">
        {bookmarks.map((b) => (
          <li key={b.id} className="share-item">
            <button className="share-item-main" onClick={() => onOpen(b)} title="Open this bookmark">
              <strong>{b.name}</strong>
              {b.description && <span className="small">{b.description}</span>}
              <span className="muted small">{shortDate(b.created_at)}{Object.keys(b.refinements).length ? ` · ${refinementText(b.refinements, nameOf)}` : ""}</span>
            </button>
            <span className="share-item-actions">
              <button className="icon-btn" title="Copy link" aria-label={`Copy link to ${b.name}`}
                onClick={() => copy(window.location.origin + bookmarkUrl(b, root))}><Icon name="link" size={14} /></button>
              {onAdd && <button className="icon-btn" title="Delete" aria-label={`Delete bookmark ${b.name}`} onClick={() => remove(b)}><Icon name="trash" size={14} /></button>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BookmarkDialog({ refinements, nameOf, onSave, onClose }: {
  refinements: RefinementMap; nameOf: (id: string) => string;
  onSave: (name: string, description: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await onSave(name.trim(), description.trim());
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const text = refinementText(refinements, nameOf);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="Add bookmark" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head"><h3>Add bookmark</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
        <label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} /></label>
        <p className="muted small">Saves this page{text ? ` refined by ${text}` : " with no refinements"}.</p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" type="submit">Save bookmark</button></div>
      </form>
    </div>
  );
}

// Snapshots

export function SnapshotDialog({ image, defaultTitle, refinements, nameOf, onSave, onClose }: {
  image: string; defaultTitle: string; refinements: RefinementMap; nameOf: (id: string) => string;
  onSave: (title: string, comment: string) => Promise<void>; onClose: () => void;
}) {
  const [title, setTitle] = useState(defaultTitle);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(title.trim(), comment.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  const text = refinementText(refinements, nameOf);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal snapshot-modal" role="dialog" aria-label="New snapshot" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head"><h3>New snapshot</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <img className="snapshot-preview" src={image} alt="Snapshot preview" />
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
        <label>Comment<textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2}
          placeholder="What does this show?" /></label>
        <p className="muted small">{text ? `Refined by ${text}` : "No refinements"}</p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy}>Save snapshot</button></div>
      </form>
    </div>
  );
}

export function SnapshotsPanel({ snapshots, galleries, nameOf, onSnapshotPage, onOpenSnapshot, onOpenGallery, onNewGallery }: {
  snapshots: Snapshot[]; galleries: Gallery[]; nameOf: (id: string) => string;
  onSnapshotPage?: () => void; onOpenSnapshot: (s: Snapshot) => void; onOpenGallery: (g: Gallery) => void;
  onNewGallery?: (ids: number[]) => void;
}) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  return (
    <div className="share-panel" aria-label="Snapshots">
      {onSnapshotPage && onNewGallery && <div className="share-buttons">
        <button className="btn small" onClick={onSnapshotPage}><Icon name="camera" size={13} /> Snapshot page</button>
        <button className="btn small" disabled={!snapshots.length}
          onClick={() => onNewGallery(picked.size ? snapshots.filter((s) => picked.has(s.id)).map((s) => s.id).reverse() : snapshots.map((s) => s.id).reverse())}>
          <Icon name="images" size={13} /> New gallery{picked.size ? ` (${picked.size})` : ""}
        </button>
      </div>}
      {snapshots.length === 0 && <p className="muted small share-empty">No snapshots yet. Use the camera on a component, or Snapshot page.</p>}
      <ul className="share-list">
        {snapshots.map((s) => (
          <li key={s.id} className="share-item snapshot-item">
            {onNewGallery && <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Select ${s.title}`} />}
            <button className="share-item-main" onClick={() => onOpenSnapshot(s)}>
              <img className="snapshot-thumb" src={api.snapshotImage(s.id)} alt="" loading="lazy" />
              <span className="snapshot-meta">
                <strong>{s.title}</strong>
                <span className="muted small">{shortDate(s.created_at)}</span>
                {Object.keys(s.refinements).length > 0 && <span className="muted small">{refinementText(s.refinements, nameOf)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {galleries.length > 0 && <h3 className="share-heading">Galleries</h3>}
      <ul className="share-list">
        {galleries.map((g) => (
          <li key={g.id} className="share-item">
            <button className="share-item-main" onClick={() => onOpenGallery(g)}>
              <strong><Icon name="images" size={13} /> {g.title}</strong>
              <span className="muted small">{g.items.length} snapshot{g.items.length === 1 ? "" : "s"} · {shortDate(g.updated_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Gallery and snapshot viewer

function printGallery(title: string, items: { snapshot: Snapshot; caption: string }[], nameOf: (id: string) => string) {
  const w = window.open("", "_blank");
  if (!w) return;
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const slides = items.map(({ snapshot: s, caption }, i) => `
    <section class="slide">
      <h2>${i + 1}. ${esc(s.title)}</h2>
      <img src="${window.location.origin}${api.snapshotImage(s.id)}" alt="">
      ${caption || s.comment ? `<p class="caption">${esc(caption || s.comment)}</p>` : ""}
      <p class="meta">Created ${esc(shortDate(s.created_at))}${Object.keys(s.refinements).length ? ` · Refined by ${esc(refinementText(s.refinements, nameOf))}` : ""}</p>
    </section>`).join("");
  w.document.write(`<!doctype html><html><head><title>${esc(title)}</title><style>
    body{font-family:system-ui,sans-serif;color:#1d2433;margin:24px}
    h1{font-size:22px} .slide{page-break-after:always;margin-bottom:32px}
    .slide img{max-width:100%;max-height:70vh;border:1px solid #dde1ea}
    .caption{font-size:15px} .meta{color:#6b7385;font-size:12px}
  </style></head><body><h1>${esc(title)}</h1>${slides}
  <script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  w.document.close();
}

export function GalleryViewer({ gallery, snapshots, nameOf, onChange, onDelete, onClose }: {
  gallery: Gallery | { id: 0; title: string; items: { snapshot_id: number; caption: string }[] };
  snapshots: Snapshot[]; nameOf: (id: string) => string;
  onChange?: (patch: Partial<Pick<Gallery, "title" | "items">>) => Promise<void>;
  onDelete?: () => void; onClose: () => void;
}) {
  const single = gallery.id === 0;
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  const items = gallery.items.filter((i) => byId.has(i.snapshot_id));
  const [idx, setIdx] = useState(0);
  const [title, setTitle] = useState(gallery.title);
  const [caption, setCaption] = useState("");
  const [adding, setAdding] = useState("");
  const current = items[Math.min(idx, items.length - 1)];
  const snap = current ? byId.get(current.snapshot_id)! : null;
  useEffect(() => setCaption(current?.caption || snap?.comment || ""), [current?.snapshot_id, current?.caption, snap?.comment]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "ArrowLeft") setIdx((i) => Math.max(0, i - 1));
      if (e.key === "ArrowRight") setIdx((i) => Math.min(items.length - 1, i + 1));
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [items.length, onClose]);

  const setItems = (next: typeof items) => onChange?.({ items: next });
  function move(d: number) {
    const next = [...items];
    const [it] = next.splice(idx, 1);
    next.splice(idx + d, 0, it);
    setItems(next);
    setIdx(idx + d);
  }
  async function saveCaption() {
    if (!current || !snap) return;
    if (single) {
      if (caption !== snap.comment) await api.updateSnapshot(snap.id, { comment: caption });
      onChange?.({});
    } else if (caption !== (current.caption || snap.comment)) {
      setItems(items.map((i) => (i === current ? { ...i, caption } : i)));
    }
  }
  const unused = snapshots.filter((s) => !items.some((i) => i.snapshot_id === s.id));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="gallery" role="dialog" aria-label={single ? "Snapshot" : "Gallery"} onClick={(e) => e.stopPropagation()}>
        <header className="gallery-head">
          {single ? <h3>{gallery.title}</h3> : (
            <input className="gallery-title" value={title} aria-label="Gallery title" readOnly={!onChange}
              onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== gallery.title && onChange?.({ title: title.trim() })} />
          )}
          {!single && <span className="muted small">Gallery · {items.length} snapshot{items.length === 1 ? "" : "s"}</span>}
          <button className="icon-btn gallery-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <div className="gallery-stage">
          <button className="gallery-nav" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0} aria-label="Previous snapshot"><Icon name="chevronLeft" size={26} /></button>
          {snap ? (
            <figure className="gallery-figure">
              <img src={api.snapshotImage(snap.id)} alt={snap.title} />
              <figcaption>
                <textarea className="gallery-caption" value={caption} readOnly={!onChange} onChange={(e) => setCaption(e.target.value)} onBlur={saveCaption}
                  placeholder="Add a comment" aria-label="Comment" rows={2} />
                <span className="gallery-meta">{snap.title} · Created {shortDate(snap.created_at)}
                  {Object.keys(snap.refinements).length ? ` · Refined by ${refinementText(snap.refinements, nameOf)}` : ""}</span>
              </figcaption>
            </figure>
          ) : <p className="gallery-empty">This gallery has no snapshots yet. Add one below.</p>}
          <button className="gallery-nav" onClick={() => setIdx(Math.min(items.length - 1, idx + 1))} disabled={idx >= items.length - 1} aria-label="Next snapshot"><Icon name="chevronRight" size={26} /></button>
        </div>
        <footer className="gallery-foot">
          {!single && (
            <div className="gallery-thumbs">
              {items.map((it, i) => (
                <button key={it.snapshot_id} className={`gallery-thumb${i === idx ? " active" : ""}`} onClick={() => setIdx(i)} aria-label={`Show ${byId.get(it.snapshot_id)!.title}`}>
                  <img src={api.snapshotImage(it.snapshot_id)} alt="" />
                </button>
              ))}
            </div>
          )}
          <div className="gallery-actions">
            {!single && snap && onChange && (
              <>
                <button className="btn small" onClick={() => move(-1)} disabled={idx === 0}>Move earlier</button>
                <button className="btn small" onClick={() => move(1)} disabled={idx >= items.length - 1}>Move later</button>
                <button className="btn small" onClick={() => { setItems(items.filter((i) => i !== current)); setIdx(Math.max(0, idx - 1)); }}>Remove from gallery</button>
              </>
            )}
            {!single && onChange && unused.length > 0 && (
              <select value={adding} aria-label="Add snapshot" onChange={(e) => {
                const id = Number(e.target.value);
                if (id) { setItems([...items, { snapshot_id: id, caption: "" }]); setIdx(items.length); }
                setAdding("");
              }}>
                <option value="">Add snapshot…</option>
                {unused.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </select>
            )}
            <span className="spacer" />
            {single && onDelete && <button className="btn small danger" onClick={onDelete}>Delete snapshot</button>}
            {!single && onDelete && <button className="btn small danger" onClick={onDelete}>Delete gallery</button>}
            <button className="btn small" onClick={() => printGallery(single ? gallery.title : title, items.map((i) => ({ snapshot: byId.get(i.snapshot_id)!, caption: i.caption })), nameOf)} disabled={!items.length}>Export to PDF</button>
            {!single && <button className="btn small" onClick={() => copy(`${window.location.origin}${window.location.pathname}?gallery=${gallery.id}`)}>Copy link</button>}
          </div>
        </footer>
      </div>
    </div>
  );
}

// Export

export function ExportDialog({ datasets, defaultDataset, refinements, counts, onClose }: {
  datasets: ProjectDataset[]; defaultDataset: string; refinements: RefinementMap;
  counts: Record<string, { count: number; total: number }>; onClose: () => void;
}) {
  const [datasetId, setDatasetId] = useState(defaultDataset);
  const [destination, setDestination] = useState<"csv" | "bigquery" | "gcs">("csv");
  const ds = datasets.find((d) => d.id === datasetId);
  const [project, dataset, table] = datasetId.split(".");
  const [target, setTarget] = useState("");
  const [uri, setUri] = useState("");
  const [fileFormat, setFileFormat] = useState<"csv" | "parquet">("parquet");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => setTarget(table ? `${project}.${dataset}.${table}_export` : ""), [project, dataset, table]);
  const n = counts[datasetId];
  const refs = refinements[datasetId] ?? [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone("");
    try {
      const r = await api.exportData(datasetId, { refinements: refs, destination, table: target, uri, file_format: fileFormat });
      if (r.blob) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(r.blob);
        a.download = `${(ds?.name ?? "export").replace(/[^A-Za-z0-9_-]+/g, "_")}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
        setDone(`Downloaded ${r.rows?.toLocaleString()} records${r.truncated ? " (the first 200,000; export to BigQuery or Cloud Storage for all)" : ""}.`);
      } else if (r.table) {
        setDone(`Created ${r.table} with ${r.rows?.toLocaleString()} records.`);
      } else if (r.uri) {
        setDone(`Wrote ${r.uri}.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="Export data" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head"><h3>Export data</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <label>Data set
          <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <p className="muted small">
          {n ? `${n.count.toLocaleString()} of ${n.total.toLocaleString()} sample records` : "Sample records"}
          {refs.length ? `, refined by ${refinementText({ [datasetId]: refs })}` : ", no refinements"}.
        </p>
        <fieldset className="export-dest">
          <legend>Destination</legend>
          <label><input type="radio" checked={destination === "csv"} onChange={() => setDestination("csv")} /> Download CSV</label>
          <label><input type="radio" checked={destination === "bigquery"} onChange={() => setDestination("bigquery")} /> BigQuery table</label>
          <label><input type="radio" checked={destination === "gcs"} onChange={() => setDestination("gcs")} /> Cloud Storage files</label>
        </fieldset>
        {destination === "bigquery" && (
          <label>New table (project.dataset.table)<input value={target} onChange={(e) => setTarget(e.target.value)} required /></label>
        )}
        {destination === "gcs" && (
          <>
            <label>Folder<input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="gs://my-bucket/exports" required /></label>
            <label>Format
              <select value={fileFormat} onChange={(e) => setFileFormat(e.target.value as "csv" | "parquet")}>
                <option value="parquet">Parquet</option><option value="csv">CSV</option>
              </select>
            </label>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {done && <p className="notice" role="status">{done}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" type="submit" disabled={busy || !datasetId}>{busy ? "Exporting…" : "Export"}</button>
        </div>
      </form>
    </div>
  );
}

// Sharing a project with other users

export function ShareDialog({ projectId, projectName, onClose }: { projectId: number; projectName: string; onClose: () => void }) {
  const [shares, setShares] = useState<ProjectShare[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"view" | "edit">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  useEffect(() => { api.projectShares(projectId).then(setShares).catch((e) => setError(String(e.message ?? e))); }, [projectId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessages([]);
    try {
      const r = await api.shareProject(projectId, email.trim(), role);
      setShares(r.shares);
      setMessages([...(r.note ? [r.note] : []), ...r.warnings]);
      setEmail("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function change(s: ProjectShare, next: "view" | "edit") {
    const r = await api.shareProject(projectId, s.email, next);
    setShares(r.shares);
  }
  async function remove(s: ProjectShare) {
    if (!window.confirm(`Stop sharing "${projectName}" with ${s.email}?`)) return;
    await api.deleteShare(s.id);
    setShares((list) => list.filter((x) => x.id !== s.id));
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal share-modal" role="dialog" aria-label="Share project" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head"><h3>Share "{projectName}"</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <p className="muted small">People you share with see this project under Shared with me. Queries run with their own
          Google access: they see a data set only if they can already read its source table or file.</p>
        <div className="share-add">
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@example.com" /></label>
          <label>Access
            <select value={role} onChange={(e) => setRole(e.target.value as "view" | "edit")}>
              <option value="view">Can view</option><option value="edit">Can edit</option>
            </select>
          </label>
          <button className="btn primary" type="submit" disabled={busy}>Share</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {messages.map((m) => <p key={m} className="notice small" role="status">{m}</p>)}
        <ul className="share-people">
          {shares.length === 0 && <li className="muted small">Not shared with anyone yet.</li>}
          {shares.map((s) => (
            <li key={s.id}>
              <span><strong>{s.name || s.email}</strong>{s.name && <span className="muted small"> {s.email}</span>}
                {!s.user_id && <span className="muted small"> (not signed in yet)</span>}</span>
              <select value={s.role} aria-label={`Access for ${s.email}`} onChange={(e) => change(s, e.target.value as "view" | "edit")}>
                <option value="view">Can view</option><option value="edit">Can edit</option>
              </select>
              <button type="button" className="icon-btn" aria-label={`Stop sharing with ${s.email}`} title="Stop sharing" onClick={() => remove(s)}><Icon name="trash" size={14} /></button>
            </li>
          ))}
        </ul>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Done</button></div>
      </form>
    </div>
  );
}
