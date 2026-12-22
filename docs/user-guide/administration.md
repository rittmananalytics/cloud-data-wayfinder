# Administration

The gear in the top bar opens the Administration page. Only administrators see it.

![The Administration page](../images/admin.png)

Change settings, then choose **Save changes**. They apply to everyone from then on. **Use the installation's value** goes back to what was set when Wayfinder was installed.

## Who is an administrator

- Accounts listed when Wayfinder was installed are always administrators.
- If none were listed, the first person to sign in is one.
- An administrator can make other people administrators, under **People**.
- Without sign-in, the one local user is the administrator.

## Google Cloud

| Setting | What it does |
|---|---|
| **Billing project** | Runs queries and pays for them |
| **Projects listed first in Add data** | Leave empty to list every project the person can see. People can still type any other project ID |
| **BigLake connection** | Needed only for Iceberg files, as `project.location.connection` |

## Sampling

| Setting | What it does |
|---|---|
| **Rows sampled from each table** | The size of each sample. The default is 1,000,000. A change applies when a data set is next profiled |
| **Prefix for working datasets** | The start of the names of the BigQuery datasets that hold samples, tables over files, and uploads |

## Publishing

| Setting | What it does |
|---|---|
| **Prefix for published datasets** | The start of the names of the BigQuery datasets that hold published data sets |
| **Dataform region**, **Dataform repository** | Where the steps are saved and run |
| **Dataform service account** | Runs the steps. It must be able to read the sources and write the results |

## Language model

Off by default. It turns on the features in [Language model](language-model.md).

- **Claude API** needs an Anthropic API key. The installer keeps it in Secret Manager (`--llm anthropic`).
- **Vertex AI** uses Claude on Google Cloud, billed to the billing project. Enable the model in Vertex AI Model Garden first. The installer grants the role it needs (`--llm vertex`).

The page says whether the model is working, and what is missing if it is not.

## AI assistants

Off by default. **MCP server** lets people use Wayfinder from Claude, ChatGPT and other assistants. See [AI assistants](ai-assistants.md).

- When it is on, the **Server address** shows under the setting, with a **Copy** button. People add this address to their assistant.
- Each person connects their own assistant and signs in with their own Google account. The assistant has that person's access and no more.
- Assistants on the web need Wayfinder to be reachable from the internet over HTTPS.
- What an assistant reads goes to the company that runs it. Check that your data policy allows this.
- Turning it off stops every connected assistant at once.

## Embedding

Off by default. **Embedded dashboards** lets people show dashboards in other applications. See [Embedding](embedding.md).

**Sites that may show them** lists the addresses of those applications, such as `https://intranet.example.com`, separated by commas. Browsers refuse any site that is not listed. Turning embedding off stops every embedded dashboard at once.

Viewers of an embedded dashboard do not sign in. They see the data through the access of the person who made it.

## Sign-in

**Email domains allowed** limits who can sign in, such as `example.com`. Leave it empty to allow any Google account. Shown only when Google sign-in is on.

## People

Everyone who has signed in, with their role and last sign-in.

- Change a role to **Administrator** or **User**.
- **Disable** stops a person from signing in, and stops their schedules, embeds and assistants. **Enable** lets them back in.
- You cannot disable your own account, and there is always at least one administrator.

Access to data comes from each person's own Google account. To let someone see a table or bucket, grant it in Google Cloud.

## Installation

How Wayfinder is installed: sign-in, warehouse, database and address. To change these, see the [install guide](https://github.com/rittmananalytics/cloud-data-wayfinder/blob/main/docs/install.md).
