# Administration

The **Administration** page is for administrators. Open it with the gear in the top bar. Other users do not see the gear.

![The Administration page](../images/admin.png)

## Who is an administrator

- Accounts listed at install time (`--admin-email`, or `WAYFINDER_ADMIN_EMAILS`) are always administrators. They show under **Fixed administrators**.
- If no administrators are listed, the first person to sign in becomes one.
- An administrator can make other users administrators on this page.
- Without sign-in (a local install), the single local user is the administrator.

## Installation

The top of the page shows how Wayfinder is installed. These are set at install time and cannot be changed here:

| Item | Values |
|---|---|
| **Sign-in** | Google accounts, or none (single local user) |
| **Warehouse** | BigQuery, or Local (DuckDB) for trying Wayfinder without Google Cloud |
| **Metadata database** | Postgres (Cloud SQL) or SQLite |
| **Language model** | The provider and model, or Off, and any problem with the set-up |
| **Address** | The address users open |

To install or redeploy Wayfinder, see the [install guide](https://github.com/rittmananalytics/cloud-data-wayfinder/blob/main/docs/install.md).

## Google Cloud settings

These settings apply to every user. Each shows its current value. **Use default** returns a setting to the value set at install time. **Save settings** saves your changes; they apply from then on.

| Setting | What it does |
|---|---|
| GCP project that runs and pays for queries | The project whose BigQuery jobs run Wayfinder's queries and are billed |
| Projects listed under Sources | Projects offered in Add data, comma-separated, listed first. Empty lists Wayfinder's own project first, then every project each user has a role on. Users can still type any other project ID |
| Prefix for working data sets | Each user gets a working data set per BigQuery location for samples, external tables and uploads, named with this prefix |
| Prefix for Transform output data sets | Where **Create data set…** in Transform writes new tables |
| Rows sampled from each source table | Sample size for profiling, Explore, Transform and Discover. Default 1,000,000 |
| BigLake connection for Iceberg files | `project.location.connection`. Needed only for Iceberg files in Cloud Storage |
| Dataform region, Dataform repository | Where Transform's **Create data set…** writes and runs SQLX files |
| Service account Dataform runs as | Dataform runs Transform jobs as this account. It needs to read the source tables and write to the output data sets |
| Language model | Empty (off), `anthropic` or `vertex` |
| Language model id | The model, such as `claude-opus-5-5` |
| Email domains allowed to sign in | Comma-separated, such as `example.com`. Empty allows any Google account |

## Language model

The language-model features are off by default. To turn them on:

- **anthropic**: the Claude API. The installation needs an Anthropic API key. The install script stores it in Secret Manager (`--llm anthropic`).
- **vertex**: Claude on Google Cloud Vertex AI, billed to the GCP project above. Enable the Claude model in Vertex AI Model Garden first. The install script gives the app's service account the Vertex AI User role (`--llm vertex`).

If the set-up is incomplete, the **Language model** line at the top of the page says what is missing. See [Language-model features](language-model.md) for what is sent to the model.

## Users

The **Users** table lists everyone who has signed in, with their email, name, role, last sign-in and status.

- Change **Role** to **Administrator** or **User**.
- **Disable** stops a user from signing in. **Enable** lets them back in.
- You cannot disable your own account, and Wayfinder keeps at least one administrator.

Each user's data access comes from their own Google account. To let someone see a BigQuery table or bucket, grant them access in Google Cloud. Wayfinder does not grant access to source data.
