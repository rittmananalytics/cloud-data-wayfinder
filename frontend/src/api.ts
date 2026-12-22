export interface TopValue {
  value: unknown;
  count: number;
}

export interface Bucket {
  from: number;
  to: number;
  count: number;
}

export interface Attribute {
  name: string;
  bq_type: string;
  kind: string;
  rows: number;
  nulls: number;
  distinct: number | null;
  min: unknown;
  max: unknown;
  mean: number | null;
  quartiles: unknown[] | null;
  top_values: TopValue[];
  histogram: Bucket[];
  semantic_type: string | null;
  anomalies?: number | null;
  information_potential: number;
  // Added by Analyze
  terms?: TopValue[];
  values?: TopValue[];
  points?: { x: number; y: number; count: number }[];
  paired_with?: string;
}

export interface Refinement {
  attribute: string;
  op: "in" | "contains" | "range" | "null" | "not_null" | "linked";
  values?: (string | number | boolean)[];
  lo?: number | null;
  hi?: number | null;
  inclusive?: boolean;
  /** For "linked": keep records whose attribute matches link_attribute in the refined records of link_dataset. */
  link_dataset?: string;
  link_attribute?: string;
  link_refinements?: Refinement[];
}

/** Two data sets in a project joined on a key. */
export interface ProjectLink {
  left_dataset: string;
  left_attribute: string;
  right_dataset: string;
  right_attribute: string;
}

export interface ExploreResult {
  total: number;
  count: number;
  num_rows: number | null;
  attributes: Attribute[];
  prefs: Record<string, { favourite: boolean; hidden: boolean }>;
}

export interface ChartSpec {
  type: string;
  dimensions: { attribute: string; grain?: string | null }[];
  measures: { agg: string; attribute?: string | null }[];
}

/** How a chart dimension groups values: dates by period, numbers by bin, others by value. */
export interface DimensionInfo {
  attribute: string;
  kind: "date" | "number" | "value";
  bq_type?: string;
  grain?: string;
  from?: number;
  step?: number;
  to?: number;
}

export interface ChartResult {
  columns: string[];
  rows: unknown[][];
  sql: string;
  dimensions?: DimensionInfo[];
}

export interface RecordsResult {
  columns: string[];
  rows: unknown[][];
  total: number;
  offset: number;
  sql: string;
}

export type ComponentType = "chart" | "summary" | "table" | "pivot" | "tagcloud" | "map" | "container";

/** Config of a container component: tabs, or one stacked list (style "stack"). */
export interface ContainerConfig {
  style: "tabs" | "stack";
  tabs: { title: string; components: PageComponent[] }[];
}

export interface PageComponent {
  id: string;
  type: ComponentType;
  title: string;
  dataset_id: string;
  span: number;
  /** On a page: in the same row as the component before it. Absent on pages saved before rows. */
  beside?: boolean | null;
  config: Record<string, unknown>;
}

export interface Page {
  id: number;
  project_id: number;
  title: string;
  position: number;
  columns: number;
  components: PageComponent[];
  updated_at: string;
}

export interface ProjectDataset {
  id: string;
  name: string;
  status: string;
  location: string;
  sample_rows: number | null;
  num_rows: number | null;
  num_attributes: number | null;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
  views: number;
  dataset_ids: string[];
  datasets: ProjectDataset[];
  pages?: Page[];
  page_count?: number;
  /** The components on the first page, enough to draw a small preview. */
  preview?: PreviewBlock[];
  /** Set when the project was shared with this user. */
  share?: ShareInfo;
  share_warnings?: string[];
  links?: ProjectLink[];
}

export interface PreviewBlock {
  type: ComponentType;
  chart: string | null;
  span: number;
  beside: boolean | null;
}

export type PinKind = "dataset" | "project" | "shared";
export interface Pin { kind: PinKind; ref: string; name: string }

export type WorkModule = "analyze" | "wrangle" | "project" | "shared";
/** Something the user was last working on, with the address that reopens it. */
export interface Work {
  module: WorkModule;
  ref: string;
  detail: string;
  path: string;
  used_at: string;
  name: string;
  /** Counts from the histogram of the data set's most informative column. */
  shape: number[];
}

export interface ShareInfo {
  id: number;
  project_id: number;
  role: "view" | "edit" | "owner";
  owner_name?: string;
  owner_email?: string;
}

export interface ProjectShare {
  id: number;
  email: string;
  role: "view" | "edit";
  name: string | null;
  user_id: number | null;
  created_at: string;
}

