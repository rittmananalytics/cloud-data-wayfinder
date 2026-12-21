import { ReactNode } from "react";
import { Attribute } from "../api";
import ColumnList from "../components/ColumnList";
import Icon from "../components/Icon";
import { MenuItem, Popover, usePopClose } from "../components/ui";
import {
  AGG_LABELS, AGGREGATES, canGroup, capital, ChartState, ChartType, columnsUsed, GRAINS, Group, MAX_COLUMNS, Measure, measureText, NUMBER_AGGS, ROWS,
} from "./charts";

/** A word in the sentence that opens a list to change it. */
export function Pill({ children, label, empty, panel, width }: { children: ReactNode; label: string; empty?: boolean; panel: ReactNode; width?: number }) {
  return (
    <Popover className={`pill${empty ? " empty" : ""}`} panelLabel={label} title={label} width={width} button={<><span>{children}</span><Icon name="chevron" size={14} /></>}>
      {panel}
    </Popover>
  );
}

export function MeasurePanel({ value, attrs, plain, aggs = AGGREGATES, onChange, onRemove }: {
  value: Measure; attrs: Attribute[];
  aggs?: string[];
  /** Only the number is chosen, for charts that use each row's own value. */
  plain?: boolean;
  onChange: (m: Measure) => void; onRemove?: () => void;
}) {
  const close = usePopClose();
  const numeric = plain || NUMBER_AGGS.has(value.agg);
  const columns = attrs.filter((a) => (numeric ? a.kind === "number" : canGroup(a) || a.kind === "text"));
  const setAgg = (agg: string) => {
    if (agg === "count") { onChange(ROWS); close(); return; }
    const now = attrs.find((a) => a.name === value.attribute);
    const keep = now && (!NUMBER_AGGS.has(agg) || now.kind === "number");
    const first = attrs.find((a) => a.kind === "number") ?? (NUMBER_AGGS.has(agg) ? undefined : attrs.find(canGroup));
    if (keep || first) onChange({ agg, attribute: keep ? now.name : first!.name });
  };
  return (
    <div className={`measure-panel${plain ? " plain" : ""}`}>
      {!plain && (
        <div>
          <div className="menu-title">Calculation</div>
          {["count", ...aggs].map((g) => (
            <button key={g} type="button" className={`menu-item${value.agg === g ? " chosen" : ""}`} aria-pressed={value.agg === g} onClick={() => setAgg(g)}
              disabled={NUMBER_AGGS.has(g) && !attrs.some((a) => a.kind === "number")}>
              <span>{AGG_LABELS[g]}</span>{value.agg === g && <span className="end"><Icon name="check" size={15} /></span>}
            </button>
          ))}
        </div>
      )}
      {(plain || value.attribute) && (
        <div>
          <div className="menu-title">Of</div>
          <ColumnList columns={columns} chosen={value.attribute} label="Columns to measure" onChoose={(a) => { onChange({ ...value, attribute: a.name }); close(); }} />
        </div>
      )}
      {onRemove && <div className="panel-foot"><button type="button" className="link small" onClick={() => { close(); onRemove(); }}>Remove this measure</button></div>}
    </div>
  );
}

function GroupPanel({ value, columns, onChange, onRemove }: { value?: string; columns: Attribute[]; onChange: (name: string) => void; onRemove?: () => void }) {
  const close = usePopClose();
  return (
    <>
      <ColumnList columns={columns} chosen={value ?? null} label="Columns to group by" onChoose={(a) => { onChange(a.name); close(); }} />
      {onRemove && <div className="panel-foot"><button type="button" className="link small" onClick={() => { close(); onRemove(); }}>Remove</button></div>}
    </>
  );
}

/**
 * The chart as a sentence, such as "Show average price by city split by car". Each choice is a
 * button that opens a list. Used in Analyze and in the dashboard editor.
 */
