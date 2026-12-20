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
 * Chart options for the attributes in the scratchpad, best first.
 * Numbers become measures, dates and other types become dimensions.
 */
export function chartOptions(attrs: Attribute[], aggs: Record<string, string>, mappable: Set<string> = new Set()): ChartOption[] {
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
    const options = [opt("line", spec), opt("area", spec), opt("column", spec), opt("table", spec)];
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
  const measures = spec.measures.map((m) => (m.attribute ? `${AGG_LABELS[m.agg] ?? m.agg} of ${m.attribute}` : "Records"));
  const dims = spec.dimensions.map((d) => d.attribute);
  if (spec.type === "scatter") return dims.join(" against ");
  if (spec.measures.length === 5 && spec.measures.every((m, i) => m.agg === QUARTILES[i] && m.attribute)) {
    return `Spread of ${spec.measures[0].attribute}${dims.length ? ` by ${dims[0]}` : ""}`;
  }
  return dims.length ? `${measures.join(", ")} by ${dims.join(" and ")}` : measures.join(", ");
}
