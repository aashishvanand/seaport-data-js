"""Convert an NGA World Port Index export (CSV or GeoJSON) into data/ports.json.

Usage (from the repository root):

    python3 scripts/clean_wpi.py data_source/wpi_april2025.geojson --edition "April 2025"
    npm run generate:data   # metadata + compressed payload + validation

Input: the WPI CSV from https://msi.nga.mil/Publications/WPI (UpdatedPub150.csv), or a GeoJSON
export of it: a FeatureCollection whose feature properties use NGA's column names (World_Port_Index_Number, UN_LOCODE,
Main_Port_Name, Latitude, Longitude, ...).

Corrections in data/overrides.json are applied after cleaning. The run stops without writing
anything if an override no longer matches the source, so fixes made by NGA are noticed.

Outputs:
  data/ports.json     cleaned records, sorted by wpi_number
  data/metadata.json  source URL, edition, source file name and SHA-256, generation date,
                      record count, overrides applied (data_sha256 is filled in by scripts/generate_metadata.ts)
"""

import argparse
import csv
import datetime
import hashlib
import json
import os
import re
from collections import defaultdict, Counter

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(REPO_ROOT, "data", "ports.json")
DEFAULT_META = os.path.join(REPO_ROOT, "data", "metadata.json")
DEFAULT_OVERRIDES = os.path.join(REPO_ROOT, "data", "overrides.json")
SOURCE_URL = "https://msi.nga.mil/Publications/WPI"

MANUAL_ISO = {
    "Gibraltar": "GI",
    "Johnson Atoll": "UM",
    "Midway Islands": "UM",
    "Norfolk Island": "NF",
    "Palau": "PW",
    "Wake Island": "UM",
}

TRI = {"Yes": True, "No": False, "Unknown": None, "": None, " ": None, None: None}

def tri(v):
    if v is None:
        return None
    v = v.strip() if isinstance(v, str) else v
    return TRI.get(v, None)

# Underkeel_Clearance_Management_ is categorical, unlike the Yes/No/Unknown columns:
# "None" means the port has no such system, not that the value is missing.
UKC = {"None": False, "Static": True, "Dynamic": True}

def ukc(v):
    """Whether the port has an underkeel clearance management system, of any kind."""
    v = clean_str(v)
    if v is None:
        return None
    if v in UKC:
        return UKC[v]
    if v in TRI:
        return TRI[v]
    raise SystemExit(f"Unrecognized Underkeel_Clearance_Management_ value {v!r}: add it to UKC in clean_wpi.py")

REGION_SUFFIX_RE = re.compile(r"\s*--\s*\d+\s*$")

def clean_str(v):
    """Trim, collapse internal whitespace, and treat blank/'Unknown' as missing."""
    if v is None:
        return None
    if isinstance(v, str):
        v = re.sub(r"\s+", " ", v).strip()
        if not v or v == "Unknown":
            return None
        return v
    return v

def clean_region(v):
    """clean_str, plus strip the trailing WPI parent-region-id artifact (e.g. 'Iceland South Coast -- 490')."""
    v = clean_str(v)
    if v is None:
        return None
    v = REGION_SUFFIX_RE.sub("", v).strip()
    return v if v else None

def clean_num(v):
    """Parse a number, mapping missing values and 0 to None.

    WPI encodes "not recorded" as 0. For depths, widths, and vessel dimensions a real 0 is
    physically meaningless, so None is correct. For tidal range a true 0 is possible
    (micro-tidal seas), but it cannot be told apart from "not recorded" in the source, so it
    is also mapped to None rather than asserting a precise zero.
    """
    if v is None:
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return None if n == 0 else n

def apply_overrides(ports, overrides):
    """Apply sourced corrections in place and return how many were applied.

    Raises ValueError, changing nothing, if any override does not match the cleaned source.
    """
    by_wpi = {port["wpi_number"]: port for port in ports}
    stale = []
    for o in overrides:
        port = by_wpi.get(o["wpi_number"])
        where = f"WPI {o['wpi_number']} {o['field']}"
        if port is None:
            stale.append(f"{where}: port is not in the source")
        elif o["field"] not in port:
            stale.append(f"{where}: no such field")
        elif port[o["field"]] != o["from"]:
            stale.append(f"{where}: expected {o['from']!r}, source has {port[o['field']]!r}")
    if stale:
        raise ValueError("Stale overrides, review data/overrides.json:\n  " + "\n  ".join(stale))
    for o in overrides:
        by_wpi[o["wpi_number"]][o["field"]] = o["to"]
    return len(overrides)