export interface SharedProject {
  share_id: number;
  role: "view" | "edit";
  owner_name: string;
  owner_email: string;
  project_id: number;
  name: string;
  description: string;
  page_count: number;
  dataset_count: number;
  updated_at: string;
  preview?: PreviewBlock[];
}

export interface SavedChart {
  id: number;
  dataset_id: string;
  title: string;
  config: Record<string, unknown>;
  created_at: string;
}

export interface Dataset {
  id: string;
  name: string;
  description: string;
  source_type: string;
  source_uri: string;
  file_format: string;
  location: string;
  num_rows: number | null;
  sample_rows: number | null;
  num_attributes: number | null;
  has_dates: number;
  has_geo: number;
  status: string;
  error: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  profiled_at?: string | null;
  views: number;
  tags: string[];
  /** Written by a Wrangle script. */
  published?: boolean;
  /** 1: only the newest partition of a table partitioned by time is read. */
  latest_only?: number;
  /** Views across all users (Most popular only). */
  popularity?: number;
  viewers?: number;
}

export interface DatasetDetail extends Dataset {
  /** For a table partitioned by time: hour, day, month or year, and the column that holds it. */
  partition?: { every: string; column: string; load_time: boolean } | null;
  attributes: Attribute[];
  projects: { id: number; name: string }[];
  related: {
    id: string; name: string; shared_attributes: string[];
    /** Attributes whose sampled values overlap: share of the smaller set of distinct values. */
    matches?: { name: string; overlap: number; shared_values: number }[];
  }[];
}

export interface SearchResult {
  total: number;
  items: Dataset[];
  facets: Record<string, Record<string, number>>;
}

