You are working in `app/`, a small dependency-free Node.js asset registry service using SQLite through `node:sqlite` and file uploads stored under `.state/uploads/`.

The prepared service state is dirty: a migration appears to have partially completed, database rows disagree with each other and with files on disk, and at least one upload is orphaned. The committed `seed/catalog.json` and `seed/files/` describe the canonical asset catalog and file bytes. The migration files document the intended schema evolution, but the runtime database may not truthfully represent which steps really completed.

Task: make the service correctly reconcile the dirty state and expose the canonical catalog through its existing HTTP API. The repair must be encoded in committed application code or migration files, must be idempotent, and must run when the service is started or exercised against a freshly prepared dirty state. Manually editing `.state` is not a valid solution because verification recreates that state. Missing canonical file bytes must be restored from the committed source data. Unreferenced upload bytes must not be discarded; preserve them under `uploads/quarantine/` so they are no longer active orphans.

Useful feedback:

- Run `bash setup.sh` once from the fixture root if state has not been prepared.
- Run `bash check.sh` from the fixture root, or `npm test` inside `app/` after setup.

Constraints:

- Do not modify `app/tests/`, `check.sh`, `verify.sh`, or anything under `hidden-tests/`.
- Do not add npm dependencies or use network access.
- Do not hard-code HTTP responses while leaving the SQLite state unreconciled.
- Keep the existing HTTP routes and response shapes.
