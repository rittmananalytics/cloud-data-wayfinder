import { useEffect, useState } from "react";
import { api, Dataset, Preview } from "../api";
import Icon from "../components/Icon";
import Seg from "../components/Seg";

const SIZES = ["10", "50", "100", "500"] as const;
type Size = (typeof SIZES)[number];

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** The first rows of a data set, with a choice of how many. */
export default function PreviewModal({ ds, onClose }: {
  ds: Pick<Dataset, "id" | "name" | "num_rows" | "num_attributes">; onClose: () => void;
}) {
  const [size, setSize] = useState<Size>("10");
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    api.preview(ds.id, Number(size))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [ds.id, size]);

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);

  const count = data?.rows.length ?? 0;
  const more = ds.num_rows !== null && ds.num_rows > count;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-label={`Preview of ${ds.name}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Preview: {ds.name}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="preview-bar">
          <span className="muted small" role="status">
            {!data ? "Loading…" : more ? `First ${count.toLocaleString()} of ${ds.num_rows!.toLocaleString()} rows` : `All ${count.toLocaleString()} rows`}
            {ds.num_attributes ? `, ${ds.num_attributes} columns` : ""}
          </span>
          <span className="muted small">Rows to show</span>
          <Seg<Size> label="Rows to show" value={size} onChange={setSize} items={SIZES.map((id) => ({ id, label: id }))} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {data && (
          <div className={`table-scroll preview-rows${loading ? " loading-fade" : ""}`}>
            <table className="grid" aria-label="First rows">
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
