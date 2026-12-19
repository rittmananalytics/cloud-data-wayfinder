# Map boundaries

Simplified from Natural Earth (public domain, https://www.naturalearthdata.com):

- `world.json`: 1:50m admin 0 countries
- `uk-nations.json`: 1:50m admin 0 map units for England, Scotland, Wales and Northern Ireland
- `us-states.json`: 1:110m admin 1 states

Each feature has `id`, `name` and `keys` (lower-case names, codes and common aliases used to match data values).
Simplified with mapshaper, then rings rewound to the winding d3-geo expects (outer rings clockwise). Loaded only when a map is drawn.
