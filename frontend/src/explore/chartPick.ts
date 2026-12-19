import { Attribute, ChartSpec } from "../api";

export type ChartType = "column" | "bar" | "line" | "area" | "scatter" | "table";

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
  table: "Table",
};

export const AGGREGATES = ["sum", "avg", "median", "min", "max", "count_distinct"];
export const AGG_LABELS: Record<string, string> = {
  count: "Count",
  sum: "Sum",
  avg: "Average",
  median: "Median",
  min: "Minimum",
  max: "Maximum",
  count_distinct: "Distinct count",
};

function opt(type: ChartType, spec: Omit<ChartSpec, "type">): ChartOption {
  return { type, label: CHART_LABELS[type], spec: { type: type === "scatter" ? "scatter" : "grouped", ...spec } };
}

/**
 * Chart options for the attributes in the scratchpad, best first.
 * Numbers become measures, dates and other types become dimensions.
 */
export function chartOptions(attrs: Attribute[], aggs: Record<string, string>): ChartOption[] {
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
    return options;
  }

  // Two or more numbers and one other attribute: relationship between the numbers.
  if (nums.length >= 2 && cats.length === 1) {
    return [
      opt("scatter", all),
      opt("column", { dimensions: [{ attribute: cats[0].name }], measures }),
      opt("table", { dimensions: [{ attribute: cats[0].name }], measures }),
    ];
  }

  if (cats.length > 2) {
    return [opt("table", { dimensions: cats.map((a) => ({ attribute: a.name })), measures })];
  }
  const spec = { dimensions: cats.map((a) => ({ attribute: a.name })), measures };
  return [opt("column", spec), opt("bar", spec), opt("table", spec)];
}
