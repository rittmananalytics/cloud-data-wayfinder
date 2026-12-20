import type { PageComponent } from "../api";

/**
 * Page layout in rows. Components in a row sit side by side and share its width, up to the
 * page's components per row. A component with `beside` set joins the row of the one before it.
 */

/** Rows of page components. Pages saved before rows (no `beside` flags) are packed by span. */
export function toRows(list: PageComponent[], perRow: number): PageComponent[][] {
  const rows: PageComponent[][] = [];
  const legacy = list.every((c) => c.beside == null);
  let used = 0;
  for (const c of list) {
    const span = Math.min(Math.max(c.span || 1, 1), perRow);
    const join = rows.length > 0 && (legacy ? used + span <= perRow : !!c.beside);
    if (join) rows[rows.length - 1].push(c);
    else rows.push([c]);
    used = join ? used + span : span;
  }
  // A row with more components than the page allows (after the layout changed) wraps.
  return rows.flatMap((r) => Array.from({ length: Math.ceil(r.length / perRow) }, (_, i) => r.slice(i * perRow, (i + 1) * perRow)));
}

/** The flat list for a set of rows, with the `beside` flags that rebuild them. */
export function fromRows(rows: PageComponent[][]): PageComponent[] {
  return rows.flatMap((r) => r.map((c, i) => ({ ...c, beside: i > 0 })));
}

/** The page list with explicit rows, so later changes keep the layout the user sees. */
export function normalise(list: PageComponent[], perRow: number): PageComponent[] {
  return fromRows(toRows(list, perRow));
}

export type Side = "left" | "right" | "above" | "below";

/** Where a dragged component goes on the page: next to another one, or at the end. */
export interface RowTarget {
  anchor: string | null;
  side: Side;
}

/** Whether a component can join the anchor's row: the row must have room once `moving` leaves it. */
export function hasRoom(list: PageComponent[], perRow: number, anchor: string, moving: string): boolean {
  const row = toRows(list, perRow).find((r) => r.some((c) => c.id === anchor));
  return !!row && row.filter((c) => c.id !== moving).length < perRow;
}

/**
 * Put `moving` (already taken out of `list`) next to the anchor: left or right in its row,
 * or in a new row above or below that row. With no anchor it goes in a new row at the end.
 */
export function placeInRows(list: PageComponent[], perRow: number, moving: PageComponent, target: RowTarget): PageComponent[] {
  const rows = toRows(list, perRow);
  const m = { ...moving };
  const at = target.anchor ? rows.findIndex((r) => r.some((c) => c.id === target.anchor)) : -1;
  if (at < 0) return fromRows([...rows, [m]]);
  if (target.side === "above" || target.side === "below") {
    rows.splice(target.side === "above" ? at : at + 1, 0, [m]);
    return fromRows(rows);
  }
  const row = [...rows[at]];
  const i = row.findIndex((c) => c.id === target.anchor);
  row.splice(target.side === "left" ? i : i + 1, 0, m);
  rows[at] = row;
  return fromRows(rows);
}
