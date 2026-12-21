import { Dataset, formatCount } from "../api";
import { formatAgo } from "../analyze/format";
import Icon from "../components/Icon";
import { datasetIcon, sourceLabel } from "./source";

const NEW_DAYS = 7;
const isNew = (d: Dataset) => Date.now() - new Date(d.created_at).getTime() < NEW_DAYS * 86400_000;

export function DatasetStatus({ d }: { d: Pick<Dataset, "status" | "error"> }) {
  if (d.status === "ready") return null;
  if (d.status === "error") return <span className="status error" title={d.error}>Could not be read</span>;
  return <span className="status">Profiling…</span>;
}

export default function DatasetTable({ label, items, compact, selected, onSelect, onPreview, sort, onSort, picked, onPick, onPickAll }: {
  label: string;
  items: Dataset[];
  /** Fewer columns, while the details are open beside the list. */
  compact: boolean;
  selected: string | null;
  onSelect: (id: string) => void;
  /** Opens the first rows of a data set. */
  onPreview: (d: Dataset) => void;
  sort?: string;
  onSort?: (sort: string) => void;
  /** In select mode: the ticked ids. */
  picked?: Set<string>;
  onPick: (id: string) => void;
  onPickAll: () => void;
}) {
  const head = (name: string, key: string, num = false) => (
    <th className={num ? "num" : undefined} aria-sort={sort === key ? (key === "name" ? "ascending" : "descending") : undefined}>
      {onSort ? <button type="button" className={`sort-head${sort === key ? " on" : ""}`} onClick={() => onSort(key)}>
        {name}{sort === key && <Icon name={key === "name" ? "up" : "down"} size={13} />}</button> : name}
    </th>
  );
  const all = items.length > 0 && !!picked && items.every((d) => picked.has(d.id));
  return (
    <div className="panel table-panel">
      <table className={`list library-list${compact ? " compact" : ""}`} aria-label={label}>
        <thead>
          <tr>
            {picked && <th className="tick"><input type="checkbox" checked={all} onChange={onPickAll} aria-label={`Select all ${items.length} shown`} /></th>}
            {head("Name", "name")}
            <th>Source</th>
            {head("Rows", "rows", true)}
            {!compact && <><th className="num">Columns</th><th>Contains</th>{head("Updated", "updated")}{head("Views", "views", true)}</>}
            <th className="act"><span className="sr-only">Preview</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((d) => {
            const act = () => (picked ? onPick(d.id) : onSelect(d.id));
            return (
              <tr key={d.id} className={`clickable${selected === d.id ? " selected" : ""}${picked?.has(d.id) ? " picked" : ""}`} onClick={act}>
                {picked && <td className="tick"><input type="checkbox" checked={picked.has(d.id)} aria-label={`Select ${d.name}`} onClick={(e) => e.stopPropagation()} onChange={() => onPick(d.id)} /></td>}
                <td className="name-cell">
                  <div>
                    <span className="ds-icon"><Icon name={datasetIcon(d)} size={17} /></span>
                    <div className="name-text">
                      <span className="name-line">
                        <button type="button" className="ds-name" title={d.id} aria-expanded={picked ? undefined : selected === d.id}
                          onClick={(e) => { e.stopPropagation(); act(); }}>{d.name}</button>
                        <DatasetStatus d={d} />
                        {d.status === "ready" && isNew(d) && !compact && <span className="badge">New</span>}
                      </span>
                      {!compact && <span className="muted small desc">{d.description}</span>}
                    </div>
                  </div>
                </td>
                <td>{sourceLabel(d)}</td>
                <td className="num">{formatCount(d.num_rows)}</td>
                {!compact && (
                  <>
                    <td className="num">{d.num_attributes ?? "?"}</td>
                    <td className="contains">
                      {d.has_dates ? <span title="Dates" aria-label="Dates" role="img"><Icon name="calendar" size={16} /></span> : null}
                      {d.has_geo ? <span title="Places" aria-label="Places" role="img"><Icon name="pin" size={16} /></span> : null}
                    </td>
                    <td>{formatAgo(d.updated_at)}</td>
                    <td className="num" title={d.popularity ? `${d.popularity} views by ${d.viewers} ${d.viewers === 1 ? "person" : "people"}` : undefined}>{(d.popularity ?? d.views).toLocaleString()}</td>
                  </>
                )}
                <td className="act">
                  <button type="button" className="icon-btn" title="Preview rows" aria-label={`Preview ${d.name}`} disabled={d.status !== "ready"}
                    onClick={(e) => { e.stopPropagation(); onPreview(d); }}><Icon name="view" size={17} /></button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
