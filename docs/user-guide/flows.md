# Flows

A flow runs wrangles that you have published, in the order you set, to refresh their data sets. One can follow another, two can start when one finishes, and one can wait for several others. Start a flow yourself or put it on a schedule.

![A flow](../images/flow.png)

## Making a flow

1. In the Library, open the **Flows** tab and choose **+ Flow**.
2. Give it a name and choose **Create flow**.
3. Choose **Add wrangles**, tick the ones you want and choose **Add**.

The list holds the wrangles from the [Wrangles tab](wrangle.md#the-wrangles-tab) that you have [published](wrangle.md#saving-the-result) at least once. A flow runs the steps as they were last published, so publish again after you change them. Each wrangle can be in a flow once, and a flow can hold up to 50.

Click the name or description to change it. **…**, then **Delete flow**, deletes the flow and its history. The wrangles and data sets stay.

## Reading the diagram

| Shape | Meaning |
|---|---|
| Cylinder or page on the left | A table or file that the flow reads and does not make |
| Script in a ring | A wrangle |
| Table next to the ring | The data set it writes |
| Solid line | Data: the wrangle reads this |
| Dashed line | Order only: it waits, but does not read this |
| **!** on a ring | It reads a data set made in this flow, but does not wait for it |

## Setting the order

When you add a wrangle that reads the output of another one in the flow, it starts after it. To change the order, either:

- Drag from an output to the ring of another wrangle. That wrangle then starts after the first.
- Click a wrangle and tick the ones it **starts after**. **Wait for all others** ticks every one.

| To do this | Set this |
|---|---|
| Run B after A | B starts after A |
| Start B and C together when A finishes | B starts after A, and C starts after A |
| Run D when everything else is done | D: **Wait for all others** |

A wrangle that starts after nothing starts as soon as the flow does. You cannot make a loop. When you remove a wrangle, the ones after it follow the ones before it.

## Running it now

Choose **Run now**. Each ring shows its state:

![A finished run, with the details of one wrangle](../images/flow-run.png)

| State | Meaning |
|---|---|
| Waiting | It starts when the ones before it are done |
| Starting, Running | Dataform is running it |
| Done | Its data set has the new data |
| Failed | Click it to see why |
| Skipped | One before it failed, or the flow was stopped |

If a wrangle fails, the ones after it are skipped and the rest carry on. **Stop** starts no more wrangles; those already running finish. You can close the page while a flow runs.

**Runs** lists the last 10. Choose one to see it in the diagram.

## Running it on a schedule

Choose **Schedule**, then every hour, day or week, and a time in your time zone. **Repeat: Off** removes it. If the last run is still going when the next is due, that one is skipped.

Flows run as you. If your Wayfinder account is disabled, or your Google sign-in is revoked, they fail until you sign in again.

A published data set can also have its own [refresh schedule](wrangle.md#refreshing-a-data-set). Turn that off for the ones in a flow, or they run twice.
