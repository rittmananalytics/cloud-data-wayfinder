import { useCallback, useEffect, useRef, useState } from "react";
import { api, Page, Project } from "../api";
import { flatComponents } from "./containers";

type PagePatch = Partial<Pick<Page, "title" | "columns" | "components">>;
type SaveState = "" | "saving" | "saved";

const SAVE_DELAY_MS = 350;
const UNDO_LIMIT = 50;
/** Settings changed closer together than this, such as while typing, are undone together. */
const UNDO_TOGETHER_MS = 800;

/** The items on a page and their order. Adding, moving or removing one is always its own step to undo. */
const itemsOf = (page: Page) => flatComponents(page.components).map((c) => c.id).join();

/**
 * A dashboard and its pages. Changes show at once and are saved a moment later, one request
 * at a time, so a slow answer never undoes a newer change.
 */
export function useDashboard(projectId: number) {
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState<SaveState>("");
  const [undoable, setUndoable] = useState(0);
  const waiting = useRef(new Map<number, PagePatch>());
  const timer = useRef<number | undefined>(undefined);
  const running = useRef(false);
  const history = useRef<{ page: Page; at: number; settings: boolean }[]>([]);
  const latest = useRef(project);
  latest.current = project;

  const fail = useCallback((e: unknown) => setError(String((e as Error).message ?? e)), []);
  const load = useCallback(() => { api.project(projectId).then(setProject).catch(fail); }, [projectId, fail]);
  useEffect(load, [load]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (running.current) return;
    running.current = true;
    try {
      while (waiting.current.size) {
        const [id, patch] = waiting.current.entries().next().value!;
        waiting.current.delete(id);
        await api.updatePage(id, patch);
      }
      setSaving("saved");
    } catch (e) {
      waiting.current.clear();
      setSaving("");
      fail(e);
      load();
    } finally {
      running.current = false;
    }
  }, [fail, load]);
  // Leaving the dashboard saves what is still waiting.
  useEffect(() => () => { flush(); }, [flush]);

  const put = useCallback((page: Page, patch: PagePatch) => {
    const next = { ...page, ...patch };
    const cur = latest.current;
    if (!cur) return;
    latest.current = { ...cur, pages: (cur.pages ?? []).map((p) => (p.id === page.id ? next : p)) };
    setProject(latest.current);
    // A page keeps its last name while the box is empty.
    const { title, ...rest } = patch;
    waiting.current.set(page.id, { ...waiting.current.get(page.id), ...rest, ...(title?.trim() ? { title: title.trim() } : {}) });
    setSaving("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  const savePage = useCallback((page: Page, patch: PagePatch) => {
    const last = history.current[history.current.length - 1];
    const now = Date.now();
    const settings = itemsOf(page) === itemsOf({ ...page, ...patch });
    if (last && last.page.id === page.id && settings && last.settings && now - last.at < UNDO_TOGETHER_MS) last.at = now;
    else {
      history.current = [...history.current, { page, at: now, settings }].slice(-UNDO_LIMIT);
      setUndoable(history.current.length);
    }
    put(page, patch);
  }, [put]);

  /** Puts the last changed page back as it was. Returns it, so the caller can show it. */
  const undo = useCallback((): Page | null => {
    const last = history.current.pop();
    setUndoable(history.current.length);
    const now = last && latest.current?.pages?.find((p) => p.id === last.page.id);
    if (!last || !now) return null;
    put(now, { title: last.page.title, columns: last.page.columns, components: last.page.components });
    return last.page;
  }, [put]);

  const forget = useCallback((pageId: number) => {
    history.current = history.current.filter((h) => h.page.id !== pageId);
    waiting.current.delete(pageId);
    setUndoable(history.current.length);
  }, []);

  return { project, setProject, error, setError, fail, load, saving, savePage, undo, canUndo: undoable > 0, forget };
}
