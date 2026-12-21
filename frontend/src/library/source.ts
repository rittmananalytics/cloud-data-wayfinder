import type { Dataset } from "../api";

type Source = Pick<Dataset, "source_type"> & Partial<Pick<Dataset, "published" | "file_format" | "source_uri">>;

export const SOURCE_TYPES: Record<string, string> = {
  table: "BigQuery table",
  view: "BigQuery view",
  external: "BigQuery external table",
  iceberg: "Iceberg table",
  gcs: "Files on Cloud Storage",
  upload: "Uploaded file",
};

const FORMATS: Record<string, string> = {
  CSV: "CSV", NEWLINE_DELIMITED_JSON: "JSON", JSON: "JSON", PARQUET: "Parquet", AVRO: "Avro", ORC: "ORC",
};

/** Where a data set comes from, in words. */
export function sourceLabel(d: Source): string {
  if (d.published) return "Made in Wrangle";
  const format = FORMATS[(d.file_format ?? "").toUpperCase()];
  if (d.source_type === "gcs" && format) return `${format} on Cloud Storage`;
  return SOURCE_TYPES[d.source_type] ?? d.source_type;
}

export function datasetIcon(d: Source): string {
  if (d.published) return "route";
  switch (d.source_type) {
    case "gcs": return "file";
    case "upload": return "upload";
    case "view": return "view";
    case "iceberg": return "database";
    default: return "table";
  }
}
