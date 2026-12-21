import { createContext, ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import Icon from "./Icon";

/** Page title row: title and note on the left, actions on the right, tabs or filters below. */
export function PageHead({ title, sub, left, children, below }: {
  title: ReactNode; sub?: ReactNode; left?: ReactNode; children?: ReactNode; below?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-row">
        {left}
        <h1>{title}</h1>
        {sub !== undefined && <span className="sub">{sub}</span>}
        {children && <div className="page-head-actions">{children}</div>}
      </div>
      {below && <div className="page-head-below">{below}</div>}
    </header>
  );
}

/** A row of tabs drawn as one control. */
export function Seg<T extends string>({ label, items, value, onChange }: {
  label: string;
  items: { id: T; label: ReactNode; disabled?: boolean; title?: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {items.map((i) => (
        <button key={i.id} type="button" role="tab" aria-selected={i.id === value} disabled={i.disabled} title={i.title}
          className={i.id === value ? "active" : ""} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

const PopClose = createContext<() => void>(() => undefined);
/** Closes the popover around this component. */
export const usePopClose = () => useContext(PopClose);

const GAP = 6;
const EDGE = 8;

/**
 * A button that opens a floating panel. The panel sits under the button (above it when there is no
 * room), stays inside the window, and closes on Escape or a click elsewhere.
 */
export function Popover({ button, label, className = "btn", title, disabled, align = "left", pad, width, role = "dialog", panelLabel, children }: {
  button: ReactNode;
  /** Accessible name, when the button shows only an icon. */
  label?: string;
  className?: string;
  title?: string;
  disabled?: boolean;
  align?: "left" | "right";
  pad?: boolean;
  width?: number;
  role?: "dialog" | "menu";
  panelLabel?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = btn.current?.getBoundingClientRect();
      const p = pop.current;
      if (!b || !p) return;
      const w = p.offsetWidth;
      const h = p.scrollHeight + 2;
      const below = window.innerHeight - b.bottom - GAP - EDGE;
      const above = b.top - GAP - EDGE;
      const up = h > below && above > below;
      const maxHeight = Math.max(120, up ? above : below);
      const left = align === "right" ? b.right - w : b.left;
      setAt({
        left: Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE)),
        top: up ? b.top - GAP - Math.min(h, maxHeight) : b.bottom + GAP,
        maxHeight,
      });
    };
    place();
    const ro = new ResizeObserver(place);
    if (pop.current) ro.observe(pop.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const t = e.target as Element;
      if (pop.current?.contains(t) || btn.current?.contains(t)) return;
      // A popover opened from inside this one is drawn elsewhere in the page.
      const other = t.closest?.(".pop");
      if (other && pop.current && (pop.current.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", key, true); };
  }, [open]);

  return (
    <>
      <button ref={btn} type="button" className={`${className}${open ? " open" : ""}`} aria-label={label} title={title}
        aria-haspopup={role} aria-expanded={open} disabled={disabled} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
        {button}
      </button>
      {open && createPortal(
        <div ref={pop} role={role} aria-label={panelLabel ?? label} className={`pop${pad ? " pad" : ""}`}
          onClick={(e) => e.stopPropagation()}
          style={{ width, left: at?.left ?? 0, top: at?.top ?? 0, maxHeight: at?.maxHeight, visibility: at ? "visible" : "hidden" }}>
          <PopClose.Provider value={() => setOpen(false)}>{children}</PopClose.Provider>
        </div>, document.body)}
    </>
  );
}

/** One line in a menu popover. Closes the menu when chosen. */
export function MenuItem({ icon, children, onClick, to, danger, disabled, end }: {
  icon?: string; children: ReactNode; onClick?: () => void; to?: string; danger?: boolean; disabled?: boolean; end?: ReactNode;
}) {
  const close = usePopClose();
  const body = <>{icon && <Icon name={icon} size={16} />}<span>{children}</span>{end !== undefined && <span className="end">{end}</span>}</>;
  const cls = `menu-item${danger ? " danger" : ""}`;
  if (to) return <Link role="menuitem" className={cls} to={to} onClick={close}>{body}</Link>;
  return (
    <button type="button" role="menuitem" className={cls} disabled={disabled} onClick={() => { close(); onClick?.(); }}>{body}</button>
  );
}

/** A centred dialog over the page. */
export function Dialog({ title, onClose, className = "", children, actions }: {
  title: string; onClose: () => void; className?: string; children: ReactNode; actions?: ReactNode;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>, document.body);
}
