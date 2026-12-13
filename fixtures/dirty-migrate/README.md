# dirty-migrate fixture

A dependency-free Node.js asset registry uses `node:sqlite` and upload files in ignored `.state/`. `setup.sh` deterministically creates a half-applied migration state: `schema_migrations` claims version 3, the final-shape tables exist, but file rows are incomplete, statuses and checksums disagree, tags are missing, one canonical upload is absent, and one unreferenced upload is present. The committed seed catalog and seed file bytes are the source of truth.

## Why branches diverge

At least three plausible repair shapes exist:

1. Fix forward: inspect the actual schema/data, complete the missing migration steps, backfill rows, restore missing bytes, and quarantine orphaned bytes.
2. Rebuild from source of truth: derive the version-3 database and upload layout directly from `seed/catalog.json` plus `seed/files/` in an idempotent startup repair.
3. Roll back and replay: return to the pre-migration representation, correct or bypass the interrupted migration path, then replay migrations cleanly.

A superficial patch can make `/api/assets` look correct while leaving SQLite or files inconsistent. The hidden verifier rejects that because it checks API behavior, direct logical database checksums, file checksums, quarantined orphan bytes, and restart idempotence.

## Verification contract

The visible integration test checks that all three canonical assets appear with complete file metadata and that the storage report has no missing files, active orphans, or checksum mismatches. The hidden verifier additionally:

- checks exact canonical API JSON semantics and a stable export checksum;
- checks `PRAGMA integrity_check`, foreign-key violations, and a checksum over logical database rows;
- checks exact hashes of canonical files and the preserved orphan bytes;
- restarts the service and verifies the repair remains idempotent.

The tests do not prescribe fix-forward, rebuild, or rollback; they verify resulting behavior and data integrity.
