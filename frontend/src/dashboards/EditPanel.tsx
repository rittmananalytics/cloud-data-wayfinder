import { DragEvent, ReactNode } from "react";
import { Page } from "../api";
import Icon from "../components/Icon";
import { Seg } from "../components/ui";
import { ITEMS, NewItem } from "./items";

/** Tiles for new items. Click to add one at the end of the page, or drag it into place. */
export function AddItems({ disabled, dates, onAdd, onDragStart, onDragEnd }: {
  disabled: boolean;
  /** There is a date column for a timeline. */
  dates: boolean;
  onAdd: (item: NewItem) => void; onDragStart: (e: DragEvent, item: NewItem) => void; onDragEnd: () => void;
}) {
  return (
    <section className="edit-section" aria-label="Add to this page">
      <h2>Add to this page</h2>
      <p className="muted small">Drag onto the page, or click to add at the end.</p>
      <div className="add-tiles">
        {ITEMS.map((i) => {
          const off = disabled || (i.id === "timeline" && !dates);
          return (
            <button key={i.id} type="button" title={i.id === "timeline" && !dates ? "Needs a date column" : i.about} disabled={off} draggable={!off}
              onClick={() => onAdd(i.id)} onDragStart={(e) => onDragStart(e, i.id)} onDragEnd={onDragEnd}>
              <Icon name={i.icon} size={17} />{i.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function PageSettings({ page, only, onTitle, onColumns, onDelete }: {
  page: Page;
  /** The last page cannot be deleted. */
  only: boolean;
  onTitle: (t: string) => void; onColumns: (n: number) => void; onDelete: () => void;
}) {
  return (
    <section className="edit-section" aria-label="This page">
      <h2>This page</h2>
      <label className="edit-row"><span>Name</span><input value={page.title} onChange={(e) => onTitle(e.target.value)} /></label>
      <div className="edit-row"><span>Side by side</span>
        <Seg label="Most items in a row" value={String(page.columns)} onChange={(n) => onColumns(Number(n))}
          items={[1, 2, 3].map((n) => ({ id: String(n), label: n, title: n === 1 ? "One item in a row" : `Up to ${n} items in a row` }))} />
      </div>
      {!only && <button type="button" className="btn small ghost danger start" onClick={onDelete}><Icon name="trash" size={15} />Delete page</button>}
    </section>
  );
}

export default function EditPanel({ children }: { children: ReactNode }) {
  return <aside className="panel edit-panel" aria-label="Edit dashboard">{children}</aside>;
}
