import { request, type APIRequestContext } from "@playwright/test";
import { apiURL, workDataset } from "./env";

/** Prefix of the tables the upload test (ADD-06) creates in the working dataset. */
export const UPLOAD_PREFIX = "upload_e2e_upload_";

/** Delete upload test tables, including ones left by earlier runs that stopped part way.
 *  Removing an uploaded data set from the Library deletes its table, so each leftover
 *  table is added to the Library and then removed. */
export async function removeUploadTables(api: APIRequestContext) {
  const res = await api.get(`/api/sources/tables?${new URLSearchParams({ dataset: workDataset })}`);
  if (!res.ok()) return; // no working dataset yet
  const tables: { id: string; registered: boolean }[] = (await res.json()).items;
  for (const t of tables.filter((x) => x.id.split(".").pop()!.startsWith(UPLOAD_PREFIX))) {
    if (!t.registered) {
      // Added back as an uploaded data set (it is an upload_ table in the working dataset).
      await api.post("/api/datasets/table", { data: { table_id: t.id } });
    }
    await api.delete(`/api/datasets/${encodeURIComponent(t.id)}`);
  }
}

export default async function globalTeardown() {
  const api = await request.newContext({ baseURL: apiURL });
  await removeUploadTables(api);
  await api.dispose();
}
