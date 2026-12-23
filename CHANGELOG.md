# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Time zones:** every port has a `timezone` (IANA name), and `getPortLocalTime(identifier, date?)` returns the local date, time and UTC offset. It is also available as an LLM tool.
- **UN/LOCODE cross-check:** `npm run check:locodes` compares the dataset with an official UN/LOCODE release and writes `data/locode_review.json`. `getDataInfo()` reports the release as `unlocode_edition` and `unlocode_sha256`, and the time zone source as `timezone_source`.
- **Edition check:** a monthly workflow opens an issue when NGA or UNECE publishes a newer edition.
- **CSV input:** `scripts/clean_wpi.py` reads the CSV that NGA publishes, as well as a GeoJSON export of it.
- **Release data bundle:** each GitHub Release now has a `seaport-data-<version>.tar.gz` with the dataset, metadata, a JSON Schema for `Port`, the LLM tool definitions, the conformance cases and SHA-256 checksums. Build it locally with `npm run build:bundle`.
- **Conformance cases:** `conformance/cases.json` lists language-neutral calls and expected results, so ports to other languages can check they behave the same.
- **Sourced corrections:** `data/overrides.json` holds corrections to the WPI data, each with a reason and a source. `getDataInfo()` reports how many were applied as `overrides_applied`.
- **Validation:** `npm run validate:data` fails when a field is null for every port, and when an override is undocumented or missing from the data.

### Fixed

- **Wrong LOCODEs:** seven ports had a LOCODE that belongs to another place or is not valid. They are corrected against UN/LOCODE:

  | WPI | Port | Was | Now |
  |---|---|---|---|
  | 3770 | Tobermory, Canada | `GBTOB` | `null` |
  | 4210 | Cockburn, Canada | `BSCBT` | `null` |
  | 8680 | St Petersburg, United States | `RULED` | `USPIE` |
  | 10978 | Amber Cove, Dominican Republic | `COAMB` | `null` |
  | 11782 | Salina, Caribbean Netherlands | `BRSAA` | `null` |
  | 46340 | Cogo, Equatorial Guinea | `GCCOG` | `GQCOG` |
  | 62118 | Hibikinada, Japan | `JBHBI` | `JPHBI` |

  `GBTOB`, `BSCBT` and `RULED` now resolve only to Tobermory (Scotland), Cockburn Town (Bahamas) and St Petersburg (Russia). They were shared with the wrong port, so 24 LOCODEs are now shared instead of 27.

- **Underkeel clearance:** `scripts/clean_wpi.py` treated the categorical values of `underkeel_clearance_mgmt` as missing. The field stays `null` for every port until the data is regenerated from the WPI export.

## [2.0.0] - 2026-12-07

### Breaking changes

- **Boolean filters are three-state.** `has_pilotage`, `has_container_facility` and `has_dry_dock` set to `false` now match only ports recorded as lacking the facility. Ports where the value is unknown (`null`) no longer match. For example, `has_container_facility: false` used to match 3,544 ports and now matches 155. Use the new `flags` filter with `null` to find unknown ports.
- **`min_channel_depth_m: 0` no longer matches ports with unknown depth.**
- **`calculateDistanceMatrix()`** distances have 2 decimal places (they were whole km). The input list is deduplicated and capped at 100 ports by default (`maxPorts` option). The result gains `unresolved` and `ambiguous`, and each port entry includes `wpi_number`.
- **`Port.standard_nautical_chart` is typed `number | null`.** It was typed as a string, but the data has always held numbers.
- **Invalid input throws.** Out-of-range coordinates, negative or non-finite distances, wrongly typed arguments, unknown filter keys and unknown option keys now throw `RangeError`, `TypeError` or `Error`. They used to return empty or odd results.
- **Package layout:**
  - The script-tag bundle moved from `dist/seaport-data.min.js` to `browser/seaport-data.min.js`. The global `SeaportData` is unchanged.
  - An ES module build is added under `esm/`, with an `exports` map for `.`, `./tools` and `./geojson`.
  - Deep imports into `lib/` or `dist/` are not supported.
- **Tool definitions changed shape.** `portTools` now covers every public function (27 tools), with stricter, bounded schemas. `ToolDefinition.parameters` gains `additionalProperties: false`.

### Added

- **Lookup by WPI number:**
  - `getPortByWpiNumber`, `getPortsByWpiNumbers`.
  - `lookupPorts`, which takes LOCODEs and WPI numbers and reports each input as resolved, ambiguous or unresolved.
