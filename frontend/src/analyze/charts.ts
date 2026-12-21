import { Attribute, ChartSpec } from "../api";

export type ChartType = "column" | "bar" | "line" | "area" | "timeline" | "scatter" | "box" | "pie" | "map" | "table";

export interface Measure { agg: string; attribute?: string | null }
export interface Group { attribute: string; grain?: string | null }

/** What a chart shows: measures, the columns that group them, and how it is drawn. No type means the best fit. */
export interface ChartState {
  measures: Measure[];
  groups: Group[];
  type?: ChartType;
}

export interface ChartChoice {
  type: ChartType;
  label: string;
  /** Null when the chart does not suit the measures and groups. `why` then says what it needs. */
  spec: ChartSpec | null;
  why: string;
}

export const CHART_LABELS: Record<ChartType, string> = {
  column: "Columns",
  bar: "Bars",
  line: "Line",
  area: "Area",
  timeline: "Timeline",
  scatter: "Scatter",
  box: "Box plot",
  pie: "Donut",
  map: "Map",
  table: "Table",
};
const TYPES = Object.keys(CHART_LABELS) as ChartType[];

export const AGGREGATES = ["sum", "avg", "median", "min", "max", "count_distinct"];
export const AGG_LABELS: Record<string, string> = {
  count: "Number of rows",
  sum: "Total",
  avg: "Average",
  median: "Median",
  min: "Lowest",
  max: "Highest",
  count_distinct: "Different values",
  q1: "Lower quartile",
  q3: "Upper quartile",
};
export const NUMBER_AGGS = new Set(["sum", "avg", "median"]);
export const GRAINS = ["day", "week", "month", "quarter", "year"];
const QUARTILES = ["min", "q1", "median", "q3", "max"];
/** Totals can be stacked or shared out; averages and extremes cannot. */
const ADDITIVE = new Set(["count", "sum"]);
export const MAX_COLUMNS = 4;

export const ROWS: Measure = { agg: "count", attribute: null };
const GROUPABLE = new Set(["string", "boolean", "date", "number"]);
export const canGroup = (a: { kind: string }) => GROUPABLE.has(a.kind);

