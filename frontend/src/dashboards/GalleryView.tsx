import { useEffect, useRef, useState } from "react";
import { api, Gallery, GalleryItem, Snapshot } from "../api";
import Icon from "../components/Icon";
import { MenuItem, PageHead, Popover } from "../components/ui";
import { copyText, filtersText, Names, shortDate } from "./words";

interface Slide { snapshot: Snapshot; caption: string }

const origin = (s: Snapshot, names: Names) => {
  const text = filtersText(s.refinements, names);
  return `${text ? `Where ${text}. ` : ""}Snapshot taken ${shortDate(s.created_at)}.`;
};

/** Opens the slides in a new window, one to a page, and prints it. */
function printSlides(title: string, slides: Slide[], names: Names) {
  const w = window.open("", "_blank");
  if (!w) return;
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const pages = slides.map(({ snapshot: s, caption }) => `
    <section><h1>${esc(s.title)}</h1>${caption ? `<p>${esc(caption)}</p>` : ""}
      <img src="${window.location.origin}${api.snapshotImage(s.id)}" alt="">
      <p class="note">${esc(origin(s, names))}</p></section>`).join("");
  w.document.write(`<!doctype html><html><head><title>${esc(title)}</title><style>
    @page{size:landscape;margin:14mm} body{font-family:Barlow,system-ui,sans-serif;color:#22252B;margin:0}
    section{break-after:page} section:last-child{break-after:auto} h1{font-size:22px;margin:0 0 6px} p{font-size:14px;margin:0 0 12px}
    img{max-width:100%;max-height:68vh} .note{color:#646A73;font-size:11px;margin-top:10px}
  </style></head><body>${pages}<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  w.document.close();
}

/** A gallery, or one snapshot, shown a slide at a time. */
export default function GalleryView({ gallery, snapshot, snapshots, names, onChange, onSaved, onDelete, onClose }: {
  gallery?: Gallery;
  /** Shown on its own when there is no gallery. */
  snapshot?: Snapshot;
  snapshots: Snapshot[]; names: Names;
  /** Changes the gallery. Absent when the user can only view. */
  onChange?: (patch: { title?: string; items?: GalleryItem[] }) => void;
  /** A snapshot's comment was saved. */
  onSaved?: () => void;
  onDelete?: () => void; onClose: () => void;
}) {
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  const items = gallery ? gallery.items.filter((i) => byId.has(i.snapshot_id)) : snapshot ? [{ snapshot_id: snapshot.id, caption: "" }] : [];
  const slides: Slide[] = items.map((i) => ({ snapshot: byId.get(i.snapshot_id)!, caption: i.caption || byId.get(i.snapshot_id)!.comment }));
  const [index, setIndex] = useState(0);
  const at = Math.max(0, Math.min(index, slides.length - 1));
  const slide = slides[at] as Slide | undefined;
  const [title, setTitle] = useState(gallery?.title ?? "");
  const [caption, setCaption] = useState("");
  const [copied, setCopied] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => setCaption(slide?.caption ?? ""), [slide?.snapshot.id, slide?.caption]);

  const last = slides.length - 1;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); setIndex((i) => Math.min(last, i + 1)); }
      else if (e.key === "Escape" && !document.fullscreenElement) onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [last, onClose]);

  function move(by: number) {
    const next = [...items];
    const [it] = next.splice(at, 1);
    next.splice(at + by, 0, it);
    onChange?.({ items: next });
    setIndex(at + by);
  }
  async function saveCaption() {
    if (!slide || caption === slide.caption) return;
    if (gallery) onChange?.({ items: items.map((i, k) => (k === at ? { ...i, caption } : i)) });
    else { await api.updateSnapshot(slide.snapshot.id, { comment: caption }); onSaved?.(); }
  }
  const unused = snapshots.filter((s) => !items.some((i) => i.snapshot_id === s.id));
  const canEdit = gallery ? !!onChange : !!onSaved;
  const kind = gallery ? "gallery" : "snapshot";

  return (
    <>
      <PageHead title={gallery && onChange ? (
        <input className="title-input" value={title} aria-label="Gallery name" onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title.trim() !== gallery.title && onChange({ title: title.trim() })} />
      ) : gallery?.title ?? slide?.snapshot.title ?? ""}
        left={<button type="button" className="btn icon" onClick={onClose} aria-label="Back to the dashboard" title="Back to the dashboard"><Icon name="back" size={16} /></button>}>
        {slides.length > 1 && (
          <>
            <span className="muted">{at + 1} of {slides.length}</span>
            <button type="button" className="btn icon" disabled={at === 0} onClick={() => setIndex(at - 1)} aria-label="Previous slide"><Icon name="chevron-left" size={16} /></button>
            <button type="button" className="btn icon" disabled={at === last} onClick={() => setIndex(at + 1)} aria-label="Next slide"><Icon name="chevron-right" size={16} /></button>
          </>
        )}
        <button type="button" className="btn" disabled={!slides.length} onClick={() => printSlides(gallery?.title ?? slides[0].snapshot.title, slides, names)}><Icon name="download" size={16} />Save as PDF</button>
        <button type="button" className="btn primary" disabled={!slides.length} onClick={() => stage.current?.requestFullscreen()}><Icon name="play" size={16} />Present</button>
        <Popover className="btn icon ghost" role="menu" align="right" label={`More for this ${kind}`} button={<Icon name="more" size={18} />}>
          <MenuItem icon="link" onClick={async () => setCopied(await copyText(window.location.href))}>Copy link</MenuItem>
          {gallery && onChange && slide && (
            <>
              <MenuItem icon="chevron-left" disabled={at === 0} onClick={() => move(-1)}>Move slide earlier</MenuItem>
              <MenuItem icon="chevron-right" disabled={at === last} onClick={() => move(1)}>Move slide later</MenuItem>
              <MenuItem icon="close" onClick={() => { onChange({ items: items.filter((_, k) => k !== at) }); setIndex(Math.max(0, at - 1)); }}>Take slide out</MenuItem>
            </>
          )}
          {onDelete && <MenuItem icon="trash" danger onClick={onDelete}>Delete {kind}</MenuItem>}
        </Popover>
      </PageHead>
      <div className="page-body gallery">
        {copied && <p className="notice" role="status">Link copied.</p>}
        <div className="panel slide" ref={stage} role="group" aria-roledescription="slide" aria-label={slide ? slide.snapshot.title : "No slides"}>
          {slide ? (
            <>
              <h2>{slide.snapshot.title}</h2>
              {canEdit ? (
                <textarea className="slide-caption" rows={Math.min(3, Math.max(1, Math.ceil(caption.length / 90)))} value={caption} placeholder="Say what this shows" aria-label="Comment"
                  onChange={(e) => setCaption(e.target.value)} onBlur={saveCaption} />
              ) : slide.caption && <p className="slide-caption">{slide.caption}</p>}
              <div className="slide-image"><img src={api.snapshotImage(slide.snapshot.id)} alt={slide.snapshot.title} /></div>
              <p className="muted small">{origin(slide.snapshot, names)}</p>
            </>
          ) : <p className="empty">This gallery has no slides. Add a snapshot below.</p>}
        </div>
        {gallery && (
          <div className="slide-strip">
            {slides.map((s, i) => (
              <button key={s.snapshot.id} type="button" className={`snap${i === at ? " picked" : ""}`} aria-current={i === at} aria-label={`Show ${s.snapshot.title}`} onClick={() => setIndex(i)}>
                <span className="snap-img"><img src={api.snapshotImage(s.snapshot.id)} alt="" /></span><strong>{s.snapshot.title}</strong>
              </button>
            ))}
            {onChange && unused.length > 0 && (
              <Popover className="btn ghost" role="menu" label="Add slide" button={<><Icon name="plus" size={16} />Add slide</>}>
                {unused.map((s) => <MenuItem key={s.id} icon="camera" onClick={() => { onChange({ items: [...items, { snapshot_id: s.id, caption: "" }] }); setIndex(items.length); }}>{s.title}</MenuItem>)}
              </Popover>
            )}
          </div>
        )}
      </div>
    </>
  );
}
