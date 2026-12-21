import type { ChartResult, ExploreResult, Page, ProjectLink, RecordsResult, RefinementMap, Trail } from "../api";

/** Data sets are named d1, d2 and so on here: the browser never learns the names of the tables. */
export interface EmbedView {
  title: string;
  /** One item, not a whole dashboard. */
  item: boolean;
  interactive: boolean;
  pages: Pick<Page, "id" | "title" | "columns" | "components">[];
  datasets: { id: string; name: string }[];
  links: ProjectLink[];
  /** Filters the owner fixed, to name on the page. */
  filters: RefinementMap;
}

const RENEW_TIMEOUT_MS = 15_000;
const EXPIRED = "This view has expired. Reload the page to see it.";
const framed = window.parent !== window;

/** Messages to the page around this one. They say nothing about the data, so any page may read them. */
export function tell(message: { type: "wayfinder:height"; height: number } | { type: "wayfinder:expired" }) {
  if (framed) window.parent.postMessage(message, "*");
}

let token = new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "";
let renewing: Promise<void> | null = null;

/** Asks the page around this one for a new token, and waits for it. */
function renew(): Promise<void> {
  if (!framed) return Promise.reject(new Error(EXPIRED));
  renewing ??= new Promise<void>((resolve, reject) => {
    const done = () => { window.removeEventListener("message", heard); window.clearTimeout(timer); renewing = null; };
    const heard = (e: MessageEvent) => {
      if (e.source !== window.parent || e.data?.type !== "wayfinder:token" || typeof e.data.token !== "string") return;
      token = e.data.token;
      done();
      resolve();
    };
    const timer = window.setTimeout(() => { done(); reject(new Error(EXPIRED)); }, RENEW_TIMEOUT_MS);
    window.addEventListener("message", heard);
    tell({ type: "wayfinder:expired" });
  });
  return renewing;
}

async function call<T>(path: string, body?: unknown, again = true): Promise<T> {
  const res = await fetch(`/api/embed${path}`, {
    method: body === undefined ? "GET" : "POST",
    // The token is the only thing that opens this view: a sign-in in the same browser is not used.
    credentials: "omit",
    headers: { "Content-Type": "application/json", "X-Wayfinder-Embed": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && again) {
    await renew();
    return call(path, body, false);
  }
  if (!res.ok) {
    const { detail } = await res.json().catch(() => ({ detail: "" }));
    throw new Error(typeof detail === "string" && detail ? detail : "This dashboard cannot be shown now");
  }
  return res.json();
}

export const client = {
  view: () => call<EmbedView>("/view"),
  columns: (dataset: string, filters: RefinementMap) => call<ExploreResult>(`/datasets/${dataset}/columns`, { filters }),
  trail: (dataset: string, filters: RefinementMap) => call<Trail>(`/datasets/${dataset}/trail`, { filters }),
  chart: (item: string, filters: RefinementMap) => call<ChartResult>(`/items/${encodeURIComponent(item)}`, { filters }),
  records: (item: string, filters: RefinementMap, page: { sort?: string | null; descending?: boolean; offset: number }) =>
    call<RecordsResult>(`/items/${encodeURIComponent(item)}`, { filters, ...page }),
};
