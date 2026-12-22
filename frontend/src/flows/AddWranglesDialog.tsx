import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Flow, PublishedWrangle } from "../api";
import Icon from "../components/Icon";
import { errorText } from "./words";

/** Choose published wrangles to add to a flow. */
export default function AddWranglesDialog({ flow, onClose, onAdded }: {
  flow: Flow; onClose: () => void; onAdded: (f: Flow) => void;
}) {
  const [all, setAll] = useState<PublishedWrangle[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.publishedWrangles().then(setAll).catch((e) => setError(errorText(e)));
  }, []);

  const inFlow = new Set(flow.steps.map((s) => s.table));
  const free = (all ?? []).filter((w) => !inFlow.has(w.table));
  const shown = free.filter((w) => `${w.name} ${w.source}`.toLowerCase().includes(filter.trim().toLowerCase()));

  async function add() {
    setBusy(true);
    setError("");
    try {
      onAdded(await api.addFlowSteps(flow.id, picked));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Add wrangles" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Add wrangles</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {all && !free.length ? (
          <p className="muted">
            {all.length ? "All your published wrangles are in this flow." : "You have no published wrangles yet."}{" "}
            Open a data set in Wrangle, add steps and choose Publish. <Link to="/">Go to the Library</Link>
          </p>
        ) : (
          <>
            {free.length > 8 && <input aria-label="Filter wrangles" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} />}
            <div className="flow-pick" role="group" aria-label="Published wrangles">
              {!all && !error && <p className="muted small">Loading…</p>}
              {shown.map((w) => (
                <label key={w.table} className="check">
                  <input type="checkbox" checked={picked.includes(w.table)} aria-label={w.name}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, w.table] : picked.filter((t) => t !== w.table))} />
                  <Icon name="recipe" size={16} />
                  <span className="flow-pick-name" title={w.table}>{w.name}</span>
                  <span className="muted flow-pick-from">from {w.source}</span>
                </label>
              ))}
              {all && !shown.length && <p className="muted small">No wrangles match.</p>}
            </div>
            <p className="muted small">A wrangle that reads the output of another one starts after it. You can change the order later.</p>
          </>
        )}
        {error && <p className="error small">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !picked.length} onClick={add}>Add {picked.length || ""}</button>
        </div>
      </div>
    </div>
  );
}
