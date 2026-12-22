import { FlowSummary, Project, SharedProject, WrangleSummary } from "../api";
import { RUN_WORDS } from "../flows/words";
import { ListFilterSpec } from "./useListFilter";

const EVERY = { hourly: "Hourly", daily: "Daily", weekly: "Weekly" };
const DAY = 86400_000;

function updated(iso: string): string {
  const days = (Date.now() - new Date(iso).getTime()) / DAY;
  return days <= 7 ? "In the last 7 days" : days <= 30 ? "8 to 30 days ago" : "Over 30 days ago";
}

const WRANGLE_RUNS = { starting: "Running", running: "Running", succeeded: "Done", failed: "Failed", cancelled: "Cancelled" };

export const wrangleFilter: ListFilterSpec<WrangleSummary> = {
  text: (w) => `${w.name} ${w.description}`,
  facets: [
    { key: "status", title: "Status", values: (w) => [w.table ? "Published" : "Not published"] },
    { key: "source", title: "Source", values: (w) => [{ value: w.source.id, label: w.source.name }] },
    { key: "last_run", title: "Last run", values: (w) => [w.last_run ? WRANGLE_RUNS[w.last_run.state] : "Not run yet"] },
    { key: "schedule", title: "Schedule", values: (w) => [w.frequency ? EVERY[w.frequency] : "Not scheduled"] },
    { key: "flow", title: "Flow", values: (w) => (w.flows.length ? w.flows.map((f) => ({ value: String(f.id), label: f.name })) : ["Not in a flow"]) },
  ],
  ranges: [{ key: "steps", title: "Number of steps", value: (w) => w.steps }],
};

export const flowFilter: ListFilterSpec<FlowSummary> = {
  text: (f) => `${f.name} ${f.description}`,
  facets: [
    { key: "last_run", title: "Last run", values: (f) => [f.last_run ? RUN_WORDS[f.last_run.state] : "Not run yet"] },
    { key: "schedule", title: "Schedule", values: (f) => [f.schedule ? EVERY[f.schedule.frequency] : "Not scheduled"] },
    { key: "wrangle", title: "Wrangle", values: (f) => f.wrangles.map((w) => ({ value: w.table, label: w.name })) },
  ],
  ranges: [{ key: "wrangles", title: "Number of wrangles", value: (f) => f.steps }],
};

/** A dashboard of your own, or one shared with you. */
export type AnyDashboard = { own: Project; shared?: undefined } | { shared: SharedProject; own?: undefined };

export const dashboardFilter: ListFilterSpec<AnyDashboard> = {
  text: ({ own, shared }) => `${(own ?? shared).name} ${(own ?? shared).description}`,
  facets: [
    { key: "owner", title: "Owner", values: ({ shared }) => [shared ? shared.owner_name || shared.owner_email : "You"] },
    // Dashboards shared with you do not say which data sets they use.
    { key: "dataset", title: "Data set", values: ({ own }) => (own ? own.datasets.map((d) => ({ value: d.id, label: d.name })) : []) },
    { key: "updated", title: "Updated", values: ({ own, shared }) => [updated((own ?? shared).updated_at)] },
  ],
  ranges: [{ key: "pages", title: "Number of pages", value: ({ own, shared }) => (own ?? shared).page_count ?? 0 }],
};
