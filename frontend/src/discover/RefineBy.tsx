import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Attribute, Bucket, ProjectDataset, Refinement, TopValue } from "../api";
import Icon from "../components/Icon";
import { formatNumber, formatValue, KIND_LABELS, refinementLabel } from "../explore/format";
import { Histogram } from "../explore/MiniCharts";
import { setRefinement, toggleContains, toggleValue } from "./refine";

const OPEN_FIRST = 4;
const VALUE_LIMIT = 8;

interface Props {
  datasets: ProjectDataset[];
  datasetId: string;
  onDataset: (id: string) => void;
  attrs: Attribute[];
  baseAttrs: Attribute[];
  hidden: Set<string>;
  refinements: Refinement[];
  onRefine: (refs: Refinement[]) => void;
}

function ValueFacet({ attr, refinement, onPick }: { attr: Attribute; refinement?: Refinement; onPick: (v: TopValue) => void }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const text = attr.kind === "text";
  const values = (text ? attr.terms : attr.values ?? attr.top_values) ?? [];
  const filtered = q ? values.filter((v) => String(v.value).toLowerCase().includes(q.toLowerCase())) : values;
  const shown = all ? filtered : filtered.slice(0, VALUE_LIMIT);
  const sel = new Set((refinement?.op === "in" || refinement?.op === "contains" ? refinement.values ?? [] : []).map(String));
  return (
    <div className="facet-values">
      {values.length > VALUE_LIMIT && (
        <input className="facet-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${attr.name}`} aria-label={`Search ${attr.name}`} />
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
      {filtered.length > VALUE_LIMIT && (
        <button className="link small" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${filtered.length}`}</button>
      )}
      {text && <p className="muted small">Common words. Records that contain any ticked word are kept.</p>}
      {!text && (attr.distinct ?? 0) > values.length && <p className="muted small">Top {values.length} of {formatNumber(attr.distinct ?? 0)} values.</p>}
    </div>
  );
}

export default function RefineBy({ datasets, datasetId, onDataset, attrs, baseAttrs, hidden, refinements, onRefine }: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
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
      {datasets.length > 1 && (
        <div className="refine-by-ds">
          <select value={datasetId} onChange={(e) => onDataset(e.target.value)} aria-label="Data set">
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
      )}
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
            {isOpen && ranged && (
              <div className="facet-range">
                <Histogram attr={a} base={refinements.length ? baseByName.get(a.name)?.histogram : undefined} width={width} height={56}
                  selected={r?.op === "range" ? r : null}
                  onPick={(b: Bucket, extend: boolean) => {
                    const last = a.histogram[a.histogram.length - 1];
                    let lo = b.from, hi = b.to;
                    if (extend && r?.op === "range") { lo = Math.min(lo, r.lo ?? lo); hi = Math.max(hi, r.hi ?? hi); }
                    onRefine(setRefinement(refinements, { attribute: a.name, op: "range", lo, hi, inclusive: Math.abs(hi - last.to) < 1e-9 }));
                  }} />
                <p className="muted small">Click a bar to refine. Shift-click to widen the range.</p>
              </div>
            )}
            {isOpen && !ranged && (
              <ValueFacet attr={a} refinement={r}
                onPick={(v) => onRefine(a.kind === "text" ? toggleContains(refinements, a.name, String(v.value)) : toggleValue(refinements, a.name, v.value))} />
            )}
          </div>
        );
      })}
      {!list.length && <p className="muted small refine-by-empty">No attributes match.</p>}
      <p className="muted small refine-by-empty"><Icon name="view" size={12} /> Hidden attributes in Explore are left out.</p>
    </aside>
  );
}
