import { FlowStep } from "../api";

export interface Placed {
  key: string;
  row: number;
  /** 0 is the column of source data. A step is in a later column than every step it starts after. */
  col: number;
}

export interface Edge {
  from: string;
  to: string;
  /** Data flows along the line. Otherwise the line only sets the order. */
  data: boolean;
}

export interface Layout {
  sources: (Placed & { name: string; type: string })[];
  steps: (Placed & { step: FlowStep })[];
  edges: Edge[];
  rows: number;
  cols: number;
}

export const sourceKey = (table: string) => `source:${table}`;

/** Every step that has to finish before this one, near or far. */
export function earlier(steps: FlowStep[], table: string): Set<string> {
  const by = new Map(steps.map((s) => [s.table, s]));
  const seen = new Set<string>();
  const todo = [...(by.get(table)?.after ?? [])];
  while (todo.length) {
    const t = todo.pop()!;
    if (seen.has(t)) continue;
    seen.add(t);
    todo.push(...(by.get(t)?.after ?? []));
  }
  return seen;
}

/** Places source data on the left and each step to the right of those it starts after. A step sits on the line of the
 *  data it reads where there is room, so most lines are straight. */
export function layout(steps: FlowStep[]): Layout {
  const by = new Map(steps.map((s) => [s.table, s]));
  const cols = new Map<string, number>();
  const col = (t: string): number => {
    let c = cols.get(t);
    if (c === undefined) {
      c = 1 + Math.max(0, ...by.get(t)!.after.map(col));
      cols.set(t, c);
    }
    return c;
  };
  steps.forEach((s) => col(s.table));

  // Rows are lists of the columns in use. Walk back from the last steps, so data that meets later is close together.
  type Row = { used: Set<number> };
  const rows: Row[] = [];
  const rowOf = new Map<string, Row>();
  const sources = new Map<string, { name: string; type: string }>();
  const seen = new Set<string>();
  const direct = (s: FlowStep) => s.inputs.filter((i) => !i.step);
  const visit = (t: string) => {
    if (seen.has(t)) return;
    seen.add(t);
    const s = by.get(t)!;
    for (const i of direct(s)) {
      const key = sourceKey(i.table);
      if (sources.has(key)) continue;
      sources.set(key, { name: i.name, type: i.source_type });
      const row = { used: new Set([0]) };
      rows.push(row);
      rowOf.set(key, row);
    }
    [...s.after].sort((a, b) => steps.indexOf(by.get(a)!) - steps.indexOf(by.get(b)!)).forEach(visit);
  };
  const later = new Set(steps.flatMap((s) => s.after));
  steps.filter((s) => !later.has(s.table)).sort((a, b) => col(b.table) - col(a.table)).forEach((s) => visit(s.table));

  for (const s of [...steps].sort((a, b) => col(a.table) - col(b.table))) {
    const c = col(s.table);
    const reads = new Set(s.inputs.map((i) => i.table));
    const from = [
      ...direct(s).map((i) => ({ key: sourceKey(i.table), col: 0 })),
      ...[...s.after].sort((a, b) => Number(reads.has(b)) - Number(reads.has(a))).map((t) => ({ key: t, col: col(t) })),
    ];
    const between = (a: number) => Array.from({ length: c - a }, (_, i) => a + 1 + i);
    const straight = from.find((f) => between(f.col).every((x) => !rowOf.get(f.key)!.used.has(x)));
    let row = straight && rowOf.get(straight.key)!;
    if (straight && row) between(straight.col).forEach((x) => row!.used.add(x));
    else {
      row = { used: new Set([c]) };
      const near = from.length ? rows.indexOf(rowOf.get(from[0].key)!) : rows.length - 1;
      rows.splice(near + 1, 0, row);
    }
    rowOf.set(s.table, row);
  }

  const edges: Edge[] = steps.flatMap((s) => {
    const reads = new Set(s.inputs.filter((i) => i.step).map((i) => i.table));
    return [
      ...direct(s).map((i) => ({ from: sourceKey(i.table), to: s.table, data: true })),
      ...s.after.map((t) => ({ from: t, to: s.table, data: reads.has(t) })),
    ];
  });
  return {
    sources: [...sources].map(([key, v]) => ({ key, col: 0, row: rows.indexOf(rowOf.get(key)!), ...v })),
    steps: steps.map((s) => ({ key: s.table, col: col(s.table), row: rows.indexOf(rowOf.get(s.table)!), step: s })),
    edges, rows: rows.length, cols: Math.max(1, ...cols.values()),
  };
}
