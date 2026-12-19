/** Settings for one run of the suite. Set by environment variables. */
export const mode = (process.env.E2E_MODE || "local") as "local" | "bigquery";
export const isBigQuery = mode === "bigquery";
export const project = process.env.E2E_PROJECT || "wayfinder-local";
export const bucket = process.env.E2E_BUCKET || "wayfinder-e2e-local";
export const location = process.env.E2E_LOCATION || "EU";
export const apiURL = `http://localhost:${process.env.E2E_API_PORT || "8100"}`;
export const workPrefix = process.env.E2E_WORK_PREFIX || "wayfinder_e2e_work";

/** Resources the test account must NOT be able to read (created by setup/gcp-setup.sh). */
export const forbiddenTable = process.env.E2E_FORBIDDEN_TABLE || `${project}.wayfinder_e2e_private.secret`;
export const forbiddenURI = process.env.E2E_FORBIDDEN_URI || `gs://${bucket}-private/secret.csv`;

export const seedDataset = `${project}.wayfinder_e2e`;
export const ridesId = `${seedDataset}.rides`;
export const citiesId = `${seedDataset}.cities`;
export const londonId = `${seedDataset}.london_rides`;
export const talksURI = `gs://${bucket}/e2e/talks.csv`;
export const workDataset = `${project}.${workPrefix}_${location.toLowerCase().replace(/-/g, "_")}`;

/** Facts about the seed data (see seed/seed.sql). Both modes give the same figures. */
export const seed = {
  rides: 1200,
  cities: 7,
  ridesByCity: { London: 480, Manchester: 300, Leeds: 180, Bristol: 120, Edinburgh: 120 },
  cars: { Standard: 300, Comfort: 300, Exec: 300, XL: 300 },
  ridesAttributes: 11,
  starsMissing: 60,
  cancelled: 48,
  friendlyNotes: 400,
  ireland: 120,
  averagePrice: 29.875,
  talks: 6,
  talksColumns: ["title", "guest", "transcript", "published"],
};
