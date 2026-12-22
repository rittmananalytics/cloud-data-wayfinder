import { DragEvent, ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Attribute, PageComponent, Refinement } from "../api";
import Icon from "../components/Icon";
import { ComponentBody } from "./components";
import { containerConfig } from "./filters";

const BODY_HEIGHT: Record<string, number> = { chart: 280, summary: 0, table: 320, pivot: 320, tagcloud: 0, map: 300 };

interface FrameProps {
  component: PageComponent;
  datasetName: string;
  showDataset: boolean;
  attrs: Attribute[] | null;
  baseAttrs: Attribute[] | null;
  refinements: Refinement[];
  linked?: Refinement[];
  /** Replaces the component body (containers). */
  body?: ReactNode;
  /** Extra header buttons (containers: add a component). */
  extraActions?: ReactNode;
  /** Drag handlers for the header, when the page can be edited. */
  onDragStart?: (e: DragEvent) => void;
  onDragEnd?: () => void;
  maximised?: boolean;
  first?: boolean;
  last?: boolean;
  /** Absent where people look but cannot filter. */
  onRefine?: (refs: Refinement[]) => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onMove?: (delta: number) => void;
  onMaximise?: () => void;
  onSnapshot?: () => void;
  onEmbed?: () => void;
  editable?: boolean;
}

/** One item on a page: a title bar with its actions, and the item. */
export default function Frame({ component, datasetName, showDataset, attrs, baseAttrs, refinements, linked, body, extraActions, onDragStart, onDragEnd, maximised, first, last, onRefine, onEdit, onRemove, onMove, onMaximise, onSnapshot, onEmbed, editable = true }: FrameProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const style = getComputedStyle(el);
      setWidth(Math.max(240, el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = maximised ? Math.max(360, window.innerHeight - 220) : BODY_HEIGHT[component.type] || 280;
  return (
    <section className={`frame frame-${component.type}${maximised ? " maximised" : ""}`} aria-label={component.title} data-component-id={component.id}>
      <header className="frame-head" draggable={!!onDragStart && !maximised} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        {onDragStart && !maximised && <span className="drag-handle" title="Drag to move" aria-hidden="true"><Icon name="grip" size={14} /></span>}
        <h3 title={component.title}>{component.title}</h3>
        {showDataset && component.dataset_id && <span className="frame-ds">{datasetName}</span>}
        <span className="frame-actions">
          {!maximised && (
            <>
              {editable && <>
              {extraActions}
              <button className="icon-btn" onClick={() => onMove?.(-1)} disabled={first} title="Move earlier" aria-label="Move earlier"><Icon name="chevronLeft" size={15} /></button>
              <button className="icon-btn" onClick={() => onMove?.(1)} disabled={last} title="Move later" aria-label="Move later"><Icon name="chevronRight" size={15} /></button>
              <button className="icon-btn" onClick={onEdit} title="Edit" aria-label={`Edit ${component.title}`}><Icon name="edit" size={15} /></button>
              </>}
              {onSnapshot && <button className="icon-btn" onClick={onSnapshot} title="Snapshot" aria-label={`Snapshot ${component.title}`}><Icon name="camera" size={15} /></button>}
              {onEmbed && <button className="icon-btn" onClick={onEmbed} title="Embed" aria-label={`Embed ${component.title}`}><Icon name="code" size={15} /></button>}
            </>
          )}
          {onMaximise && <button className="icon-btn" onClick={onMaximise} title={maximised ? "Restore" : "Maximise"} aria-label={maximised ? "Restore" : "Maximise"}>
            <Icon name={maximised ? "shrink" : "expand"} size={15} />
          </button>}
          {!maximised && editable && <button className="icon-btn" onClick={onRemove} title="Remove" aria-label={`Remove ${component.title}`}><Icon name="trash" size={15} /></button>}
        </span>
      </header>
      <div className="frame-body" ref={ref}>
        {body ? body : attrs && baseAttrs ? (
          <ComponentBody component={component} attrs={attrs} baseAttrs={baseAttrs} refinements={refinements} linked={linked}
            width={width} height={height} onRefine={onRefine} />
        ) : (
          <div className="muted small">Loading…</div>
        )}
      </div>
    </section>
  );
}

/** Tabs, or a stacked list, of the components in a container. */
export function ContainerBody({ component, dragging, renderChild, dropZone, tabDrop }: {
  component: PageComponent;
  dragging?: boolean;
  renderChild: (child: PageComponent, tab: number, i: number, list: PageComponent[]) => ReactNode;
  /** Where a dragged item can land, when the page can be edited. */
  dropZone?: (tab: number, empty: boolean) => ReactNode;
  tabDrop?: (tab: number) => { onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } | null;
}) {
  const cfg = containerConfig(component);
  const [active, setActive] = useState(0);
  const tab = Math.min(active, cfg.tabs.length - 1);
  const list = cfg.tabs[tab].components;
  return (
    <div className={`container-body container-style-${cfg.style}`}>
      {cfg.style === "tabs" && (
        <div className="container-bar" role="tablist" aria-label={`${component.title} tabs`}>
          {cfg.tabs.map((t, i) => (
            <button key={i} role="tab" aria-selected={i === tab} className={i === tab ? "active" : ""} onClick={() => setActive(i)}
              onDragOver={(e) => { if (dragging) { setActive(i); tabDrop?.(i)?.onDragOver(e); } }}
              onDrop={(e) => tabDrop?.(i)?.onDrop(e)}>
              {t.title || `Tab ${i + 1}`}{t.components.length ? <span className="muted"> ({t.components.length})</span> : null}
            </button>
          ))}
        </div>
      )}
      <div className="container-list">
        {list.map((c, i) => renderChild(c, tab, i, list))}
        {dropZone?.(tab, list.length === 0)}
      </div>
    </div>
  );
}
