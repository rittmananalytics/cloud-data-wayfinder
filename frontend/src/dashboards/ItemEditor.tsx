import { ReactNode, useMemo } from "react";
import { Attribute, ContainerConfig, PageComponent, ProjectDataset } from "../api";
import ChartSentence, { MeasurePanel, Pill } from "../analyze/ChartSentence";
import ChartTypes from "../analyze/ChartTypes";
import { chartChoices, ChartState, Measure, measureText, pickChoice, ROWS, toChartState, toConfig } from "../analyze/charts";
import { useMappableNames } from "../analyze/maps";
import Icon from "../components/Icon";
import { Popover, Seg } from "../components/ui";
import { containerConfig } from "./containers";
import { autoTitle, isPoints, itemLabel, mapColumns, pivotColumns, startConfig, wordColumns } from "./items";

const MAX_NUMBERS = 6;
const MAX_TABS = 12;
const PAGE_SIZES = [10, 25, 50, 100];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <label className="edit-row"><span>{label}</span>{children}</label>;
}

function Choose({ label, value, none, columns, text = (a) => a.name, onChange }: {
  label: string; value: string; columns: Attribute[];
  /** Offered as the empty choice. Without it a column must be chosen. */
  none?: string; text?: (a: Attribute) => string; onChange: (name: string) => void;
}) {
  return (
    <Row label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {none ? <option value="">{none}</option> : !value && <option value="">Choose a column</option>}
        {columns.map((a) => <option key={a.name} value={a.name}>{text(a)}</option>)}
      </select>
    </Row>
  );
}

function MeasureRow({ label, value, attrs, onChange }: { label: string; value: Measure; attrs: Attribute[]; onChange: (m: Measure) => void }) {
  return (
    <div className="edit-row"><span>{label}</span>
      <Pill label={label} panel={<MeasurePanel value={value} attrs={attrs} onChange={onChange} />}>{measureText(value)}</Pill>
    </div>
  );
}

function ChartFields({ config, attrs, onConfig }: { config: Record<string, unknown>; attrs: Attribute[]; onConfig: (c: Record<string, unknown>) => void }) {
  const columns = useMemo(() => new Map(attrs.map((a) => [a.name, a])), [attrs]);
  const mappable = useMappableNames(attrs);
  const state = toChartState(config, columns);
  const choices = chartChoices(state, columns, mappable);
  const choice = pickChoice(state, choices, columns);
  const set = (next: ChartState) => onConfig(toConfig(next, pickChoice(next, chartChoices(next, columns, mappable), columns)));
  return (
    <>
      <ChartSentence compact attrs={attrs} state={state} type={choice.type} onChange={set} />
      <ChartTypes choices={choices} value={choice.type} onChange={(type) => set({ ...state, type })} />
    </>
  );
}

