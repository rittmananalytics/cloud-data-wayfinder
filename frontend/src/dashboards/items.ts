import type { Attribute, ChartSpec, ComponentType, PageComponent } from "../api";
import { canGroup, capital, chartChoices, chartTitle, firstChart, Measure, measureText, pickChoice, ROWS, toConfig } from "../analyze/charts";
import { containerConfig, newId } from "./containers";

/** What can be put on a page. A timeline is a chart that starts with the first date. */
export type NewItem = ComponentType | "timeline";

export const ITEMS: { id: NewItem; label: string; icon: string; about: string }[] = [
  { id: "chart", label: "Chart", icon: "chart", about: "Columns, bars, lines, a scatter and more" },
  { id: "summary", label: "Numbers", icon: "hash", about: "Row counts, totals and averages in large type" },
  { id: "table", label: "Table", icon: "table", about: "The rows themselves, with sorting and paging" },
  { id: "pivot", label: "Pivot", icon: "grid", about: "One column down the side and another across the top" },
  { id: "map", label: "Map", icon: "globe", about: "Regions shaded by a value, or locations as points" },
  { id: "tagcloud", label: "Words", icon: "text", about: "The most common words or values, sized by how often they occur" },
  { id: "timeline", label: "Timeline", icon: "timeline", about: "Rows over time, with a range to drag" },
  { id: "container", label: "Tabs", icon: "layout", about: "Several items in one place, in tabs or stacked" },
];
export const itemLabel = (type: ComponentType) => ITEMS.find((i) => i.id === type)?.label ?? "Item";

const byInformation = (attrs: Attribute[]) => [...attrs].sort((a, b) => b.information_potential - a.information_potential);

/** Columns that can list the sides of a pivot. */
export const pivotColumns = (attrs: Attribute[]) => byInformation(attrs).filter(canGroup);
export const wordColumns = (attrs: Attribute[]) => byInformation(attrs).filter((a) => a.kind === "text" || (a.kind === "string" && (a.distinct ?? 0) > 1));
export const mapColumns = (attrs: Attribute[], mappable: Set<string>) =>
  byInformation(attrs).filter((a) => mappable.has(a.name) || !!a.paired_with || a.kind === "geo");
/** Locations are drawn as points, so they take no measure. */
export const isPoints = (a: Attribute | undefined) => !!a?.paired_with || a?.kind === "geo";

/** A config that shows something useful as soon as the item is on the page. */
export function startConfig(item: NewItem, attrs: Attribute[], mappable: Set<string>): Record<string, unknown> {
  switch (item) {
    case "chart":
    case "timeline": {
      const columns = new Map(attrs.map((a) => [a.name, a]));
      const date = attrs.find((a) => a.kind === "date");
      const state = item === "timeline" && date ? { measures: [ROWS], groups: [{ attribute: date.name }], type: "timeline" as const } : firstChart(attrs);
      return toConfig(state, pickChoice(state, chartChoices(state, columns, mappable), columns));
    }
    case "summary": return { metrics: [ROWS] };
    case "table": return { columns: [], page_size: 25 };
    case "pivot": {
      const few = pivotColumns(attrs).filter((a) => (a.kind === "string" || a.kind === "boolean") && (a.distinct ?? 0) > 1 && (a.distinct ?? 0) <= 30);
      return { rows: (few[0] ?? pivotColumns(attrs)[0])?.name ?? "", columns: few[1]?.name ?? null, measure: ROWS };
    }
    case "tagcloud": return { attribute: wordColumns(attrs)[0]?.name ?? "", limit: 40 };
    case "map": return { attribute: mapColumns(attrs, mappable)[0]?.name ?? "", measure: ROWS };
    case "container": return { style: "tabs", tabs: [{ title: "Tab 1", components: [] }, { title: "Tab 2", components: [] }] };
  }
}

/** The title an item has until someone types another. */
export function autoTitle(type: ComponentType, config: Record<string, unknown>, attrs: Attribute[]): string {
  const measure = () => capital(measureText((config.measure as Measure | undefined) ?? ROWS));
  const attribute = config.attribute as string | undefined;
  switch (type) {
    case "chart": return config.spec ? chartTitle(config.spec as ChartSpec) : "Chart";
    case "summary": return "Key numbers";
    case "table": return "Rows";
    case "pivot": return config.rows ? `${measure()} by ${config.rows}${config.columns ? ` and ${config.columns}` : ""}` : "Pivot";
    case "tagcloud": return attribute ? `Common ${attrs.find((a) => a.name === attribute)?.kind === "text" ? "words in" : "values of"} ${attribute}` : "Words";
    case "map": return attribute ? (isPoints(attrs.find((a) => a.name === attribute)) ? `Map of ${attribute}` : `${measure()} by ${attribute}`) : "Map";
    case "container": return containerConfig({ config } as PageComponent).style === "tabs" ? "Tabs" : "Group";
  }
}

export function makeItem(item: NewItem, datasetId: string, attrs: Attribute[], mappable: Set<string>): PageComponent {
  const type: ComponentType = item === "timeline" ? "chart" : item;
  const config = startConfig(item, attrs, mappable);
  return { id: newId(), type, title: autoTitle(type, config, attrs), dataset_id: type === "container" ? "" : datasetId, span: 1, config };
}
