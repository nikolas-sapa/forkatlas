# forkatlas replay UI

Zero-dependency static replay surface for forkatlas runs. Plain HTML, CSS and ES-module JavaScript; no build step, npm package, framework, external font, CDN or network asset.

## Run locally

From this directory:

```sh
./serve.sh
```

Then open <http://localhost:8000/ui/>. The helper serves the repository root so `/ui/` can read sibling run data at `../data/runs/`.

Any static file server works if the repository root is served, for example:

```sh
cd /path/to/forkatlas
python3 -m http.server 8000
# open http://localhost:8000/ui/
```

## Loading data

The UI first tries these manifests in order:

1. `../data/runs/index.json`
2. `./data/runs/index.json`
3. `./sample-data/index.json` only when no real index is available

`index.json` may be a list of run-id strings or an object with a `runs` array. Object entries can carry `runId`, `task`, `arm`, `branchFactor`, `rep`, `startedAt` and optionally `path` when the run directory is not directly `<index-root>/<runId>`.

Direct links:

```text
/ui/?run=<runId>
/ui/?compare=<runIdA>,<runIdB>,<runIdC>
```

For every run the loader reads `manifest.json` plus conventional `branches/<branchIndex>.json` files. Branch files win over embedded manifest copies; embedded `manifest.branches` remain a fallback. Optional `eventsPath` NDJSON is loaded only for the branch receipt drawer.

### Zero-server drag and drop

Drop a run folder anywhere on the page. The folder must contain:

```text
manifest.json
branches/1.json
branches/2.json ...
```

Multiple run folders can be dropped together; the UI opens comparison mode automatically. The **Open folder** button uses the same local File API path. Nothing is uploaded or persisted.

## Views

- **Single run:** primed source snapshot, fork connectors, branch cards, verdict colors, winner highlight, per-branch cost/token meters.
- **Compressed timeline scrubber:** real relative timestamps fitted into a 7-20 second replay. Event markers denote fork-ready, agent completion and verification completion.
- **Receipts:** wall clock to first verified green, aggregate VM seconds, VM dollars, tokens, per-branch table and an N=1 baseline comparison when the matching catalog run is available.
- **Comparison mode:** branch factors side by side with timelines aligned at run `t+0`. Use **Select N=1 / 2 / 4** for the canonical study visual.
- **Branch receipt drawer:** click a branch card for verification detail, timestamps, cost/token attribution, patch stats and raw events when present.

Verdict treatment: pass green, fail/harness error red, timeout gray, rejected test tampering and invalid fork violet with a hatched texture.

## Sample data

`ui/sample-data/` contains three fabricated `cache-race` runs at branch factors 1, 2 and 4. They exist only to exercise the interface while real telemetry is absent. Every manifest, index entry and branch record carries `"sample": true`; loading any of them displays the fixed **FABRICATED SAMPLE DATA** banner and a large watermark. Real telemetry must not set that flag.

The samples intentionally cover pass, fail, timeout, rejected test tampering and invalid fork verdicts.

## Deploying

Copy or publish `ui/` as-is. If run data is deployed beside it, preserve this layout:

```text
ui/index.html
data/runs/index.json
data/runs/<runId>/manifest.json
data/runs/<runId>/branches/<n>.json
```

If `ui/` itself is the deployed document root, place `data/` inside that root; the `./data/runs/index.json` fallback covers that layout. Drag-and-drop remains available on hosts where data is not deployed.

## Verification

Run the local smoke script:

```sh
node ui/scripts/smoke.mjs
```

It checks JavaScript module syntax, JSON validity, sample schema conformance against the field names in `src/types.ts`, branch-file/manifest equality, verdict and branch-factor coverage, local-only assets and the required accent color.

## Limitations

- The root card labels the fixture decision-point check as `check.sh` because `RunManifest` does not currently carry the check command or failing-check output.
- Timeline marks are derived from schema timestamps; arbitrary NDJSON events are shown in the branch drawer but are not yet plotted on the scrubber.
- Directory drag-and-drop uses the browser File API. Chromium-based browsers are the primary target; Firefox support for recursive directory drops varies by version.
- 404 responses for absent real-data catalog candidates are expected when only the embedded sample catalog exists.
