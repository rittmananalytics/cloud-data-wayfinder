import { ReactNode, useEffect, useState } from "react";
import { Attribute, Refinement, Trail } from "../api";
import ColumnList from "../components/ColumnList";
import Icon from "../components/Icon";
import { Popover, usePopClose } from "../components/ui";
import FilterForm from "./FilterForm";
import { filterText, filterWords, replaceFilter } from "./filters";

/** Rows left after each filter in turn. Keeps the last answer while the next one loads. */
export function useTrail(key: string, load: () => Promise<Trail>): { trail: Trail | null; loading: boolean } {
  const [state, setState] = useState<{ key: string; trail: Trail } | null>(null);
  useEffect(() => {
    let live = true;
    load().then((trail) => live && setState({ key, trail })).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { trail: state?.trail ?? null, loading: state?.key !== key };
}

const CAN_FILTER = new Set(["number", "date", "string", "text", "boolean"]);
export const canFilter = (a: { kind: string }) => CAN_FILTER.has(a.kind);

type Load = (name: string) => Promise<Attribute>;

/** The form for one column, once its values are known. */
function ColumnFilter({ attr, load, filter, onChange }: {
  attr: Attribute; load?: Load; filter?: Refinement; onChange: (r: Refinement | null) => void;
}) {
  const [full, setFull] = useState<Attribute | null>(load ? null : attr);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!load) { setFull(attr); return; }
    let live = true;
    load(attr.name).then((a) => live && setFull(a)).catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attr.name]);
  if (error) return <p className="error small">{error}</p>;
  if (!full) return <p className="muted small">Loading…</p>;
  return <FilterForm attr={full} filter={filter} onChange={onChange} />;
}

function AddFilterPanel({ attrs, load, refinements, onChange }: {
  attrs: Attribute[]; load?: Load; refinements: Refinement[]; onChange: (r: Refinement[]) => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const close = usePopClose();
  const attr = attrs.find((a) => a.name === name);
  if (!attr) {
    return (
      <div className="filter-pop">
        <ColumnList columns={attrs.filter(canFilter)} onChoose={(a) => setName(a.name)} label="Columns to filter by"
          end={(a) => (refinements.some((r) => r.attribute === a.name) ? "In use" : undefined)} />
      </div>
    );
  }
  return (
    <div className="filter-pop">
      <div className="filter-pop-head">
        <button type="button" className="icon-btn" onClick={() => setName(null)} aria-label="Choose another column"><Icon name="chevron-left" size={16} /></button>
        <strong>{attr.name}</strong>
        <button type="button" className="btn small ghost" onClick={close}>Done</button>
      </div>
      <ColumnFilter attr={attr} load={load} filter={refinements.find((r) => r.attribute === attr.name)}
        onChange={(r) => onChange(replaceFilter(refinements, attr.name, r))} />
    </div>
  );
}

/** Opens the list of columns, then the values or range to keep. */
export function AddFilter({ label = "Add filter", className = "btn small soft", ...panel }: {
  label?: string; className?: string; attrs: Attribute[]; load?: Load; refinements: Refinement[]; onChange: (r: Refinement[]) => void;
}) {
  return (
    <Popover className={className} panelLabel="Add a filter" button={<><Icon name="plus" size={15} />{label}</>}>
      <AddFilterPanel {...panel} />
    </Popover>
  );
}

/** Filters as stops on a route, each with the rows left after it. */
export default function FilterTrail({ start, attrs, load, refinements, linked = [], trail, loading, onChange, children }: {
  /** Name of the first stop, such as "All rides". */
  start: string;
  attrs: Attribute[];
  /** Gets a column's values when the page does not hold them. */
  load?: Load;
  refinements: Refinement[];
  /** Filters that arrive through a link to another data set. Shown first, not editable here. */
  linked?: { refinement: Refinement; text: string }[];
  trail: Trail | null;
  loading?: boolean;
  onChange: (refinements: Refinement[]) => void;
  children?: ReactNode;
}) {
  const byName = new Map(attrs.map((a) => [a.name, a]));
  const counts = trail?.counts ?? [];
  const stops = linked.length + refinements.length;
  const count = (i: number) => (counts[i] === undefined ? "" : counts[i].toLocaleString());
  return (
    <div className="trail panel" role="group" aria-label={`Filters on ${start}`} aria-busy={loading}>
      <ol>
        <li className={`stop${stops ? "" : " last"}`}>
          <span className="stop-dot" />
          <span className="stop-name">{start}</span>
          <span className="stop-count">{trail ? trail.total.toLocaleString() : ""}</span>
        </li>
        {linked.map((l, i) => (
          <li key={`l${i}`} className={`stop linked${i === stops - 1 ? " last" : ""}`}>
            <span className="stop-dot" />
            <span className="stop-name"><Icon name="link" size={14} />{l.text}</span>
            <span className="stop-count">{count(i)}</span>
          </li>
        ))}
        {refinements.map((r, i) => {
          const n = linked.length + i;
          const attr = byName.get(r.attribute);
          const w = filterWords(r, attr);
          const words = <>{w.column} {w.verb} <strong>{w.value}</strong></>;
          return (
            <li key={r.attribute} className={`stop${n === stops - 1 ? " last" : ""}`}>
              <span className="stop-dot" />
              {attr && canFilter(attr) ? (
                <Popover className="stop-name" title="Change this filter" panelLabel={`Filter on ${r.attribute}`} button={<span>{words}</span>}>
                  <div className="filter-pop">
                    <div className="filter-pop-head"><strong>{r.attribute}</strong></div>
                    <ColumnFilter attr={attr} load={load} filter={r} onChange={(next) => onChange(replaceFilter(refinements, r.attribute, next))} />
                  </div>
                </Popover>
              ) : <span className="stop-name">{words}</span>}
              <span className="stop-count">{count(n)}</span>
              <button type="button" className="stop-remove" onClick={() => onChange(refinements.filter((x) => x !== r))}
                aria-label={`Remove filter: ${filterText(r, attr)}`}><Icon name="close" size={13} /></button>
            </li>
          );
        })}
        <li className="stop-add"><AddFilter attrs={attrs} load={load} refinements={refinements} onChange={onChange} /></li>
      </ol>
      {refinements.length > 1 && <button type="button" className="link small" onClick={() => onChange([])}>Clear filters</button>}
      {children}
    </div>
  );
}