export default function ChartSentence({ attrs, state, type, grains = {}, onChange, compact, children }: {
  attrs: Attribute[];
  state: ChartState;
  /** The type being drawn, which can be the best fit. */
  type: ChartType;
  /** The period each date is grouped by, from the last result. */
  grains?: Record<string, string>;
  onChange: (s: ChartState) => void;
  compact?: boolean;
  children?: ReactNode;
}) {
  const measures = state.measures.length ? state.measures : [ROWS];
  const { groups } = state;
  const kinds = new Map(attrs.map((a) => [a.name, a.kind]));
  const used = columnsUsed(state);
  const full = used.size >= MAX_COLUMNS;
  const plot = type === "scatter";
  const spread = type === "box";
  const ranked = [...attrs].sort((a, b) => b.information_potential - a.information_potential);
  // A new choice can suit another chart, so the type goes back to the best fit unless it still suits.
  const setMeasures = (m: Measure[]) => onChange({ ...state, measures: m });
  const setGroups = (g: Group[]) => onChange({ ...state, groups: g });
  const choices = (now?: string) => ranked.filter((a) => canGroup(a) && (a.name === now || !groups.some((g) => g.attribute === a.name)) &&
    ((a.kind !== "string") || (a.distinct ?? 0) > 1));

  const group = (g: Group, i: number) => (
    <span key={g.attribute} className="phrase">
      {i === 0 ? (plot ? "coloured by" : "by") : i === 1 ? "split by" : "and"}
      <Pill label={i === 0 ? "Group by" : "Split by"} panel={
        <GroupPanel value={g.attribute} columns={choices(g.attribute)} onRemove={() => setGroups(groups.filter((_, j) => j !== i))}
          onChange={(name) => setGroups(groups.map((x, j) => (j === i ? { attribute: name } : x)))} />}>{g.attribute}</Pill>
      {kinds.get(g.attribute) === "date" && !plot && (
        <Popover className="pill quiet" role="menu" label={`Period for ${g.attribute}`}
          button={<><span>each {(g.grain ?? grains[g.attribute] ?? "period").toLowerCase()}</span><Icon name="chevron" size={14} /></>}>
          {["", ...GRAINS].map((x) => (
            <MenuItem key={x} onClick={() => setGroups(groups.map((y, j) => (j === i ? { attribute: y.attribute, ...(x ? { grain: x } : {}) } : y)))}
              end={(g.grain ?? "") === x ? <Icon name="check" size={15} /> : undefined}>{x ? capital(x) : "Choose for me"}</MenuItem>
          ))}
        </Popover>
      )}
    </span>
  );

  return (
    <div className={`sentence${compact ? " compact" : ""}`} role="group" aria-label="What the chart shows">
      <span className="phrase">
        {plot ? "Plot" : spread ? "Show the spread of" : "Show"}
        {measures.map((m, i) => (
          <span key={i} className="phrase">
            {i > 0 && (plot ? (i === 1 ? "against" : "sized by") : "and")}
            <Pill label="Measure" panel={
              <MeasurePanel value={m} attrs={attrs} plain={plot || spread} onChange={(x) => setMeasures(measures.map((y, j) => (j === i ? x : y)))}
                onRemove={measures.length > 1 ? () => setMeasures(measures.filter((_, j) => j !== i)) : undefined} />}>
              {plot || spread ? m.attribute : measureText(m)}
            </Pill>
          </span>
        ))}
      </span>
      {groups.map(group)}
      {!groups.length && !plot && (
        <span className="phrase">by<Pill empty label="Group by" panel={<GroupPanel columns={choices()} onChange={(name) => setGroups([{ attribute: name }])} />}>choose a column</Pill></span>
      )}
      {!full && groups.length > 0 && groups.length < 2 && !plot && !spread && (
        <Popover className="btn small ghost" panelLabel="Split by" button={<><Icon name="plus" size={14} />Split</>}>
          <GroupPanel columns={choices()} onChange={(name) => setGroups([...groups, { attribute: name }])} />
        </Popover>
      )}
      {!full && !groups.length && plot && (
        <Popover className="btn small ghost" panelLabel="Colour by" button={<><Icon name="plus" size={14} />Colour by</>}>
          <GroupPanel columns={choices().filter((a) => a.kind !== "number" && a.kind !== "date")} onChange={(name) => setGroups([{ attribute: name }])} />
        </Popover>
      )}
      {measures.length < 3 && !(full && measures.length) && attrs.some((a) => a.kind === "number") && (
        <button type="button" className="btn small ghost" onClick={() => {
          const next = attrs.find((a) => a.kind === "number" && !measures.some((m) => m.attribute === a.name)) ?? attrs.find((a) => a.kind === "number")!;
          setMeasures([...measures, { agg: "avg", attribute: next.name }]);
        }}><Icon name="plus" size={14} />Add a measure</button>
      )}
      {children}
    </div>
  );
}
