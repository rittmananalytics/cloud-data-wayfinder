import { FormEvent, useMemo, useState } from "react";
import { Attribute, ComponentType, ContainerConfig, PageComponent, ProjectDataset } from "../api";
import Icon from "../components/Icon";
import { AGG_LABELS, AGGREGATES, ChartType, chartOptions, chartTitle } from "../explore/chartPick";
import { useMappableNames } from "../explore/maps";
import { COMPONENT_LABELS, Metric, metricLabel } from "./components";
import { containerConfig, newId } from "./refine";

const TYPES: ComponentType[] = ["chart", "summary", "table", "pivot", "tagcloud", "map", "container"];
const TYPE_HELP: Record<ComponentType, string> = {
  chart: "Column, bar, line, area, scatter or map chart from up to 4 attributes.",
  summary: "Headline numbers such as record count, totals and averages.",
  table: "The records themselves, with sorting and paging.",
  pivot: "Totals for one attribute down the side and another across the top.",
  tagcloud: "The most common values or words, sized by how often they occur.",
  map: "Values shaded by region, or locations as points.",
  container: "Holds other components in tabs, or stacked in one column.",
};
const GROUPABLE = ["string", "number", "date", "boolean"];
const MAX_METRICS = 6;

interface Props {
  initial?: PageComponent;
  datasets: ProjectDataset[];
  defaultDataset: string;
  columns: number;
  /** False when adding a component inside a container. */
  allowContainer?: boolean;
  attrsFor: (datasetId: string) => Attribute[] | null;
  onClose: () => void;
  onSave: (c: PageComponent) => void;
}

