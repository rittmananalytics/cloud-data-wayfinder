import { FormEvent, ReactNode, useState } from "react";
import { SearchResult } from "../api";
import Icon from "../components/Icon";
import { Popover, usePopClose } from "../components/ui";
import { SOURCE_TYPES } from "./source";

export type Filters = Record<string, string>;
export const FILTER_KEYS = ["q", "source_type", "origin", "tag", "has_dates", "has_geo", "min_rows", "max_rows", "min_attributes", "max_attributes", "sort"];

type Update = (patch: Filters) => void;

function Choice({ on, count, onClick, children }: { on: boolean; count?: number; onClick: () => void; children: ReactNode }) {
  const close = usePopClose();
  return (
    <button type="button" role="menuitemradio" aria-checked={on} className={`menu-item${on ? " chosen" : ""}`} onClick={() => { close(); onClick(); }}>
      {on ? <Icon name="check" size={15} /> : <span className="tick-space" />}
      <span>{children}</span>
      {count !== undefined && <span className="end">{count}</span>}
    </button>
  );
}

function Drop({ name, value, children, role = "menu", ...rest }: { name: string; value?: string; children: ReactNode; role?: "menu" | "dialog"; pad?: boolean; width?: number }) {
  return (
    <Popover role={role} panelLabel={name} className={`btn drop${value ? " on" : ""}`} {...rest}
      button={<><span className="drop-text">{value ? `${name}: ${value}` : name}</span><Icon name="chevron" size={14} /></>}>
      {children}
    </Popover>
  );
}

function Sizes({ filters, onChange }: { filters: Filters; onChange: Update }) {
  const close = usePopClose();
  const [v, setV] = useState(filters);
  const pair = (label: string, lo: string, hi: string) => (
    <fieldset className="range-field">
      <legend>{label}</legend>
      <input type="number" min={0} placeholder="From" aria-label={`${label} from`} value={v[lo] ?? ""} onChange={(e) => setV({ ...v, [lo]: e.target.value })} />
      <span>to</span>
      <input type="number" min={0} placeholder="Any" aria-label={`${label} to`} value={v[hi] ?? ""} onChange={(e) => setV({ ...v, [hi]: e.target.value })} />
    </fieldset>
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const at = (k: string) => v[k] ?? "";
    onChange({ min_rows: at("min_rows"), max_rows: at("max_rows"), min_attributes: at("min_attributes"), max_attributes: at("max_attributes") });
    close();
  }
  return (
    <form className="stack" onSubmit={submit}>
      {pair("Rows", "min_rows", "max_rows")}
      {pair("Columns", "min_attributes", "max_attributes")}
      <button className="btn primary">Apply</button>
    </form>
  );
}

const span = (lo: string | undefined, hi: string | undefined, noun: string) => {
  if (!lo && !hi) return "";
  if (lo && hi) return `${lo} to ${hi} ${noun}`;
  return lo ? `${lo} or more ${noun}` : `up to ${hi} ${noun}`;
};

const SORTS: Record<string, string> = { name: "Name", updated: "Last updated", rows: "Most rows", views: "Most viewed" };

export function SortMenu({ value, onChange }: { value: string; onChange: (sort: string) => void }) {
  return (
    <Popover role="menu" panelLabel="Sort by" className="btn drop" align="right"
      button={<><span className="drop-text">Sort: {SORTS[value] ?? SORTS.name}</span><Icon name="chevron" size={14} /></>}>
      {Object.entries(SORTS).map(([k, text]) => <Choice key={k} on={k === value} onClick={() => onChange(k)}>{text}</Choice>)}
    </Popover>
  );
}

/** The Library's filter buttons. Each one shows the choice made in it. */
export default function LibraryFilters({ facets, filters, onChange }: { facets: SearchResult["facets"]; filters: Filters; onChange: Update }) {
  const sorted = (f: Record<string, number> | undefined) => Object.entries(f ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const contains = [filters.has_dates && "dates", filters.has_geo && "places"].filter(Boolean).join(" and ");
  const sizes = [span(filters.min_rows, filters.max_rows, "rows"), span(filters.min_attributes, filters.max_attributes, "columns")].filter(Boolean).join(", ");
  const source = [filters.source_type && (SOURCE_TYPES[filters.source_type] ?? filters.source_type), filters.origin].filter(Boolean).join(", ");
  const tags = sorted(facets.tag);
  const used = Object.keys(filters).some((k) => k !== "sort");
  return (
    <>
      <Drop name="Source" value={source}>
        <div className="menu-title">Type</div>
        {sorted(facets.source_type).map(([v, n]) => (
          <Choice key={v} on={filters.source_type === v} count={n} onClick={() => onChange({ source_type: filters.source_type === v ? "" : v })}>{SOURCE_TYPES[v] ?? v}</Choice>
        ))}
        <div className="menu-title">Stored in</div>
        {sorted(facets.origin).map(([v, n]) => (
          <Choice key={v} on={filters.origin === v} count={n} onClick={() => onChange({ origin: filters.origin === v ? "" : v })}>{v}</Choice>
        ))}
      </Drop>
      <Drop name="Contains" value={contains}>
        <Choice on={!!filters.has_dates} count={facets.contains?.dates ?? 0} onClick={() => onChange({ has_dates: filters.has_dates ? "" : "true" })}>Dates</Choice>
        <Choice on={!!filters.has_geo} count={facets.contains?.locations ?? 0} onClick={() => onChange({ has_geo: filters.has_geo ? "" : "true" })}>Places</Choice>
      </Drop>
      <Drop name="Tags" value={filters.tag}>
        {tags.length === 0 && <p className="menu-title">No tags yet. Add one from a data set's details.</p>}
        {tags.map(([v, n]) => (
          <Choice key={v} on={filters.tag === v} count={n} onClick={() => onChange({ tag: filters.tag === v ? "" : v })}>{v}</Choice>
        ))}
      </Drop>
      <Drop name="Rows and columns" value={sizes} role="dialog" pad width={280}><Sizes filters={filters} onChange={onChange} /></Drop>
      {used && <button type="button" className="btn ghost" onClick={() => onChange(Object.fromEntries(FILTER_KEYS.filter((k) => k !== "sort").map((k) => [k, ""])))}>Clear filters</button>}
    </>
  );
}
