# UI and feature reference

Working name: **Wayfinder** (placeholder, change at any time).

This document lists what the tool must do, based on the BDD material in the project files. It describes layout and workflow only. Wayfinder uses its own name, logo, colours and icons.

Sources: BDD handout (Catalog, Explore, Transform, Discover and Share screens), BDD deep dive deck, BDD 1.1 Data Exploration and Analysis guide.

## Screen mockups

Mockups of the main screens, using Wayfinder's own look and illustrative sample data. They show the target layout, not the current build.

| Screen | Mockup |
|---|---|
| Catalog with search and Quick Look | ![Catalog](mockups/1-catalog.png) |
| Explore with attribute tiles and detail | ![Explore](mockups/2-explore.png) |
| Explore scratchpad chart | ![Scratchpad](mockups/3-scratchpad.png) |
| Transform editor and script | ![Transform](mockups/4-transform.png) |
| Discover project page | ![Discover](mockups/5-discover.png) |
| Share: snapshots and export | ![Share](mockups/6-share.png) |

## 1. Global layout

| Area | Content |
|---|---|
| Header bar | Product name (left), global search box, settings, help, user menu (right) |
| Project bar (inside a project) | Menus: Explore, Transform, Discover. Project name and current page/dataset title in the centre. Project settings, bookmarks and export icons on the right |
| Refinement bar | Under the project bar. Shows each dataset with a record-count bar and each selected refinement as a removable chip. "Clear all" link |
| Left panel (collapsible) | Tabs: Refine By (attribute facets), Bookmarks, Snapshots |
| Main area | Content for the current mode |
| Footer | Tabs for project pages or datasets, with "+" to add one |

## 2. Catalog

- Two tabs at the top: Projects (count) and Data Sets (count), with a "+ Data Set" button.
- Left "Refine By" panel with facets: Usage (created by me), Content (contains dates, contains locations), Metadata (author, tags, last modified, number of records, number of attributes as a range slider).
- Main area: grid of cards. Each card shows name, description, source, record count, a Preview link and a "New" badge for recent items.
- Sort by name, last modified, most viewed.
- Clicking a card opens an inline **Quick Look** panel under its row:
  - Tabs: Data Set Info, Used in Projects, Related Data Sets.
  - Tags (add and remove).
  - Actions: Explore, Add to project, Edit tags, Delete.
  - Summary: view count, last updated.
  - Left and right arrows to move to the next card.
- Preview shows the first 10 rows with all columns.
- Global search covers dataset names, project names, attribute names and metadata.

Wayfinder mapping:
- Data sets come from BigQuery tables and views, and from GCS files exposed as BigQuery external or BigLake tables (CSV, JSON, Parquet, ORC, Avro, Iceberg).
- Upload: a user uploads a file to a GCS landing bucket and Wayfinder registers it as an external table.
- Profiling runs on registration and stores results in a metadata dataset.

## 3. Profiling (runs when a dataset is registered)

- Read a sample (default 1 million rows; configurable).
- Per attribute: detected type, null count, distinct count, min, max, mean, quartiles, top values, mode.
- Detect semantic types: dates in strings, geocodes (lat/long pairs, country and region names), booleans, numbers in strings.
- Set hints: which attributes are searchable, which suit which chart.
- Compute information potential (normalised Shannon entropy, ignoring single-value and all-distinct attributes, penalising nulls).

## 4. Explore

- Header row: records sampled ("9K of 9K"), records viewed, attribute count.
- Toolbar: Favorites filter, Data Type filter, Name filter, Hidden toggle, sort selector, tile or table view switch.
- Sort options: name, information potential, relationship to a chosen attribute (information gain).
- Main area: grid of attribute **tiles**. Each tile shows a small chart chosen by type:
  - Number: histogram with min and max labels.
  - String (low cardinality): horizontal bar list of top values with "N others".
  - Date: time histogram.
  - Geo: choropleth or point map.
  - Text: top terms.
- Tile hover actions: favourite, sort by relationship, hide, "Add to scratchpad".
- Clicking a tile opens an inline **detail panel**:
  - Tabs: Overview (larger chart, box plot or histogram toggle) and Details.
  - Summary statistics table: valid, missing, anomalies, unique values, mode, mean, min, quartiles, median, max.
  - Actions: Add to scratchpad, Save to Discover page, favourite, sort, hide.
- **Scratchpad** (top of Explore): add 1 to 4 attributes. The chart type changes as attributes are added, with the best type picked first and alternatives offered. Save to a Discover page.
- Clicking any value or range anywhere adds a refinement, and every tile updates.

## 5. Transform

- Same project bar and refinement bar.
- Main area: data grid of the sample, with a column header per attribute showing type icon and a small distribution bar. Toggle between grid and list views.
- Column menu (quick transforms): change type, trim, upper/lower/title case, split, group values, bin numbers, truncate date, extract date part, delete attribute.
- **Transformation Editor** (opens above the grid):
  - Expression editor with line numbers.
  - "Functions" and "Attribute" pickers: searchable lists, double-click or drag to insert.
  - Option to use the current refinement state as a condition.
  - Right side: new attribute name, data type, single or multi value.
  - Buttons: Cancel, Preview, Add to Script.
- **Transformation script** panel: ordered list of steps with edit, reorder, delete and undo.
- Actions: Preview (on sample), Commit to project (apply to sample), Create Data Set (run against full data and register a new dataset in the Catalog).
- Function families: string, conversion, maths, date/time, conditional, cleansing (group, bin, split multi-value), enrichment (key phrases, entities, sentiment, language, geotagging from address or IP).

