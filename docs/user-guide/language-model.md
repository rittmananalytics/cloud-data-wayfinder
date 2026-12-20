# Language-model features

Wayfinder has three optional features that use a language model (Claude). They are off unless your administrator turns them on. Everything else in Wayfinder works without them.

## What is sent to the model

Only metadata: data set and attribute names, types, descriptions, tags and the most common values of each attribute. Whole records are never sent.

Wayfinder checks every answer before you see it. Unknown data sets and attributes are dropped, and suggested transform steps must compile to valid SQL. Nothing the model returns runs without that check, and you choose what to keep.

## Ask

The **Ask** box shows above the Catalog cards. Type a question in plain words, such as "which London rides got the lowest ratings last summer?", and choose **Ask**.

The answer names a data set, explains its choice, and lists the refinements it would apply and the attributes to look at. **Explore** with the data set name opens it with those refinements. Check the refinements in Explore before relying on them.

A search in the header with more than one word is also offered to Ask.

## Suggest description

In Quick Look, **Suggest description** drafts a description, tags and notes on the attributes from the data set's metadata. Edit the description, then **Save description**, or **Cancel**. **Add tags** adds the suggested tags. The attribute notes are for you to read; they are not saved.

## Describe a change

In Transform, **Describe a change** takes a request such as "split name into first and last name" or "group the payment types into card and cash". Choose **Suggest steps**. Each proposed step shows what it does:

- **Preview** shows the step on the data grid.
- **Add** adds it to the script.

See [Transform](transform.md).

## Turning the features on

An administrator sets the language model on the Administration page or at install time. See [Administration](administration.md#language-model).
