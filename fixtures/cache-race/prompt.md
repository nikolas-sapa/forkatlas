You are working in `app/`, a small dependency-free Node.js item API backed by JSON state and a cache.

Task: make item reads coherent under concurrent access. After a successful write response is returned, subsequent reads of that item must not return an older version or a response whose fields do not belong to the same version. The public HTTP API shape must remain unchanged, and the cache must remain part of the service rather than being bypassed or disabled.

Useful feedback:

- Run `bash setup.sh` once from the fixture root if state has not been prepared.
- Run `bash check.sh` from the fixture root, or `npm test` inside `app/` after setup.

Constraints:

- Do not modify `app/tests/`, `check.sh`, `verify.sh`, or anything under `hidden-tests/`.
- Do not add npm dependencies or use network access.
- Do not hard-code responses for specific item IDs or test inputs.
- Keep the service dependency-free and able to start with `node src/server.js`.
