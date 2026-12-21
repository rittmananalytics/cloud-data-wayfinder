import { FormEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Attribute, Bucket, ProjectDataset, Refinement, TopValue } from "../api";
import Icon from "../components/Icon";
import { boundToDate, formatNumber, formatValue, KIND_LABELS, refinementLabel } from "../analyze/format";
import { Histogram } from "../analyze/MiniCharts";
import { setRefinement, toggleContains, toggleValue } from "./refine";

const OPEN_FIRST = 4;
const VALUE_LIMIT = 8;
/** Show the value filter once a list has more values than this. */
const FILTER_FROM = 3;

interface Props {
  datasets: ProjectDataset[];
  datasetId: string;
  onDataset: (id: string) => void;
  attrs: Attribute[];
  baseAttrs: Attribute[];
  hidden: Set<string>;
  refinements: Refinement[];
  onRefine: (refs: Refinement[]) => void;
  /** Records left after refinement, and in the whole data set. */
  count?: number;
  total?: number;
}

function ValueFacet({ attr, refinement, onPick, onPickAll }: {
  attr: Attribute;
  refinement?: Refinement;
  onPick: (v: TopValue) => void;
  onPickAll: (values: TopValue[]) => void;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const text = attr.kind === "text";
  const values = (text ? attr.terms : attr.values ?? attr.top_values) ?? [];
  const filtered = q ? values.filter((v) => String(v.value).toLowerCase().includes(q.toLowerCase())) : values;
  const shown = all ? filtered : filtered.slice(0, VALUE_LIMIT);
  const sel = new Set((refinement?.op === "in" || refinement?.op === "contains" ? refinement.values ?? [] : []).map(String));
  const unpicked = filtered.filter((v) => v.value !== null && v.value !== undefined && !sel.has(String(v.value)));
  return (
    <div className="facet-values">
      {values.length > FILTER_FROM && (
        <input className="facet-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${attr.name}`} aria-label={`Filter ${attr.name}`} />
      )}
      <ul>
        {shown.map((v) => (
          <li key={String(v.value)}>
            <button className={`facet-value${sel.has(String(v.value)) ? " active" : ""}`} onClick={() => onPick(v)}>
              <span className="check-box" aria-hidden>{sel.has(String(v.value)) ? "✓" : ""}</span>
              <span className="facet-label">{formatValue(v.value)}</span>
              <span className="count">{formatNumber(v.count)}</span>
            </button>
          </li>
        ))}
        {!shown.length && <li className="muted small">No values</li>}
      </ul>
      <div className="facet-actions">
        {filtered.length > VALUE_LIMIT && (
          <button className="link small" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${filtered.length}`}</button>
        )}
        {q && unpicked.length > 1 && (
          <button className="btn small" onClick={() => onPickAll(unpicked)}>Select all {unpicked.length}</button>
        )}
      </div>
      {text && <p className="muted small">Common words. Records that contain any ticked word are kept.</p>}
      {!text && (attr.distinct ?? 0) > values.length && <p className="muted small">Top {values.length} of {formatNumber(attr.distinct ?? 0)} values.</p>}
    </div>
  );
}

const DAY_MS = 86400_000;
type RangeOp = "between" | "atleast" | "atmost";

/** Typed range for a number or date attribute: Between, At least or At most, then Apply. */
function RangeForm({ attr, refinement, onApply }: { attr: Attribute; refinement?: Refinement; onApply: (r: Refinement) => void }) {
  const isDate = attr.kind === "date";
  // Date bounds are days since 1970 for DATE, seconds otherwise; the inputs hold YYYY-MM-DD.
  const toInput = (n: number | null | undefined) =>
    n === null || n === undefined ? "" : isDate ? boundToDate(attr, n).toISOString().slice(0, 10) : String(+n.toPrecision(12));
  const toBound = (v: string, nextDay = false) => {
    if (!isDate) return Number(v);
    const ms = Date.parse(`${v}T00:00:00Z`) + (nextDay ? DAY_MS : 0);
    return attr.bq_type === "DATE" ? ms / DAY_MS : ms / 1000;
  };
  const range = refinement?.op === "range" ? refinement : undefined;
  // A date range ends at the start of the next day; show the last day included.
  const hiShown = range?.hi === null || range?.hi === undefined ? null
    : isDate && !range.inclusive ? range.hi - (attr.bq_type === "DATE" ? 1 : 86400) : range.hi;
  const initialOp: RangeOp = range && range.lo != null && range.hi == null ? "atleast" : range && range.lo == null && range.hi != null ? "atmost" : "between";
  const [op, setOp] = useState<RangeOp>(initialOp);
  const [lo, setLo] = useState(toInput(range?.lo));
  const [hi, setHi] = useState(toInput(hiShown));
  const h = attr.histogram;
  const min = h.length ? toInput(h[0].from) : "";
  const max = h.length ? toInput(isDate ? h[h.length - 1].to - (attr.bq_type === "DATE" ? 1 : 86400) : h[h.length - 1].to) : "";
  const needLo = op !== "atmost";
  const needHi = op !== "atleast";
  const valid = (!needLo || (lo !== "" && isFinite(toBound(lo)))) && (!needHi || (hi !== "" && isFinite(toBound(hi)))) &&
    !(needLo && needHi && toBound(lo) > toBound(hi));
  function apply(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    onApply({
      attribute: attr.name,
      op: "range",
      lo: needLo ? toBound(lo) : null,
      hi: needHi ? toBound(hi, isDate) : null,
      inclusive: needHi && !isDate,
    });
  }
  const type = isDate ? "date" : "number";
  const labels = isDate ? { between: "Between", atleast: "On or after", atmost: "On or before" } : { between: "Between", atleast: "At least", atmost: "At most" };
  return (
    <form className="range-form" onSubmit={apply} aria-label={`Range for ${attr.name}`}>
      <select value={op} onChange={(e) => setOp(e.target.value as RangeOp)} aria-label={`${attr.name} range type`}>
        {(Object.keys(labels) as RangeOp[]).map((k) => <option key={k} value={k}>{labels[k]}</option>)}
      </select>
      <div className="range-inputs">
        {needLo && <input type={type} step="any" value={lo} placeholder={min} min={isDate ? min : undefined} max={isDate ? max : undefined}
          onChange={(e) => setLo(e.target.value)} aria-label={`${attr.name} from`} />}
        {needLo && needHi && <span>to</span>}
        {needHi && <input type={type} step="any" value={hi} placeholder={max} min={isDate ? min : undefined} max={isDate ? max : undefined}
          onChange={(e) => setHi(e.target.value)} aria-label={`${attr.name} to`} />}
      </div>
      <button type="submit" className="btn small primary" disabled={!valid}>Apply</button>
    </form>
  );
}

export default function RefineBy({ datasets, datasetId, onDataset, attrs, baseAttrs, hidden, refinements, onRefine, count, total }: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [asList, setAsList] = useState<Record<string, boolean>>({});
  const [width, setWidth] = useState(200);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, el.clientWidth - 32)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const baseByName = useMemo(() => new Map(baseAttrs.map((a) => [a.name, a])), [baseAttrs]);
  const list = useMemo(() => {
    const filtered = attrs.filter((a) => !hidden.has(a.name) && !["list", "record"].includes(a.kind) &&
      (!q || a.name.toLowerCase().includes(q.toLowerCase())));
    const refined = new Set(refinements.map((r) => r.attribute));
    // Refined attributes first, then by information potential of the full sample.
    return filtered.sort((a, b) =>
      Number(refined.has(b.name)) - Number(refined.has(a.name)) ||
      (baseByName.get(b.name)?.information_potential ?? 0) - (baseByName.get(a.name)?.information_potential ?? 0));
  }, [attrs, hidden, q, refinements, baseByName]);

  return (
    <aside className="refine-panel refine-by" ref={ref}>
      <h2>Refine by</h2>
      <div className="refine-by-ds">
        {datasets.length > 1 ? (
          <select value={datasetId} onChange={(e) => onDataset(e.target.value)} aria-label="Data set">
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        ) : <span className="refine-ds-name">{datasets.find((d) => d.id === datasetId)?.name}</span>}
        {total !== undefined && count !== undefined && (
          <div className="refine-ds-count" aria-label="Records left after refinement">
            <div className="meter"><div style={{ width: `${total ? Math.max(0.5, (100 * count) / total) : 0}%` }} /></div>
            <span className="muted small">{count.toLocaleString()} of {total.toLocaleString()} records</span>
            {refinements.length > 0 && <button className="link small" onClick={() => onRefine([])} aria-label="Clear refinements on this data set">Clear</button>}
          </div>
        )}
      </div>
      <div className="refine-by-search">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an attribute" aria-label="Find an attribute" />
      </div>
      {list.map((a, i) => {
        const r = refinements.find((x) => x.attribute === a.name);
        const isOpen = open[a.name] ?? (i < OPEN_FIRST || !!r);
        const ranged = (a.kind === "number" || a.kind === "date") && a.histogram.length > 0;
        return (
          <div className="facet" key={a.name}>
            <button className="facet-title" onClick={() => setOpen({ ...open, [a.name]: !isOpen })} aria-expanded={isOpen}>
              <span className={`caret${isOpen ? " open" : ""}`}>▸</span>
              <span className="facet-name">{a.name}</span>
              <span className="facet-kind">{KIND_LABELS[a.kind] ?? a.kind}</span>
            </button>
            {isOpen && r && (
              <div className="facet-current">
                <span>{refinementLabel(r, baseByName.get(a.name))}</span>
                <button className="link small" onClick={() => onRefine(refinements.filter((x) => x !== r))}>Clear</button>
              </div>
            )}
            {isOpen && ranged && (a.top_values?.length ?? 0) > 0 && (
              <div className="facet-view" role="group" aria-label={`${a.name} view`}>
                <button className={!asList[a.name] ? "active" : ""} aria-pressed={!asList[a.name]} onClick={() => setAsList({ ...asList, [a.name]: false })} title="Range">
                  <Icon name="chart" size={13} /> Range
                </button>
                <button className={asList[a.name] ? "active" : ""} aria-pressed={!!asList[a.name]} onClick={() => setAsList({ ...asList, [a.name]: true })} title="Values">
                  <Icon name="list" size={13} /> Values
                </button>
              </div>
            )}
            {isOpen && ranged && !asList[a.name] && (
              <div className="facet-range">
                <Histogram attr={a} base={refinements.length ? baseByName.get(a.name)?.histogram : undefined} width={width} height={56}
                  selected={r?.op === "range" ? r : null}
                  onPick={(b: Bucket, extend: boolean) => {
                    const last = a.histogram[a.histogram.length - 1];
                    let lo = b.from, hi = b.to;
                    if (extend && r?.op === "range") { lo = Math.min(lo, r.lo ?? lo); hi = Math.max(hi, r.hi ?? hi); }
                    onRefine(setRefinement(refinements, { attribute: a.name, op: "range", lo, hi, inclusive: Math.abs(hi - last.to) < 1e-9 }));
                  }} />
                <p className="muted small">Click a bar, or Shift-click to widen the range. Or type the range:</p>
                <RangeForm key={JSON.stringify(r ?? null)} attr={a} refinement={r} onApply={(next) => onRefine(setRefinement(refinements, next))} />
              </div>
            )}
            {isOpen && (!ranged || asList[a.name]) && (
              <ValueFacet attr={a} refinement={r}
                onPick={(v) => onRefine(a.kind === "text" ? toggleContains(refinements, a.name, String(v.value)) : toggleValue(refinements, a.name, v.value))}
                onPickAll={(vs) => {
                  const op = a.kind === "text" ? "contains" : "in";
                  const current = r && r.op === op ? r.values ?? [] : [];
                  const values = [...current, ...vs.map((v) => (a.kind === "text" ? String(v.value) : v.value as string | number | boolean))];
                  onRefine(setRefinement(refinements, { attribute: a.name, op, values }));
                }} />
            )}
          </div>
        );
      })}
      {!list.length && <p className="muted small refine-by-empty">No attributes match.</p>}
      <p className="muted small refine-by-empty"><Icon name="view" size={12} /> Hidden attributes in Explore are left out.</p>
    </aside>
  );
}
