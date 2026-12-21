import { ReactNode } from "react";
import { plural, TransformStep } from "../api";
import Icon from "../components/Icon";

/** The script as a route: the source first, then each step in order, then the result. */
export default function Steps({ source, sourceNote, steps, labels, effects, bad, editing, previewing, busy, canUndo, sqlShown, onUndo, onSql, onEdit, canEdit, onMove, onDelete, add, children }: {
  source: string;
  sourceNote: string;
  steps: TransformStep[];
  labels: string[];
  effects: Record<number, string>;
  bad: number | null;
  editing?: number;
  previewing: boolean;
  busy: boolean;
  canUndo: boolean;
  sqlShown: boolean;
  onUndo: () => void;
  onSql: () => void;
  onEdit: (i: number) => void;
  canEdit: (s: TransformStep) => boolean;
  onMove: (i: number, by: -1 | 1) => void;
  onDelete: (i: number) => void;
  /** The control that adds a step, at the end of the route. */
  add: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside className="panel steps" aria-label="Steps">
      <div className="steps-head">
        <h2>Steps</h2>
        <button type="button" className="icon-btn" onClick={onUndo} disabled={!canUndo || busy} aria-label="Undo" title="Undo the last change"><Icon name="undo" size={17} /></button>
        <button type="button" className={`icon-btn${sqlShown ? " on" : ""}`} onClick={onSql} aria-pressed={sqlShown} aria-label={sqlShown ? "Hide SQL" : "Show SQL"} title={sqlShown ? "Hide SQL" : "Show SQL"}><Icon name="code" size={17} /></button>
      </div>
      <div className="steps-route">
        <div className="step source"><span className="stop-dot" />
          <div className="step-text"><strong>{source}</strong><span className="muted small">{sourceNote}</span></div>
        </div>
        <ol className="step-list" aria-label="Steps in order">
          {steps.map((s, i) => (
            <li key={i} className={`step${i === bad ? " bad" : ""}${editing === i ? " editing" : ""}`}>
              <span className="stop-dot" />
              <div className="step-text">
                {canEdit(s)
                  ? <button type="button" className="step-label" onClick={() => onEdit(i)} title="Change this step">{labels[i] ?? s.kind}</button>
                  : <span className="step-label">{labels[i] ?? s.kind}</span>}
                {effects[i] && <span className="muted small">{effects[i]}</span>}
                {i === bad && <span className="error small">This step fails.</span>}
              </div>
              <div className="step-tools">
                <button type="button" className="icon-btn" onClick={() => onMove(i, -1)} disabled={i === 0 || busy} aria-label="Move up"><Icon name="up" size={14} /></button>
                <button type="button" className="icon-btn" onClick={() => onMove(i, 1)} disabled={i === steps.length - 1 || busy} aria-label="Move down"><Icon name="down" size={14} /></button>
                <button type="button" className="icon-btn" onClick={() => onDelete(i)} disabled={busy} aria-label="Delete step"><Icon name="trash" size={14} /></button>
              </div>
            </li>
          ))}
          {previewing && <li className="step preview"><span className="stop-dot" /><div className="step-text"><strong>New step</strong><span className="muted small">Previewed in the grid</span></div></li>}
        </ol>
        <div className="step add"><span className="stop-dot"><Icon name="plus" size={12} /></span>{add}</div>
      </div>
      <div className="steps-foot">{children}</div>
    </aside>
  );
}

export const rowsText = (n: number) => plural(n, "row");
