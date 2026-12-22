# Language model

Wayfinder has three optional features that use a language model (Claude). They are off unless an administrator turns them on. Everything else works without them.

To use Wayfinder from an assistant such as Claude or ChatGPT, see [AI assistants](ai-assistants.md). That is a separate feature.

## Ask

The **Ask** box shows above the cards in the Library. Type a question, such as "which London rides got the lowest ratings last summer?", and choose **Ask**. A search with more than one word is also offered to Ask.

The answer names a data set, explains the choice, and lists the filters it would use and the columns to look at. **Analyze**, with the data set's name, opens the data set with those filters. Check them before you rely on the result.

## Suggest description

In a data set's Quick Look, choose **Suggest description**. It drafts a description, tags and notes on unclear columns. Edit the description, then choose **Save description**. **Add tags** adds the tags. The notes are for you to read and are not saved.

## Describe a change

In Wrangle, type what you want in **Describe a change**, such as "split name into first and last name". Choose **Suggest steps**. **Preview** shows a step in the grid. **Add** adds it, and **Add all N steps** adds every one.

## What is sent to the model

Names, types, descriptions and tags of data sets and columns, and the most common values of each column. Whole rows are never sent.

Wayfinder checks each answer before you see it. Names that do not exist are dropped, and suggested steps must turn into valid SQL. Nothing runs until you choose it.

## Turning it on

See [Administration](administration.md#language-model).
