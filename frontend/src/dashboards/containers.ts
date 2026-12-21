import { ContainerConfig, PageComponent } from "../api";

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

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

/** Where a dragged component goes: a container tab, and the component it goes before. */
export interface DropTarget {
  container: string;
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

/** Put a component (already taken out of `components`) into a container tab, before another one or at the end. */
export function placeInTab(components: PageComponent[], moving: PageComponent, target: DropTarget): PageComponent[] {
  const m = { ...moving, beside: null };
  return updateTab(components, target.container, target.tab, (list) => {
    const i = target.before ? list.findIndex((c) => c.id === target.before) : -1;
    return i < 0 ? [...list, m] : [...list.slice(0, i), m, ...list.slice(i)];
  });
}

/** Change one component, on the page or in a container tab. */
export function updateComponent(components: PageComponent[], id: string, fn: (c: PageComponent) => PageComponent): PageComponent[] {
  return components.map((c) => {
    if (c.id === id) return fn(c);
    if (c.type !== "container") return c;
    const cfg = containerConfig(c);
    if (!cfg.tabs.some((t) => t.components.some((x) => x.id === id))) return c;
    return { ...c, config: { ...cfg, tabs: cfg.tabs.map((t) => ({ ...t, components: t.components.map((x) => (x.id === id ? fn(x) : x)) })) } };
  });
}
