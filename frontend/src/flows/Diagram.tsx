import { PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from "react";
import { FlowRunDetail, FlowStep } from "../api";
import Icon from "../components/Icon";
import { earlier, layout, Placed, sourceKey } from "./layout";
import { STEP_WORDS } from "./words";

const ROW = 98;
const COL = 206;
const LEFT = 34;    // middle of the source icons
const TOP = 38;     // middle of the first row
const RING = 25;    // radius
const OUTPUT = 58;  // from the middle of a ring to the middle of its output

const y = (p: Placed) => TOP + p.row * ROW;
const ringX = (p: Placed) => LEFT + p.col * COL - 46;

function curve(x1: number, y1: number, x2: number, y2: number) {
  if (y1 === y2) return `M${x1} ${y1}H${x2}`;
  // Straight along the row first, then one bend into the ring.
  const bend = Math.min(130, x2 - x1);
  const from = x2 - bend;
  return `M${x1} ${y1}H${from}C${from + bend * 0.55} ${y1} ${x2 - bend * 0.5} ${y2} ${x2} ${y2}`;
}

/** The flow from left to right: source data, then each wrangle in a ring with the table it writes. */
export default function Diagram({ steps, run, selected, onSelect, onLink }: {
  steps: FlowStep[];
  run: FlowRunDetail | null;
  selected: string | null;
  onSelect: (table: string | null) => void;
  /** Someone drew a line from one wrangle's output to another wrangle. */
  onLink: (from: string, to: string) => void;
}) {
  const at = useMemo(() => layout(steps), [steps]);
  const box = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const placed = new Map<string, Placed>([...at.sources, ...at.steps].map((p) => [p.key, p]));
  const states = new Map(run?.steps.map((s) => [s.table, s]));
  const width = LEFT + at.cols * COL + 130;
  const height = TOP + at.rows * ROW;

  const allowed = (from: string, to: string | null) => {
    const target = steps.find((s) => s.table === to);
    return !!target && to !== from && !target.after.includes(from) && !earlier(steps, from).has(to!);
  };

  function spot(e: ReactPointerEvent) {
    const r = box.current!.getBoundingClientRect();
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-step]");
    return { x: e.clientX - r.left, y: e.clientY - r.top, over: under?.dataset.step ?? null };
  }

  const start = (p: Placed) => ({ x: ringX(p) + OUTPUT + 13, y: y(p) });

  return (
    <div className="flow-scroll" onClick={() => onSelect(null)}>
      <div className="flow-diagram" ref={box} style={{ width, height }} role="group" aria-label="Flow diagram">
        <svg width={width} height={height} aria-hidden="true">
          {at.edges.map((e) => {
            const a = placed.get(e.from)!, b = placed.get(e.to)!;
            const x1 = e.from.startsWith("source:") ? LEFT + 14 : ringX(a) + OUTPUT + 13;
            return <path key={`${e.from}>${e.to}`} className={`flow-line${e.data ? "" : " order"}`} data-edge={`${e.from}>${e.to}`}
              d={curve(x1, y(a), ringX(b) - RING, y(b))} />;
          })}
          {at.steps.map((p) => <path key={p.key} className="flow-line" d={`M${ringX(p) + RING} ${y(p)}H${ringX(p) + OUTPUT - 13}`} />)}
          {line && (() => {
            const s = start(placed.get(line.from)!);
            return <path className={`flow-line drawing${allowed(line.from, line.over) ? " ok" : ""}`} d={`M${s.x} ${s.y}L${line.x} ${line.y}`} />;
          })()}
        </svg>
        {at.sources.map((s) => (
          <div key={s.key} className="flow-node source" style={{ left: LEFT - 14, top: y(s) - 14 }} title={s.key.slice(sourceKey("").length)}>
            <Icon name={s.type === "gcs" || s.type === "upload" ? "file" : "database"} size={28} />
            <span className="flow-name">{s.name}</span>
          </div>
        ))}
        {at.steps.map((p) => {
          const now = states.get(p.key);
          const state = now?.state ?? "";
          return (
            <div key={p.key} className={`flow-step ${state}${selected === p.key ? " selected" : ""}`}>
              <button className={`flow-ring${line && line.over === p.key && allowed(line.from, p.key) ? " target" : ""}`} data-step={p.key}
                style={{ left: ringX(p) - RING, top: y(p) - RING }} aria-pressed={selected === p.key}
                aria-label={`Wrangle ${p.step.name}${now ? `, ${STEP_WORDS[now.state].toLowerCase()}` : ""}`} title={now?.error || p.step.name}
                onClick={(e) => { e.stopPropagation(); onSelect(p.key); }}>
                <Icon name="recipe" size={24} />
                {p.step.not_waited_for.length > 0 && <span className="flow-warn" title="It can start before data it reads is ready">!</span>}
              </button>
              {now && <span className="flow-state" style={{ left: ringX(p) - 40, top: y(p) + RING + 5 }}>{STEP_WORDS[now.state]}</span>}
              <button className="flow-node output" style={{ left: ringX(p) + OUTPUT - 13, top: y(p) - 13 }}
                title={`${p.key}. Drag to another wrangle to set the order.`} aria-label={`Output ${p.step.name}`}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setLine({ from: p.key, ...spot(e), over: null }); }}
                onPointerMove={(e) => line && setLine({ from: line.from, ...spot(e) })}
                onPointerUp={(e) => {
                  const to = line ? spot(e).over : null;
                  setLine(null);
                  if (line && allowed(line.from, to)) onLink(line.from, to!);
                }}
                onPointerCancel={() => setLine(null)}
                onClick={(e) => { e.stopPropagation(); onSelect(p.key); }}>
                <Icon name="table" size={26} />
                <span className="flow-name">{p.step.name}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
