import { useEffect, useState } from "react";
import { api, Preview } from "../api";
import Icon from "./Icon";

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export default function PreviewModal({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.preview(id).then(setData).catch((e) => setError(String(e.message ?? e)));
  }, [id]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-label={`Preview of ${name}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Preview: {name}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {error && <p className="error">{error}</p>}
        {!data && !error && <p className="muted">Loading first 10 rows…</p>}
        {data && (
          <div className="table-scroll">
            <table className="grid">
              <thead>
                <tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i}>{data.columns.map((c) => <td key={c}>{cell(r[c])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