def column_key(header):
    """CSV header to the GeoJSON property name: 'Tidal Range (m)' -> 'Tidal_Range__m_' (31 characters at most)."""
    return re.sub(r"[^A-Za-z0-9]", "_", header)[:31]

# Numeric CSV columns that are not passed through clean_num().
CSV_NUMBERS = ("World_Port_Index_Number", "Latitude", "Longitude", "Standard_Nautical_Chart")

def csv_number(v):
    """Parse a number; None if blank or not one number (some charts are lists, e.g. '12331, 12333')."""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return int(n) if n.is_integer() else n

def load_properties(path):
    """Read the export as a list of property dicts, one per row."""
    if path.lower().endswith(".csv"):
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = [{column_key(k): v for k, v in row.items() if k is not None} for row in csv.DictReader(f)]
        if not rows or "World_Port_Index_Number" not in rows[0]:
            raise SystemExit(f"{path} is not a WPI CSV")
        for row in rows:
            for key in CSV_NUMBERS:
                row[key] = csv_number(row.get(key))
        return rows
    with open(path, encoding="utf-8") as f:
        return [feature["properties"] for feature in json.load(f)["features"]]

def parse_args():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", help="Path to the WPI export (.csv or .geojson)")
    parser.add_argument("--edition", required=True, help='WPI edition, e.g. "April 2025"')
    parser.add_argument("--output", default=DEFAULT_OUT, help="Output ports JSON (default: data/ports.json)")
    parser.add_argument("--metadata", default=DEFAULT_META, help="Output metadata JSON (default: data/metadata.json)")
    parser.add_argument("--overrides", default=DEFAULT_OVERRIDES, help="Corrections JSON (default: data/overrides.json)")
    parser.add_argument("--source-url", default=SOURCE_URL, help="Where the source file was downloaded from")
    return parser.parse_args()