Wayfinder mapping:
- Transforms are a structured list of steps, each compiled to BigQuery SQL.
- Preview runs the SQL on the sample table.
- Create Data Set writes a Dataform SQLX file to a Wayfinder-managed Dataform repository and starts a Dataform workflow invocation. The output table is registered in the Catalog.
- Enrichments use BigQuery functions where possible. Text enrichments (entities, sentiment, key phrases) use the optional LLM layer or BigQuery ML; they are hidden when neither is configured.

## 6. Discover (project pages)

- A project has pages. Each page binds to one or more datasets and has a layout (1, 2 or 3 columns, or a grid).
- Left panel: **Refine By** facets for every attribute. Value lists with search and "Select all", range sliders with histogram for numbers and dates, "Submit".
- Components, each in a frame with title, config, maximise and remove icons:
  - Chart (bar, line, area, scatter, bubble, pie, heat map, box plot, parallel coordinates)
  - Summarization bar (headline metrics and top values)
  - Results table and results list
  - Pivot table
  - Map and thematic (choropleth) map
  - Tag cloud
  - Timeline
  - Containers: column container, tabbed container
- Clicking a value in any component adds a refinement for the whole page.
- Drag and drop to add and arrange components.
- Dataset linking: join two datasets in a project on a key. Linked refinements filter both.
- Views: named, saved queries over a dataset with attribute settings (dimension or metric, default aggregation, display format) and predefined metrics.

Wayfinder mapping:
- Views are BigQuery SQL over the base dataset; predefined metrics are SQL expressions.
- Charts use a modern charting library with Wayfinder's own palette.

## 7. Share

- Bookmarks: save the page and refinement state; shareable link.
- Snapshots: capture of the current page with a comment and the refinement list.
- Galleries: ordered snapshots with comments, shown as a slide viewer; export to PDF.
- Export: dataset or component data to CSV, Parquet or a BigQuery table.
- Project members and roles (author, viewer).

## 8. Optional LLM layer (off by default)

- Natural-language search in Catalog ("tables with customer addresses").
- Suggested transforms on a column (for example "parse this as a date").
- Natural-language expression writing in the Transformation Editor.
- Suggested charts for the scratchpad and Discover pages.
- Text enrichments (entities, sentiment, key phrases).
- Default provider Claude; provider and model set in configuration.

## 9. Out of scope for the first version

- User and role administration beyond Google sign-in and project membership.
- Localisation.
- Incremental dataset updates.
- Custom analytic query language. Wayfinder uses BigQuery SQL.

## 10. Additional detail from the demo video

Key frames from the demo video are kept with the project notes, outside this repository.

Catalog
- The home page opens on Projects with "Recently viewed" and "Most popular" sections, each with "View more".
- The search box shows a drop-down as you type, split into matches inside the catalog (data sets, attribute values, keywords) and matches in other connected sources.
- Choosing facets on the left adds them as chips in the top refinement bar; the dataset count updates ("258 Data Sets" to "116 Data Sets").
- The project Quick Look lists attributes, data sets and pages, with Open, Edit tags and Delete.

Explore
- In the newer version, Explore, Transform and Properties are icon tabs in the dataset header (top right), not menus.
- The dataset header shows "1M of 2B records sampled", records viewed, attribute count and "Add to project".
- The scratchpad ("Visualize the data") sits above the tiles and expands when used.
- Attribute detail opens inline under the tile row with previous and next arrows.
- Scratchpad: each attribute has a drop-down with its aggregation (for example "purchaseamt (sum)"). Chart types offered as thumbnails at the bottom left: bar, stacked bar, bar with line (dual axis), scatter or bubble, parallel coordinates, correlation matrix, binned scatter (heat map).
- Searching attributes in the toolbar filters the tile grid.

Transform
- The column header menu has groups: Quick transformation; String (upper, lower, title case, trim); Convert to; Advanced (group values, bin values, custom transform); Other (sort, favourite, hide).
- Grid toolbar: manage attributes, delete records, add attribute, show whitespace.
- Group values dialog: searchable value list on the left, groups on the right ("+ Value group"). Options: pass unassigned values through or put them in "Other"; replace the attribute or create a new one. Buttons: Cancel, Preview, Save.
- Transformed columns are highlighted in the grid after preview.

Discover
- A new page shows a component drawer on the right with search. Components listed: chart, results table, pivot table, summarization bar, map, tag cloud, results list, component container, tabbed container, web content, iframe, data explorer, binned scatter, box plot, choropleth map, histogram, parallel coordinates, scatter plot matrix.
- Chart component: drop-downs for value axis, category axis and "add a dimension"; sort control; paging ("1-50 of 133").
- Choropleth map: view, geo attribute and ranking attribute drop-downs, with a graded legend.
- "Add data set to current project" dialog: recently viewed and all data sets, with search.
- Data set relationships: a small diagram of the project's datasets. "Edit link" opens a dialog to pick attribute pairs from each dataset as the link key.
- The left refinement panel groups attributes by dataset when several are linked.

Share
- Export dialog: choose dataset, preview rows, file name, destination (local or cluster), format (Avro or CSV), and multi-value handling.
- Left panel tabs for Snapshots (with "New snapshot" and "New gallery") and Bookmarks ("My bookmarks" and "Shared bookmarks").
- Add bookmark dialog: name, description, "share with all project users".
- The footer holds page tabs ("Page 1", "+") and a data set tab.
