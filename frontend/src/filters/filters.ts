import { Attribute, DimensionInfo, ProjectLink, Refinement } from "../api";
import { refinementLabel } from "../analyze/format";

/** Filters on a dashboard, per data set. */
export type PageRefinements = Record<string, Refinement[]>;

const MISSING = "(missing)";

function isMissing(v: unknown) {
  return v === null || v === undefined || v === MISSING;
}

/** Add the value to the column's filter, or take it out if it is there. */
export function toggleValue(refs: Refinement[], attribute: string, value: unknown): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute);
  if (isMissing(value)) {
    return existing?.op === "null" ? others : replaceFilter(refs, attribute, { attribute, op: "null" });
  }
  const v = value as string | number | boolean;
  if (existing?.op === "in") {
    const vals = existing.values ?? [];
    const has = vals.some((x) => String(x) === String(v));
    const next = has ? vals.filter((x) => String(x) !== String(v)) : [...vals, v];
    return next.length ? refs.map((r) => (r === existing ? { ...r, values: next } : r)) : others;
  }
  return replaceFilter(refs, attribute, { attribute, op: "in", values: [v] });
}

/** Same as toggleValue, for words in long text. */
export function toggleContains(refs: Refinement[], attribute: string, word: string): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute && r.op === "contains");
  const vals = existing?.values ?? [];
  const has = vals.some((x) => String(x) === word);
  const next = has ? vals.filter((x) => String(x) !== word) : [...vals, word];
  return next.length ? replaceFilter(refs, attribute, { attribute, op: "contains", values: next }) : others;
}

export function setRefinement(refs: Refinement[], r: Refinement): Refinement[] {
  return replaceFilter(refs, r.attribute, r);
}

const DAY = 86400_000;

function addPeriod(d: Date, grain: string): Date {
  const n = new Date(d.getTime());
  if (grain === "DAY") return new Date(d.getTime() + DAY);
  if (grain === "WEEK") return new Date(d.getTime() + 7 * DAY);
  if (grain === "MONTH") n.setUTCMonth(n.getUTCMonth() + 1);
  else if (grain === "QUARTER") n.setUTCMonth(n.getUTCMonth() + 3);
  else n.setUTCFullYear(n.getUTCFullYear() + 1);
  return n;
}

/**
 * The filter for a clicked chart group: a date period, a number bin, or a value.
 * Date bounds use the same numbers as the backend: days for DATE, seconds otherwise.
 */
export function refinementForGroup(info: DimensionInfo, value: unknown): Refinement | null {
  if (info.kind === "date") {
    if (isMissing(value)) return { attribute: info.attribute, op: "null" };
    const start = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
    if (isNaN(start.getTime())) return null;
    const end = addPeriod(start, info.grain ?? "MONTH");
    const unit = info.bq_type === "DATE" ? DAY : 1000;
    return { attribute: info.attribute, op: "range", lo: start.getTime() / unit, hi: end.getTime() / unit, inclusive: false };
  }
  if (info.kind === "number") {
    if (isMissing(value)) return { attribute: info.attribute, op: "null" };
    const lo = Number(value);
    const hi = lo + (info.step ?? 1);
    return { attribute: info.attribute, op: "range", lo, hi, inclusive: info.to !== undefined && hi >= info.to - 1e-9 };
  }
  return null;
}

/** Apply a click on a chart mark: one value per chart dimension, undefined where the mark has none. */
export function applyPick(refs: Refinement[], infos: DimensionInfo[], values: unknown[]): Refinement[] {
  let next = refs;
  values.forEach((v, i) => {
    const info = infos[i];
    if (!info || v === undefined) return;
    const range = refinementForGroup(info, v);
    next = range ? setRefinement(next, range) : toggleValue(next, info.attribute, v);
  });
  return next;
}

export function selectedValues(refs: Refinement[], attribute: string): unknown[] {
  const r = refs.find((x) => x.attribute === attribute);
  return r && (r.op === "in" || r.op === "contains") ? r.values ?? [] : [];
}

/**
 * Filters that reach a data set through the dashboard's links: for each linked data set
 * with filters, keep the rows whose key matches a key of its filtered rows.
 */
export function linkedRefinements(refs: PageRefinements, links: ProjectLink[], datasetId: string): Refinement[] {
  const out: Refinement[] = [];
  for (const l of links) {
    const ends = l.left_dataset === datasetId ? [l.left_attribute, l.right_dataset, l.right_attribute]
      : l.right_dataset === datasetId ? [l.right_attribute, l.left_dataset, l.left_attribute] : null;
    if (!ends) continue;
    const [mine, other, theirs] = ends;
    const otherRefs = refs[other] ?? [];
    if (otherRefs.length) out.push({ attribute: mine, op: "linked", link_dataset: other, link_attribute: theirs, link_refinements: otherRefs });
  }
  return out;
}

/** A filter in words, such as "city is London", split so the column name can be set apart. */
export function filterWords(r: Refinement, attr?: Attribute): { column: string; verb: string; value: string } {
  const label = refinementLabel(r, attr);
  if (r.op === "null") return { column: r.attribute, verb: "is", value: "missing" };
  if (r.op === "not_null") return { column: r.attribute, verb: "is", value: "filled in" };
  if (r.op === "in") return { column: r.attribute, verb: "is", value: orList((r.values ?? []).map((v) => refinementLabel({ ...r, values: [v] }, attr))) };
  if (r.op === "contains") return { column: r.attribute, verb: "contains", value: orList((r.values ?? []).map(String)) };
  if (r.op === "range") {
    const open = r.lo === null || r.lo === undefined || r.hi === null || r.hi === undefined;
    return { column: r.attribute, verb: open || /^\d{1,2} \w+ \d{4}$/.test(label) ? "is" : attr?.kind === "date" && !label.includes(" to ") ? "in" : "is", value: label };
  }
  return { column: r.attribute, verb: "", value: label };
}

/** "London", "London or Leeds", "London, Leeds or 3 more". */
function orList(values: string[]): string {
  if (values.length < 2) return values[0] ?? "";
  if (values.length > 3) return `${values.slice(0, 2).join(", ")} or ${values.length - 2} more`;
  return `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}`;
}

export function filterText(r: Refinement, attr?: Attribute): string {
  const w = filterWords(r, attr);
  return [w.column, w.verb, w.value].filter(Boolean).join(" ");
}

/** Take the filter on a column away, or put a new one in its place so the trail keeps its order. */
export function replaceFilter(refs: Refinement[], attribute: string, next: Refinement | null): Refinement[] {
  if (!next) return refs.filter((r) => r.attribute !== attribute);
  return refs.some((r) => r.attribute === attribute) ? refs.map((r) => (r.attribute === attribute ? next : r)) : [...refs, next];
}