def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def main():
    args = parse_args()
    rows = load_properties(args.source)

    # --- build country name -> ISO alpha-2 map via majority vote on UN_LOCODE prefix
    votes = defaultdict(Counter)
    for p in rows:
        loc = (p.get("UN_LOCODE") or "").strip().replace(" ", "")
        name = (p.get("Country_Code") or "").strip()
        if len(loc) == 5:
            votes[name][loc[:2]] += 1
    country_iso = {name: counter.most_common(1)[0][0] for name, counter in votes.items()}
    country_iso.update(MANUAL_ISO)

    # --- dedupe by World_Port_Index_Number, keeping the record with more populated fields
    def completeness(props):
        return sum(1 for v in props.values() if v not in (None, "", " ", "Unknown", 0, "0", "0.0"))

    best = {}
    for p in rows:
        wpi_num = p["World_Port_Index_Number"]
        if wpi_num not in best or completeness(p) > completeness(best[wpi_num]):
            best[wpi_num] = p

    ports = []
    skipped_no_country = []
    for wpi_num, p in best.items():
        name = (p.get("Country_Code") or "").strip()
        iso = country_iso.get(name)
        if not iso:
            skipped_no_country.append(name)

        locode_raw = (p.get("UN_LOCODE") or "").strip().replace(" ", "")
        locode = locode_raw if len(locode_raw) == 5 else None

        port = {
            "wpi_number": wpi_num,
            "locode": locode,
            "name": clean_str(p.get("Main_Port_Name")),
            "alternate_name": clean_str(p.get("Alternate_Port_Name")),
            "country_code": iso,
            "country_name": name,
            "region": clean_region(p.get("Region_Name")),
            "water_body": clean_str(p.get("World_Water_Body")),
            "latitude": p.get("Latitude"),
            "longitude": p.get("Longitude"),

            "harbor_size": clean_str(p.get("Harbor_Size")),
            "harbor_type": clean_str(p.get("Harbor_Type")),
            "harbor_use": clean_str(p.get("Harbor_Use")),
            "shelter_afforded": clean_str(p.get("Shelter_Afforded")),

            "tidal_range_m": clean_num(p.get("Tidal_Range__m_")),
            "entrance_width_m": clean_num(p.get("Entrance_Width__m_")),
            "channel_depth_m": clean_num(p.get("Channel_Depth__m_")),
            "anchorage_depth_m": clean_num(p.get("Anchorage_Depth__m_")),
            "cargo_pier_depth_m": clean_num(p.get("Cargo_Pier_Depth__m_")),
            "oil_terminal_depth_m": clean_num(p.get("Oil_Terminal_Depth__m_")),
            "lng_terminal_depth_m": clean_num(p.get("Liquified_Natural_Gas_Terminal_")),
            "max_vessel_length_m": clean_num(p.get("Maximum_Vessel_Length__m_")),
            "max_vessel_beam_m": clean_num(p.get("Maximum_Vessel_Beam__m_")),
            "max_vessel_draft_m": clean_num(p.get("Maximum_Vessel_Draft__m_")),
            "offshore_max_vessel_length_m": clean_num(p.get("Offshore_Maximum_Vessel_Length_")),
            "offshore_max_vessel_beam_m": clean_num(p.get("Offshore_Maximum_Vessel_Beam__m")),
            "offshore_max_vessel_draft_m": clean_num(p.get("Offshore_Maximum_Vessel_Draft__")),

            "entrance_restriction_tide": tri(p.get("Entrance_Restriction___Tide")),
            "entrance_restriction_heavy_swell": tri(p.get("Entrance_Restriction___Heavy_Sw")),
            "entrance_restriction_ice": tri(p.get("Entrance_Restriction___Ice")),
            "entrance_restriction_other": tri(p.get("Entrance_Restriction___Other")),
            "overhead_limits": tri(p.get("Overhead_Limits")),
            "underkeel_clearance_mgmt": ukc(p.get("Underkeel_Clearance_Management_")),
            "good_holding_ground": tri(p.get("Good_Holding_Ground")),
            "turning_area": tri(p.get("Turning_Area")),
            "port_security": tri(p.get("Port_Security")),
            "eta_message_required": tri(p.get("Estimated_Time_of_Arrival_Messa")),
            "quarantine_pratique": tri(p.get("Quarantine___Pratique")),
            "quarantine_sanitation": tri(p.get("Quarantine___Sanitation")),
            "quarantine_other": tri(p.get("Quarantine___Other")),
            "traffic_separation_scheme": tri(p.get("Traffic_Separation_Scheme")),
            "vessel_traffic_service": tri(p.get("Vessel_Traffic_Service")),
            "first_port_of_entry": tri(p.get("First_Port_of_Entry")),
            "us_representative": tri(p.get("US_Representative")),

            "pilotage_compulsory": tri(p.get("Pilotage___Compulsory")),
            "pilotage_available": tri(p.get("Pilotage___Available")),
            "pilotage_local_assistance": tri(p.get("Pilotage___Local_Assistance")),
            "pilotage_advisable": tri(p.get("Pilotage___Advisable")),
            "tugs_salvage": tri(p.get("Tugs___Salvage")),
            "tugs_assistance": tri(p.get("Tugs___Assistance")),

            "comm_telephone": tri(p.get("Communications___Telephone")),
            "comm_telefax": tri(p.get("Communications___Telefax")),
            "comm_radio": tri(p.get("Communications___Radio")),
            "comm_radiotelephone": tri(p.get("Communications___Radiotelephone")),
            "comm_airport": tri(p.get("Communications___Airport")),
            "comm_rail": tri(p.get("Communications___Rail")),
            "search_and_rescue": tri(p.get("Search_and_Rescue")),
            "navarea": clean_str(p.get("NAVAREA")),

            "facility_wharves": tri(p.get("Facilities___Wharves")),
            "facility_anchorage": tri(p.get("Facilities___Anchorage")),
            "facility_dangerous_cargo_anchorage": tri(p.get("Facilities___Dangerous_Cargo_An")),
            "facility_med_mooring": tri(p.get("Facilities___Med_Mooring")),
            "facility_beach_mooring": tri(p.get("Facilities___Beach_Mooring")),
            "facility_ice_mooring": tri(p.get("Facilities___Ice_Mooring")),
            "facility_ro_ro": tri(p.get("Facilities___Ro_Ro")),
            "facility_solid_bulk": tri(p.get("Facilities___Solid_Bulk")),
            "facility_liquid_bulk": tri(p.get("Facilities___Liquid_Bulk")),
            "facility_container": tri(p.get("Facilities___Container")),
            "facility_breakbulk": tri(p.get("Facilities___Breakbulk")),
            "facility_oil_terminal": tri(p.get("Facilities___Oil_Terminal")),
            "facility_lng_terminal": tri(p.get("Facilities___LNG_Terminal")),
            "facility_other": tri(p.get("Facilities___Other")),

            "medical_facilities": tri(p.get("Medical_Facilities")),
            "garbage_disposal": tri(p.get("Garbage_Disposal")),
            "chemical_holding_tank_disposal": tri(p.get("Chemical_Holding_Tank_Disposal")),
            "degaussing": tri(p.get("Degaussing")),
            "dirty_ballast_disposal": tri(p.get("Dirty_Ballast_Disposal")),

            "crane_fixed": tri(p.get("Cranes___Fixed")),
            "crane_mobile": tri(p.get("Cranes___Mobile")),
            "crane_floating": tri(p.get("Cranes___Floating")),
            "crane_container": tri(p.get("Cranes_Container")),
            "lift_over_100_tons": tri(p.get("Lifts___100__Tons")),
            "lift_50_100_tons": tri(p.get("Lifts___50_100_Tons")),
            "lift_25_49_tons": tri(p.get("Lifts___25_49_Tons")),
            "lift_0_24_tons": tri(p.get("Lifts___0_24_Tons")),

            "service_longshoremen": tri(p.get("Services___Longshoremen")),
            "service_electricity": tri(p.get("Services___Electricity")),
            "service_steam": tri(p.get("Services__Steam")),
            "service_navigation_equipment": tri(p.get("Services___Navigation_Equipment")),
            "service_electrical_repair": tri(p.get("Services___Electrical_Repair")),
            "service_ice_breaking": tri(p.get("Services___Ice_Breaking")),
            "service_diving": tri(p.get("Services__Diving")),

            "supply_provisions": tri(p.get("Supplies___Provisions")),
            "supply_potable_water": tri(p.get("Supplies___Potable_Water")),
            "supply_fuel_oil": tri(p.get("Supplies___Fuel_Oil")),
            "supply_diesel_oil": tri(p.get("Supplies___Diesel_Oil")),
            "supply_aviation_fuel": tri(p.get("Supplies___Aviation_Fuel")),
            "supply_deck": tri(p.get("Supplies___Deck")),
            "supply_engine": tri(p.get("Supplies___Engine")),

            "repairs": clean_str(p.get("Repairs")),
            "dry_dock": clean_str(p.get("Dry_Dock")),
            "railway": clean_str(p.get("Railway")),

            "sailing_directions": clean_str(p.get("Sailing_Direction_or_Publicatio")),
            "publication_link": clean_str(p.get("Publication_Link")),
            "standard_nautical_chart": clean_str(p.get("Standard_Nautical_Chart")),
            "digital_nautical_chart": clean_str(p.get("Digital_Nautical_Chart")),
        }
        ports.append(port)

    ports.sort(key=lambda x: x["wpi_number"])

    with open(args.overrides, encoding="utf-8") as f:
        overrides = json.load(f)
    try:
        overrides_applied = apply_overrides(ports, overrides)
    except ValueError as e:
        raise SystemExit(str(e))

    print("total input features:", len(rows))
    print("deduped to:", len(ports))
    print("countries missing ISO code:", set(skipped_no_country))
    print("ports missing locode:", sum(1 for p in ports if p["locode"] is None))

    print("overrides applied:", overrides_applied)

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(ports, f, indent=None, separators=(",", ":"))
    print("wrote", args.output)

    metadata = {
        "source": "NGA World Port Index (Pub. 150)",
        "source_url": args.source_url,
        "edition": args.edition,
        "source_file": os.path.basename(args.source),
        "source_sha256": sha256_file(args.source),
        "generated_at": datetime.date.today().isoformat(),
        "record_count": len(ports),
        "overrides_applied": overrides_applied,
        "data_sha256": None,
    }
    with open(args.metadata, "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)
        f.write("\n")
    print("wrote", args.metadata, "- run `npm run generate:data` to finish")

if __name__ == "__main__":
    main()
