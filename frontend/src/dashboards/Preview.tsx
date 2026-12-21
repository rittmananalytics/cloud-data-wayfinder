import { ReactNode } from "react";
import { PreviewBlock } from "../api";
import { toRows } from "./rows";
import type { PageComponent } from "../api";

const W = 260;
const H = 120;
const PAD = 14;
const GAP = 8;
const MAX_ROWS = 3;
const MAX_ACROSS = 3;
const SOFT = "#C9CEFF";
const FULL = "#4F60FF";

const HEIGHTS = [0.55, 0.8, 1, 0.7, 0.5, 0.35];
const LINE = [0.35, 0.3, 0.5, 0.62, 0.55, 0.85, 0.75, 0.6];
const DOTS = [[0.1, 0.2], [0.22, 0.35], [0.3, 0.28], [0.4, 0.5], [0.52, 0.45], [0.6, 0.66], [0.72, 0.6], [0.8, 0.82], [0.92, 0.88]];
const PLACES = [[0.3, 0.3, 4], [0.52, 0.45, 7], [0.7, 0.3, 3], [0.44, 0.74, 5], [0.66, 0.7, 4]];

/** A sketch of one item, in its shape rather than its data. */
function sketch(b: PreviewBlock, x: number, y: number, w: number, h: number): ReactNode {
  const kind = b.type === "chart" ? b.chart ?? "column" : b.type;
  const px = (f: number) => x + f * w;
  const py = (f: number) => y + (1 - f) * h;
  switch (kind) {
    case "column": case "histogram": case "box": {
      const s = w / HEIGHTS.length;
      return HEIGHTS.map((v, i) => <rect key={i} x={x + i * s + 1} y={y + h - v * h} width={Math.max(2, s - 3)} height={v * h} rx={1.5} fill={v === 1 ? FULL : SOFT} />);
    }
    case "bar": {
      const s = h / 4;
      return [1, 0.75, 0.55, 0.3].map((v, i) => <rect key={i} x={x} y={y + i * s + 1} width={v * w} height={Math.max(2, s - 3)} rx={1.5} fill={i ? SOFT : FULL} />);
    }
    case "line": case "area": case "timeline": {
      const d = LINE.map((v, i) => `${i ? "L" : "M"}${px(i / (LINE.length - 1))} ${py(v)}`).join("");
      return <>{kind !== "line" && <path d={`${d}V${y + h}H${x}Z`} fill={SOFT} opacity={0.6} />}<path d={d} fill="none" stroke={FULL} strokeWidth={1.8} /></>;
    }
    case "scatter": return DOTS.map(([a, c], i) => <circle key={i} cx={px(a)} cy={py(c)} r={2} fill={FULL} opacity={0.65} />);
    case "map": return <><rect x={x} y={y} width={w} height={h} rx={3} fill="#E9EBFB" />{PLACES.map(([a, c, r], i) => <circle key={i} cx={px(a)} cy={py(c)} r={Math.min(r, h / 7)} fill={FULL} opacity={0.7} />)}</>;
    case "pie": {
      const r = Math.min(w, h) / 2 - 2;
      return <g transform={`translate(${x + w / 2} ${y + h / 2}) rotate(-90)`} fill="none" strokeWidth={r * 0.5}><circle r={r * 0.75} stroke={SOFT} /><circle r={r * 0.75} stroke={FULL} strokeDasharray={`${r * 1.7} ${r * 6}`} /></g>;
    }
    case "summary": return [0, 1, 2].map((i) => <g key={i}><rect x={x + i * (w / 3)} y={y + h * 0.1} width={w / 6} height={3} rx={1.5} fill={SOFT} /><rect x={x + i * (w / 3)} y={y + h * 0.42} width={w / 4.4} height={Math.min(8, h * 0.42)} rx={2} fill={FULL} /></g>);
    case "pivot": return Array.from({ length: 12 }, (_, i) => <rect key={i} x={x + (i % 4) * (w / 4)} y={y + Math.floor(i / 4) * (h / 3)} width={w / 4 - 2} height={h / 3 - 2} rx={1.5} fill={FULL} opacity={[0.9, 0.35, 0.7, 0.2, 0.5, 0.25, 0.6, 0.15, 0.4, 0.2, 0.3, 0.12][i]} />);
    case "tagcloud": return [[0, 0.2, 0.4, 9], [0.46, 0.2, 0.26, 5], [0.1, 0.62, 0.3, 5], [0.48, 0.6, 0.42, 8]].map(([a, c, l, t], i) => <rect key={i} x={px(a)} y={y + c * h} width={l * w} height={Math.min(t, h / 3)} rx={2} fill={i % 3 ? SOFT : FULL} />);
    default: { // A table, or tabs
      const n = Math.max(2, Math.min(6, Math.floor(h / 9)));
      return Array.from({ length: n }, (_, i) => <g key={i} fill={i ? "#DFE2FB" : SOFT}>{[0, 0.36, 0.7].map((f, j) => <rect key={j} x={px(f)} y={y + i * (h / n) + 1} width={w * 0.28} height={3} rx={1.5} />)}</g>);
    }
  }
}

/** A small picture of a dashboard's first page, drawn from the kinds of item on it. */
export default function Preview({ blocks }: { blocks: PreviewBlock[] }) {
  const rows = toRows(blocks as unknown as PageComponent[], MAX_ACROSS).slice(0, MAX_ROWS) as unknown as PreviewBlock[][];
  if (!rows.length) return <svg className="preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" />;
  // A row of numbers is short on the page, so it is short here too.
  const weight = (r: PreviewBlock[]) => (r.every((b) => b.type === "summary") ? 0.45 : 1);
  const total = rows.reduce((s, r) => s + weight(r), 0);
  const free = H - 2 * PAD - GAP * (rows.length - 1);
  let y = PAD;
  return (
    <svg className="preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {rows.map((r, i) => {
        const h = (weight(r) / total) * free;
        const w = (W - 2 * PAD - 2 * GAP * (r.length - 1)) / r.length;
        const top = y;
        y += h + GAP;
        return <g key={i}>{r.map((b, j) => <g key={j}>{sketch(b, PAD + j * (w + 2 * GAP), top, w, h)}</g>)}</g>;
      })}
    </svg>
  );
}
