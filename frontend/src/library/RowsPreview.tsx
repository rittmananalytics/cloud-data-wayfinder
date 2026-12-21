import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Dataset, Preview } from "../api";
import { formatValue } from "../analyze/format";
import Icon from "../components/Icon";
import { Dialog, Seg } from "../components/ui";

const SIZES = ["10", "50", "100", "500"] as const;
type Size = (typeof SIZES)[number];

/** The first rows of a data set, as a table. */
export function RowsTable({ id, limit = 10, onCount }: { id: string; limit?: number; onCount?: (rows: number) => void }) {
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    api.preview(id, limit)
      .then((d) => { if (live) { setData(d); onCount?.(d.rows.length); } })
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, limit]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.rows.length) return <p className="muted">This data set has no rows.</p>;
  return (
    <div className={`table-scroll${loading ? " loading-fade" : ""}`}>
      <table className="list plain" aria-label="First rows">
        <thead><tr>{data.columns.map((c) => <th key={c} className={typeof data.rows[0][c] === "number" ? "num" : undefined}>{c}</th>)}</tr></thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i}>
              {data.columns.map((c) => {
                const v = r[c];
                const text = v !== null && typeof v === "object" ? JSON.stringify(v) : formatValue(v);
                return <td key={c} className={typeof v === "number" ? "num" : undefined} title={text.length > 30 ? text : undefined}>{v === null ? <span className="muted">missing</span> : text}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The first rows across the full window, with a choice of how many. */
export default function RowsPreview({ ds, onClose }: { ds: Pick<Dataset, "id" | "name" | "num_rows" | "num_attributes">; onClose: () => void }) {
  const [size, setSize] = useState<Size>("50");
  const [count, setCount] = useState<number | null>(null);
  const all = ds.num_rows;
  return (
    <Dialog title={`Preview of ${ds.name}`} className="large rows-preview" onClose={onClose}>
      <div className="rows-bar">
        <span className="muted" role="status">
          {count === null ? "Loading…" : all !== null && all > count ? `First ${count.toLocaleString()} of ${all.toLocaleString()} rows` : `All ${count.toLocaleString()} rows`}
          {ds.num_attributes ? `, ${ds.num_attributes} columns` : ""}
        </span>
        <span className="spacer" />
        <Seg<Size> label="Rows to show" value={size} onChange={setSize} items={SIZES.map((id) => ({ id, label: id }))} />
        <Link className="btn" to={`/datasets/${encodeURIComponent(ds.id)}/analyze`}><Icon name="trend" size={16} />Analyze</Link>
      </div>
      <RowsTable id={ds.id} limit={Number(size)} onCount={setCount} />
    </Dialog>
  );
}
