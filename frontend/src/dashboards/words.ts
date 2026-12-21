import type { Attribute, Bookmark, RefinementMap } from "../api";
import { filterText } from "../filters/filters";

/** What the page needs to put saved filters in words. */
export interface Names {
  name: (datasetId: string) => string;
  attrs: (datasetId: string) => Attribute[] | null;
}

/** Saved filters in words: "rides: city is London, price is 10 to 20". The data set is named when there is more than one. */
export function filtersText(refs: RefinementMap, names: Names): string {
  const sets = Object.entries(refs).filter(([, list]) => list.length);
  return sets.map(([id, list]) => {
    const columns = new Map((names.attrs(id) ?? []).map((a) => [a.name, a]));
    const text = list.map((r) => filterText(r, columns.get(r.attribute))).join(", ");
    return sets.length > 1 ? `${names.name(id)}: ${text}` : text;
  }).join("; ");
}

export const shortDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

/** Copies text, or shows it to copy by hand when the browser does not allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this link", text);
    return false;
  }
}

/** The address of a bookmark: its page with its filters. `root` is the path of the dashboard. */
export function bookmarkPath(b: Bookmark, root: string): string {
  const r = Object.keys(b.refinements).length ? `?r=${encodeURIComponent(JSON.stringify(b.refinements))}` : "";
  return `${root}${b.page_id ? `/pages/${b.page_id}` : ""}${r}`;
}