function MetricPicker({ value, attrs, onChange, allowRecords = true }: {
  value: Metric; attrs: Attribute[]; onChange: (m: Metric) => void; allowRecords?: boolean;
}) {
  const numeric = ["sum", "avg", "median"].includes(value.agg);
  const choices = attrs.filter((a) => (numeric ? a.kind === "number" : GROUPABLE.includes(a.kind) || a.kind === "text"));
  return (
    <span className="metric-picker">
      <select value={value.agg} aria-label="Aggregate"
        onChange={(e) => {
          const agg = e.target.value;
          const needsNumber = ["sum", "avg", "median"].includes(agg);
          const keep = value.attribute && (!needsNumber || attrs.find((a) => a.name === value.attribute)?.kind === "number");
          const first = attrs.find((a) => (needsNumber ? a.kind === "number" : GROUPABLE.includes(a.kind)));
          onChange({ agg, attribute: keep ? value.attribute : agg === "count" && allowRecords ? null : first?.name ?? null });
        }}>
        <option value="count">Count</option>
        {AGGREGATES.map((g) => <option key={g} value={g}>{AGG_LABELS[g]}</option>)}
      </select>
      <span className="muted small">of</span>
      <select value={value.attribute ?? ""} aria-label="Attribute" onChange={(e) => onChange({ ...value, attribute: e.target.value || null })}>
        {value.agg === "count" && allowRecords && <option value="">records</option>}
        {choices.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
      </select>
    </span>
  );
}

export default function ComponentEditor({ initial, datasets, defaultDataset, columns, allowContainer = true, attrsFor, onClose, onSave }: Props) {
  const [type, setType] = useState<ComponentType>(initial?.type ?? "chart");
  const types = allowContainer ? TYPES : TYPES.filter((t) => t !== "container");
  // Container
  const [box, setBox] = useState<ContainerConfig>(() =>
    initial?.type === "container" ? containerConfig(initial) : { style: "tabs", tabs: [{ title: "Tab 1", components: [] }, { title: "Tab 2", components: [] }] });
  const [title, setTitle] = useState(initial?.title ?? "");
  const [datasetId, setDatasetId] = useState(initial?.dataset_id ?? defaultDataset);
  const [span, setSpan] = useState(Math.min(initial?.span ?? 1, columns));
  const cfg = initial?.config ?? {};
  const attrs = attrsFor(datasetId) ?? [];
  const byName = useMemo(() => new Map(attrs.map((a) => [a.name, a])), [attrs]);
  const ranked = useMemo(() => [...attrs].sort((a, b) => b.information_potential - a.information_potential), [attrs]);

  // Chart
  const [chartAttrs, setChartAttrs] = useState<string[]>((cfg.attributes as string[]) ?? []);
  const [aggs, setAggs] = useState<Record<string, string>>((cfg.aggs as Record<string, string>) ?? {});
  const [chartType, setChartType] = useState<ChartType | undefined>(cfg.chart_type as ChartType | undefined);
  const selected = chartAttrs.map((n) => byName.get(n)).filter((a): a is Attribute => !!a);
  const mappable = useMappableNames(attrs);
  const options = useMemo(() => chartOptions(selected, aggs, mappable), [selected, aggs, mappable]);
  const option = options.find((o) => o.type === chartType) ?? options[0];

  // Summary
  const [metrics, setMetrics] = useState<Metric[]>((cfg.metrics as Metric[]) ?? [{ agg: "count", attribute: null }]);
  // Table
  const [tableCols, setTableCols] = useState<string[]>((cfg.columns as string[]) ?? []);
  const [pageSize, setPageSize] = useState(Number(cfg.page_size ?? 25));
  // Pivot
  const [rows, setRows] = useState((cfg.rows as string) ?? "");
  const [cols, setCols] = useState(initial?.type === "pivot" ? ((cfg.columns as string) ?? "") : "");
  const [measure, setMeasure] = useState<Metric>((cfg.measure as Metric) ?? { agg: "count", attribute: null });
  // Tag cloud and map
  const [attribute, setAttribute] = useState((cfg.attribute as string) ?? "");

  const groupable = ranked.filter((a) => GROUPABLE.includes(a.kind));
  const cloudable = ranked.filter((a) => a.kind === "text" || (a.kind === "string" && (a.distinct ?? 0) > 1));
  const mapAttrs = ranked.filter((a) => mappable.has(a.name) || a.paired_with || a.kind === "geo");

  function defaultTitle(): string {
    switch (type) {
      case "chart": return option ? chartTitle(option.spec) : "Chart";
      case "summary": return "Summary";
      case "table": return "Records";
      case "pivot": return rows ? `${metricLabel(measure)} by ${rows}${cols ? ` and ${cols}` : ""}` : "Pivot table";
      case "tagcloud": return attribute ? `Common ${byName.get(attribute)?.kind === "text" ? "words in" : "values of"} ${attribute}` : "Tag cloud";
      case "map": return attribute ? `${metricLabel(measure)} by ${attribute}` : "Map";
      case "container": return box.style === "tabs" ? "Tabs" : "Group";
    }
  }

  function config(): Record<string, unknown> {
    switch (type) {
      case "chart": return { chart_type: option?.type, spec: option?.spec, attributes: chartAttrs, aggs };
      case "summary": return { metrics };
      case "table": return { columns: tableCols, page_size: pageSize };
      case "pivot": return { rows, columns: cols || null, measure };
      case "tagcloud": return { attribute, limit: 40 };
      case "map": return { attribute, measure };
      case "container": return box.style === "stack"
        ? { style: "stack", tabs: [{ title: "", components: box.tabs.flatMap((t) => t.components) }] }
        : { style: "tabs", tabs: box.tabs.map((t, i) => ({ ...t, title: t.title.trim() || `Tab ${i + 1}` })) };
    }
  }

  const ready =
    type === "container" ||
    (type === "chart" && !!option) || type === "summary" || type === "table" ||
    (type === "pivot" && !!rows) || ((type === "tagcloud" || type === "map") && !!attribute);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    onSave({ id: initial?.id ?? newId(), type, title: title.trim() || defaultTitle(), dataset_id: type === "container" ? "" : datasetId, span, config: config() });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal component-editor" role="dialog" aria-label={initial ? "Edit component" : "Add component"}
        onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <h3>{initial ? "Edit component" : "Add component"}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {!initial && (
          <div className="type-picker" role="radiogroup" aria-label="Component type">
            {types.map((t) => (
              <button type="button" key={t} role="radio" aria-checked={type === t} className={type === t ? "active" : ""} onClick={() => setType(t)}>
                <strong>{COMPONENT_LABELS[t]}</strong>
                <span>{TYPE_HELP[t]}</span>
              </button>
            ))}
          </div>
        )}
        <div className="row">
          <label>
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle()} />
          </label>
          <label className="narrow">
            Width
            <select value={span} onChange={(e) => setSpan(Number(e.target.value))}>
              {Array.from({ length: columns }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n === columns ? "Full width" : `${n} of ${columns} columns`}</option>
              ))}
            </select>
          </label>
        </div>
        {type === "container" && (
          <div className="container-editor">
            <div className="chart-types" role="radiogroup" aria-label="Container style">
              <button type="button" role="radio" aria-checked={box.style === "tabs"} className={box.style === "tabs" ? "active" : ""}
                onClick={() => setBox({ style: "tabs", tabs: box.tabs.length > 1 ? box.tabs : [{ ...box.tabs[0], title: box.tabs[0].title || "Tab 1" }, { title: "Tab 2", components: [] }] })}>Tabs</button>
              <button type="button" role="radio" aria-checked={box.style === "stack"} className={box.style === "stack" ? "active" : ""}
                onClick={() => setBox({ ...box, style: "stack" })}>Stacked</button>
            </div>
            {box.style === "tabs" && (
              <div className="tab-titles">
                {box.tabs.map((t, i) => (
                  <div key={i} className="tab-title-row">
                    <input value={t.title} aria-label={`Tab ${i + 1} title`} placeholder={`Tab ${i + 1}`}
                      onChange={(e) => setBox({ ...box, tabs: box.tabs.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                    <span className="muted small">{t.components.length === 1 ? "1 component" : `${t.components.length} components`}</span>
                    <button type="button" className="icon-btn" aria-label={`Remove tab ${i + 1}`} disabled={box.tabs.length < 2 || t.components.length > 0}
                      title={t.components.length ? "Move or remove its components first" : "Remove tab"}
                      onClick={() => setBox({ ...box, tabs: box.tabs.filter((_, j) => j !== i) })}><Icon name="trash" size={14} /></button>
                  </div>
                ))}
                <button type="button" className="link small" disabled={box.tabs.length >= 12}
                  onClick={() => setBox({ ...box, tabs: [...box.tabs, { title: `Tab ${box.tabs.length + 1}`, components: [] }] })}>Add tab</button>
              </div>
            )}
            <p className="muted small">Add components with the plus button in the container, or drag components into it.</p>
          </div>
        )}
        {type !== "container" && datasets.length > 1 && (
          <label>
            Data set
            <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        )}
        {type !== "container" && !attrs.length && <p className="muted small">Loading attributes…</p>}

        {attrs.length > 0 && type === "chart" && (
          <>
            <div className="chart-attr-picks">
              {[0, 1, 2, 3].map((i) => (
                <label key={i}>
                  {i === 0 ? "Attributes" : <span>&nbsp;</span>}
                  <select value={chartAttrs[i] ?? ""} disabled={i > chartAttrs.length} aria-label={`Attribute ${i + 1}`}
                    onChange={(e) => {
                      const next = [...chartAttrs];
                      if (e.target.value) next[i] = e.target.value; else next.splice(i, 1);
                      setChartAttrs(next.filter(Boolean));
                      setChartType(undefined);
                    }}>
                    <option value="">{i === 0 ? "Choose…" : "(none)"}</option>
                    {groupable.filter((a) => a.name === chartAttrs[i] || !chartAttrs.includes(a.name)).map((a) => (
                      <option key={a.name} value={a.name}>{a.name}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {option?.type !== "box" && selected.filter((a) => a.kind === "number" && option?.spec.measures.some((m) => m.attribute === a.name)).map((a) => (
              <label key={a.name} className="inline">
                {a.name}
                <select value={aggs[a.name] ?? "sum"} onChange={(e) => setAggs({ ...aggs, [a.name]: e.target.value })}>
                  {AGGREGATES.map((g) => <option key={g} value={g}>{AGG_LABELS[g]}</option>)}
                </select>
              </label>
            ))}
            {options.length > 0 && (
              <div className="chart-types">
                {options.map((o, i) => (
                  <button type="button" key={o.type} className={o.type === option?.type ? "active" : ""} onClick={() => setChartType(o.type)}>
                    {o.label}{i === 0 ? " (suggested)" : ""}
                  </button>
                ))}
              </div>
            )}
            <p className="muted small">Numbers are totalled; dates and other attributes group the records. The suggested chart is first.</p>
          </>
        )}

        {attrs.length > 0 && type === "summary" && (
          <div className="metric-list">
            {metrics.map((m, i) => (
              <div key={i} className="metric-row">
                <MetricPicker value={m} attrs={attrs} onChange={(v) => setMetrics(metrics.map((x, j) => (j === i ? v : x)))} />
                <button type="button" className="icon-btn" disabled={metrics.length === 1} onClick={() => setMetrics(metrics.filter((_, j) => j !== i))} aria-label="Remove metric">
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
            <button type="button" className="link small" disabled={metrics.length >= MAX_METRICS}
              onClick={() => setMetrics([...metrics, { agg: "sum", attribute: attrs.find((a) => a.kind === "number")?.name ?? null }])}>
              + Add metric
            </button>
          </div>
        )}

        {attrs.length > 0 && type === "table" && (
          <>
            <div className="column-picks">
              {ranked.map((a) => (
                <label key={a.name} className="check">
                  <input type="checkbox" checked={tableCols.includes(a.name)}
                    onChange={(e) => setTableCols(e.target.checked ? attrs.map((x) => x.name).filter((n) => n === a.name || tableCols.includes(n)) : tableCols.filter((n) => n !== a.name))} />
                  {a.name}
                </label>
              ))}
            </div>
            <div className="row">
              <span className="muted small">{tableCols.length ? `${tableCols.length} attributes, in data set order` : "No attributes ticked: the table shows all of them."}</span>
              <label className="narrow">
                Records per page
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                  {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
          </>
        )}

        {attrs.length > 0 && type === "pivot" && (
          <>
            <div className="row">
              <label>
                Rows
                <select value={rows} onChange={(e) => setRows(e.target.value)} required>
                  <option value="">Choose…</option>
                  {groupable.filter((a) => a.name !== cols).map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
                </select>
              </label>
              <label>
                Columns
                <select value={cols} onChange={(e) => setCols(e.target.value)}>
                  <option value="">(none)</option>
                  {groupable.filter((a) => a.name !== rows).map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
                </select>
              </label>
            </div>
            <label>Values<MetricPicker value={measure} attrs={attrs} onChange={setMeasure} /></label>
          </>
        )}

        {attrs.length > 0 && type === "tagcloud" && (
          <label>
            Attribute
            <select value={attribute} onChange={(e) => setAttribute(e.target.value)} required>
              <option value="">Choose…</option>
              {cloudable.map((a) => <option key={a.name} value={a.name}>{a.name}{a.kind === "text" ? " (words)" : ""}</option>)}
            </select>
          </label>
        )}

        {attrs.length > 0 && type === "map" && (
          <>
            <label>
              Place or location
              <select value={attribute} onChange={(e) => setAttribute(e.target.value)} required>
                <option value="">Choose…</option>
                {mapAttrs.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.paired_with ? `${a.name} and ${a.paired_with} (points)` : a.kind === "geo" ? `${a.name} (points)` : `${a.name} (regions)`}
                  </option>
                ))}
              </select>
            </label>
            {attribute && !byName.get(attribute)?.paired_with && byName.get(attribute)?.kind !== "geo" && (
              <label>Shade by<MetricPicker value={measure} attrs={attrs} onChange={setMeasure} /></label>
            )}
            {!mapAttrs.length && <p className="muted small">No attribute in this data set matches countries, US states or UK nations, or holds latitude and longitude.</p>}
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!ready}>{initial ? "Save" : "Add to page"}</button>
        </div>
      </form>
    </div>
  );
}
