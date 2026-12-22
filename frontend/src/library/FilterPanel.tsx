import { useEffect, useState } from "react";

export type Filters = Record<string, string>;

const LABELS: Record<string, string> = {
  table: "BigQuery table",
  view: "BigQuery view",
  external: "External table",
  gcs: "Cloud Storage files",
  upload: "Uploaded files",
  dates: "Dates",
  locations: "Locations",
};

export function FacetGroup({
  title,
  values,
  labels = LABELS,
  active,
  onPick,
}: {
  title: string;
  values: Record<string, number>;
  labels?: Record<string, string>;
  active?: string;
  onPick: (value: string | undefined) => void;
}) {
  const [open, setOpen] = useState(true);
  const entries = Object.entries(values).sort((a, b) => b[1] - a[1]);
  return (
    <section className="facet">
      <button className="facet-title" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`caret ${open ? "open" : ""}`}>▸</span> {title}
      </button>
      {open && (
        <ul>
          {entries.length === 0 && <li className="muted small">None</li>}
          {entries.map(([value, count]) => (
            <li key={value}>
              <button
                className={`facet-value ${active === value ? "active" : ""}`}
                onClick={() => onPick(active === value ? undefined : value)}
              >
                <span>{labels[value] ?? value}</span>
                <span className="count">{count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RangeGroup({
  title,
  minKey,
  maxKey,
  filters,
  onChange,
}: {
  title: string;
  minKey: string;
  maxKey: string;
  filters: Filters;
  onChange: (patch: Filters) => void;
}) {
  const [lo, setLo] = useState(filters[minKey] ?? "");
  const [hi, setHi] = useState(filters[maxKey] ?? "");
  useEffect(() => {
    setLo(filters[minKey] ?? "");
    setHi(filters[maxKey] ?? "");
  }, [filters[minKey], filters[maxKey]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="facet">
      <div className="facet-title static">{title}</div>
      <div className="range">
        <input inputMode="numeric" placeholder="Min" value={lo} onChange={(e) => setLo(e.target.value)} aria-label={`${title} minimum`} />
        <span>to</span>
        <input inputMode="numeric" placeholder="Max" value={hi} onChange={(e) => setHi(e.target.value)} aria-label={`${title} maximum`} />
        <button className="btn small" onClick={() => onChange({ [minKey]: lo, [maxKey]: hi })}>
          Apply
        </button>
      </div>
    </section>
  );
}

export default function FilterPanel({
  facets,
  filters,
  onChange,
}: {
  facets: Record<string, Record<string, number>>;
  filters: Filters;
  onChange: (patch: Filters) => void;
}) {
  const contains = filters.has_dates === "true" ? "dates" : filters.has_geo === "true" ? "locations" : undefined;
  return (
    <aside className="refine-panel">
      <h2>Filter by</h2>
      <FacetGroup
        title="Source"
        values={facets.source_type ?? {}}
        active={filters.source_type}
        onPick={(v) => onChange({ source_type: v ?? "" })}
      />
      <FacetGroup
        title="Contains"
        values={facets.contains ?? {}}
        active={contains}
        onPick={(v) =>
          onChange({ has_dates: v === "dates" ? "true" : "", has_geo: v === "locations" ? "true" : "" })
        }
      />
      <FacetGroup title="Tags" values={facets.tag ?? {}} active={filters.tag} onPick={(v) => onChange({ tag: v ?? "" })} />
      <RangeGroup title="Number of rows" minKey="min_rows" maxKey="max_rows" filters={filters} onChange={onChange} />
      <RangeGroup title="Number of columns" minKey="min_attributes" maxKey="max_attributes" filters={filters} onChange={onChange} />
    </aside>
  );
}