export interface Preview {
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface TransformStep {
  kind: string;
  attribute?: string;
  params?: Record<string, unknown>;
  new_attribute?: string;
  condition?: Refinement[];
}

export interface TransformColumn {
  name: string;
  bq_type: string;
  kind: string;
  nulls: number;
  distinct: number | null;
}

export interface TransformPreview {
  columns: TransformColumn[];
  rows: Record<string, unknown>[];
  total: number;
  labels: string[];
  effect: { changed?: number; filled?: number; removed?: number; records_before?: number; records_after?: number } | null;
  sql: string;
}

/** A suggested step, made by rules on the sample (no LLM). */
export interface TransformSuggestion {
  id: string;
  title: string;
  detail: string;
  // A ready step, or an editor to open for the attribute.
  step: TransformStep | null;
  editor: string;
  attribute: string;
}

/** A field inside a record, JSON or JSON text attribute. */
export interface TransformField {
  path: string;
  name: string;
  type: string;
  nested: boolean;
  repeated: boolean;
}

export interface TransformRun {
  id: number;
  dataset_id: string;
  target_table: string;
  name: string;
  description: string;
  sqlx_path: string;
  sqlx: string;
  invocation: string;
  state: "starting" | "running" | "succeeded" | "failed" | "cancelled";
  error: string;
  created_at: string;
  finished_at: string | null;
}

export interface TransformScript {
  steps: TransformStep[];
  labels: string[];
  committed_steps: number;
  updated_at: string | null;
  runs: TransformRun[];
}

/** An API error. ``step`` is the script step that failed, counted from 0. */
export class ApiError extends Error {
  step?: number;
  constructor(message: string, step?: number) {
    super(message);
    this.step = step;
  }
}

export interface RefreshSchedule {
  id: number;
  target_table: string;
  frequency: "hourly" | "daily" | "weekly";
  hour: number;
  minute: number;
  weekday: number;
  timezone: string;
  next_run_at: string;
  last_run_id: number | null;
  last_state: string;
  last_error: string;
  last_started_at: string | null;
  summary: string;
}

export interface ScheduleTimes {
  frequency: "hourly" | "daily" | "weekly";
  hour: number;
  minute: number;
  weekday: number;
  timezone: string;
}

export interface ScheduleIn extends ScheduleTimes {
  table: string;
}

export type FlowStepState = "waiting" | "starting" | "running" | "succeeded" | "failed" | "skipped";

export interface FlowRun {
  id: number;
  state: "running" | "succeeded" | "failed" | "stopped";
  started_by: "person" | "schedule";
  stopping: boolean;
  error: string;
  started_at: string;
  finished_at: string | null;
}

export interface FlowRunDetail extends FlowRun {
  steps: { table: string; name: string; after: string[]; state: FlowStepState; error: string; started_at: string | null; finished_at: string | null }[];
}

export type FlowSchedule = ScheduleTimes & { next_run_at: string; summary: string };

/** A flow in the list. */
export interface FlowSummary {
  wrangles: { table: string; name: string }[];
  id: number;
  name: string;
  description: string;
  steps: number;
  schedule: FlowSchedule | null;
  last_run: FlowRun | null;
  created_at: string;
  updated_at: string;
}

/** A published wrangle in a flow, known by the table it writes. */
export interface FlowStep {
  table: string;
  name: string;
  in_library: boolean;
  data_set: string;
  inputs: { table: string; name: string; step: boolean; source_type: string }[];
  after: string[];
  not_waited_for: string[];
}

export interface Flow extends Omit<FlowSummary, "steps" | "wrangles"> {
  steps: FlowStep[];
  runs: FlowRunDetail[];
  warning?: string;
}

/** A wrangle in the list. ``table`` is the data set it publishes, or "" when it has not been published. */
export interface WrangleSummary {
  table: string;
  name: string;
  description: string;
  steps: number;
  source: { id: string; name: string; in_library: boolean };
  last_run: Pick<TransformRun, "id" | "state" | "error" | "created_at" | "finished_at"> | null;
  schedule: string;
  frequency: ScheduleTimes["frequency"] | "";
  flows: { id: number; name: string }[];
}

export interface PublishedWrangle {
  table: string;
  name: string;
  source: string;
}

export interface User {
  id: number;
  email: string;
  name: string;
  picture: string;
  role: "admin" | "user";
  disabled: boolean;
}

export interface Me {
  auth: "none" | "google";
  warehouse: string;
  user: User | null;
  /** Language-model features (Ask, suggested steps and descriptions) are on. */
  llm?: boolean;
  /** Sites that can show an embedded dashboard. Null when embedding is off. */
  embed_sites?: string[] | null;
  /** Address people add to an AI assistant. Null when the MCP server is off. */
  mcp_url?: string | null;
}

/** An AI assistant this person has connected. */
export interface Assistant {
  id: string;
  name: string;
  /** Seconds since 1970. */
  created_at: number;
  last_used: number;
}

/** A dashboard, or one item from it, that another application can show. */
export interface Embed {
  id: string;
  /** Empty for the whole dashboard. */
  component_id: string;
  name: string;
  access: "link" | "signed";
  interactive: boolean;
  filters: RefinementMap;
  created_at: string;
  last_used: string;
  /** The key in the address, for "link". */
  token?: string;
  /** Signs viewers' tokens, for "signed". Sent once, when the embed is made. */
  secret?: string;
}

export interface NewEmbed { component_id: string; access: Embed["access"]; interactive: boolean; filters: RefinementMap }

export interface AskAnswer {
  dataset: { id: string; name: string } | null;
  refinements: Refinement[];
  labels: string[];
  attributes: string[];
  explanation: string;
}

export interface AssistedSteps {
  steps: (TransformStep & { label: string; reason?: string })[];
  explanation: string;
  problems: string[];
}

export interface SuggestedDescription {
  description: string;
  tags: string[];
  attribute_notes: { attribute: string; note: string }[];
}

export interface SeriesPoint { t: string; v: number | null; lo?: number | null; hi?: number | null }

export interface ForecastResult {
  history: SeriesPoint[];
  forecast: SeriesPoint[];
  confidence: number;
  sql: string;
}

export interface AnomalyResult {
  history: SeriesPoint[];
  checked: (SeriesPoint & { anomaly: boolean; p: number | null })[];
  split: string;
  threshold: number;
  sql: string;
}

export interface Driver {
  segment: string[];
  metric_interest: number | null;
  metric_reference: number | null;
  difference: number | null;
  relative_difference: number | null;
  unexpected_difference: number | null;
  contribution: number | null;
  apriori_support: number | null;
}

export interface OutlierGroup { group: string; value: number; records: number; score: number | null; outlier: boolean }
export interface OutliersResult {
  groups: OutlierGroup[]; median: number; low: number; high: number; threshold: number;
  total: number; outliers: number; sql: string;
}
export interface OutliersSpec { group_attribute: string; fn: string; attribute: string; threshold: number; min_records: number }
export interface DriversResult { overall: Driver | null; drivers: Driver[]; sql: string }

export interface SeriesSpec {
  date_attribute: string;
  grain: string;
  fn: string;
  attribute: string;
  horizon?: number;
  recent?: number;
}

export interface DriversSpec {
  fn: string;
  attribute: string;
  dimensions: string[];
  compare: "refined" | "period";
  date_attribute?: string;
  split?: string;
}

export interface LLMStatus {
  provider: string;
  model: string;
  enabled: boolean;
  problem: string;
}

export interface AdminSetting {
  key: string;
  label: string;
  value: string;
  default: string;
  saved: boolean;
}

export interface AdminSettings {
  settings: AdminSetting[];
  llm: LLMStatus;
  info: { auth: string; warehouse: string; database: string; public_url: string; admin_emails: string[]; mcp_url: string };
}

export interface AdminUser extends User {
  created_at: string;
  last_login: string;
}

export type RefinementMap = Record<string, Refinement[]>;

export interface Bookmark {
  id: number;
  project_id: number;
  page_id: number | null;
  name: string;
  description: string;
  refinements: RefinementMap;
  created_at: string;
}

export interface Snapshot {
  id: number;
  project_id: number;
  page_id: number | null;
  component_id: string;
  title: string;
  comment: string;
  refinements: RefinementMap;
  created_at: string;
}

export interface GalleryItem {
  snapshot_id: number;
  caption: string;
}

export interface Gallery {
  id: number;
  project_id: number;
  title: string;
  description: string;
  items: GalleryItem[];
  created_at: string;
  updated_at: string;
}

export interface ExportRequest {
  refinements: Refinement[];
  columns?: string[];
  destination: "csv" | "bigquery" | "gcs";
  table?: string;
  uri?: string;
  file_format?: "csv" | "parquet";
}

/** Fired when the API says the user is no longer signed in. */
export const SIGNED_OUT_EVENT = "wayfinder:signed-out";

/** While a project shared with this user is open (/shared/<id>/...), every request names the share. */
function currentShare(): number | null {
  const m = /^\/shared\/(\d+)(\/|$)/.exec(window.location.pathname);
  return m ? Number(m[1]) : null;
}
function headers(): Record<string, string> {
  const shareContext = currentShare();
  return shareContext ? { "Content-Type": "application/json", "X-Wayfinder-Share": String(shareContext) }
    : { "Content-Type": "application/json" };
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: headers(),
    ...init,
  });
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const d = body.detail;
    if (d && typeof d === "object" && !Array.isArray(d)) throw new ApiError(String(d.message), d.step);
    if (Array.isArray(d)) throw new ApiError(d.map((x: { msg?: string }) => x.msg).join("; "));
    throw new ApiError(d ?? `${res.status} ${res.statusText}`);
  }
  return res.json();
}

