# Share

Discover projects can be kept and passed on in four ways: bookmarks, snapshots and galleries, export, and sharing with other users.

## Bookmarks

A bookmark saves a page with its refinements.

1. Refine the page.
2. Choose **Bookmark** in the toolbar, or **Add bookmark** on the **Bookmarks** tab of the side panel.
3. Enter a **Name** and an optional **Description**, then **Save bookmark**.

The **Bookmarks** tab lists them. Click one to open the page with its refinements. **Copy link** copies an address that opens it. The bin deletes it.

## Snapshots

A snapshot is a picture of a component or a page, kept with its refinements and a comment.

- Choose the camera on a component's title bar for that component.
- Choose **Snapshot page** on the **Snapshots** tab for the whole page.

Enter a **Title** and a **Comment** (what the snapshot shows), then **Save snapshot**.

The **Snapshots** tab lists snapshots with a thumbnail, the date and the refinements. Click one to view it.

## Galleries

A gallery is an ordered set of snapshots with captions, for a review or a report.

1. On the **Snapshots** tab, tick the snapshots to include, or none for all.
2. Choose **New gallery**.
3. In the gallery viewer, edit the title and each caption. Use **Move earlier** and **Move later** to reorder, **Add snapshot…** to add one, and **Remove from gallery** to take one out.
4. **Export to PDF** opens the gallery as a printable page. Choose Save as PDF in the print dialog.

**Copy link** copies an address that opens the gallery. The arrow keys move between snapshots. **Delete gallery** removes the gallery but keeps the snapshots.

## Export

**Export** in the toolbar writes refined records out.

1. Choose the **Data set**. The dialog shows how many sample records the current refinements leave.
2. Choose a **Destination**:
   - **Download CSV**: a file in your browser.
   - **BigQuery table**: a new table, named as `project.dataset.table`. You need permission to create tables in that data set.
   - **Cloud Storage files**: a **Folder** such as `gs://my-bucket/exports`, and a **Format** (Parquet or CSV). You need permission to write to the bucket.
3. Choose **Export**.

Export writes the sample records that match the refinements, including refinements that come through a [link](discover.md#data-sets-and-links) from another data set.

## Sharing a project

When Wayfinder uses Google sign-in, you can share a project with other users.

1. Choose **Share** in the toolbar.
2. Enter the person's **Email** and choose **Access**: **Can view** or **Can edit**. Then **Share**.
3. Send them the project's address from your browser, or let them find it under **Shared with me**. **Done** closes the dialog.

The people you share with see the project under **Shared with me** on the Projects tab. A person who has not signed in yet shows as "not signed in yet"; the share applies when they first sign in. Change access with the list next to each name, or stop sharing with the bin.

Queries run with each person's own Google access. They see a data set only if they can already read its source table or files. For the sample, Wayfinder grants them read access to the sample table in your working data set.

A shared project shows "Shared by" with the owner's name and the access level. Viewers can refine, open bookmarks and snapshots, and export. Editors can also change pages and components.
