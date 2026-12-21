import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, Attribute, Dataset, formatCount, Project, ProjectLink } from "../api";
import Icon from "../components/Icon";
import { Dialog } from "../components/ui";

const KEY_KINDS = ["string", "number", "date", "boolean"];

/** Picks two data sets and the column that joins them. */
function JoinForm({ project, attrsFor, busy, onAdd }: {
  project: Project; attrsFor: (id: string) => Attribute[] | null; busy: boolean; onAdd: (l: ProjectLink) => void;
}) {
  const ready = project.datasets.filter((d) => d.status === "ready");
  const [left, setLeft] = useState(ready[0]?.id ?? "");
  const [right, setRight] = useState(ready[1]?.id ?? "");
  const keys = (id: string) => (attrsFor(id) ?? []).filter((a) => KEY_KINDS.includes(a.kind)).map((a) => a.name);
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  // Start with the first column name that both data sets have.
  const common = useMemo(() => {
    const l = leftKeys.find((a) => rightKeys.some((b) => b.toLowerCase() === a.toLowerCase()));
    return l ? [l, rightKeys.find((b) => b.toLowerCase() === l.toLowerCase())!] : ["", ""];
  }, [leftKeys.join("|"), rightKeys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [la, setLa] = useState("");
  const [ra, setRa] = useState("");
  useEffect(() => { setLa(common[0]); setRa(common[1]); }, [common]);

  const end = (which: "First" | "Second", id: string, setId: (v: string) => void, column: string, setColumn: (v: string) => void, columns: string[]) => (
    <div className="join-end">
      <select value={id} onChange={(e) => setId(e.target.value)} aria-label={`${which} data set`}>
        {ready.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <select value={column} onChange={(e) => setColumn(e.target.value)} aria-label={`Column in the ${which.toLowerCase()} data set`}>
        <option value="">Choose a column</option>
        {columns.map((a) => <option key={a} value={a}>{a}</option>)}
      </select>
    </div>
  );
  return (
    <div className="join-form">
      {end("First", left, setLeft, la, setLa, leftKeys)}
      <Icon name="link" size={16} />
      {end("Second", right, setRight, ra, setRa, rightKeys)}
      <button type="button" className="btn" disabled={busy || !la || !ra || left === right}
        onClick={() => onAdd({ left_dataset: left, left_attribute: la, right_dataset: right, right_attribute: ra })}>Join</button>
    </div>
  );
}

/** Adds data sets to a dashboard, takes them off, and joins them. */
function DataDialog({ project, attrsFor, onClose, onChanged }: {
  project: Project; attrsFor: (id: string) => Attribute[] | null; onClose: () => void; onChanged: (p: Project) => void;
}) {
  const [all, setAll] = useState<Dataset[]>([]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.search({ sort: "name" }).then((r) => setAll(r.items.filter((d) => d.status === "ready"))).catch((e) => setError(String(e.message ?? e)));
  }, []);

  async function run(fn: () => Promise<Project>) {
    setBusy(true);
    setError("");
    try {
      onChanged(await fn());
      setPick("");
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  }
  const links = project.links ?? [];
  const nameOf = (id: string) => project.datasets.find((d) => d.id === id)?.name ?? id;
  const ready = project.datasets.filter((d) => d.status === "ready").length;
  return (
    <Dialog title="Data on this dashboard" className="data-dialog" onClose={onClose} actions={<button type="button" className="btn primary" onClick={onClose}>Done</button>}>
      <ul className="line-list" aria-label="Data sets on this dashboard">
        {project.datasets.map((d) => (
          <li key={d.id}>
            <div>
              <strong>{d.name}</strong>
              <span className="muted small">{formatCount(d.num_rows)} rows{d.status !== "ready" ? `, ${d.status}` : ""}</span>
            </div>
            <Link to={`/datasets/${encodeURIComponent(d.id)}/analyze`} className="link small">Analyze</Link>
            <Link to={`/datasets/${encodeURIComponent(d.id)}/wrangle`} className="link small">Wrangle</Link>
            <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove ${d.name}`} title="Take off this dashboard"
              onClick={() => run(() => api.removeProjectDataset(project.id, d.id))}><Icon name="trash" size={15} /></button>
          </li>
        ))}
        {!project.datasets.length && <li className="muted">No data sets yet.</li>}
      </ul>
      <div className="add-line">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Data set to add">
          <option value="">Choose a data set to add</option>
          {all.filter((d) => !project.dataset_ids.includes(d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <button type="button" className="btn" disabled={!pick || busy} onClick={() => run(() => api.addProjectDataset(project.id, pick))}>Add</button>
      </div>
      <h3>Joins</h3>
      <p className="muted small">Join two data sets on a column they share. A filter on one then also filters the other.</p>
      <ul className="line-list" aria-label="Joins">
        {links.map((l, i) => (
          <li key={i}>
            <div className="join-text">
              <strong>{nameOf(l.left_dataset)}</strong><span className="muted">{l.left_attribute}</span>
              <span className="join-line" />
              <span className="muted">{l.right_attribute}</span><strong>{nameOf(l.right_dataset)}</strong>
            </div>
            <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove the join between ${nameOf(l.left_dataset)} and ${nameOf(l.right_dataset)}`}
              onClick={() => run(() => api.setProjectLinks(project.id, links.filter((_, j) => j !== i)))}><Icon name="trash" size={15} /></button>
          </li>
        ))}
      </ul>
      {ready >= 2 ? <JoinForm project={project} attrsFor={attrsFor} busy={busy} onAdd={(l) => run(() => api.setProjectLinks(project.id, [...links, l]))} />
        : <p className="muted small">Add a second data set to join them.</p>}
      {error && <p className="inline-error">{error}</p>}
    </Dialog>
  );
}

/** The dashboard's data sets and joins in the edit panel. */
export default function DataSection({ project, attrsFor, onChanged }: {
  project: Project; attrsFor: (id: string) => Attribute[] | null; onChanged: (p: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const links = project.links ?? [];
  const nameOf = (id: string) => project.datasets.find((d) => d.id === id)?.name ?? id;
  const joined = new Set(links.flatMap((l) => [l.left_dataset, l.right_dataset]));
  return (
    <section className="edit-section" aria-label="Data on this dashboard">
      <h2>Data on this dashboard</h2>
      <ul className="data-lines">
        {links.map((l, i) => (
          <li key={i} className="join-text">
            <strong>{nameOf(l.left_dataset)}</strong><span className="join-line" /><span className="muted small">{l.left_attribute}</span><span className="join-line" /><strong>{nameOf(l.right_dataset)}</strong>
          </li>
        ))}
        {project.datasets.filter((d) => !joined.has(d.id)).map((d) => <li key={d.id}><strong>{d.name}</strong></li>)}
      </ul>
      <button type="button" className="btn small ghost start" onClick={() => setOpen(true)}><Icon name="link" size={15} />Add or join data</button>
      {open && <DataDialog project={project} attrsFor={attrsFor} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </section>
  );
}
