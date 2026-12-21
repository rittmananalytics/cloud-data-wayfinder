import { FormEvent, useState } from "react";
import { Attribute, Refinement, TopValue } from "../api";
import { boundToDate, formatNumber, formatValue } from "../analyze/format";
import { Histogram } from "../analyze/MiniCharts";
import { Seg } from "../components/ui";
import { toggleContains, toggleValue } from "./filters";

const VALUE_LIMIT = 8;
/** Show the value search once a list has more values than this. */
const SEARCH_FROM = 6;
const CHART_WIDTH = 268;

type Change = (r: Refinement | null) => void;

function ValuePicker({ attr, filter, onChange }: { attr: Attribute; filter?: Refinement; onChange: Change }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const text = attr.kind === "text";
  const values = ((text ? attr.terms : attr.values ?? attr.top_values) ?? []).filter((v) => v.value !== null && v.value !== undefined);
  const found = q ? values.filter((v) => formatValue(v.value).toLowerCase().includes(q.toLowerCase())) : values;
  const shown = all ? found : found.slice(0, VALUE_LIMIT);
  const op = text ? "contains" : "in";
  const now = filter?.op === op ? filter.values ?? [] : [];
  const ticked = new Set(now.map(String));
  const rest = found.filter((v) => !ticked.has(String(v.value)));
  // A column with more values than are listed can still be filtered by typing part of one.
  const partial = (attr.kind === "string" || text) && q.trim().length > 1 && (text || (attr.distinct ?? 0) > values.length);

  function toggle(v: TopValue) {
    const before = filter ? [filter] : [];
    const after = text ? toggleContains(before, attr.name, String(v.value)) : toggleValue(before, attr.name, v.value);
    onChange(after[0] ?? null);
  }

  return (
    <div className="filter-values">
      {(values.length > SEARCH_FROM || (attr.distinct ?? 0) > values.length) && (
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={text ? "Find a word" : "Find a value"} aria-label={`Find a value of ${attr.name}`} />
      )}
      <ul aria-label={`Values of ${attr.name}`}>
        {shown.map((v) => (
          <li key={String(v.value)}>
            <label className="value-row">
              <input type="checkbox" checked={ticked.has(String(v.value))} onChange={() => toggle(v)} />
              <span className="value-text">{formatValue(v.value)}</span>
              <span className="muted small num">{formatNumber(v.count)}</span>
            </label>
          </li>
        ))}
      </ul>
      {!shown.length && !partial && <p className="muted small">No values match.</p>}
      <div className="row-actions">
        {found.length > VALUE_LIMIT && (
          <button type="button" className="link small" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${found.length}`}</button>
        )}
        {q && rest.length > 1 && (
          <button type="button" className="link small" onClick={() => onChange({
            attribute: attr.name, op, values: [...now, ...rest.map((v) => (text ? String(v.value) : v.value as string | number | boolean))],
          })}>Tick all {rest.length}</button>
        )}
        {partial && (
          <button type="button" className="link small" onClick={() => onChange({ attribute: attr.name, op: "contains", values: [q.trim()] })}>
            Contains “{q.trim()}”
          </button>
        )}
      </div>
      {text && <p className="muted small">The most common words. Rows with any ticked word are kept.</p>}
      {!text && (attr.distinct ?? 0) > values.length && <p className="muted small">The {values.length} most common of {formatNumber(attr.distinct ?? 0)} values.</p>}
    </div>
  );
}

const DAY_MS = 86400_000;
type RangeOp = "between" | "atleast" | "atmost";

/** Typed range for a number or date: between, at least or at most, then Apply. */
function RangeForm({ attr, filter, onChange }: { attr: Attribute; filter?: Refinement; onChange: Change }) {
  const isDate = attr.kind === "date";
  const plainDate = attr.bq_type === "DATE";
  // Date bounds are days since 1970 for DATE, seconds otherwise; the inputs hold YYYY-MM-DD.
  const toInput = (n: number | null | undefined) =>
    n === null || n === undefined ? "" : isDate ? boundToDate(attr, n).toISOString().slice(0, 10) : String(+n.toPrecision(12));
  const toBound = (v: string, nextDay = false) => {
    if (!isDate) return Number(v);
    const ms = Date.parse(`${v}T00:00:00Z`) + (nextDay ? DAY_MS : 0);
    return plainDate ? ms / DAY_MS : ms / 1000;
  };
  const oneDay = plainDate ? 1 : 86400;
  const range = filter?.op === "range" ? filter : undefined;
  // A date range ends at the start of the next day; show the last day included.
  const lastShown = range?.hi === null || range?.hi === undefined ? null : isDate && !range.inclusive ? range.hi - oneDay : range.hi;
  const [op, setOp] = useState<RangeOp>(
    range && range.lo != null && range.hi == null ? "atleast" : range && range.lo == null && range.hi != null ? "atmost" : "between");
  const [lo, setLo] = useState(toInput(range?.lo));
  const [hi, setHi] = useState(toInput(lastShown));
  const h = attr.histogram ?? [];
  const min = h.length ? toInput(h[0].from) : "";
  const max = h.length ? toInput(isDate ? h[h.length - 1].to - oneDay : h[h.length - 1].to) : "";
  const needLo = op !== "atmost";
  const needHi = op !== "atleast";
  const valid = (!needLo || (lo !== "" && isFinite(toBound(lo)))) && (!needHi || (hi !== "" && isFinite(toBound(hi)))) &&
    !(needLo && needHi && toBound(lo) > toBound(hi));

  function apply(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    onChange({
      attribute: attr.name, op: "range",
      lo: needLo ? toBound(lo) : null,
      hi: needHi ? toBound(hi, isDate) : null,
      inclusive: needHi && !isDate,
    });
  }

  const type = isDate ? "date" : "number";
  const names = isDate
    ? { between: "Between", atleast: "On or after", atmost: "On or before" }
    : { between: "Between", atleast: "At least", atmost: "At most" };
  return (
    <form className="range-form" onSubmit={apply} aria-label={`Range of ${attr.name}`}>
      <select value={op} onChange={(e) => setOp(e.target.value as RangeOp)} aria-label="Kind of range">
        {(Object.keys(names) as RangeOp[]).map((k) => <option key={k} value={k}>{names[k]}</option>)}
      </select>
      <div className="range-inputs">
        {needLo && <input type={type} step="any" value={lo} placeholder={min} min={isDate ? min : undefined} max={isDate ? max : undefined}
          onChange={(e) => setLo(e.target.value)} aria-label="From" />}
        {needLo && needHi && <span>and</span>}
        {needHi && <input type={type} step="any" value={hi} placeholder={max} min={isDate ? min : undefined} max={isDate ? max : undefined}
          onChange={(e) => setHi(e.target.value)} aria-label="To" />}
      </div>
      <button type="submit" className="btn small primary" disabled={!valid}>Apply</button>
    </form>
  );
}

/** Choose the rows to keep by one column: ticked values, a range, or whether it is filled in. */
export default function FilterForm({ attr, filter, onChange }: { attr: Attribute; filter?: Refinement; onChange: Change }) {
  const ranged = attr.kind === "number" || attr.kind === "date";
  const listed = (attr.top_values?.length ?? 0) > 0;
  const [asList, setAsList] = useState(ranged && filter?.op === "in");
  const h = attr.histogram ?? [];
  return (
    <div className="filter-form">
      {ranged && listed && (
        <Seg label="Filter by" value={asList ? "values" : "range"} onChange={(v) => setAsList(v === "values")}
          items={[{ id: "range", label: "Range" }, { id: "values", label: "Values" }]} />
      )}
      {ranged && !asList && (
        <>
          {h.length > 0 && (
            <Histogram attr={attr} width={CHART_WIDTH} height={72} selected={filter?.op === "range" ? filter : null}
              onPick={(lo, hi) => onChange({ attribute: attr.name, op: "range", lo, hi, inclusive: Math.abs(hi - h[h.length - 1].to) < 1e-9 })} />
          )}
          <RangeForm key={JSON.stringify(filter ?? null)} attr={attr} filter={filter} onChange={onChange} />
        </>
      )}
      {(!ranged || asList) && <ValuePicker attr={attr} filter={filter} onChange={onChange} />}
      {(attr.nulls > 0 || filter?.op === "null" || filter?.op === "not_null") && (
        <div className="filter-missing">
          {(["not_null", "null"] as const).map((op) => (
            <label key={op} className="check small">
              <input type="checkbox" checked={filter?.op === op}
                onChange={(e) => onChange(e.target.checked ? { attribute: attr.name, op } : null)} />
              {op === "null" ? `Only the ${formatNumber(attr.nulls)} rows with no value` : "Only rows with a value"}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
