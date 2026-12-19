import { request } from "@playwright/test";
import { apiURL, citiesId, londonId, ridesId, seedDataset } from "./env";
import { waitReady } from "./fixtures";

/** Register the seed tables once, so every spec can rely on them. */
export default async function globalSetup() {
  const api = await request.newContext({ baseURL: apiURL });
  const res = await api.post("/api/sources/scan", { data: { dataset: seedDataset } });
  if (!res.ok()) throw new Error(`Could not scan ${seedDataset}: ${res.status()} ${await res.text()}`);
  for (const id of [ridesId, citiesId, londonId]) await waitReady(api, id);
  await api.dispose();
}
