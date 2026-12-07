# TODO

- [ ] **Record the source checksum on the next data refresh.** `data/metadata.json` has `source_sha256: null` because the April 2025 GeoJSON export is not in the repository. `scripts/clean_wpi.py` fills it in automatically on the next run.
