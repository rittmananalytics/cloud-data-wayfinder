# Install Cloud Data Wayfinder on Cloud Run

`deploy/install.sh` installs Wayfinder in a Google Cloud project you own. Run it from a clone of the repository. Re-run it to update Wayfinder to the code you have checked out.

To try Wayfinder without Google Cloud first, use local mode (DuckDB). See [Local mode](../README.md#local-mode).

## What you need

- A Google Cloud project with billing enabled. It can be a new project; your data can stay in other projects (see [Data in other projects](#data-in-other-projects)).
- The [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) with the beta component (`gcloud components install beta`), signed in with `gcloud auth login` as someone with Owner on the project (or Editor plus Project IAM Admin and Secret Manager Admin).
- `openssl` and `bash` (macOS, Linux, or Cloud Shell, which has everything already).
- To decide who can sign in. See [Who can sign in](#who-can-sign-in).

## Before you start: choices to make

| Choice | Option | Notes |
|---|---|---|
| Region | `--region` | Where Cloud Run, Cloud SQL and Dataform run. Pick one near your users and data. BigQuery data can be in any location; Wayfinder makes a working data set in each location you use |
| Who can sign in | `--domain` | One email domain, such as `example.com`. Leave it out to allow any Google account the consent screen allows |
| Who can run queries | `--grant-domain`, `--grant-group` | Gives BigQuery Job User on this project, which every user needs. You can also grant it one person at a time |
| Language model | `--llm` | Off unless you choose `anthropic` or `vertex` |
| Web address | `--hostname` | Your own domain name, such as `wayfinder.example.com`. Leave it out to use the `run.app` address |

## Run it

```bash
deploy/install.sh --project my-project --admin-email you@example.com \
  --domain example.com --grant-domain example.com
```

| Option | Meaning |
|---|---|
| `--project` | Project to install into. Required |
| `--admin-email` | Google account that administers Wayfinder. Required |
| `--region` | Cloud Run, Cloud SQL and Dataform region. Default `europe-west2` |
| `--domain` | Only accounts in this email domain can sign in |
| `--grant-domain`, `--grant-group` | Give everyone in this domain or Google group BigQuery Job User, so they can run queries |
| `--service` | Cloud Run service name. Default `wayfinder` |
| `--db-tier` | Cloud SQL machine type. Default `db-f1-micro` |
| `--client-id`, `--client-secret` | OAuth client. If left out, the script asks for them |
| `--hostname` | Serve Wayfinder at this domain name through a load balancer. See [Your own domain name](#your-own-domain-name) |
| `--llm` | `anthropic`, `vertex` or `off`. Turns the optional language-model features on or off. `anthropic` reads the key from `ANTHROPIC_API_KEY` or asks for it, and keeps it in Secret Manager. `vertex` gives the app's service account Vertex AI User; enable the Claude model in Vertex AI Model Garden first |

## One manual step: the sign-in client

Google does not let a script create an OAuth client, so the script stops once and asks for it. It prints the links and the redirect address to use:

1. Set up the OAuth consent screen. Choose **Internal** or **External** as described in [Who can sign in](#who-can-sign-in). Add these scopes under **Data access**:
   - `.../auth/bigquery`
   - `.../auth/devstorage.read_only`
   - `.../auth/drive.readonly` (only used to read BigQuery external tables over Google Sheets; users can untick it)
2. Create a **Web application** client with the redirect URI the script prints (`https://<service>-<project number>.<region>.run.app/api/auth/callback`, or `https://<hostname>/api/auth/callback` with `--hostname`).
3. Paste the client ID and secret into the script. They are kept in Secret Manager, so re-runs do not ask again.

## Who can sign in

Wayfinder signs people in with Google and then uses each person's own Google access. Which consent screen type to use depends on your accounts:

| Your users | Consent screen | What to expect |
|---|---|---|
| All in one Google Workspace or Cloud Identity organization, and the project is in that organization | **Internal** | No Google review. Only accounts in the organization can sign in. Recommended |
| Personal Gmail accounts, or several organizations | **External**, in **Testing** | Add each person under **Test users** (up to 100). They see a "Google hasn't verified this app" warning and choose Continue. Testing apps may ask people to sign in again after 7 days |
| A public service for anyone | **External**, published | Google must verify the app. The BigQuery and Cloud Storage scopes are sensitive and Drive read-only is restricted, which needs a security assessment. This can take weeks. Unverified apps stop after 100 users |

**Internal** shows only if the project belongs to an organization. `--domain` adds a second check inside Wayfinder, so it is worth setting even with Internal.

## What it creates

| Resource | Purpose |
|---|---|
| Service account `wayfinder-app` | Cloud Run identity. BigQuery User (creates each user's datasets), Cloud SQL Client, Dataform Editor, Service Account User on `wayfinder-dataform`, Cloud Scheduler Admin and Service Account User on itself (one Cloud Scheduler job for each scheduled refresh and flow, and one that keeps running flows going, which call Wayfinder with an OIDC token for this account) |
| Service account `wayfinder-dataform` | Publishes data sets from Wrangle. BigQuery Job User and Data Editor on the project. Narrow these if publishing should reach fewer tables |
| Cloud SQL instance `wayfinder` | PostgreSQL 16 holding users, settings, libraries and dashboards. Daily backups |
| Secrets `wayfinder-*` | OAuth client, encryption key for refresh tokens, database URL |
| Cloud Run service | Built from the `Dockerfile` by Cloud Build. Scales to zero; CPU stays allocated while an instance runs so background profiling finishes |

Cost when idle is mainly Cloud SQL: about £8 to £10 (US$10 to $13) a month for `db-f1-micro`. Cloud Run scales to zero when nobody uses it. BigQuery queries are billed to the project as usual and labelled by user (`wayfinder_user`). Profiling copies a sample of up to 1 million rows per data set into a working data set, which is billed as BigQuery storage.

The script also writes these Cloud Run settings, which the Administration page can override: the query project (`WAYFINDER_GCP_PROJECT`), the administrator, the allowed domain, the Dataform region and service account, and the language model.

## Users

Each user signs in with Google and grants Wayfinder access to BigQuery and Cloud Storage. They then see the data their own account can read. A user needs:

- an account in an allowed domain (if `--domain` was set),
- BigQuery Job User on the project (from `--grant-domain`, `--grant-group`, or granted one by one),
- read access to the datasets and buckets they want to explore.

Administrators manage users and settings on the **Administration** page.

## Data in other projects

Wayfinder runs and bills queries in the install project, but the data can stay where it is. For each project that holds data:

1. Give users read access there as usual: **BigQuery Data Viewer** on the data sets, **Storage Object Viewer** on the buckets. Wayfinder never has more access than the person using it.
2. Give `wayfinder-dataform@<install project>.iam.gserviceaccount.com` **BigQuery Data Viewer** on the data sets that people publish from. Without it, publishing fails with Access Denied.
3. Optional: on the Administration page, list the projects under **Projects listed first in Add data**. Users can still choose any other project they can see, or type its ID.

BigQuery cannot query across locations, so Wayfinder keeps a working data set for each location it meets (for example `wayfinder_work_u1_eu` and `wayfinder_work_u1_us`), all in the install project.

## Optional extras

- **Iceberg files on Cloud Storage** need a BigLake connection. Create one with `bq mk --connection --location=EU --connection_type=CLOUD_RESOURCE wayfinder-biglake`, give the connection's service account Storage Object Viewer on the bucket, and enter `project.eu.wayfinder-biglake` under **BigLake connection** on the Administration page.
- **Language model**: re-run the script with `--llm anthropic` (Claude API key) or `--llm vertex` (Claude on Vertex AI, billed to the project). See the [user guide](user-guide/language-model.md).
- **AI assistants (MCP)**: see [AI assistants](#ai-assistants) below.
- **Embedding**: on the Administration page, turn on **Embedding** and list the sites that may show dashboards, such as `https://intranet.example.com`. See the [user guide](user-guide/embedding.md).

## AI assistants

Your installation has its own MCP server, so Claude, ChatGPT and other assistants can work in it for the people who use it. It runs in the same Cloud Run service. There is nothing more to install, and nothing passes through anyone else's server.

1. Sign in as an administrator, open **Administration**, turn on **MCP server** and save. It is off until you do.
2. Copy the **Server address** that shows under the setting and give it to people. It is `https://<your address>/mcp`. That is your `run.app` address, or your own domain name. Each person also sees it in the person menu, under **AI assistants**.
3. Each person adds the address to their assistant, signs in with the Google account they use for Wayfinder, and chooses **Allow**. On Claude Team and Enterprise plans, an owner adds the address for the organization first. See the [user guide](user-guide/ai-assistants.md#connecting).

You do not need to register the assistant anywhere or change the Google sign-in client. The assistant registers itself with your installation, and Google returns to the same address as for normal sign-in.

What to check:

- **Assistants on the web must reach the address.** Wayfinder must answer requests from the internet over HTTPS. It cannot be behind Identity-Aware Proxy, a VPN or a Cloud Run service that is not public. If a firewall such as Cloud Armor limits who can connect, allow the assistant's addresses. Claude publishes its own [IP addresses](https://platform.claude.com/docs/en/api/ip-addresses).
- **"Couldn't find an MCP server at this URL"** in Claude: check that the address ends in `/mcp`, and that **MCP server** is still on after you reload **Administration**. The switch does nothing until you choose **Save settings**. To test, run `curl -i https://<your address>/mcp`: `401` means the server is on, `404` means it is off.
- **Use the address that the installer printed.** A service has more than one `run.app` address, and an assistant is refused at any other.
- **If the consent screen is External and in Testing**, Google ends each person's access after 7 days. The assistant then asks them to sign in to Wayfinder again. The connection itself stays.

## Your own domain name

Add `--hostname` to serve Wayfinder at your own address:

```bash
deploy/install.sh --project my-project --admin-email you@example.com \
  --domain example.com --grant-domain example.com --hostname wayfinder.example.com
```

The script adds a global external HTTPS load balancer in front of the Cloud Run service: a static IP address (`wayfinder-lb-ip`), a serverless network endpoint group, a backend service, a Google-managed certificate for the hostname, and a rule that sends `http://` on to `https://`. It sets `WAYFINDER_PUBLIC_URL` to `https://<hostname>`. Later runs keep the hostname without the option.

At the end the script prints three steps:

1. **DNS**: add an A record from the hostname to the IP address it prints. With Cloudflare, set **Proxy status** to **DNS only** (grey cloud). Google issues and renews the certificate only when the name points straight at the load balancer.
2. **Sign-in**: add `https://<hostname>/api/auth/callback` to the OAuth client's **Authorized redirect URIs**.
3. **Certificate**: wait until it is `ACTIVE`, 15 to 60 minutes after the A record resolves. Until then the address gives a TLS error. The script prints the command to check.

Sign-in then works only at the new address. Assistants that were connected at the old address must connect again at the new one. The load balancer adds about US$18 a month. To change the hostname, run the script again with the new `--hostname`: it makes a new certificate and moves the load balancer to it.

## Updating

Pull the latest code and run the script again with the same options. Existing resources, secrets and data are kept. See the [release notes](release-notes.md) for anything to do after a new version.

## Removing Wayfinder

```bash
gcloud run services delete wayfinder --region europe-west2 --project my-project
gcloud sql instances delete wayfinder --project my-project
for s in $(gcloud secrets list --project my-project --filter="name~wayfinder-" --format="value(name)"); do gcloud secrets delete "$s" --project my-project --quiet; done
gcloud iam service-accounts delete wayfinder-app@my-project.iam.gserviceaccount.com --project my-project
gcloud iam service-accounts delete wayfinder-dataform@my-project.iam.gserviceaccount.com --project my-project
```

If you used `--hostname`, remove the load balancer first:

```bash
G="--global --project my-project --quiet"
gcloud compute forwarding-rules delete wayfinder-lb-https $G; gcloud compute forwarding-rules delete wayfinder-lb-http $G
gcloud compute target-https-proxies delete wayfinder-lb-https $G; gcloud compute target-http-proxies delete wayfinder-lb-http $G
gcloud compute url-maps delete wayfinder-lb-map $G; gcloud compute url-maps delete wayfinder-lb-redirect $G
gcloud compute backend-services delete wayfinder-lb-backend $G
gcloud compute network-endpoint-groups delete wayfinder-lb-neg --region europe-west2 --project my-project --quiet
for c in $(gcloud compute ssl-certificates list --project my-project --filter="name~^wayfinder-cert-" --format="value(name)"); do gcloud compute ssl-certificates delete "$c" $G; done
gcloud compute addresses delete wayfinder-lb-ip $G
```

Then delete the `wayfinder_work_*` and `wayfinder_out_*` BigQuery data sets, the `wayfinder` Dataform repository and the OAuth client if you no longer need them. Use your own project, region and service name in place of `my-project`, `europe-west2` and `wayfinder`.

## If something fails

- **The build fails with a permission error on the build service account**: newer projects build with the Compute Engine default service account, which needs the Cloud Run Builder role. Run `gcloud projects add-iam-policy-binding my-project --member serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com --role roles/run.builder` (the project number is in the script's output), then run the script again. See [Cloud Run build service account](https://docs.cloud.google.com/run/docs/configuring/services/build-service-account).
- **"Access blocked: app is not verified" or "not a test user"**: the consent screen is External. Add the person under **Test users**, or use Internal. See [Who can sign in](#who-can-sign-in).
- **An IAM binding is refused for `domain:` or `group:`**: an organization policy limits which domains can be granted roles. Use `--grant-group` with a group in your organization, or grant BigQuery Job User to people one at a time.
- **"Allow unauthenticated" refused**: an organization policy (domain restricted sharing) blocks public Cloud Run services. Nobody can sign in, and no assistant can connect, until this is changed. Wayfinder signs people in itself, so Cloud Run does not need to check them too. If your organization agrees, run `gcloud run services update wayfinder --no-invoker-iam-check --region europe-west2 --project my-project`. See [public access](https://docs.cloud.google.com/run/docs/authenticating/public). Identity-Aware Proxy also works for people, but not for assistants or embedded dashboards.
- **Sign-in says redirect_uri_mismatch**: the client's redirect URI must match the address the script printed exactly.
- **Publishing fails with a permission error**: check `wayfinder-dataform` can read the source table and that the Dataform service agent has Service Account Token Creator on it (the script grants this).
