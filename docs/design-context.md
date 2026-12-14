# forkatlas UI redesign — design context + execution brief (Boat-theme overhaul)

User verdict on phosphor dark UI: "absolute AI slop shit". New direction ordered 2026-12-14: use impeccable/ui-polish skill discipline, dither, boats, and the **Boat UI palette and theme**. Light-mode, clean, technical-warm — NOT another dark neon terminal.

## Boat design tokens (extracted from boat.dev production CSS, /tmp/boat1.css)

```
--ocean: #263fa9        ← brand accent, deep indigo blue
--deep: #060606         ← near-black ink
--error: #b42318        tint #fbe9e7
--success: #1d6f48      tint #e8f3ed
cream accent: #fbf1de   (warm highlight bg)
light blue-gray fills: #f1f3f9, #e0e3f2, #c2c9e6
neutrals: #fefefe, #f2f2f2, #e0e0e0, #c4c4c4
fonts: "Funnel Display" (display), Inter (text), "IBM Plex Mono" (code)
section spacing: 128px desktop / 64px mobile — generous
easing: cubic-bezier(.4,0,.2,1) default
```

## Direction: "chart room of a research vessel"

forkatlas = atlas of forked universes; Boat = the substrate. The UI is the instrument room of an oceanographic ship: light, precise, warm-paper-meets-ocean-blue. Maritime-cartographic motifs WITHOUT kitsch:

- **Light mode**: #fefefe base, cream #fbf1de panels, hairline #e0e0e0 borders
- **Ocean #263fa9** as THE accent: connectors, active states, key data
- **Dither**: ordered-dither textures (already have SVG tile machinery in styles.css) but INVERTED to light — blue dither on cream, subtle. Use for pass/fail fills, progress washes, the matrix hit cells
- **Typography**: Funnel Display for display/hero (Google Fonts, free), IBM Plex Mono for data/instruments/labels, Inter for body
- **Nautical-instrument details**: dotted ledger rules like chart plotters, coordinate-style readouts (run ids as "positions"), compass-rose-esque fork motif for connectors, depth-sounding-style phase strips
- **Anti-slop discipline per ui-polish/design-taste-frontend**: no generic gradients, no floating-card SaaS look, no emoji (use geometric glyphs ✓✗■·), consistent spacing rhythm, real alignment grid, zero border-radius or small consistent radius (pick one system), typography hierarchy that is actually hierarchical

## What exists and must be preserved

- ui/index.html + ui/styles.css + ui/app.js (vanilla JS SPA, no build step, static files)
- User manual edits in styles.css: --line fixes, [hidden]{display:none!important}, brightened ink vars — CHECK DIFF before overwriting; better: rewrite styles.css wholesale but re-apply those structural fixes ([hidden] rule is mandatory)
- ui/matrix.html generator (scripts/build-matrix.mjs) — update its inline styles to the new theme too
- DOM contract: app.js renders these classes — extract with grep before writing CSS: verdict-pill, connector-layer, branch-timeline, cost-meter, run-hero, fork-tree, compare-view, drawer, scrubber etc. THE CSS MUST COVER THE REAL DOM, not assumed structure. Last redesign failed twice on this (hidden-override bug, flex-basis collapse) — verify with Playwright screenshots after each major change
- Playwright verification loop: cd ~/Developer/lineup/node_modules && node <script> — pattern in fk-r2-check.js; server at localhost:8642 (python3 -m http.server 8642 from repo root)

## Execution order

1. Extract DOM contract from ui/app.js (grep class names) 
2. Rewrite ui/styles.css fully: Boat tokens, light theme, dither-in-light, fonts (Funnel Display + IBM Plex Mono + Inter via Google Fonts link in index.html)
3. Update index.html head: font links, title treatment
4. Playwright screenshot verify loop: index, replay, drawer, compare, matrix — fix defects iteratively
5. Update scripts/build-matrix.mjs inline styles to match (light theme, ocean accents)
6. Regenerate matrix, verify, commit
7. Update demo-storyboard if capture beats change

## Anti-slop checklist (user's explicit bar)

- [ ] no purple-blue gradient washes, no glassmorphism clichés
- [ ] no emoji anywhere — geometric glyphs only
- [ ] every interactive element has hover/focus states
- [ ] alignment: elements share a real grid, nothing approximately-placed
- [ ] typography: max 3 families (the Boat three), clear hierarchy, no everything-same-size
- [ ] dither used as texture system, not random noise
- [ ] the fork connectors are the signature visual — they must be beautiful
- [ ] empty states styled, nothing raw-default
- [ ] mobile not required (demo capture is 1440×900) but no horizontal overflow at 1280
