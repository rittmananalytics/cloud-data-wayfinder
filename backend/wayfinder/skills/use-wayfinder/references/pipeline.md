# From raw tables to a dashboard that refreshes

Use this when the person wants the whole thing: "make a sales dashboard from these tables and keep it up to date".

1. **Agree the result.** Which questions must it answer, for whom, and how often must it refresh? If the request already says, do not ask again.
2. **Find the data.** `search_library`, then `browse_sources` and `add_tables`. Set `latest_partition_only` for tables of daily copies.
3. **Look at it.** `describe_data_set` for each. Find the keys that join them, and check for repeated keys with `summarise_data`: compare `count` with `count_distinct`.
4. **Tidy each source.** One wrangle for each, published with a clear name, such as `orders_tidy` and `customers_tidy`.
5. **Combine.** On the main tidy data set, add a `join` step for each of the others, then publish, such as `orders_enriched`.
6. **Total, if the data is large.** Aggregate to the level the charts need and publish, such as `orders_by_month`.
7. **Check.** Compare a total in the final data set with the same total in the source. If the source is sampled, say that you could not compare exactly.
8. **Build the dashboard** on the last data sets, not the raw ones.
9. **Make the flow** with every published wrangle. Leave `after` out, and read the order it chose. Run it once.
10. **Schedule it** in the person's time zone, for after the sources load.

A data set has one list of steps, shared by everything published from it. For two different results from the same source, publish a tidy version first, then make each result from its own published data set. If both must come from the tidy version, publish it twice under two names.

At the end, give links to the dashboard and the flow, and list the data sets you made in order.
