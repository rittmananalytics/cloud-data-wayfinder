import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, Attribute, Dataset, Project, ProjectLink } from "../api";
import Icon from "../components/Icon";
import { formatCount } from "../api";

const KEY_KINDS = ["string", "number", "date", "boolean"];

/** Picks two data sets of the project and an attribute of each to link them on. */
function LinkEditor({ project, attrsFor, busy, onAdd }: {
  project: Project; attrsFor: (id: string) => Attribute[] | null; busy: boolean; onAdd: (l: ProjectLink) => void;
}) {
  const ready = project.datasets.filter((d) => d.status === "ready");
  const [left, setLeft] = useState(ready[0]?.id ?? "");
  const [right, setRight] = useState(ready[1]?.id ?? "");
  const keys = (id: string) => (attrsFor(id) ?? []).filter((a) => KEY_KINDS.includes(a.kind)).map((a) => a.name);
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  // Suggest the first attribute name the two data sets share.
  const common = useMemo(() => {
    const l = leftKeys.find((a) => rightKeys.some((b) => b.toLowerCase() === a.toLowerCase()));
    return l ? [l, rightKeys.find((b) => b.toLowerCase() === l.toLowerCase())!] : ["", ""];
  }, [leftKeys.join("|"), rightKeys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [la, setLa] = useState("");
  const [ra, setRa] = useState("");
  useEffect(() => {
    setLa(common[0]);
    setRa(common[1]);
  }, [common]);
  const name = (id: string) => ready.find((d) => d.id === id)?.name ?? id;
  return (
    <div className="link-editor">
      <div className="link-end">
        <select value={left} onChange={(e) => setLeft(e.target.value)} aria-label="First data set">
          {ready.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={la} onChange={(e) => setLa(e.target.value)} aria-label={`Key in ${name(left)}`}>
          <option value="">Key…</option>
          {leftKeys.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <Icon name="link" size={16} />
      <div className="link-end">
        <select value={right} onChange={(e) => setRight(e.target.value)} aria-label="Second data set">
          {ready.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={ra} onChange={(e) => setRa(e.target.value)} aria-label={`Key in ${name(right)}`}>
          <option value="">Key…</option>
          {rightKeys.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <button className="btn" disabled={busy || !la || !ra || left === right}
        onClick={() => onAdd({ left_dataset: left, left_attribute: la, right_dataset: right, right_attribute: ra })}>Link</button>
    </div>
  );
}

/** Lists a project's data sets, with links to Explore and Transform, adds or removes them, and links them. */
export default function ProjectDatasetsDialog({ project, attrsFor, onClose, onChanged }: {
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

  const available = all.filter((d) => !project.dataset_ids.includes(d.id));
  const links = project.links ?? [];
  const nameOf = (id: string) => project.datasets.find((d) => d.id === id)?.name ?? id;
  const readyCount = project.datasets.filter((d) => d.status === "ready").length;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Project data sets" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Data sets in {project.name}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <ul className="project-ds-list">
          {project.datasets.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.name}</strong>
                <span className="muted small"> {d.id} · {formatCount(d.num_rows)} records{d.status !== "ready" ? ` · ${d.status}` : ""}</span>
              </div>
              <span className="project-ds-actions">
                <Link to={`/datasets/${encodeURIComponent(d.id)}/explore`} className="small">Explore</Link>
                <Link to={`/datasets/${encodeURIComponent(d.id)}/transform`} className="small">Transform</Link>
                <button className="link danger small" disabled={busy} onClick={() => run(() => api.removeProjectDataset(project.id, d.id))}>Remove</button>
              </span>
            </li>
          ))}
          {!project.datasets.length && <li className="muted">No data sets yet.</li>}
        </ul>
        <div className="row ds-add-row">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Data set to add">
            <option value="">Add a data set…</option>
            {available.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.id})</option>)}
          </select>
          <button className="btn primary" disabled={!pick || busy} onClick={() => run(() => api.addProjectDataset(project.id, pick))}>Add</button>
        </div>
        <h4 className="links-head">Links</h4>
        <ul className="project-ds-list project-links" aria-label="Links between data sets">
          {links.map((l, i) => (
            <li key={i}>
              <span>
                <strong>{nameOf(l.left_dataset)}</strong>.{l.left_attribute} <Icon name="link" size={13} /> <strong>{nameOf(l.right_dataset)}</strong>.{l.right_attribute}
              </span>
              <button className="link danger small" disabled={busy}
                onClick={() => run(() => api.setProjectLinks(project.id, links.filter((_, j) => j !== i)))}>Remove link</button>
            </li>
          ))}
          {!links.length && <li className="muted small">No links. Link two data sets on a shared key so that refining one also refines the other.</li>}
        </ul>
        {readyCount >= 2 ? (
          <LinkEditor project={project} attrsFor={attrsFor} busy={busy}
            onAdd={(l) => run(() => api.setProjectLinks(project.id, [...links, l]))} />
        ) : <p className="muted small">Add a second data set to link them.</p>}
        {error && <p className="error small">{error}</p>}
        <p className="muted small">Each component on a page uses one data set. Refinements apply to the components that share its data set, and to linked data sets through the link key.</p>
      </div>
    </div>
  );
}
