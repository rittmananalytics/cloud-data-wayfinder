import { useEffect, useState } from "react";
import { Paged, SourceProject } from "../api";

export const message = (e: unknown) => String((e as Error)?.message ?? e);

/** Rows shown at once in a picker list; the filter narrows the rest. */
export const SHOW = 300;

/** Loads a list one page at a time. The first page shows at once; later pages are appended as they arrive. */
export function usePaged<T>(load: ((token: string) => Promise<Paged<T>>) | null, key: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setItems(null);
    setError("");
    if (!load) return;
    let live = true;
    setLoading(true);
    (async () => {
      let token = "";
      let all: T[] = [];
      try {
        do {
          const page = await load(token);
          if (!live) return;
          all = [...all, ...page.items];
          setItems(all);
          token = page.next_page_token;
        } while (token);
      } catch (e) {
        if (live) {
          setItems(all);
          setError(message(e));
        }
      }
      if (live) setLoading(false);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { items, loading, error };
}

export function matches(text: string, filter: string) {
  return text.toLowerCase().includes(filter.trim().toLowerCase());
}

export function ListStatus({ total, shown, loading, noun }: { total: number | null; shown: number; loading: boolean; noun: string }) {
  if (total === null) return <p className="muted small picker-status">Loading {noun}s…</p>;
  return (
    <p className="muted small picker-status">
      {total === 0 && !loading ? `No ${noun}s found` : `${total.toLocaleString()} ${noun}${total === 1 ? "" : "s"}`}
      {loading && total > 0 && " so far, loading more…"}
      {shown < total && `. Showing ${shown}, type to narrow.`}
    </p>
  );
}

/** A Google Cloud project ID, including domain-scoped IDs such as example.com:project. */
const PROJECT_ID = /^([a-z0-9.-]+:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const PROJECTS_SHOWN = 100;

/** Choose a project: type to filter the projects you can access, or type any project ID. */
export function ProjectPicker({ projects, project, onChoose }: {
  projects: { items: SourceProject[] | null; loading: boolean; error: string };
  project: string;
  onChoose: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const all = projects.items ?? [];
  const found = all.filter((p) => matches(p.id, text) || matches(p.name, text));
  const shown = found.slice(0, PROJECTS_SHOWN);
  const typed = text.trim();
  const canUseTyped = PROJECT_ID.test(typed) && !all.some((p) => p.id === typed);
  const current = all.find((p) => p.id === project);

  function choose(id: string) {
    onChoose(id);
    setText("");
    setOpen(false);
  }

  function key(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive(Math.min(active + 1, shown.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
    if (e.key === "Escape") { setOpen(false); setText(""); }
    if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) choose(shown[active].id);
      else if (canUseTyped) choose(typed);
    }
  }

  return (
    <div className="project-picker">
      <label>
        Project
        <input role="combobox" aria-label="Project" aria-expanded={open} aria-controls="project-options" autoComplete="off"
          value={open ? text : project + (current?.name && current.name !== project ? ` (${current.name})` : "")}
          placeholder={project || "Type a project ID"}
          onFocus={() => { setOpen(true); setText(""); setActive(0); }}
          onBlur={() => setOpen(false)}
          onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); }}
          onKeyDown={key} />
      </label>
      {open && (
        <div className="project-options" onMouseDown={(e) => e.preventDefault()}>
          <ul id="project-options" role="listbox" aria-label="Projects" className="picker-list short">
            {shown.map((p, i) => (
              <li key={p.id} role="option" aria-selected={p.id === project}>
                <button type="button" tabIndex={-1} className={`picker-row${i === active ? " chosen" : ""}`}
                  onMouseEnter={() => setActive(i)} onClick={() => choose(p.id)}>
                  <span className="picker-name">{p.id}</span>
                  {p.name && p.name !== p.id && <span className="muted small">{p.name}</span>}
                  {p.source && <span className="source-badge">Source</span>}
                </button>
              </li>
            ))}
            {canUseTyped && (
              <li role="option" aria-selected={false}>
                <button type="button" tabIndex={-1} className="picker-row" onClick={() => choose(typed)}>
                  Use project <strong>{typed}</strong>
                </button>
              </li>
            )}
          </ul>
          <p className="muted small picker-status">
            {projects.items === null ? "Loading projects…"
              : typed ? `${found.length.toLocaleString()} of ${all.length.toLocaleString()} projects match`
                : `${all.length.toLocaleString()} project${all.length === 1 ? "" : "s"}`}
            {projects.loading && projects.items !== null && ", loading more…"}
            {found.length > PROJECTS_SHOWN && `. Showing ${PROJECTS_SHOWN}, type to narrow`}
            {". "}You can also type the ID of a project that is not listed.
          </p>
          {projects.error && <p className="picker-error" role="status">{projects.error}</p>}
        </div>
      )}
    </div>
  );
}