const enc = encodeURIComponent;

/** POST a multipart form (file uploads). The browser sets the Content-Type with its boundary. */
async function callForm<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`/api${path}`, { method: "POST", body: form });
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const d = body.detail;
    if (Array.isArray(d)) throw new ApiError(d.map((x: { msg?: string }) => x.msg).join("; "));
    throw new ApiError(d ?? (res.status === 413 ? "The file is too large." : `${res.status} ${res.statusText}`));
  }
  return res.json();
}

export interface UploadPreview {
  format: "delimited" | "excel";
  sheets: string[];
  sheet: string;
  total: number;
  columns: { name: string; type: string }[];
  rows: (string | null)[][];
}

export interface UploadReadOptions {
  sheet: string;
  header: boolean;
  skip_rows: number;
}

export interface UploadCreateOptions extends UploadReadOptions {
  include: number[];
  names: string[];
  name: string;
  description: string;
  table: string;
  location: string;
}

function uploadForm(file: File, fields: Record<string, string>) {
  const form = new FormData();
  form.append("file", file);
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  return form;
}

export interface Suggestions {
  columns: { name: string; datasets: { id: string; name: string }[] }[];
  dataset_refinements: { attribute: "origin" | "tag"; label: string; value: string; count: number }[];
  project_refinements: { label: string; value: string; dataset_id: string; count: number }[];
  projects: { id: number; name: string; created_at: string; author: string; datasets: string[]; dataset_count: number }[];
  datasets: { id: string; name: string; updated_at: string; source_type: string }[];
  dataset_total: number;
}

export const suggest = (q: string, signal?: AbortSignal) =>
  call<Suggestions>(`/search/suggest?${new URLSearchParams({ q })}`, { signal });