- **Vessel compatibility:** `findPortsForVessel({ length_m, beam_m, draft_m }, options)` reports each check as `pass`, `fail` or `unknown`. It supports facility requirements and an under-keel clearance.
- **Comparison:**
  - `comparePorts(identifiers)` compares ports side by side, grouped by category, and flags fields that differ.
  - `findAlternativePorts(reference, options)` finds nearby substitutes and lists their capability differences.
- **Geospatial:**
  - `findPortsInBoundingBox`, which handles boxes that cross the antimeridian.
  - `findPortsNearRoute`, for corridor search along great-circle segments. This is geometric proximity only, not navigable routing.
  - Every distance function accepts `unit: 'km' | 'nm' | 'mi'`.
  - `findNearbyPorts` accepts `limit` and `filters`.
  - `findNearestPort` accepts `maxDistance`.
- **Search:**
  - `searchByName(query, { fuzzy })` tolerates typos and ranks results by relevance.
  - All name matching ignores accents and case ("São Tomé" finds "Sao Tome").
  - `getAutocompleteSuggestions` takes `limit` and `includeAlternateNames`.
- **Filters:**
  - `flags` gives a three-state match on any boolean field.
  - `ranges` gives an inclusive min/max on any numeric field.
  - New exact-match filters: `region`, `water_body`, `repairs`, `dry_dock`, `railway`, `wpi_number`.
- **Pagination and sorting:** `findPorts(filters, { limit, offset, sortBy, order })`. `getPortCount(filters)`.
- **Discovery:** `getCountries()`, `getRegions()` and `getWaterBodies()` return the valid filter values with port counts.
- **Statistics:** `getPortStatsByRegion` and `getPortStatsByWaterBody` are new. All stats include depth ranges and facility coverage (true / false / unknown).
- **Provenance:** `getDataInfo()` returns the source, edition, generation date, record count, checksums and library version.
- **GeoJSON:** `portsToGeoJSON` and `portToFeature` from `seaport-data-js/geojson`.
- **LLM tools:** `callPortTool(api, name, args)` runs a tool call with argument validation and default page sizes.
- **Data pipeline:**
  - `npm run validate:data` checks every record against the `Port` type.
  - `npm run diff:data` compares two dataset versions.
  - `data/metadata.json` records provenance.
  - `scripts/clean_wpi.py` takes command-line arguments instead of hard-coded paths.

### Changed

- **Data loading:** the dataset is decompressed on the first call that needs it, using the native `DecompressionStream` where available. pako is loaded only as a fallback.
- **Bundle size:** the browser bundle went from 413 KiB to 366 KiB gzipped.
- **Route search speed:** `findPortsNearRoute` skips segments that can't be within range, so it is about 20× faster on long routes. 500 waypoints now take about 14 ms instead of 240 ms. Results are unchanged.
- **Shared LOCODEs:** 27 LOCODEs belong to more than one port. Functions that return a single port now consistently use the one with the lowest WPI number.
- **Input normalization:** LOCODEs and country codes are case-insensitive and ignore surrounding whitespace.

### Fixed

- **Packaging:** the published package could include unrelated files from a local `dist/` folder. The `files` list is now explicit, and a CI smoke test checks the packed tarball.
- **Security:** fixed dev-dependency audit findings (1 critical, 2 high, 4 moderate) that would have blocked the release workflow.

### Upgrading from 1.x

1. Review any filter that uses `false` for `has_pilotage`, `has_container_facility` or `has_dry_dock`. To keep the old "not known to have it" meaning, combine `false` and `null` results with `flags`, or filter in your own code.
2. Expect thrown errors on invalid input where 1.x returned empty results.
3. Update script tags and CDN URLs from `dist/` to `browser/`.
4. If you round or compare matrix distances, account for the 2-decimal values.

## [1.0.1] - 2026-09-19

### Changed

- Updated CodeQL action versions and the release workflow.

## [1.0.0] - 2026-09-18

### Added

- Initial release: World Port Index data with lookup by UN/LOCODE and country, name search, proximity search, distance calculations, country statistics and LLM tool definitions.

[2.0.0]: https://github.com/aashishvanand/seaport-data-js/compare/v1.0.1...v2.0.0
[1.0.1]: https://github.com/aashishvanand/seaport-data-js/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/aashishvanand/seaport-data-js/releases/tag/v1.0.0
