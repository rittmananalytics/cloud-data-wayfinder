import { FormEvent, ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, Bookmark, Gallery, plural, ProjectShare, RefinementMap, ShareInfo, Snapshot } from "../api";
import { useSession } from "../auth/session";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { bookmarkPath, copyText, filtersText, Names, shortDate } from "./words";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="drawer-section" aria-label={title}>
      <div className="drawer-section-head"><h3>{title}</h3>{action}</div>
      {children}
    </section>
  );
}

function RoleSelect({ value, label, onChange }: { value: "view" | "edit"; label: string; onChange: (r: "view" | "edit") => void }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as "view" | "edit")}>
      <option value="view">Can view</option><option value="edit">Can edit</option>
    </select>
  );
}

function People({ projectId, projectName, shares, onShares }: {
  projectId: number; projectName: string; shares: ProjectShare[]; onShares: (s: ProjectShare[]) => void;
}) {
  const { user } = useSession();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"view" | "edit">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<string[]>([]);

  async function invite(to: string, as: "view" | "edit") {
    setBusy(true);
    setError("");
    setNotes([]);
    try {
      const r = await api.shareProject(projectId, to, as);
      onShares(r.shares);
      setNotes([...(r.note ? [r.note] : []), ...r.warnings]);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await invite(email.trim(), role)) setEmail("");
  }
  async function stop(s: ProjectShare) {
    if (!window.confirm(`Stop sharing "${projectName}" with ${s.email}?`)) return;
    await api.deleteShare(s.id).then(() => onShares(shares.filter((x) => x.id !== s.id))).catch((e) => setError(String(e.message ?? e)));
  }
  return (
    <section className="drawer-section first" aria-label="People">
      <form className="invite" onSubmit={submit}>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="Email address" aria-label="Email address" />
        <RoleSelect value={role} label="Access for the new person" onChange={setRole} />
        <button type="submit" className="btn primary" disabled={busy}>Invite</button>
      </form>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {notes.map((m) => <p key={m} className="notice" role="status">{m}</p>)}
      <ul className="people">
        {user && (
          <li><Avatar name={user.name || user.email} picture={user.picture} me /><span><strong>{user.name || user.email}</strong><span className="muted small">You</span></span><span className="muted small">Owner</span></li>
        )}
        {shares.map((s) => (
          <li key={s.id}>
            <Avatar name={s.name || s.email} />
            <span><strong>{s.name || s.email}</strong><span className="muted small">{s.name ? s.email : s.user_id ? "" : "Has not signed in yet"}</span></span>
            <RoleSelect value={s.role} label={`Access for ${s.email}`} onChange={(r) => { invite(s.email, r); }} />
            <button type="button" className="icon-btn" aria-label={`Stop sharing with ${s.email}`} title="Stop sharing" onClick={() => stop(s)}><Icon name="close" size={15} /></button>
          </li>
        ))}
      </ul>
      <p className="drawer-note"><Icon name="view" size={16} />People see only the data that their own Google account can read.</p>
    </section>
  );
}

function SaveView({ text, onSave, onDone }: { text: string; onSave: (name: string, note: string) => Promise<void>; onDone: () => void }) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(name.trim(), note.trim()).then(onDone).catch((x) => setError(String(x.message ?? x)));
  };
  return (
    <form className="drawer-form" aria-label="Save this view" onSubmit={submit}>
      <label className="field">Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} required /></label>
      <label className="field">Note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></label>
      <p className="muted small">Keeps this page {text ? `where ${text}` : "with no filters"}.</p>
      {error && <p className="inline-error">{error}</p>}
      <div className="row-actions"><button type="submit" className="btn small primary" disabled={!name.trim()}>Save bookmark</button>
        <button type="button" className="btn small" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

