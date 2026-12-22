import { Attribute, ChartSpec } from "../api";

export type ChartType = "column" | "bar" | "line" | "area" | "scatter" | "map" | "table" | "pie" | "box" | "timeline";

export interface ChartOption {
  type: ChartType;
  label: string;
  spec: ChartSpec;
}

export const CHART_LABELS: Record<ChartType, string> = {
  column: "Column",
  bar: "Bar",
  line: "Line",
  area: "Area",
  scatter: "Scatter",
  map: "Map",
  table: "Table",
  pie: "Pie",
  box: "Box plot",
  timeline: "Timeline",
};

export const AGGREGATES = ["sum", "avg", "median", "min", "max", "count_distinct"];
export const AGG_LABELS: Record<string, string> = {
  q1: "Lower quartile",
  q3: "Upper quartile",
  count: "Count",
  sum: "Sum",
  avg: "Average",
  median: "Median",
  min: "Minimum",
  max: "Maximum",
  count_distinct: "Distinct count",
};

export const GRAINS = ["day", "week", "month", "quarter", "year"];

const QUARTILES = ["min", "q1", "median", "q3", "max"];

function box(num: string, cat?: string): ChartOption {
  return opt("box", {
    dimensions: cat ? [{ attribute: cat }] : [],
    measures: QUARTILES.map((agg) => ({ agg, attribute: num })),
  });
}

function opt(type: ChartType, spec: Omit<ChartSpec, "type">): ChartOption {
  return { type, label: CHART_LABELS[type], spec: { type: type === "scatter" ? "scatter" : "grouped", ...spec } };
}

/**
 * Chart options for the chosen columns, best first.
 * Numbers become measures, dates and other types become dimensions.
 * `grains` sets the period for a date, such as month; without one it depends on the range of dates.
 */
export function chartOptions(
  attrs: Attribute[], aggs: Record<string, string>, mappable: Set<string> = new Set(), grains: Record<string, string> = {},
): ChartOption[] {
  return optionsFor(attrs, aggs, mappable).map((o) => ({
    ...o,
    spec: { ...o.spec, dimensions: o.spec.dimensions.map((d) => (grains[d.attribute] ? { ...d, grain: grains[d.attribute] } : d)) },
  }));
}

function optionsFor(attrs: Attribute[], aggs: Record<string, string>, mappable: Set<string>): ChartOption[] {
  const nums = attrs.filter((a) => a.kind === "number");
  const dates = attrs.filter((a) => a.kind === "date");
  const cats = attrs.filter((a) => a.kind !== "number" && a.kind !== "date");
  const measures = nums.length
    ? nums.map((a) => ({ agg: aggs[a.name] ?? "sum", attribute: a.name }))
    : [{ agg: "count", attribute: null }];
  const all = { dimensions: attrs.map((a) => ({ attribute: a.name })), measures: [] };
  if (!attrs.length) return [];

  // Numbers only.
  if (!dates.length && !cats.length) {
    if (nums.length === 1) {
      return [
        opt("column", { dimensions: [{ attribute: nums[0].name }], measures: [{ agg: "count", attribute: null }] }),
        box(nums[0].name),
        opt("table", { dimensions: [{ attribute: nums[0].name }], measures: [{ agg: "count", attribute: null }] }),
      ];
    }
    return [opt("scatter", all), opt("table", all)];
  }

  // A date: change over time, split by the first other attribute.
  if (dates.length) {
    const dims = [{ attribute: dates[0].name }, ...[...dates.slice(1), ...cats].slice(0, 1).map((a) => ({ attribute: a.name }))];
    const spec = { dimensions: dims, measures };
    // An area chart stacks its parts, which suits counts and totals only.
    const stacks = dims.length === 1 || ["count", "sum"].includes(measures[0].agg);
    const options = [opt("line", spec), ...(stacks ? [opt("area", spec)] : []), opt("column", spec), opt("table", spec)];
    // One date and at most one measure: a timeline that refines by dragging across periods.
    if (dims.length === 1 && measures.length === 1) options.splice(1, 0, opt("timeline", spec));
    return options;
  }

  // Two or more numbers and one other attribute: relationship between the numbers.
  if (nums.length >= 2 && cats.length === 1) {
    const byCat = { dimensions: [{ attribute: cats[0].name }], measures };
    return [
      opt("scatter", all),
      ...(mappable.has(cats[0].name) ? [opt("map", byCat)] : []),
      opt("column", byCat),
      opt("table", { dimensions: [{ attribute: cats[0].name }], measures }),
    ];
  }

  if (cats.length > 2) {
    return [opt("table", { dimensions: cats.map((a) => ({ attribute: a.name })), measures })];
  }
  const spec = { dimensions: cats.map((a) => ({ attribute: a.name })), measures };
  // One place attribute: a filled map is the suggested view.
  if (cats.length === 1 && mappable.has(cats[0].name)) {
    return [opt("map", spec), opt("column", spec), opt("bar", spec), opt("table", spec)];
  }
  const extra: ChartOption[] = [];
  if (cats.length === 1 && measures.length === 1 && ["count", "sum", "count_distinct"].includes(measures[0].agg)) {
    extra.push(opt("pie", spec));
  }
  if (cats.length === 1 && nums.length === 1) extra.push(box(nums[0].name, cats[0].name));
  return [opt("column", spec), opt("bar", spec), ...extra, opt("table", spec)];
}

