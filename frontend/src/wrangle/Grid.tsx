import { ReactNode, useEffect, useRef } from "react";
import { TransformColumn, TransformPreview } from "../api";
import { formatValue, KIND_LABELS, kindIcon, percent } from "../analyze/format";
import { Bars } from "../analyze/Spark";
import Icon from "../components/Icon";
import { Popover } from "../components/ui";
import { sparkCounts } from "./columnValues";

const showSpaces = (s: string) => s.replace(/ /g, "·").replace(/\t/g, "→");

interface Props {
  preview: TransformPreview;
  /** Columns that the previewed step changes, and that the last step changed. */
  previewed: Set<string>;
  changed: Set<string>;
  /** The column whose step is open in a form. */
  editing: string | null;
  /** The menu for a column, or null for one that only the preview has. */
  menu: (name: string) => ReactNode;
}

/** The first rows after the steps. A column's heading opens a menu of steps, and a value filters to it. */
export default function Grid({ preview, previewed, changed, editing, menu, spaces, onValue }: Props & {
  spaces: boolean; onValue: (c: TransformColumn, value: unknown) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { columns, rows, total } = preview;

  // Bring the column that a preview or a new step changes into view.
  useEffect(() => {
    const wrap = ref.current;
    const th = wrap?.querySelector<HTMLElement>("th.preview, th.changed");
    if (!wrap || !th) return;
    const left = th.offsetLeft;
    if (left < wrap.scrollLeft || left + th.offsetWidth > wrap.scrollLeft + wrap.clientWidth) {
      wrap.scrollTo({ left: Math.max(0, left - wrap.clientWidth / 3), behavior: "smooth" });
    }
  }, [preview]);

  const tint = (name: string) => (previewed.has(name) ? " preview" : changed.has(name) ? " changed" : "") + (editing === name ? " selected" : "");
  return (
    <div className="data-grid-wrap" ref={ref}>
      <table className="data-grid">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.name} className={tint(c.name)}>
                <Popover role="menu" className="col-btn" label={`Change ${c.name}`} title={`${c.name}, ${c.bq_type}. ${percent(total - c.nulls, total)} filled.`}
                  width={264} disabled={!menu(c.name)} button={<>
                    <span className="col-head"><Icon name={kindIcon(c.kind)} size={14} /><span className="col-name">{c.name}</span><Icon name="chevron" size={14} /></span>
                    <Bars counts={sparkCounts(rows, c)} width={84} height={20} />
                  </>}>{menu(c.name)}</Popover>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => {
                const v = row[c.name];
                const none = v === null || v === undefined;
                let text = none ? "" : typeof v === "object" ? JSON.stringify(v) : c.kind === "number" && typeof v === "number" ? String(Number(v.toFixed(4))) : formatValue(v);
                if (spaces && typeof v === "string") text = showSpaces(v);
                const picks = c.kind !== "list" && c.kind !== "geo" && (c.kind !== "date" || none);
                return (
                  <td key={c.name} className={`${tint(c.name)}${c.kind === "number" ? " num" : ""}${none ? " missing" : ""}${picks ? " pickable" : ""}`}
                    onClick={picks ? () => onValue(c, v) : undefined} title={picks ? "Click to filter to this value" : undefined}>{text}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="empty">No rows match. Remove a filter or a step to see them again.</p>}
    </div>
  );
}

/** The columns after the steps, one per line, for data sets with many of them. */
export function ColumnTable({ preview, previewed, changed, editing, menu }: Props) {
  const { columns, total } = preview;
  return (
    <div className="data-grid-wrap">
      <table className="list" aria-label="Columns">
        <thead><tr><th>Column</th><th>Type</th><th>BigQuery type</th><th className="num">Filled</th><th className="num">Different values</th></tr></thead>
        <tbody>
          {columns.map((c) => (
            <tr key={c.name} className={editing === c.name || previewed.has(c.name) || changed.has(c.name) ? "selected" : undefined}>
              <td><Popover role="menu" className="column-cell" label={`Change ${c.name}`} width={264} disabled={!menu(c.name)}
                button={<><Icon name={kindIcon(c.kind)} size={16} /><span>{c.name}</span><Icon name="chevron" size={14} /></>}>{menu(c.name)}</Popover></td>
              <td>{KIND_LABELS[c.kind] ?? c.kind}</td><td className="muted">{c.bq_type}</td>
              <td className="num">{percent(total - c.nulls, total)}</td><td className="num">{c.distinct?.toLocaleString() ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
