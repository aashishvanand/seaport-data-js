# seaport-data-js

A comprehensive TypeScript library for retrieving seaport data by UN/LOCODE, country, harbor characteristics, and facilities — sourced from the NGA World Port Index (Pub. 150). Includes LLM tool definitions for AI integration.

Sibling project to [airport-data-js](https://github.com/aashishvanand/airport-data-js).

## Install

```bash
npm install seaport-data-js
```

Works in Node.js (CommonJS and ES modules), bundlers, and browsers. A standalone script-tag build is published at `browser/seaport-data.min.js` (global `SeaportData`).

## Usage

```typescript
import { getPortByLocode, findPorts, findNearestPort, findPortsForVessel } from 'seaport-data-js';

const [rotterdam] = await getPortByLocode('NLRTM');
console.log(rotterdam.name, rotterdam.channel_depth_m); // "Rotterdam" 11

const largeSgPorts = await findPorts({ country_code: 'SG', harbor_size: 'Large' });

const nearest = await findNearestPort(1.29, 103.85, { min_channel_depth_m: 12 }, { maxDistanceKm: 200 });
console.log(nearest?.name, nearest?.distance); // nearest matching port + km

const fits = await findPortsForVessel({ length_m: 300, beam_m: 48, draft_m: 14.5 }, { includeUnknown: false });
```

All functions are async. The dataset is decompressed lazily on the first call that needs it, using the native `DecompressionStream` where available.

### LLM tool calling

`seaport-data-js/tools` exports a strict JSON Schema tool definition for every function, plus `callPortTool` to execute tool calls. Schemas are closed (`additionalProperties: false`) and bounded (coordinate ranges, string patterns, `maxItems`, small default page sizes).

```typescript
import * as seaports from 'seaport-data-js';
import { portTools, callPortTool } from 'seaport-data-js/tools';

const response = await anthropic.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 1024,
    messages,
    tools: portTools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })),
});

for (const block of response.content) {
    if (block.type === 'tool_use') {
        const result = await callPortTool(seaports, block.name, block.input as Record<string, unknown>);
        // send `result` back as a tool_result
    }
}
```

### GeoJSON

```typescript
import { findPorts } from 'seaport-data-js';
import { portsToGeoJSON } from 'seaport-data-js/geojson';

map.addSource('ports', { type: 'geojson', data: portsToGeoJSON(await findPorts({ country_code: 'NL' })) });
```

## API

**Lookup**
- `getPortByLocode(locode)` — ports with a 5-character UN/LOCODE (e.g. `"SGKEP"`)
- `getPortByWpiNumber(wpi)` / `getPortsByWpiNumbers(wpis[])` — by NGA WPI number, the stable unique ID
- `lookupPorts(identifiers[])` — LOCODEs and/or WPI numbers, reporting `resolved` / `ambiguous` / `unresolved` per input
- `getMultiplePorts(locodes[])` — one port (or `null`) per LOCODE
- `getPortsByCountryCode(countryCode)`
- `validateLocode(code)`

**Search**
- `findPorts(filters?, { limit, offset, sortBy, order })` — combine filters (see below), paginate, sort
- `getPortCount(filters?)`
- `searchByName(query, { fuzzy, limit, offset })` — case-, whitespace- and accent-insensitive substring match; `fuzzy: true` tolerates typos and ranks by relevance
- `getAutocompleteSuggestions(query, { limit, includeAlternateNames })` — prefix matches (default 10)

**Geospatial** (every distance function accepts `unit: 'km' | 'nm' | 'mi'`)
- `findNearbyPorts(lat, lon, radius?, { unit, limit, filters })` — nearest first
- `findNearestPort(lat, lon, filters?, { maxDistance, maxDistanceKm, unit })`
- `findPortsInBoundingBox({ south, west, north, east }, { filters, limit, offset, sortBy })` — antimeridian-aware
- `findPortsNearRoute(waypoints, maxDistance, { unit, filters, sortBy, limit })` — ports near great-circle segments. **Geometric proximity only, not navigable maritime routing.**
- `calculateDistance(locode1, locode2, { unit })`
- `calculateDistanceMatrix(locodes[], { maxPorts, unit })` — deduplicated, bounded (default 100 ports), reports `unresolved` and `ambiguous`

**Analysis**
- `findPortsForVessel({ length_m, beam_m, draft_m }, { require, filters, underKeelClearance_m, includeUnknown, includeIncompatible })` — per-constraint `pass` / `fail` / `unknown`
- `comparePorts(identifiers[])` — side-by-side comparison by category, flagging differing fields
- `findAlternativePorts(reference, { radius, min_channel_depth_m, filters, limit })` — nearby substitutes with capability differences
- `getPortStatsByCountry(code)` / `getPortStatsByRegion(name)` / `getPortStatsByWaterBody(name)` — counts, depth ranges, facility coverage

**Local time**
- `getPortLocalTime(identifier, date?)` — local date, time and UTC offset at a port (daylight saving included), for a LOCODE or WPI number. String dates with a time need `Z` or a UTC offset

**Discovery and metadata**
- `getCountries()`, `getRegions({ country_code })`, `getWaterBodies({ country_code })` — valid filter values with port counts
- `getDataInfo()` — source, edition, generation date, record count, checksums, library version

The `Port` interface (harbor size/type, depths, vessel limits, pilotage, tugs, cranes, lifts, supplies, repairs, dry dock, ...) is in `src/types.ts`.

### Filters

`PortFilters` fields are combined with AND logic. Properties set to `undefined` are ignored.

- Exact match: `wpi_number`, `locode`, `country_code`, `harbor_size`, `harbor_type`, `harbor_use`, `shelter_afforded`, `navarea`, `region`, `water_body`, `repairs`, `dry_dock`, `railway`
- `min_channel_depth_m` — excludes ports whose channel depth is unknown
- `has_pilotage`, `has_container_facility`, `has_dry_dock` — three-state (see below)
- `flags` — three-state match on **any** boolean field, e.g. `{ flags: { crane_container: true, supply_fuel_oil: true } }`
- `ranges` — inclusive min/max on **any** numeric field, e.g. `{ ranges: { max_vessel_length_m: { min: 300 } } }`; unknown values never match

## Data

- **Source**: [NGA World Port Index](https://msi.nga.mil/Publications/WPI) (Pub. 150), April 2025 edition — a public-domain work of the U.S. Government. 3,802 ports after deduplication. `getDataInfo()` returns the exact provenance.
- **Primary key**: `wpi_number` (NGA's own stable port ID; usually an integer, but e.g. `9510.1` exists). `locode` (UN/LOCODE) is populated for ~88% of ports; minor terminals without an assigned LOCODE have `locode: null`.
- **Shared LOCODEs**: 24 LOCODEs are assigned to more than one port (e.g. `ISFAS` → WPI 450 and 453). Single-result functions (`getMultiplePorts`, `calculateDistance`, `calculateDistanceMatrix`, ...) use the port with the **lowest WPI number**. `getPortByLocode` returns all of them; `lookupPorts` and the matrix report ambiguity; use a WPI number to pick a specific port.
- **Three-state booleans**: most facility/service fields use `true`, `false`, or `null` (meaning "not recorded by NGA", not "absent"). Coverage is sparse for many ports. Filters match these states exactly: `false` matches only ports recorded as lacking the facility, and `null` finds ports where it is unknown. Vessel checks report missing data as `unknown`, never as a pass or fail.
- **Input handling**: country codes and LOCODEs are case-insensitive and whitespace-tolerant. Out-of-range coordinates, negative distances, and wrongly typed arguments throw a `RangeError` / `TypeError`; unknown filter keys and options throw an `Error`.
- **Corrections**: `data/overrides.json` lists the few values changed from what NGA publishes, each with a reason and a source. `getDataInfo().overrides_applied` is the count.
- **Time zones**: `timezone` is an IANA name derived from the coordinates with [geo-tz](https://github.com/evansiroky/node-geo-tz) (boundaries © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/)). Offshore terminals use the zone of the nearest port in their country.
- **LOCODE review**: LOCODEs are checked against the official UN/LOCODE release named in `getDataInfo().unlocode_edition`. `data/locode_review.json` lists codes that are not in UN/LOCODE or lack its port function, and proposes codes for ports without one. Nothing in it is applied until it is added to `data/overrides.json`.
- **No data yet**: `underkeel_clearance_mgmt` is `null` for every port in this release.

### Using the data from other languages

Each GitHub Release (after 2.0.0) has a `seaport-data-<version>.tar.gz` with `ports.json`, `metadata.json`, `port.schema.json` (JSON Schema of a port record), `tools.json` (the LLM tool definitions), `conformance/cases.json` (calls and expected results that a port of this library should reproduce) and `SHA256SUMS`. Build it locally with `npm run build:bundle`.

### Refreshing the data

```bash
# 1. Download the WPI CSV (UpdatedPub150.csv) from https://msi.nga.mil/Publications/WPI
python3 scripts/clean_wpi.py path/to/UpdatedPub150.csv --edition "April 2025"

# 2. Check the LOCODEs against the latest release from https://unlocode.unece.org/publications
npm run check:locodes -- path/to/unlocode.zip --edition 2025-1

# 3. Set time zones, regenerate metadata and the bundled payload, then validate
npm run generate:data

# 4. Review what changed against the committed dataset
git show HEAD:data/ports.json > /tmp/old-ports.json
npm run diff:data -- /tmp/old-ports.json data/ports.json        # add --json for machine-readable output
```

A monthly workflow (`npm run check:editions`) opens an issue when NGA or UNECE publishes something newer. If a site refuses the request, the run fails and names the source to check by hand.

`npm run validate:data` checks field types against the `Port` interface, coordinate ranges, LOCODE and country-code syntax, duplicate WPI numbers, fields with no data at all, that `data/overrides.json` is applied, and that the bundled payload and metadata match `data/`. Shared LOCODEs and LOCODE/country-prefix mismatches are reported as warnings: they are kept as published by NGA unless `data/overrides.json` corrects them. `clean_wpi.py` stops if an override no longer matches the source; review and remove that entry.

## Development

```bash
npm test               # unit tests (run against src/)
npm run typecheck      # library types
npm run typecheck:test # test types
npm run build          # lib/ (CJS), esm/ (ESM), browser/ (UMD), types/
npm run test:package   # pack, install the tarball, and load every entry point
```

## License

CC BY 4.0 for this compilation and the library code. The underlying World Port Index data is a U.S. Government work and is public domain. See `LICENSE`.