export const uploads = {
  preview: (file: File, o: UploadReadOptions) =>
    callForm<UploadPreview>("/uploads/preview", uploadForm(file, { sheet: o.sheet, header: String(o.header), skip_rows: String(o.skip_rows) })),
  create: (file: File, o: UploadCreateOptions) =>
    callForm<Dataset>("/uploads", uploadForm(file, { options: JSON.stringify(o) })),
};

/** Pins and recent work belong to the signed-in user, so these calls never name a share. */
const OWN = { headers: { "Content-Type": "application/json" } };

export const workspace = {
  pins: () => call<Pin[]>("/pins", OWN),
  setPin: (kind: PinKind, ref: string, pinned: boolean) =>
    call<Pin[]>("/pins", { ...OWN, method: "PUT", body: JSON.stringify({ kind, ref, pinned }) }),
  recent: (limit = 6) => call<Work[]>(`/recent?limit=${limit}`, OWN),
  record: (work: Pick<Work, "module" | "ref" | "detail" | "path">) =>
    call<{ status: string }>("/recent", { ...OWN, method: "POST", body: JSON.stringify(work) }),
};

export const api = {
  search: (params: Record<string, string>) =>
    call<SearchResult>(`/datasets?${new URLSearchParams(params)}`),
  detail: (id: string) => call<DatasetDetail>(`/datasets/${enc(id)}`),
  catalogHome: () => call<{ recent: Dataset[]; popular: Dataset[] }>(`/catalog/home`),
  preview: (id: string, limit = 10) => call<Preview>(`/datasets/${enc(id)}/preview?limit=${limit}`),
  setTags: (id: string, tags: string[]) =>
    call<string[]>(`/datasets/${enc(id)}/tags`, { method: "PUT", body: JSON.stringify({ tags }) }),
  remove: (id: string) => call(`/datasets/${enc(id)}`, { method: "DELETE" }),
  removeMany: (ids: string[]) =>
    call<{ removed: number }>(`/datasets/remove`, { method: "POST", body: JSON.stringify({ ids }) }),
  reprofile: (id: string) => call(`/datasets/${enc(id)}/profile`, { method: "POST" }),
  sources: (project?: string) =>
    call<{ id: string; location: string }[]>(project ? `/sources?project=${enc(project)}` : `/sources`),
  sourceProjects: () => call<{ projects: string[]; default: string }>(`/sources/projects`),
  sourceProjectList: (pageToken = "") =>
    call<Paged<SourceProject> & { error?: string }>(`/sources/project-list?${new URLSearchParams({ page_token: pageToken })}`),
  scan: (dataset: string, tables?: string[], latest_only = false) =>
    call<{ registered: string[] }>(`/sources/scan`, { method: "POST", body: JSON.stringify({ dataset, tables, latest_only }) }),
  sourceDatasets: (project: string, pageToken = "") =>
    call<Paged<{ id: string; location: string }>>(`/sources/datasets?${new URLSearchParams({ project, page_token: pageToken })}`),
  sourceTables: (dataset: string, pageToken = "") =>
    call<Paged<SourceTable>>(`/sources/tables?${new URLSearchParams({ dataset, page_token: pageToken })}`),
  sourceBuckets: (project: string, pageToken = "") =>
    call<Paged<{ name: string; location: string }>>(`/sources/buckets?${new URLSearchParams({ project, page_token: pageToken })}`),
  sourceObjects: (bucket: string, prefix = "", pageToken = "") =>
    call<{ folders: string[]; files: SourceFile[]; next_page_token: string }>(
      `/sources/objects?${new URLSearchParams({ bucket, prefix, page_token: pageToken })}`),
  registerTable: (table_id: string, latest_only = false) =>
    call<Dataset>(`/datasets/table`, { method: "POST", body: JSON.stringify({ table_id, latest_only }) }),
  explore: (id: string, refinements: Refinement[]) =>
    call<ExploreResult>(`/datasets/${enc(id)}/explore`, { method: "POST", body: JSON.stringify({ refinements }) }),
  relationships: (id: string, target: string, refinements: Refinement[]) =>
    call<Record<string, number>>(`/datasets/${enc(id)}/relationships`, {
      method: "POST",
      body: JSON.stringify({ target, refinements }),
    }),
  chart: (id: string, spec: ChartSpec, refinements: Refinement[]) =>
    call<ChartResult>(`/datasets/${enc(id)}/chart`, { method: "POST", body: JSON.stringify({ ...spec, refinements }) }),
  setPref: (id: string, name: string, pref: { favourite?: boolean; hidden?: boolean }) =>
    call<ExploreResult["prefs"]>(`/datasets/${enc(id)}/attributes/${enc(name)}/prefs`, {
      method: "PUT",
      body: JSON.stringify(pref),
    }),
  charts: (id: string) => call<SavedChart[]>(`/datasets/${enc(id)}/charts`),
  saveChart: (id: string, title: string, config: Record<string, unknown>) =>
    call<{ id: number }>(`/datasets/${enc(id)}/charts`, { method: "POST", body: JSON.stringify({ title, config }) }),
  deleteChart: (chartId: number) => call(`/charts/${chartId}`, { method: "DELETE" }),
  script: (id: string) => call<TransformScript>(`/datasets/${enc(id)}/transform`),
  saveScript: (id: string, steps: TransformStep[]) =>
    call<TransformScript>(`/datasets/${enc(id)}/transform`, { method: "PUT", body: JSON.stringify({ steps }) }),
  previewScript: (id: string, steps: TransformStep[], refinements: Refinement[], measureLast: boolean) =>
    call<TransformPreview>(`/datasets/${enc(id)}/transform/preview`, {
      method: "POST",
      body: JSON.stringify({ steps, refinements, measure_last: measureLast }),
    }),
  scriptValues: (id: string, steps: TransformStep[], attribute: string) =>
    call<{ value: string | null; count: number }[]>(`/datasets/${enc(id)}/transform/values`, {
      method: "POST",
      body: JSON.stringify({ steps, attribute }),
    }),
  forecast: (id: string, spec: SeriesSpec, refinements: Refinement[]) =>
    call<ForecastResult>(`/datasets/${enc(id)}/analyze/forecast`, { method: "POST", body: JSON.stringify({ ...spec, refinements }) }),
  anomalies: (id: string, spec: SeriesSpec, refinements: Refinement[]) =>
    call<AnomalyResult>(`/datasets/${enc(id)}/analyze/anomalies`, { method: "POST", body: JSON.stringify({ ...spec, refinements }) }),
  outliers: (id: string, spec: OutliersSpec, refinements: Refinement[]) =>
    call<OutliersResult>(`/datasets/${enc(id)}/analyze/outliers`, { method: "POST", body: JSON.stringify({ ...spec, refinements }) }),
  drivers: (id: string, spec: DriversSpec, refinements: Refinement[]) =>
    call<DriversResult>(`/datasets/${enc(id)}/analyze/drivers`, { method: "POST", body: JSON.stringify({ ...spec, refinements }) }),
  ask: (question: string) =>
    call<AskAnswer>(`/ask`, { method: "POST", body: JSON.stringify({ question }) }),
  assistSteps: (id: string, steps: TransformStep[], request: string) =>
    call<AssistedSteps>(`/datasets/${enc(id)}/transform/assist`, {
      method: "POST",
      body: JSON.stringify({ steps, request }),
    }),
  suggestDescription: (id: string) =>
    call<SuggestedDescription>(`/datasets/${enc(id)}/describe`, { method: "POST" }),
  setDescription: (id: string, description: string) =>
    call<Dataset>(`/datasets/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ description }) }),
  setLatestOnly: (id: string, latest_only: boolean) =>
    call<Dataset>(`/datasets/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ latest_only }) }),
  scriptSuggestions: (id: string, steps: TransformStep[]) =>
    call<TransformSuggestion[]>(`/datasets/${enc(id)}/transform/suggestions`, {
      method: "POST",
      body: JSON.stringify({ steps }),
    }),
  scriptFields: (id: string, steps: TransformStep[], attribute: string) =>
    call<TransformField[]>(`/datasets/${enc(id)}/transform/fields`, {
      method: "POST",
      body: JSON.stringify({ steps, attribute }),
    }),
  health: () => call<{ status: string; version: string; warehouse: string }>("/health"),
  me: () => call<Me>("/me"),
  assistants: () => call<Assistant[]>("/assistants"),
  disconnectAssistant: (id: string) => call<{ status: string }>(`/assistants/${enc(id)}`, { method: "DELETE" }),
  embeds: (pid: number) => call<Embed[]>(`/projects/${pid}/embeds`),
  addEmbed: (pid: number, e: NewEmbed) => call<Embed>(`/projects/${pid}/embeds`, { method: "POST", body: JSON.stringify(e) }),
  deleteEmbed: (id: string) => call<{ status: string }>(`/embeds/${enc(id)}`, { method: "DELETE" }),
  bookmarks: (pid: number) => call<Bookmark[]>(`/projects/${pid}/bookmarks`),
  addBookmark: (pid: number, b: { name: string; description: string; page_id: number | null; refinements: RefinementMap }) =>
    call<Bookmark>(`/projects/${pid}/bookmarks`, { method: "POST", body: JSON.stringify(b) }),
  deleteBookmark: (id: number) => call<{ status: string }>(`/bookmarks/${id}`, { method: "DELETE" }),
  snapshots: (pid: number) => call<Snapshot[]>(`/projects/${pid}/snapshots`),
  addSnapshot: (pid: number, s: { title: string; comment: string; page_id: number | null; component_id: string; image: string; refinements: RefinementMap }) =>
    call<Snapshot>(`/projects/${pid}/snapshots`, { method: "POST", body: JSON.stringify(s) }),
  updateSnapshot: (id: number, patch: { title?: string; comment?: string }) =>
    call<Snapshot>(`/snapshots/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteSnapshot: (id: number) => call<{ status: string }>(`/snapshots/${id}`, { method: "DELETE" }),
  snapshotImage: (id: number) => `/api/snapshots/${id}/image${currentShare() ? `?share=${currentShare()}` : ""}`,
  galleries: (pid: number) => call<Gallery[]>(`/projects/${pid}/galleries`),
  addGallery: (pid: number, g: { title: string; description?: string; items: GalleryItem[] }) =>
    call<Gallery>(`/projects/${pid}/galleries`, { method: "POST", body: JSON.stringify(g) }),
  updateGallery: (id: number, patch: { title?: string; description?: string; items?: GalleryItem[] }) =>
    call<Gallery>(`/galleries/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteGallery: (id: number) => call<{ status: string }>(`/galleries/${id}`, { method: "DELETE" }),
  exportData: async (datasetId: string, req: ExportRequest): Promise<{ blob?: Blob; rows?: number; truncated?: boolean; table?: string; uri?: string }> => {
    const res = await fetch(`/api/datasets/${enc(datasetId)}/export`, {
      method: "POST", headers: headers(), body: JSON.stringify(req),
    });
    if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const d = body.detail;
      throw new ApiError(typeof d === "string" ? d : d?.message ?? `${res.status} ${res.statusText}`);
    }
    if (req.destination === "csv") {
      return { blob: await res.blob(), rows: Number(res.headers.get("X-Wayfinder-Rows") ?? 0),
        truncated: res.headers.get("X-Wayfinder-Truncated") === "true" };
    }
    return res.json();
  },
  projectShares: (pid: number) => call<ProjectShare[]>(`/projects/${pid}/shares`),
  shareProject: (pid: number, email: string, role: "view" | "edit") =>
    call<{ warnings: string[]; note: string; shares: ProjectShare[] }>(`/projects/${pid}/shares`,
      { method: "POST", body: JSON.stringify({ email, role }) }),
  deleteShare: (id: number) => call<{ status: string }>(`/shares/${id}`, { method: "DELETE" }),
  sharedWithMe: () => call<SharedProject[]>(`/shared`),
  sharedInfo: (id: number) => call<ShareInfo>(`/shared/${id}`),
  logout: () => call<{ status: string }>("/auth/logout", { method: "POST" }),
  adminSettings: () => call<AdminSettings>("/admin/settings"),
  saveAdminSettings: (values: Record<string, string | null>) =>
    call<AdminSettings>("/admin/settings", { method: "PUT", body: JSON.stringify({ values }) }),
  adminUsers: () => call<AdminUser[]>("/admin/users"),
  updateUser: (id: number, patch: { role?: "admin" | "user"; disabled?: boolean }) =>
    call<AdminUser[]>(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  commitScript: (id: string, steps: TransformStep[]) =>
    call<TransformScript>(`/datasets/${enc(id)}/transform/commit`, { method: "POST", body: JSON.stringify({ steps }) }),
  createFromScript: (id: string, steps: TransformStep[], name: string, description: string) =>
    call<TransformRun>(`/datasets/${enc(id)}/transform/create`, {
      method: "POST",
      body: JSON.stringify({ steps, name, description }),
    }),
  transformRun: (runId: number) => call<TransformRun>(`/transform-runs/${runId}`),
  schedule: (table: string) => call<{ schedule: RefreshSchedule | null }>(`/schedules?table=${enc(table)}`),
  saveSchedule: (body: ScheduleIn) =>
    call<{ schedule: RefreshSchedule; warning?: string }>(`/schedules`, { method: "PUT", body: JSON.stringify(body) }),
  deleteSchedule: (table: string) =>
    call<{ schedule: null }>(`/schedules?table=${enc(table)}`, { method: "DELETE" }),
  refreshNow: (table: string) =>
    call<TransformRun>(`/schedules/run-now`, { method: "POST", body: JSON.stringify({ table }) }),
  wrangles: () => call<WrangleSummary[]>(`/wrangles`),
  flows: () => call<FlowSummary[]>(`/flows`),
  publishedWrangles: () => call<PublishedWrangle[]>(`/flows/wrangles`),
  flow: (id: number) => call<Flow>(`/flows/${id}`),
  createFlow: (name: string, description: string) =>
    call<Flow>(`/flows`, { method: "POST", body: JSON.stringify({ name, description }) }),
  updateFlow: (id: number, patch: { name?: string; description?: string }) =>
    call<Flow>(`/flows/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteFlow: (id: number) => call(`/flows/${id}`, { method: "DELETE" }),
  addFlowSteps: (id: number, tables: string[]) =>
    call<Flow>(`/flows/${id}/steps`, { method: "POST", body: JSON.stringify({ tables }) }),
  removeFlowStep: (id: number, table: string) => call<Flow>(`/flows/${id}/steps?table=${enc(table)}`, { method: "DELETE" }),
  setFlowOrder: (id: number, table: string, after: string[]) =>
    call<Flow>(`/flows/${id}/after`, { method: "PUT", body: JSON.stringify({ table, after }) }),
  scheduleFlow: (id: number, times: ScheduleTimes) =>
    call<Flow>(`/flows/${id}/schedule`, { method: "PUT", body: JSON.stringify(times) }),
  unscheduleFlow: (id: number) => call<Flow>(`/flows/${id}/schedule`, { method: "DELETE" }),
  runFlow: (id: number) => call<Flow>(`/flows/${id}/run`, { method: "POST" }),
  stopFlow: (id: number) => call<Flow>(`/flows/${id}/stop`, { method: "POST" }),
  records: (id: string, body: { columns: string[]; sort?: string | null; descending?: boolean; limit: number; offset: number }, refinements: Refinement[]) =>
    call<RecordsResult>(`/datasets/${enc(id)}/records`, { method: "POST", body: JSON.stringify({ ...body, refinements }) }),
  projects: () => call<Project[]>(`/projects`),
  project: (id: number) => call<Project>(`/projects/${id}`),
  createProject: (name: string, description: string, dataset_ids: string[]) =>
    call<Project>(`/projects`, { method: "POST", body: JSON.stringify({ name, description, dataset_ids }) }),
  updateProject: (id: number, patch: { name?: string; description?: string }) =>
    call<Project>(`/projects/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteProject: (id: number) => call(`/projects/${id}`, { method: "DELETE" }),
  addProjectDataset: (id: number, dataset_id: string) =>
    call<Project>(`/projects/${id}/datasets`, { method: "POST", body: JSON.stringify({ dataset_id }) }),
  setProjectLinks: (id: number, links: ProjectLink[]) =>
    call<Project>(`/projects/${id}/links`, { method: "PUT", body: JSON.stringify({ links }) }),
  removeProjectDataset: (id: number, dataset_id: string) =>
    call<Project>(`/projects/${id}/datasets/${enc(dataset_id)}`, { method: "DELETE" }),
  createPage: (projectId: number, page: { title: string; columns?: number; components?: PageComponent[] }) =>
    call<Page>(`/projects/${projectId}/pages`, { method: "POST", body: JSON.stringify(page) }),
  updatePage: (id: number, patch: { title?: string; columns?: number; position?: number; components?: PageComponent[] }) =>
    call<Page>(`/pages/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deletePage: (id: number) => call(`/pages/${id}`, { method: "DELETE" }),
  registerFiles: (body: { uri: string; format: string; name: string; location: string; description?: string }) =>
    call<Dataset>(`/datasets/files`, { method: "POST", body: JSON.stringify(body) }),
};

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined) return "?";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e7) return `${(n / 1e6).toFixed(1)}M`;
  return n.toLocaleString();
}

export interface Paged<T> { items: T[]; next_page_token: string }
export interface SourceProject { id: string; name: string; source: boolean }
export interface SourceTable { id: string; name: string; type: string; registered: boolean; partitioned_by?: string }
export interface SourceFile { name: string; size: number; updated: string }
