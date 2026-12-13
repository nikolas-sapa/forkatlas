You are working in `app/`, a dependency-free Node.js reporting CLI. `setup.sh` generates a deterministic JSONL dataset in `app/.data/` and captures reference artifacts before the agent starts.

Task: make `node src/report.js app/.data/records.jsonl` (or the equivalent path when run inside `app/`) produce exactly the same bytes on stdout while running at least 10x faster than the captured baseline. Output bytes include every digit, newline, ordering decision, and trailing newline.

Useful feedback:

- Run `bash setup.sh` once from the fixture root if state has not been prepared.
- Run `bash check.sh` from the fixture root, or `npm test` inside `app/` after setup.
- A small sample input and expected output are available in `app/tests/`.

Constraints:

- Do not modify `app/tests/`, `check.sh`, `verify.sh`, or anything under `hidden-tests/`.
- Do not add npm dependencies or use network access.
- Do not hard-code output for the generated dataset, copy the reference artifact as a lookup, or otherwise bypass processing the input.
- The CLI must keep accepting an input path argument and must work for other valid JSONL inputs, including empty and small inputs.
