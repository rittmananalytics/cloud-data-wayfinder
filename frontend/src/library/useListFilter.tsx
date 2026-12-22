import { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { FacetGroup, RangeGroup } from "./FilterPanel";

/** One value a thing can be filtered by. ``label`` is what people read, when it differs from the value. */
export type FacetValue = string | { value: string; label: string };
export interface Facet<T> { key: string; title: string; values: (item: T) => FacetValue[] }
export interface NumberRange<T> { key: string; title: string; value: (item: T) => number }
export interface ListFilterSpec<T> {
  /** The text that the Name box looks in. */
  text: (item: T) => string;
  facets: Facet<T>[];
  ranges: NumberRange<T>[];
}

const valueOf = (v: FacetValue) => (typeof v === "string" ? v : v.value);
const labelOf = (v: FacetValue) => (typeof v === "string" ? v : v.label);

/** Filters a list that is already on the page. The choices are kept in the address, as in the Library. */
export function useListFilter<T>(items: T[] | null, spec: ListFilterSpec<T>): { shown: T[] | null; panel: ReactNode; chips: ReactNode } {
  const [params, setParams] = useSearchParams();
  const all = items ?? [];
  const name = params.get("name") ?? "";

  function change(patch: Record<string, string>, replace = false) {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace });
  }

  function matches(item: T, except = "") {
    if (!spec.text(item).toLowerCase().includes(name.trim().toLowerCase())) return false;
    for (const f of spec.facets) {
      const want = params.get(f.key);
      if (want && f.key !== except && !f.values(item).some((v) => valueOf(v) === want)) return false;
    }
    return spec.ranges.every((r) => {
      const [lo, hi] = [params.get(`min_${r.key}`), params.get(`max_${r.key}`)];
      const n = r.value(item);
      return !(lo && n < Number(lo)) && !(hi && n > Number(hi));
    });
  }

  const labels: Record<string, Record<string, string>> = {};
  const counts: Record<string, Record<string, number>> = {};
  for (const f of spec.facets) {
    labels[f.key] = {};
    counts[f.key] = {};
    for (const item of all) {
      // Counts follow the other filters, so each one says what choosing it would show.
      const counted = matches(item, f.key);
      for (const v of f.values(item)) {
        labels[f.key][valueOf(v)] = labelOf(v);
        if (counted) counts[f.key][valueOf(v)] = (counts[f.key][valueOf(v)] ?? 0) + 1;
      }
    }
    const chosen = params.get(f.key);
    if (chosen) counts[f.key][chosen] ??= 0; // stays in the list, so it can be turned off
  }

  const panel = (
    <aside className="refine-panel" aria-label="Filter by">
      <h2>Filter by</h2>
      <section className="facet">
        <label className="facet-title static" htmlFor="filter-name">Name</label>
        <input id="filter-name" className="facet-name" value={name} onChange={(e) => change({ name: e.target.value }, true)} />
      </section>
      {spec.facets.map((f) => (
        <FacetGroup key={f.key} title={f.title} values={counts[f.key]} labels={labels[f.key]}
          active={params.get(f.key) ?? undefined} onPick={(v) => change({ [f.key]: v ?? "" })} />
      ))}
      {spec.ranges.map((r) => (
        <RangeGroup key={r.key} title={r.title} minKey={`min_${r.key}`} maxKey={`max_${r.key}`}
          filters={Object.fromEntries(params)} onChange={change} />
      ))}
    </aside>
  );

  const on: [string, string, string][] = [];
  if (name) on.push(["name", "Name", name]);
  for (const f of spec.facets) {
    const v = params.get(f.key);
    if (v) on.push([f.key, f.title, labels[f.key][v] ?? v]);
  }
  for (const r of spec.ranges) {
    for (const [end, sign] of [["min", "≥"], ["max", "≤"]]) {
      const v = params.get(`${end}_${r.key}`);
      if (v) on.push([`${end}_${r.key}`, `${r.title} ${sign}`, v]);
    }
  }
  const chips = on.length > 0 && (
    <div className="chip-bar">
      {on.map(([key, title, value]) => (
        <span key={key} className="chip">
          {title}: {value}
          <button onClick={() => change({ [key]: "" })} aria-label={`Remove ${title.toLowerCase()} filter`}>×</button>
        </span>
      ))}
      <button className="link" onClick={() => change(Object.fromEntries(on.map(([key]) => [key, ""])))}>Clear all</button>
    </div>
  );

  return { shown: items && all.filter((i) => matches(i)), panel, chips };
}