/** A readable default title, such as "Average of price by city". */
export function chartTitle(spec: ChartSpec): string {
  const measures = spec.measures.map((m) => (m.attribute ? `${AGG_LABELS[m.agg] ?? m.agg} of ${m.attribute}` : "Rows"));
  const dims = spec.dimensions.map((d) => d.attribute);
  if (spec.type === "scatter") return dims.join(" against ");
  if (spec.measures.length === 5 && spec.measures.every((m, i) => m.agg === QUARTILES[i] && m.attribute)) {
    return `Spread of ${spec.measures[0].attribute}${dims.length ? ` by ${dims[0]}` : ""}`;
  }
  return dims.length ? `${measures.join(", ")} by ${dims.join(" and ")}` : measures.join(", ");
}

/** The choices behind a chart. `fixed` holds a chart that these choices cannot make, drawn as it was saved. */
export interface ChartChoices {
  attributes: string[];
  aggs: Record<string, string>;
  grains?: Record<string, string>;
  type?: ChartType;
  fixed?: { type: ChartType; spec: ChartSpec };
}

const same = (a: ChartSpec, b: ChartSpec) => {
  const plain = (s: ChartSpec) => JSON.stringify([s.type, s.dimensions.map((d) => [d.attribute, d.grain ?? null]), s.measures.map((m) => [m.agg, m.attribute ?? null])]);
  return plain(a) === plain(b);
};

/** Read a saved chart. Charts made by an AI assistant or in 2.0 list measures and groups, not columns. */
export function readChart(config: Record<string, unknown>, columns: Map<string, Attribute>, mappable: Set<string> = new Set()): ChartChoices {
  const type = (config.chart_type ?? config.type) as ChartType | undefined;
  const spec = config.spec as ChartSpec | undefined;
  if (Array.isArray(config.attributes) || !spec) {
    return {
      attributes: (config.attributes as string[]) ?? [], aggs: (config.aggs as Record<string, string>) ?? {},
      grains: config.grains as Record<string, string> | undefined, type,
    };
  }
  const box = spec.measures.length === QUARTILES.length && spec.measures.every((m, i) => m.agg === QUARTILES[i]);
  const names = [...spec.dimensions.map((d) => d.attribute), ...spec.measures.map((m) => m.attribute)];
  const attributes = [...new Set(names.filter((n): n is string => !!n && columns.has(n)))].slice(0, 4);
  const aggs = Object.fromEntries(spec.measures.filter((m) => m.attribute && !box).map((m) => [m.attribute!, m.agg]));
  const grains = Object.fromEntries(spec.dimensions.filter((d) => d.grain).map((d) => [d.attribute, d.grain!]));
  const options = chartOptions(attributes.map((n) => columns.get(n)!), aggs, mappable, grains);
  const made = options.some((o) => o.type === type && same(o.spec, spec));
  return { attributes, aggs, grains, type, fixed: made || !type ? undefined : { type, spec } };
}

/** The options for a set of choices, with the chart as saved first when there is one, and the one to draw. */
export function chartFor(choices: ChartChoices, columns: Map<string, Attribute>, mappable: Set<string>): { options: ChartOption[]; option?: ChartOption } {
  const attrs = choices.attributes.map((n) => columns.get(n)).filter((a): a is Attribute => !!a);
  const options = chartOptions(attrs, choices.aggs, mappable, choices.grains);
  const option = choices.fixed
    ? { ...choices.fixed, label: `${CHART_LABELS[choices.fixed.type]} (as saved)` }
    : options.find((o) => o.type === choices.type) ?? options[0];
  return { options, option };
}

export function chartConfig(option: ChartOption, { attributes, aggs, grains, fixed }: ChartChoices): Record<string, unknown> {
  const chart = { chart_type: option.type, spec: option.spec };
  return fixed ? chart : { ...chart, attributes, aggs, ...(grains && Object.keys(grains).length ? { grains } : {}) };
}
