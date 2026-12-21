import { useEffect, useRef, useState } from "react";
import { Dataset, UploadPreview, uploads } from "../api";
import Icon from "../components/Icon";
import type { AddProps } from "../pages/AddDataPage";
import { message } from "./pickers";

type Col = { include: boolean; name: string };

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xlsm,.zip,.gz,.gzip";
const MAX_MB = 30;
const LOCATIONS = ["EU", "US", "europe-west2", "europe-west1", "us-central1", "asia-northeast1"];
const TYPE_NAMES: Record<string, string> = {
  STRING: "Text", INT64: "Whole number", INTEGER: "Whole number", FLOAT64: "Decimal number", FLOAT: "Decimal number", NUMERIC: "Decimal number",
  BOOL: "Yes or no", BOOLEAN: "Yes or no", DATE: "Date", DATETIME: "Date and time", TIMESTAMP: "Date and time", TIME: "Time",
};
const NUMBER = /^(INT|FLOAT|NUMERIC)/;

function niceName(file: string) {
  const s = file.replace(/\.(gz|gzip|zip)$/i, "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Uploaded data";
}
function tableName(name: string) {
  return name.toLowerCase().replace(/[^0-9a-z]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 100);
}

/** Add a data set from a file on the user's computer: choose it, check how it was read, name it. */
export default function AddUpload({ onAdded, onCancel }: AddProps) {
  const [file, setFile] = useState<File | null>(null);
  const [header, setHeader] = useState(true);
  const [skipRows, setSkipRows] = useState(0);
  const [sheet, setSheet] = useState("");
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [cols, setCols] = useState<Col[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [table, setTable] = useState("");
  const [tableTouched, setTableTouched] = useState(false);
  const [location, setLocation] = useState("EU");
  const [reading, setReading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Dataset | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const seq = useRef(0);
  const lastRead = useRef("");
  async function read(f: File, opts: { header: boolean; skip_rows: number; sheet: string }) {
    const mine = ++seq.current;
    setReading(true);
    setError("");
    try {
      const p = await uploads.preview(f, opts);
      if (mine !== seq.current) return;
      lastRead.current = JSON.stringify([opts.header, opts.skip_rows, p.sheet]);
      setPreview(p);
      setSheet(p.sheet);
      setCols(p.columns.map((c) => ({ include: true, name: c.name })));
    } catch (e) {
      if (mine === seq.current) setError(message(e));
    } finally {
      if (mine === seq.current) setReading(false);
    }
  }

  // Read the file again when a reading option changes.
  useEffect(() => {
    if (!preview || !file || lastRead.current === JSON.stringify([header, skipRows, sheet])) return;
    const t = window.setTimeout(() => read(file, { header, skip_rows: skipRows, sheet }), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header, skipRows, sheet]);

  function choose(f: File | undefined) {
    setError("");
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) {
      setError(`The file is larger than ${MAX_MB} MB. Put it in Cloud Storage and add it from there.`);
      return;
    }
    setFile(f);
    setPreview(null);
    setSheet("");
    setSkipRows(0);
    setHeader(true);
    const n = niceName(f.name);
    setName(n);
    setTable(tableName(n));
    setTableTouched(false);
    read(f, { header: true, skip_rows: 0, sheet: "" });
  }

  async function create() {
    if (!file || !preview) return;
    setCreating(true);
    setError("");
    const kept = cols.map((c, i) => ({ ...c, i })).filter((c) => c.include);
    try {
      setCreated(await uploads.create(file, {
        sheet, header, skip_rows: skipRows,
        include: kept.map((c) => c.i), names: kept.map((c) => c.name),
        name: name.trim(), description: description.trim(), table: table.trim(), location,
      }));
    } catch (e) {
      setError(message(e));
    } finally {
      setCreating(false);
    }
  }

  function reset() {
    setFile(null);
    setPreview(null);
    setCreated(null);
    setDescription("");
    setError("");
  }

  const included = cols.filter((c) => c.include).length;
  const setCol = (i: number, patch: Partial<Col>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const picker = <input ref={input} type="file" accept={ACCEPT} aria-label="File to upload" hidden
    onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />;

  if (created) {
    return (
      <section className="add-panel panel" aria-label="This computer">
        <div className="empty" role="status">
          <Icon name="check" size={28} className="ok" />
          <p><strong>{created.name}</strong> is in the Library. Wayfinder is profiling it now.</p>
          <p className="muted small">Saved as table {created.id}</p>
          <div className="row-actions">
            <button type="button" className="btn" onClick={reset}>Add another file</button>
            <button type="button" className="btn primary" onClick={onAdded}>Go to the Library</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="add-panel panel" aria-label="This computer">
      {picker}
      {!preview ? (
        <div className={`upload-drop${over ? " over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]); }}>
          <Icon name="upload" size={28} />
          <p>{reading ? `Reading ${file?.name}…` : "Drop a file here"}</p>
          {!reading && <button type="button" className="btn primary" onClick={() => input.current?.click()}>Choose a file</button>}
          <p className="muted small">Excel (.xlsx), CSV, TSV or TXT, or a ZIP or GZIP holding one delimited file. Up to {MAX_MB} MB.</p>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      ) : (
        <>
          <div className="add-top">
            <Icon name="file" size={22} className="accent" />
            <div>
              <strong>{file?.name}</strong>
              <div className="muted small">{preview.total.toLocaleString()} {preview.total === 1 ? "row" : "rows"}, {included} of {cols.length} columns included</div>
            </div>
            <span className="spacer" />
            <button type="button" className="btn" onClick={() => input.current?.click()}><Icon name="upload" size={16} />Choose another file</button>
          </div>
          <div className="add-upload">
            <div className="upload-options">
              <label className="check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />First row has column names</label>
              <label className="check">
                Skip
                <input type="number" min={0} value={skipRows} aria-label="Rows to skip" onChange={(e) => setSkipRows(Math.max(0, Number(e.target.value) || 0))} />
                rows at the top
              </label>
              {preview.sheets.length > 1 && (
                <label className="check">
                  Sheet
                  <select value={sheet} onChange={(e) => setSheet(e.target.value)}>{preview.sheets.map((s) => <option key={s}>{s}</option>)}</select>
                </label>
              )}
              {reading && <span className="muted small">Reading…</span>}
            </div>
            <div className="upload-preview">
              <table>
                <thead>
                  <tr>
                    {cols.map((c, i) => (
                      <th key={i} className={c.include ? "" : "excluded"}>
                        <div className="th-head">
                          <input type="checkbox" checked={c.include} aria-label={`Include ${c.name}`} onChange={() => setCol(i, { include: !c.include })} />
                          <input className="col-name" value={c.name} aria-label={`Name of column ${i + 1}`} onChange={(e) => setCol(i, { name: e.target.value })} />
                        </div>
                        <span className="col-type">{TYPE_NAMES[preview.columns[i]?.type] ?? preview.columns[i]?.type.toLowerCase()}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r, ri) => (
                    <tr key={ri}>
                      {r.map((v, ci) => (
                        <td key={ci} className={`${cols[ci]?.include ? "" : "excluded"}${NUMBER.test(preview.columns[ci]?.type ?? "") ? " num" : ""}`}>{v ?? ""}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">Untick a column to leave it out. Type over a name to change it.</p>
            <div className="field-pair">
              <label className="field">
                Data set name
                <input value={name} required onChange={(e) => { setName(e.target.value); if (!tableTouched) setTable(tableName(e.target.value)); }} />
              </label>
              <label className="field">
                Description
                <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is one row?" />
              </label>
              <label className="field">
                BigQuery table name
                <input value={table} required onChange={(e) => { setTable(e.target.value); setTableTouched(true); }} />
              </label>
              <label className="field">
                BigQuery location
                <input list="upload-locations" value={location} required onChange={(e) => setLocation(e.target.value)} />
                <datalist id="upload-locations">{LOCATIONS.map((l) => <option key={l} value={l} />)}</datalist>
              </label>
            </div>
          </div>
          <div className="add-foot">
            {error ? <p className="error" role="alert">{error}</p> : <p className="muted">The file is stored as a BigQuery table in your working dataset.</p>}
            <button type="button" className="btn" onClick={onCancel}>Cancel</button>
            <button type="button" className="btn primary" onClick={create}
              disabled={creating || reading || included === 0 || !name.trim() || !table.trim() || cols.some((c) => c.include && !c.name.trim())}>
              {creating ? "Adding…" : "Add data set"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
