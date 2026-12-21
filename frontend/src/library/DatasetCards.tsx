import { Fragment, ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Dataset, formatCount } from "../api";
import { formatAgo } from "../analyze/format";
import Icon from "../components/Icon";
import { datasetIcon, sourceLabel } from "./source";

const NEW_DAYS = 7;
const CARD_MIN_WIDTH = 270;
const CARD_GAP = 14;
const isNew = (d: Dataset) => Date.now() - new Date(d.created_at).getTime() < NEW_DAYS * 86400_000;

export function DatasetStatus({ d }: { d: Pick<Dataset, "status" | "error"> }) {
  if (d.status === "ready") return null;
  if (d.status === "error") return <span className="status error" title={d.error}>Could not be read</span>;
  return <span className="status">Profiling…</span>;
}

function Card({ d, open, picked, onAct, onPreview }: {
  d: Dataset;
  open: boolean;
  /** In select mode: whether this card is ticked. */
  picked?: boolean;
  onAct: () => void;
  onPreview: () => void;
}) {
  const views = d.popularity ?? d.views;
  return (
    <article role="listitem" className={`panel ds-card${open ? " selected" : ""}${picked ? " picked" : ""}`} onClick={onAct}>
      <div className="ds-card-head">
        <span className="ds-icon"><Icon name={datasetIcon(d)} size={17} /></span>
        <button type="button" className="ds-name" title={d.id} aria-expanded={picked === undefined ? open : undefined}
          onClick={(e) => { e.stopPropagation(); onAct(); }}>{d.name}</button>
        <DatasetStatus d={d} />
        {picked !== undefined
          ? <input type="checkbox" checked={picked} aria-label={`Select ${d.name}`} onClick={(e) => e.stopPropagation()} onChange={onAct} />
          : d.status === "ready" && isNew(d) && <span className="badge">New</span>}
      </div>
      <p className="ds-card-desc">{d.description}</p>
      <p className="ds-card-source">{sourceLabel(d)}</p>
      <p className="ds-card-size">
        <span>{formatCount(d.num_rows)} rows, {d.num_attributes ?? "?"} columns</span>
        {d.has_dates ? <span title="Dates" aria-label="Dates" role="img"><Icon name="calendar" size={15} /></span> : null}
        {d.has_geo ? <span title="Places" aria-label="Places" role="img"><Icon name="pin" size={15} /></span> : null}
      </p>
      <div className="ds-card-foot">
        <button type="button" className="btn small" aria-label={`Preview ${d.name}`} disabled={d.status !== "ready"}
          onClick={(e) => { e.stopPropagation(); onPreview(); }}><Icon name="view" size={15} />Preview</button>
        <span className="muted small" title={d.popularity ? `${d.popularity} views by ${d.viewers} ${d.viewers === 1 ? "person" : "people"}` : undefined}>
          {views.toLocaleString()} {views === 1 ? "view" : "views"}, {formatAgo(d.updated_at).toLowerCase()}
        </span>
      </div>
    </article>
  );
}

/** Data sets as cards. The details of the chosen one open across the page, under its row of cards. */
export default function DatasetCards({ label, items, selected, details, onSelect, onPreview, picked, onPick }: {
  label: string;
  items: Dataset[];
  selected: string | null;
  details: ReactNode;
  onSelect: (id: string) => void;
  /** Opens the first rows of a data set. */
  onPreview: (d: Dataset) => void;
  /** In select mode: the ticked ids. */
  picked?: Set<string>;
  onPick: (id: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);

  // The details sit after the last card of a row, so the number of cards in a row must be known.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => setColumns(Math.max(1, Math.floor((el.clientWidth + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const at = items.findIndex((d) => d.id === selected);
  const rowEnd = at < 0 ? -1 : Math.min(items.length, (Math.floor(at / columns) + 1) * columns) - 1;
  return (
    <div ref={grid} className="ds-cards" role="list" aria-label={label} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: CARD_GAP }}>
      {items.map((d, i) => (
        <Fragment key={d.id}>
          <Card d={d} open={d.id === selected} picked={picked?.has(d.id)} onPreview={() => onPreview(d)}
            onAct={() => (picked ? onPick(d.id) : onSelect(d.id))} />
          {i === rowEnd && <div className="ds-card-details" role="listitem">{details}</div>}
        </Fragment>
      ))}
      {/* A link can open a data set that the filters leave out. */}
      {selected && at < 0 && <div className="ds-card-details" role="listitem">{details}</div>}
    </div>
  );
}
