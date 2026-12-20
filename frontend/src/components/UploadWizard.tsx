import { useEffect, useRef, useState } from "react";
import { Dataset, UploadPreview, uploads } from "../api";
import Icon from "./Icon";

type Step = "browse" | "preview" | "create" | "done";
type Col = { include: boolean; name: string };

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xlsm,.zip,.gz,.gzip";
const MAX_MB = 30;
const LOCATIONS = ["EU", "US", "europe-west2", "europe-west1", "us-central1", "asia-northeast1"];
const message = (e: unknown) => String((e as Error)?.message ?? e);

function baseName(file: string) {
  return file.replace(/\.(gz|gzip|zip)$/i, "").replace(/\.[^.]+$/, "");
}
function niceName(file: string) {
  const s = baseName(file).replace(/[_-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Uploaded data";
}
function tableName(name: string) {
  return name.toLowerCase().replace(/[^0-9a-z]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 100);
}

const STEPS: { id: Step; label: string }[] = [
  { id: "browse", label: "Choose file" },
  { id: "preview", label: "Preview" },
  { id: "create", label: "Create" },
];

/** Add a data set from a file on the user's computer: choose, preview, create. */
export default function UploadWizard({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>("browse");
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Dataset | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-read the file when a read option changes on the Preview step.
  const loadSeq = useRef(0);
  async function load(f: File, opts: { header: boolean; skip_rows: number; sheet: string }) {
    const seq = ++loadSeq.current;
    setBusy(true);
    setError("");
    try {
      const p = await uploads.preview(f, opts);
      if (seq !== loadSeq.current) return;
      setPreview(p);
      setSheet(p.sheet);
      setCols(p.columns.map((c) => ({ include: true, name: c.name })));
      setStep("preview");
    } catch (e) {
      if (seq === loadSeq.current) setError(message(e));
    } finally {
      if (seq === loadSeq.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (step === "preview" && file) {
      const t = window.setTimeout(() => load(file, { header, skip_rows: skipRows, sheet }), 250);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header, skipRows, sheet]);

  function choose(f: File | undefined) {
    setError("");
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) {
      setError(`The file is larger than ${MAX_MB} MB. Put it in Cloud Storage and add it from the Cloud Storage files tab.`);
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
  }

  async function create() {
    if (!file || !preview) return;
    setBusy(true);
    setError("");
    const kept = cols.map((c, i) => ({ ...c, i })).filter((c) => c.include);
    try {
      const ds = await uploads.create(file, {
        sheet, header, skip_rows: skipRows,
        include: kept.map((c) => c.i), names: kept.map((c) => c.name),
        name: name.trim(), description: description.trim(), table: table.trim(), location,
      });
      setCreated(ds);
      setStep("done");
      onAdded();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStep("browse");
    setFile(null);
    setPreview(null);
    setCreated(null);
    setDescription("");
    setError("");
  }

  const included = cols.filter((c) => c.include).length;
  const allIncluded = cols.length > 0 && included === cols.length;

  if (step === "done" && created) {
    return (
      <div className="upload-done" role="status">
        <Icon name="check" size={28} />
        <p><strong>{created.name}</strong> was added to the catalog. Wayfinder is profiling it now.</p>
        <p className="muted small">Saved as table {created.id}.</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={reset}>Add another data set</button>
          <button type="button" className="btn primary" onClick={onClose}>Return to Catalog</button>
        </div>
      </div>
    );
  }

  return (
    <div className="upload-wizard">
      <ol className="wizard-steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.id} className={s.id === step ? "current" : STEPS.findIndex((x) => x.id === step) > i ? "done" : ""}
            aria-current={s.id === step ? "step" : undefined}>
            <span className="num">{i + 1}</span> {s.label}
          </li>
        ))}
      </ol>

      {step === "browse" && (
        <div
          className="upload-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); choose(e.dataTransfer.files[0]); }}
        >
          <Icon name="upload" size={28} />
          <p>Drop a file here or <button type="button" className="link" onClick={() => inputRef.current?.click()}>browse</button></p>
          <input ref={inputRef} type="file" accept={ACCEPT} aria-label="File to upload" hidden
            onChange={(e) => choose(e.target.files?.[0])} />
          {file
            ? <p className="chosen-file"><strong>{file.name}</strong> <span className="muted">({(file.size / 1024).toFixed(0)} KB)</span></p>
            : <p className="muted small">Excel (.xlsx), CSV, TSV or TXT, or a ZIP or GZIP file holding one delimited file. Up to {MAX_MB} MB.</p>}
        </div>
      )}

      {step === "preview" && preview && (
        <>
          <div className="upload-options">
            <label className="check">
              <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
              My data includes a header row
            </label>
            <label>
              Rows to skip
              <input type="number" min={0} value={skipRows} onChange={(e) => setSkipRows(Math.max(0, Number(e.target.value) || 0))} />
            </label>
            {preview.sheets.length > 1 && (
              <label>
                Sheet
                <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
                  {preview.sheets.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={allIncluded}
                onChange={() => setCols(cols.map((c) => ({ ...c, include: !allIncluded })))} />
              Include all attributes
            </label>
          </div>
          <p className="muted small">
            {preview.total.toLocaleString()} records, {included} of {cols.length} attributes included.
            Untick an attribute to leave it out. Click a header to rename it.
          </p>
          <div className="upload-preview">
            <table>
              <thead>
                <tr>
                  {cols.map((c, i) => (
                    <th key={i} className={c.include ? "" : "excluded"}>
                      <div className="th-head">
                        <input type="checkbox" checked={c.include} aria-label={`Include ${c.name}`}
                          onChange={() => setCols(cols.map((x, j) => (j === i ? { ...x, include: !x.include } : x)))} />
                        <input className="col-name" value={c.name} aria-label={`Name of column ${i + 1}`}
                          onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                      </div>
                      <span className="col-type">{preview.columns[i]?.type.toLowerCase()}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((v, ci) => <td key={ci} className={cols[ci]?.include ? "" : "excluded"}>{v ?? ""}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {step === "create" && (
        <>
          <label>
            Name
            <input value={name} required autoFocus onChange={(e) => {
              setName(e.target.value);
              if (!tableTouched) setTable(tableName(e.target.value));
            }} />
          </label>
          <label>
            Description (optional)
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="row">
            <label>
              Table name
              <input value={table} required onChange={(e) => { setTable(e.target.value); setTableTouched(true); }} />
            </label>
            <label className="narrow">
              BigQuery location
              <input list="upload-locations" value={location} onChange={(e) => setLocation(e.target.value)} required />
              <datalist id="upload-locations">{LOCATIONS.map((l) => <option key={l} value={l} />)}</datalist>
            </label>
          </div>
          <p className="muted small">The data is loaded into a new BigQuery table in your Wayfinder working data set. If a table with this name exists, enter a different name.</p>
        </>
      )}

      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        {step !== "browse" && (
          <button type="button" className="btn" disabled={busy} onClick={() => { setError(""); setStep(step === "create" ? "preview" : "browse"); }}>
            Back
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {step === "browse" && (
          <button type="button" className="btn primary" disabled={!file || busy}
            onClick={() => file && load(file, { header, skip_rows: skipRows, sheet })}>
            {busy ? "Reading…" : "Next"}
          </button>
        )}
        {step === "preview" && (
          <button type="button" className="btn primary" disabled={busy || included === 0 || cols.some((c) => c.include && !c.name.trim())}
            onClick={() => { setError(""); setStep("create"); }}>
            Next
          </button>
        )}
        {step === "create" && (
          <button type="button" className="btn primary" disabled={busy || !name.trim() || !table.trim()} onClick={create}>
            {busy ? "Creating…" : "Create"}
          </button>
        )}
      </div>
    </div>
  );
}
