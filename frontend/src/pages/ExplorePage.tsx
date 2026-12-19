import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, DatasetDetail, formatCount } from "../api";

// Placeholder until the Explore step is built: shows the dataset header and attribute list.
export default function ExplorePage() {
  const { id = "" } = useParams();
  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e)));
  }, [id]);

  if (error) return <div className="page-message error">{error}</div>;
  if (!ds) return <div className="page-message">Loading…</div>;
  return (
    <div className="explore-placeholder">
      <Link to="/">← Catalog</Link>
      <h1>{ds.name}</h1>
      <p className="muted">
        {formatCount(ds.sample_rows)} of {formatCount(ds.num_rows)} records sampled · {ds.num_attributes} attributes
      </p>
      <p>Explore is built in step 2. Attributes by information potential:</p>
      <ol>
        {[...ds.attributes]
          .sort((a, b) => b.information_potential - a.information_potential)
          .map((a) => (
            <li key={a.name}>
              {a.name} <span className="muted">({a.kind}, {a.information_potential.toFixed(2)})</span>
            </li>
          ))}
      </ol>
    </div>
  );
}
