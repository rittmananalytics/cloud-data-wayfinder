import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, PageComponent, Project } from "../api";
import Icon from "../components/Icon";
import { newId } from "./refine";

const NEW = "__new__";

/** Saves a chart from Explore's scratchpad to a Discover page, creating the project or page if needed. */
export default function AddToPageDialog({ datasetId, datasetName, title: initialTitle, config, onClose }: {
  datasetId: string; datasetName: string; title: string; config: Record<string, unknown>; onClose: () => void;
}) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [pageId, setPageId] = useState("");
  const [newProject, setNewProject] = useState(datasetName);
  const [newPage, setNewPage] = useState("");
  const [title, setTitle] = useState(initialTitle);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ projectId: number; pageId: number } | null>(null);

  useEffect(() => {
    api.projects().then((list) => {
      setProjects(list);
      const withDs = list.find((p) => p.dataset_ids.includes(datasetId));
      setProjectId(withDs ? String(withDs.id) : list[0] ? String(list[0].id) : NEW);
    }).catch((e) => setError(String(e.message ?? e)));
  }, [datasetId]);

  useEffect(() => {
    if (!projectId || projectId === NEW) { setProject(null); setPageId(NEW); return; }
    api.project(Number(projectId)).then((p) => {
      setProject(p);
      setPageId(p.pages?.[0] ? String(p.pages[0].id) : NEW);
    }).catch((e) => setError(String(e.message ?? e)));
  }, [projectId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let p = project;
      if (projectId === NEW) p = await api.createProject(newProject.trim() || datasetName, "", [datasetId]);
      else if (p && !p.dataset_ids.includes(datasetId)) p = await api.addProjectDataset(p.id, datasetId);
      if (!p) return;
      let page = projectId === NEW ? p.pages?.[0] : p.pages?.find((x) => String(x.id) === pageId);
      if (!page || (projectId !== NEW && pageId === NEW)) page = await api.createPage(p.id, { title: newPage.trim() || "Charts", columns: 2 });
      const component: PageComponent = { id: newId(), type: "chart", title: title.trim() || "Chart", dataset_id: datasetId, span: 1, config };
      await api.updatePage(page.id, { components: [...page.components, component] });
      setDone({ projectId: p.id, pageId: page.id });
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="Add chart to a Discover page" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <h3>Add chart to a Discover page</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {done ? (
          <>
            <p>The chart is on the page.</p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>Stay in Explore</button>
              <Link className="btn primary" to={`/dashboards/${done.projectId}/pages/${done.pageId}`}>Open the page</Link>
            </div>
          </>
        ) : (
          <>
            <label>Chart title<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <div className="row">
              <label>
                Project
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)} disabled={!projects}>
                  {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  <option value={NEW}>New project…</option>
                </select>
              </label>
              {projectId === NEW ? (
                <label>Project name<input value={newProject} onChange={(e) => setNewProject(e.target.value)} required /></label>
              ) : (
                <label>
                  Page
                  <select value={pageId} onChange={(e) => setPageId(e.target.value)}>
                    {(project?.pages ?? []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    <option value={NEW}>New page…</option>
                  </select>
                </label>
              )}
            </div>
            {projectId !== NEW && pageId === NEW && <label>Page title<input value={newPage} onChange={(e) => setNewPage(e.target.value)} placeholder="Charts" /></label>}
            {project && !project.dataset_ids.includes(datasetId) && <p className="muted small">{datasetName} will be added to the project.</p>}
            {error && <p className="error small">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn primary" disabled={busy || !projects}>Add to page</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