/** "average price", "number of rows", "different values of city". */
export function measureText(m: Measure): string {
  if (!m.attribute) return "number of rows";
  if (m.agg === "count") return `rows with ${m.attribute}`;
  const word = (AGG_LABELS[m.agg] ?? m.agg).toLowerCase();
  return m.agg === "count_distinct" ? `${word} of ${m.attribute}` : `${word} ${m.attribute}`;
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The heading for a result column: the API names measures "avg(price)" and "count". */
export function columnLabel(name: string): string {
  if (name === "count") return "Number of rows";
  const m = /^(\w+)\((.*)\)$/.exec(name);
  return m && AGG_LABELS[m[1]] ? capital(measureText({ agg: m[1], attribute: m[2] })) : name;
}

const isBox = (spec: ChartSpec) =>
  spec.measures.length === 5 && spec.measures.every((m, i) => m.agg === QUARTILES[i] && !!m.attribute);

/** A title such as "Average price by city and car". */
export function chartTitle(spec: ChartSpec): string {
  const groups = spec.dimensions.map((d) => d.attribute);
  if (spec.type === "scatter") return groups.length > 2 ? `${groups[1]} against ${groups[0]}, by ${groups[2]}` : `${groups[1]} against ${groups[0]}`;
  const measures = isBox(spec) ? `spread of ${spec.measures[0].attribute}` : spec.measures.map(measureText).join(" and ");
  return capital(groups.length ? `${measures} by ${groups.join(" and ")}` : measures);
}

/** Whether a split chart stacks its parts. Averages and extremes are drawn side by side. */
export const stacks = (spec: ChartSpec | undefined) => !spec || !spec.measures[0] || ADDITIVE.has(spec.measures[0].agg);

export function columnsUsed(s: ChartState): Set<string> {
  return new Set([...s.measures.map((m) => m.attribute), ...s.groups.map((g) => g.attribute)].filter((n): n is string => !!n));
}

/** Every chart type, with the query for the ones that suit. */
export function chartChoices(state: ChartState, columns: Map<string, Attribute>, mappable: Set<string> = new Set()): ChartChoice[] {
  const measures = state.measures.length ? state.measures : [ROWS];
  const groups = state.groups.filter((g) => columns.has(g.attribute));
  const first = columns.get(groups[0]?.attribute);
  const ordered = first?.kind === "date" || first?.kind === "number";
  const numbers = [...new Set(measures.map((m) => m.attribute).filter((n): n is string => !!n && columns.get(n)?.kind === "number"))];
  const additive = ADDITIVE.has(measures[0].agg);
  const grouped: ChartSpec = { type: "grouped", dimensions: groups.map((g) => ({ attribute: g.attribute, grain: g.grain ?? undefined })), measures };

  const need = (type: ChartType): string => {
    switch (type) {
      case "column":
      case "bar":
        return !groups.length ? "Choose a column to group by" : groups.length > 2 ? "Takes one split" : "";
      case "line":
        return !ordered ? "Group by a date or a number" : groups.length > 2 ? "Takes one split" : "";
      case "area":
        return !ordered ? "Group by a date or a number" : groups.length > 2 ? "Takes one split"
          : groups.length === 2 && !additive ? "With a split, needs a number of rows or a total" : "";
      case "timeline":
        return first?.kind !== "date" || groups.length > 1 || measures.length > 1 ? "Needs one measure by a date" : "";
      case "scatter":
        return numbers.length < 2 ? "Add a second number" : groups.length > 1 ? "Takes one group, for the colour" : "";
      case "box":
        return numbers.length !== 1 || measures.length > 1 ? "Needs one number" : groups.length > 1 || first?.kind === "number" ? "Takes one group" : "";
      case "pie":
        return groups.length !== 1 || ordered || measures.length > 1 || !additive ? "Needs a number of rows or a total, by one text column" : "";
      case "map":
        return groups.length !== 1 || !mappable.has(groups[0].attribute) ? "Group by countries, US states or UK nations" : "";
      case "table":
        return "";
    }
  };
  const spec = (type: ChartType): ChartSpec => {
    if (type === "scatter") {
      return { type: "scatter", dimensions: [...numbers, ...groups.map((g) => g.attribute)].slice(0, MAX_COLUMNS).map((attribute) => ({ attribute })), measures: [] };
    }
    if (type === "box") return { ...grouped, measures: QUARTILES.map((agg) => ({ agg, attribute: numbers[0] })) };
    return grouped;
  };
  return TYPES.map((type) => {
    const why = need(type);
    return { type, label: CHART_LABELS[type], spec: why ? null : spec(type), why };
  });
}

/** The chart to draw: the chosen type when it suits, or the best fit. */
export function pickChoice(state: ChartState, choices: ChartChoice[], columns: Map<string, Attribute>): ChartChoice {
  const get = (type: ChartType) => choices.find((c) => c.type === type && c.spec);
  const chosen = state.type && get(state.type);
  if (chosen) return chosen;
  const first = columns.get(state.groups[0]?.attribute);
  const best: ChartType[] = !state.groups.length ? ["scatter", "box", "table"]
    : first?.kind === "date" ? ["line", "table"] : ["map", "column", "table"];
  return best.map(get).find((c) => !!c) ?? choices[choices.length - 1];
}

/** Read a chart saved on a dashboard, as a saved chart, or in an address from 1.x. */
export function toChartState(config: Record<string, unknown>, columns: Map<string, Attribute>): ChartState {
  const type = (config.chart_type ?? config.type) as ChartType | undefined;
  const isNumber = (n: string) => columns.get(n)?.kind === "number";
  const spec = config.spec as ChartSpec | undefined;
  const known = (n: string | null | undefined) => !n || columns.has(n);
  if (Array.isArray(config.groups) || Array.isArray(config.measures)) {
    const s = config as unknown as ChartState;
    return { type, measures: (s.measures ?? []).filter((m) => known(m.attribute)), groups: (s.groups ?? []).filter((g) => known(g.attribute)) };
  }
  if (spec && spec.type !== "scatter") {
    const measures = isBox(spec) ? [{ agg: "median", attribute: spec.measures[0].attribute }] : spec.measures;
    return { type, measures: measures.filter((m) => known(m.attribute)), groups: spec.dimensions.filter((d) => known(d.attribute)) };
  }
  const names = (spec ? spec.dimensions.map((d) => d.attribute) : (config.attributes as string[] | undefined) ?? []).filter(known);
  const aggs = (config.aggs as Record<string, string> | undefined) ?? {};
  const numbers = names.filter(isNumber);
  const others = names.filter((n) => !isNumber(n));
  // One number alone is counted in ranges.
  if (numbers.length === 1 && !others.length) return { type, measures: [ROWS], groups: [{ attribute: numbers[0] }] };
  return {
    type,
    measures: numbers.length ? numbers.map((n) => ({ agg: aggs[n] ?? (spec ? "avg" : "sum"), attribute: n })) : names.length ? [ROWS] : [],
    groups: [...others].sort((a, b) => Number(columns.get(b)?.kind === "date") - Number(columns.get(a)?.kind === "date")).map((attribute) => ({ attribute })),
  };
}

export function toConfig(state: ChartState, choice: ChartChoice): Record<string, unknown> {
  return { chart_type: choice.type, spec: choice.spec, measures: state.measures, groups: state.groups };
}

/** A useful first chart: rows by the most informative column that makes a readable one. */
export function firstChart(attrs: Attribute[]): ChartState {
  const good = [...attrs].filter((a) => (a.kind === "string" || a.kind === "boolean") && (a.distinct ?? 0) >= 2 && (a.distinct ?? 0) <= 30)
    .sort((a, b) => b.information_potential - a.information_potential)[0]
    ?? attrs.find((a) => a.kind === "date") ?? attrs.find((a) => a.kind === "number");
  return { measures: [ROWS], groups: good ? [{ attribute: good.name }] : [] };
}
