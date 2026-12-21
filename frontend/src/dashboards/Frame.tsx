import { DragEvent, ReactNode, useEffect, useState } from "react";
import { Attribute, PageComponent, Refinement } from "../api";
import { useWidth } from "../analyze/useWidth";
import Icon from "../components/Icon";
import { MenuItem, Popover } from "../components/ui";
import { ComponentBody } from "./components";
import { containerConfig } from "./containers";

const HEIGHTS: Record<string, number> = { chart: 280, table: 320, pivot: 320, map: 300 };
const LARGE_MARGIN = 260;

/** What a data set's items need to draw themselves. */
export interface ItemData {
  attrs: Attribute[] | null;
  baseAttrs: Attribute[] | null;
  filters: Refinement[];
  linked: Refinement[];
  onFilter?: (r: Refinement[]) => void;
}

export interface EditActions {
  selected: boolean;
  first: boolean;
  last: boolean;
  onSelect: () => void;
  onMove: (by: number) => void;
  onRemove: () => void;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
}

/** One item on a page: its title, menu and body. */
export default function Frame({ item, data, datasetName, body, large, edit, menu }: {
  item: PageComponent; data: ItemData;
  /** Shown when the dashboard has more than one data set. */
  datasetName?: string;
  /** Takes the place of the usual body, for tabs. */
  body?: ReactNode;
  large?: boolean;
  /** Set while the page is being edited. Clicks then choose the item instead of filtering. */
  edit?: EditActions;
  menu?: ReactNode;
}) {
  const [ref, width] = useWidth(400);
  const [tall, setTall] = useState(() => window.innerHeight);
  useEffect(() => {
    if (!large) return;
    const resize = () => setTall(window.innerHeight);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [large]);
  const height = large ? Math.max(320, tall - LARGE_MARGIN) : HEIGHTS[item.type] ?? 280;
  return (
    <section className={`panel frame frame-${item.type}${edit ? " editing" : ""}${edit?.selected ? " selected" : ""}`} aria-label={item.title} data-component-id={item.id}
      draggable={!!edit} onDragStart={edit?.onDragStart} onDragEnd={edit?.onDragEnd}
      onClick={edit ? (e) => { e.stopPropagation(); edit.onSelect(); } : undefined}>
      <header className="frame-head">
        <h2 title={item.title}>{edit ? <button type="button" aria-label={`Edit ${item.title}`} aria-pressed={edit.selected}>{item.title}</button> : item.title}</h2>
        {datasetName && <span className="muted small">{datasetName}</span>}
        <span className="frame-actions">
          {edit ? (
            <>
              <span className="grip" title="Drag to move"><Icon name="grip" size={15} /></span>
              <Popover className="icon-btn" role="menu" align="right" label={`Move ${item.title}`} button={<Icon name="more" size={17} />}>
                <MenuItem icon="up" disabled={edit.first} onClick={() => edit.onMove(-1)}>Move earlier</MenuItem>
                <MenuItem icon="down" disabled={edit.last} onClick={() => edit.onMove(1)}>Move later</MenuItem>
              </Popover>
              <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); edit.onRemove(); }} title="Remove" aria-label={`Remove ${item.title}`}><Icon name="trash" size={16} /></button>
            </>
          ) : menu}
        </span>
      </header>
      <div className="frame-body" ref={ref}>
        {body ?? (data.attrs && data.baseAttrs ? (
          <ComponentBody component={item} attrs={data.attrs} baseAttrs={data.baseAttrs} refinements={data.filters} linked={data.linked}
            width={width} height={height} onRefine={data.onFilter} />
        ) : <p className="muted small">Loading…</p>)}
      </div>
    </section>
  );
}

/** Tabs, or a stacked list, of the items in a container. */
export function TabsBody({ item, renderItem, onTabOver, onTabDrop, after }: {
  item: PageComponent;
  renderItem: (child: PageComponent, tab: number, index: number, list: PageComponent[]) => ReactNode;
  /** An item is dragged over a tab's name. True opens the tab. */
  onTabOver?: (e: DragEvent, tab: number) => boolean;
  onTabDrop?: (e: DragEvent, tab: number) => void;
  /** Drawn under the items: a place to drop, or a button to add one. */
  after?: (tab: number, empty: boolean) => ReactNode;
}) {
  const cfg = containerConfig(item);
  const [active, setActive] = useState(0);
  const tab = Math.min(active, cfg.tabs.length - 1);
  const list = cfg.tabs[tab].components;
  return (
    <div className="tabs-body">
      {cfg.style === "tabs" && (
        <div className="page-tabs" role="tablist" aria-label={`${item.title} tabs`}>
          {cfg.tabs.map((t, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} className={i === tab ? "active" : ""} onClick={(e) => { e.stopPropagation(); setActive(i); }}
              onDragOver={(e) => { if (onTabOver?.(e, i)) setActive(i); }} onDrop={(e) => onTabDrop?.(e, i)}>
              {t.title || `Tab ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      <div className="tabs-list">
        {list.map((c, i) => renderItem(c, tab, i, list))}
        {!list.length && !after && <p className="chart-empty">Nothing here yet</p>}
        {after?.(tab, !list.length)}
      </div>
    </div>
  );
}
