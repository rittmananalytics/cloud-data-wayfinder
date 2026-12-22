import type { Attribute, Refinement, RefinementMap } from "../api";
import { filterLabel } from "../analyze/format";

/** What the page needs to put saved filters in words. */
export interface Names {
  name: (datasetId: string) => string;
  attrs: (datasetId: string) => Attribute[] | null;
}

/** "city: London, Leeds · price: 10 to 20", for lists of bookmarks, snapshots and embeds. */
export function filterText(refs: RefinementMap, names: Names): string {
  const sets = Object.entries(refs).filter(([, list]) => list.length);
  return sets.flatMap(([id, list]) => list.map((r) => {
    const column = names.attrs(id)?.find((a) => a.name === r.attribute);
    return `${sets.length > 1 ? `${names.name(id)} · ` : ""}${r.attribute}: ${r.op === "linked" ? linkedText(r, names) : filterLabel(r, column)}`;
  })).join(" · ");
}

function linkedText(r: Refinement, names: Names): string {
  const columns = names.attrs(r.link_dataset ?? "");
  return `matches ${names.name(r.link_dataset ?? "")} where ${(r.link_refinements ?? [])
    .map((x) => `${x.attribute}: ${filterLabel(x, columns?.find((a) => a.name === x.attribute))}`).join(", ")}`;
}

export const shortDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

/** Copies text, or shows it to copy by hand when the browser does not allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this", text);
    return false;
  }
}
