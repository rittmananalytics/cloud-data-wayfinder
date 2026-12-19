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
  information_potential: number;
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
  views: number;
  tags: string[];
}

export interface DatasetDetail extends Dataset {
  attributes: Attribute[];
  related: { id: string; name: string; shared_attributes: string[] }[];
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

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail ?? `${res.status} ${res.statusText}`);
  }
  return res.json();
}

const enc = encodeURIComponent;

export const api = {
  search: (params: Record<string, string>) =>
    call<SearchResult>(`/datasets?${new URLSearchParams(params)}`),
  detail: (id: string) => call<DatasetDetail>(`/datasets/${enc(id)}`),
  preview: (id: string) => call<Preview>(`/datasets/${enc(id)}/preview`),
  setTags: (id: string, tags: string[]) =>
    call<string[]>(`/datasets/${enc(id)}/tags`, { method: "PUT", body: JSON.stringify({ tags }) }),
  remove: (id: string) => call(`/datasets/${enc(id)}`, { method: "DELETE" }),
  reprofile: (id: string) => call(`/datasets/${enc(id)}/profile`, { method: "POST" }),
  sources: () => call<{ id: string; location: string }[]>(`/sources`),
  scan: (dataset: string) =>
    call<{ registered: string[] }>(`/sources/scan`, { method: "POST", body: JSON.stringify({ dataset }) }),
  registerTable: (table_id: string) =>
    call<Dataset>(`/datasets/table`, { method: "POST", body: JSON.stringify({ table_id }) }),
  registerFiles: (body: { uri: string; format: string; name: string; location: string; description?: string }) =>
    call<Dataset>(`/datasets/files`, { method: "POST", body: JSON.stringify(body) }),
};

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined) return "?";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
  return n.toLocaleString();
}
