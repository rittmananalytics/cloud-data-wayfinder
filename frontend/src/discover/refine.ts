import { ContainerConfig, DimensionInfo, PageComponent, ProjectLink, Refinement } from "../api";

/** Refinements on a Discover page, per data set. */
export type PageRefinements = Record<string, Refinement[]>;

const MISSING = "(missing)";

function isMissing(v: unknown) {
  return v === null || v === undefined || v === MISSING;
}

/** Add the value to the attribute's refinement, or take it out if it is there. */
export function toggleValue(refs: Refinement[], attribute: string, value: unknown): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute);
  if (isMissing(value)) {
    return existing?.op === "null" ? others : [...others, { attribute, op: "null" }];
  }
  const v = value as string | number | boolean;
  if (existing?.op === "in") {
    const vals = existing.values ?? [];
    const has = vals.some((x) => String(x) === String(v));
    const next = has ? vals.filter((x) => String(x) !== String(v)) : [...vals, v];
    return next.length ? refs.map((r) => (r === existing ? { ...r, values: next } : r)) : others;
  }
  return [...others, { attribute, op: "in", values: [v] }];
}

/** Same as toggleValue, for words in text (tag clouds). */
export function toggleContains(refs: Refinement[], attribute: string, word: string): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute && r.op === "contains");
  const vals = existing?.values ?? [];
  const has = vals.some((x) => String(x) === word);
  const next = has ? vals.filter((x) => String(x) !== word) : [...vals, word];
  return next.length ? [...others, { attribute, op: "contains", values: next }] : others;
}

export function setRefinement(refs: Refinement[], r: Refinement): Refinement[] {
  return [...refs.filter((x) => x.attribute !== r.attribute), r];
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
 * The refinement for a clicked chart group: a date period, a number bin, or a value.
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

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/**
 * Refinements that reach a data set through the project's links: for each linked data set
 * with refinements, keep the records whose key matches a key of its refined records.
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

// Containers

export function containerConfig(c: PageComponent): ContainerConfig {
  const cfg = c.config as Partial<ContainerConfig>;
  return { style: cfg.style === "stack" ? "stack" : "tabs", tabs: cfg.tabs?.length ? cfg.tabs : [{ title: "Tab 1", components: [] }] };
}

/** Page components with the components inside containers. */
export function flatComponents(components: PageComponent[]): PageComponent[] {
  return components.flatMap((c) => (c.type === "container" ? [c, ...containerConfig(c).tabs.flatMap((t) => t.components)] : [c]));
}

/** Apply ``fn`` to the component list of a container tab. */
export function updateTab(components: PageComponent[], containerId: string, tab: number,
  fn: (list: PageComponent[]) => PageComponent[]): PageComponent[] {
  return components.map((c) => {
    if (c.id !== containerId) return c;
    const cfg = containerConfig(c);
    return { ...c, config: { ...cfg, tabs: cfg.tabs.map((t, i) => (i === tab ? { ...t, components: fn(t.components) } : t)) } };
  });
}

/** Where a dragged component goes: a list (the page, or a container tab) and the component it goes before. */
export interface DropTarget {
  container: string | null;
  tab: number;
  before: string | null;
}

/**
 * Take a component out of the page or any container tab. On the page, the component after
 * it starts the row if the taken one did, so the other rows keep their shape.
 */
export function takeComponent(components: PageComponent[], id: string): { without: PageComponent[]; moving: PageComponent } | null {
  const i = components.findIndex((c) => c.id === id);
  if (i >= 0) {
    const without = components.filter((c) => c.id !== id);
    const next = without[i];
    if (next && next.beside && !components[i].beside) without[i] = { ...next, beside: false };
    return { without, moving: components[i] };
  }
  let moving: PageComponent | undefined;
  const without = components.map((c) => {
    if (c.type !== "container" || moving) return c;
    const cfg = containerConfig(c);
    let found = false;
    const tabs = cfg.tabs.map((t) => ({
      ...t,
      components: t.components.filter((x) => (x.id === id ? ((moving = x), (found = true), false) : true)),
    }));
    return found ? { ...c, config: { ...cfg, tabs } } : c;
  });
  return moving ? { without, moving } : null;
}

/**
 * Move a component (from the page or any container tab) into a container tab, before a component
 * or at the end. Returns null when the move is not allowed: a container into a container, or onto itself.
 */
export function moveComponentTo(components: PageComponent[], id: string, target: DropTarget): PageComponent[] | null {
  if (id === target.before || id === target.container) return null;
  const taken = takeComponent(components, id);
  if (!taken) return null;
  const { without, moving } = taken;
  if (target.container && moving.type === "container") return null;
  const m = { ...moving, beside: null };
  const insert = (list: PageComponent[]) => {
    const i = target.before ? list.findIndex((c) => c.id === target.before) : -1;
    return i < 0 ? [...list, m] : [...list.slice(0, i), m, ...list.slice(i)];
  };
  return target.container ? updateTab(without, target.container, target.tab, insert) : insert(without);
}