function NumberFields({ metrics, attrs, onChange }: { metrics: Measure[]; attrs: Attribute[]; onChange: (m: Measure[]) => void }) {
  const number = attrs.find((a) => a.kind === "number");
  return (
    <div className="stack tight">
      {metrics.map((m, i) => (
        <div key={i} className="edit-line">
          <Pill label={`Number ${i + 1}`} panel={<MeasurePanel value={m} attrs={attrs} onChange={(v) => onChange(metrics.map((x, j) => (j === i ? v : x)))} />}>{measureText(m)}</Pill>
          <button type="button" className="icon-btn" disabled={metrics.length === 1} aria-label={`Remove ${measureText(m)}`}
            onClick={() => onChange(metrics.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
        </div>
      ))}
      <button type="button" className="btn small ghost start" disabled={metrics.length >= MAX_NUMBERS}
        onClick={() => onChange([...metrics, number ? { agg: "avg", attribute: number.name } : ROWS])}><Icon name="plus" size={14} />Add a number</button>
    </div>
  );
}

function TableFields({ columns, pageSize, attrs, onChange }: {
  columns: string[]; pageSize: number; attrs: Attribute[]; onChange: (c: { columns: string[]; page_size: number }) => void;
}) {
  const toggle = (name: string, on: boolean) => {
    const now = new Set(columns.length ? columns : attrs.map((a) => a.name));
    if (on) now.add(name); else now.delete(name);
    const next = attrs.map((a) => a.name).filter((n) => now.has(n));
    // All columns, or none left, both mean the whole row.
    onChange({ columns: next.length === attrs.length ? [] : next, page_size: pageSize });
  };
  return (
    <>
      <div className="edit-row"><span>Columns</span>
        <Popover className="btn drop" panelLabel="Columns to show" button={<><span className="drop-text">{columns.length ? `${columns.length} of ${attrs.length}` : "All"}</span><Icon name="chevron" size={14} /></>}>
          <fieldset className="tick-list">
            {attrs.map((a) => (
              <label key={a.name} className="value-row">
                <input type="checkbox" checked={!columns.length || columns.includes(a.name)} onChange={(e) => toggle(a.name, e.target.checked)} />
                <span className="value-text">{a.name}</span>
              </label>
            ))}
          </fieldset>
        </Popover>
      </div>
      <Row label="Rows per page">
        <select value={pageSize} onChange={(e) => onChange({ columns, page_size: Number(e.target.value) })}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </Row>
    </>
  );
}

function TabFields({ box, onChange }: { box: ContainerConfig; onChange: (b: ContainerConfig) => void }) {
  const style = (next: "tabs" | "stack") => {
    if (next === box.style) return;
    if (next === "stack") onChange({ style: "stack", tabs: [{ title: box.tabs[0].title, components: box.tabs.flatMap((t) => t.components) }] });
    else onChange({ style: "tabs", tabs: [{ ...box.tabs[0], title: box.tabs[0].title || "Tab 1" }, { title: "Tab 2", components: [] }] });
  };
  return (
    <>
      <Seg label="How the items are arranged" value={box.style} onChange={style} items={[{ id: "tabs", label: "Tabs" }, { id: "stack", label: "Stacked" }]} />
      {box.style === "tabs" && (
        <div className="stack tight">
          {box.tabs.map((t, i) => (
            <div key={i} className="edit-line">
              <input value={t.title} aria-label={`Tab ${i + 1} name`} placeholder={`Tab ${i + 1}`}
                onChange={(e) => onChange({ ...box, tabs: box.tabs.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
              <button type="button" className="icon-btn" aria-label={`Remove tab ${i + 1}`} disabled={box.tabs.length < 2 || t.components.length > 0}
                title={t.components.length ? "Move or remove what is in it first" : "Remove this tab"}
                onClick={() => onChange({ ...box, tabs: box.tabs.filter((_, j) => j !== i) })}><Icon name="trash" size={15} /></button>
            </div>
          ))}
          <button type="button" className="btn small ghost start" disabled={box.tabs.length >= MAX_TABS}
            onClick={() => onChange({ ...box, tabs: [...box.tabs, { title: `Tab ${box.tabs.length + 1}`, components: [] }] })}><Icon name="plus" size={14} />Add a tab</button>
        </div>
      )}
      <p className="muted small">Drag items into it, or choose Add an item inside it.</p>
    </>
  );
}

/** Settings of the chosen item. Every change shows on the page at once. */
export default function ItemEditor({ item, datasets, attrsFor, onChange, onClose }: {
  item: PageComponent;
  datasets: ProjectDataset[];
  attrsFor: (datasetId: string) => Attribute[] | null;
  onChange: (item: PageComponent) => void;
  onClose: () => void;
}) {
  const attrs = attrsFor(item.dataset_id) ?? [];
  const mappable = useMappableNames(attrs);
  const cfg = item.config;
  const box = item.type === "container";

  function setConfig(config: Record<string, unknown>, datasetId = item.dataset_id) {
    const next = attrsFor(datasetId) ?? attrs;
    // The title follows the settings until someone types their own.
    const title = !item.title || item.title === autoTitle(item.type, cfg, attrs) ? autoTitle(item.type, config, next) : item.title;
    onChange({ ...item, dataset_id: datasetId, title, config });
  }
  const patch = (p: Record<string, unknown>) => setConfig({ ...cfg, ...p });
  const measure = (cfg.measure as Measure | undefined) ?? ROWS;
  const attribute = (cfg.attribute as string | undefined) ?? "";
  const chosen = attrs.find((a) => a.name === attribute);

  return (
    <section className="edit-section" aria-label="Item settings">
      <div className="edit-head">
        <h2>{itemLabel(item.type)}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close item settings"><Icon name="close" size={16} /></button>
      </div>
      <Row label="Title"><input value={item.title} placeholder={autoTitle(item.type, cfg, attrs)} onChange={(e) => onChange({ ...item, title: e.target.value })} /></Row>
      {!box && datasets.length > 1 && (
        <Row label="Data set">
          <select value={item.dataset_id} onChange={(e) => setConfig(startConfig(item.type, attrsFor(e.target.value) ?? [], mappable), e.target.value)}>
            {datasets.map((d) => <option key={d.id} value={d.id} disabled={!attrsFor(d.id)}>{d.name}</option>)}
          </select>
        </Row>
      )}
      {box && <TabFields box={containerConfig(item)} onChange={(b) => setConfig({ ...b })} />}
      {!box && !attrs.length && <p className="muted small">Loading columns…</p>}
      {attrs.length > 0 && item.type === "chart" && <ChartFields config={cfg} attrs={attrs} onConfig={setConfig} />}
      {attrs.length > 0 && item.type === "summary" && (
        <NumberFields metrics={(cfg.metrics as Measure[] | undefined) ?? [ROWS]} attrs={attrs} onChange={(metrics) => patch({ metrics })} />
      )}
      {attrs.length > 0 && item.type === "table" && (
        <TableFields columns={(cfg.columns as string[] | undefined) ?? []} pageSize={Number(cfg.page_size ?? 25)} attrs={attrs} onChange={patch} />
      )}
      {attrs.length > 0 && item.type === "pivot" && (
        <>
          {/* Choosing the column that is on the other side swaps the two. */}
          <Choose label="Down the side" value={(cfg.rows as string) ?? ""} columns={pivotColumns(attrs)}
            onChange={(rows) => patch(rows === cfg.columns ? { rows, columns: cfg.rows || null } : { rows })} />
          <Choose label="Across the top" value={(cfg.columns as string) ?? ""} none="Nothing" columns={pivotColumns(attrs)}
            onChange={(c) => patch(c && c === cfg.rows ? { rows: cfg.columns ?? "", columns: c } : { columns: c || null })} />
          <MeasureRow label="Show" value={measure} attrs={attrs} onChange={(m) => patch({ measure: m })} />
        </>
      )}
      {attrs.length > 0 && item.type === "tagcloud" && (
        <Choose label="Column" value={attribute} columns={wordColumns(attrs)} text={(a) => (a.kind === "text" ? `${a.name} (words)` : a.name)} onChange={(v) => patch({ attribute: v })} />
      )}
      {attrs.length > 0 && item.type === "map" && (
        <>
          <Choose label="Place" value={attribute} columns={mapColumns(attrs, mappable)} onChange={(v) => patch({ attribute: v })}
            text={(a) => (a.paired_with ? `${a.name} and ${a.paired_with} (points)` : isPoints(a) ? `${a.name} (points)` : a.name)} />
          {attribute && !isPoints(chosen) && <MeasureRow label="Shade by" value={measure} attrs={attrs} onChange={(m) => patch({ measure: m })} />}
          {!mapColumns(attrs, mappable).length && <p className="muted small">No column in this data set holds countries, US states, UK nations, or latitude and longitude.</p>}
        </>
      )}
    </section>
  );
}