/** Everything about passing a dashboard on: people, bookmarks, snapshots, galleries and files. */
export default function ShareDrawer({ projectId, projectName, root, share, people, bookmarks, snapshots, galleries, filters, names, canEdit, onShares, onBookmarks, onOpenBookmark, onSnapshotPage, onOpenSnapshot, onOpenGallery, onNewGallery, onExport, onPrint, onClose, embed }: {
  projectId: number; projectName: string;
  /** Path of the dashboard, for links. */
  root: string;
  /** Set when someone else shared this dashboard. */
  share?: ShareInfo;
  /** Null when this dashboard cannot be shared from here. */
  people: ProjectShare[] | null;
  bookmarks: Bookmark[]; snapshots: Snapshot[]; galleries: Gallery[];
  filters: RefinementMap; names: Names; canEdit: boolean;
  onShares: (s: ProjectShare[]) => void;
  onBookmarks: (save?: { name: string; description: string }) => Promise<void>;
  onOpenBookmark: (b: Bookmark) => void;
  onSnapshotPage: () => void; onOpenSnapshot: (s: Snapshot) => void; onOpenGallery: (g: Gallery) => void;
  onNewGallery: (title: string, ids: number[]) => Promise<void>;
  onExport?: () => void; onPrint: () => void; onClose: () => void;
  /** The section for embedding, when it is on and this is the owner. */
  embed?: ReactNode;
}) {
  const { auth } = useSession();
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [picking, setPicking] = useState<Set<number> | null>(null);
  const [title, setTitle] = useState(`${projectName} gallery`);
  const [error, setError] = useState("");

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".modal")) onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  async function copyLink(b: Bookmark) {
    if (await copyText(window.location.origin + bookmarkPath(b, root))) setCopied(b.id);
  }
  async function remove(b: Bookmark) {
    if (!window.confirm(`Delete the bookmark "${b.name}"?`)) return;
    await api.deleteBookmark(b.id).then(() => onBookmarks()).catch((e) => setError(String(e.message ?? e)));
  }
  function pick(id: number) {
    const next = new Set(picking);
    if (!next.delete(id)) next.add(id);
    setPicking(next);
  }
  function createGallery(e: FormEvent) {
    e.preventDefault();
    // Snapshots are listed newest first. A gallery tells its story from the oldest.
    onNewGallery(title.trim(), snapshots.filter((s) => picking!.has(s.id)).map((s) => s.id).reverse()).catch((x) => setError(String(x.message ?? x)));
  }

  return createPortal(
    <div className="drawer-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Share ${projectName}`}>
        <header className="drawer-head">
          <h2>Share {projectName}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <div className="drawer-body">
          {error && <p className="inline-error" role="alert">{error}</p>}
          {people && <People projectId={projectId} projectName={projectName} shares={people} onShares={onShares} />}
          {share && <p className="drawer-note"><Icon name="users" size={16} />{share.owner_name || share.owner_email} shared this dashboard with you. You can {share.role === "edit" ? "edit" : "view"} it.</p>}
          {!people && !share && auth !== "google" && <p className="drawer-note"><Icon name="users" size={16} />To share with other people, turn on Google sign-in.</p>}

          {embed}

          <Section title="Bookmarks" action={canEdit && !saving && (
            <button type="button" className="btn small ghost" onClick={() => setSaving(true)}><Icon name="bookmark" size={15} />Save this view</button>
          )}>
            {saving && <SaveView text={filtersText(filters, names)} onDone={() => setSaving(false)} onSave={(name, description) => onBookmarks({ name, description })} />}
            {!bookmarks.length && !saving && <p className="muted small">A bookmark opens a page with the filters it had when you saved it.</p>}
            <ul className="line-list" aria-label="Bookmarks">
              {bookmarks.map((b) => (
                <li key={b.id}>
                  <button type="button" className="line-main" onClick={() => onOpenBookmark(b)}>
                    <Icon name="bookmark" size={16} />
                    <span><strong>{b.name}</strong><span className="muted small">{b.description || filtersText(b.refinements, names) || "No filters"}</span></span>
                  </button>
                  {copied === b.id && <span className="muted small" role="status">Copied</span>}
                  <button type="button" className="icon-btn" title="Copy link" aria-label={`Copy link to ${b.name}`} onClick={() => copyLink(b)}><Icon name="link" size={16} /></button>
                  {canEdit && <button type="button" className="icon-btn" title="Delete" aria-label={`Delete bookmark ${b.name}`} onClick={() => remove(b)}><Icon name="trash" size={16} /></button>}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Snapshots" action={canEdit && (
            <button type="button" className="btn small ghost" onClick={onSnapshotPage}><Icon name="camera" size={15} />Take a snapshot</button>
          )}>
            {!snapshots.length && <p className="muted small">A snapshot is a picture of this page as it looks now. Put several in a gallery to present them.</p>}
            <ul className="snap-grid" aria-label="Snapshots">
              {galleries.map((g) => (
                <li key={`g${g.id}`}>
                  <button type="button" className="snap" onClick={() => onOpenGallery(g)}>
                    <span className="snap-img stackd">{g.items[0] ? <img src={api.snapshotImage(g.items[0].snapshot_id)} alt="" loading="lazy" /> : <Icon name="images" size={22} />}</span>
                    <strong>{g.title}</strong><span className="muted small">Gallery of {g.items.length}</span>
                  </button>
                </li>
              ))}
              {snapshots.map((s) => (
                <li key={s.id}>
                  <button type="button" className={`snap${picking?.has(s.id) ? " picked" : ""}`} aria-pressed={picking ? picking.has(s.id) : undefined}
                    onClick={() => (picking ? pick(s.id) : onOpenSnapshot(s))}>
                    <span className="snap-img"><img src={api.snapshotImage(s.id)} alt="" loading="lazy" />{picking && <span className="snap-tick">{picking.has(s.id) && <Icon name="check" size={13} />}</span>}</span>
                    <strong>{s.title}</strong><span className="muted small">{shortDate(s.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {canEdit && snapshots.length > 0 && !picking && (
              <button type="button" className="btn small start" onClick={() => setPicking(new Set(snapshots.map((s) => s.id)))}><Icon name="images" size={15} />Make a gallery</button>
            )}
            {picking && (
              <form className="drawer-form" aria-label="Make a gallery" onSubmit={createGallery}>
                <label className="field">Gallery name<input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
                <p className="muted small">Choose the snapshots to include. {plural(picking.size, "snapshot")} chosen.</p>
                <div className="row-actions"><button type="submit" className="btn small primary" disabled={!picking.size || !title.trim()}>Make gallery</button>
                  <button type="button" className="btn small" onClick={() => setPicking(null)}>Cancel</button></div>
              </form>
            )}
          </Section>
        </div>
        <footer className="drawer-foot">
          <button type="button" className="btn" onClick={onExport} disabled={!onExport}><Icon name="download" size={16} />Export data</button>
          <button type="button" className="btn" onClick={onPrint}><Icon name="file" size={16} />Print or save as PDF</button>
        </footer>
      </aside>
    </div>, document.body);
}
