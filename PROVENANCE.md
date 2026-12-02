# Provenance of every asset

Each entry says what the asset is, who made it, how, and what rights apply. Updated 14 Nov 2026.

| Asset | Path | Made by | How | Rights |
| --- | --- | --- | --- | --- |
| Game mechanic, rules, scoring, layouts | `src/core/` | Sweekly Apps with Claude (AI coding assistant) | Written for this entry; the 30 vault layouts were drawn for it; not a port or a copy of any existing game | Sweekly Apps LLC, MIT |
| Server, client and tests | `src/`, `test/`, `dev/` | Sweekly Apps with Claude | Written for this entry | Sweekly Apps LLC, MIT |
| Figures, gem, door, badge, board art | `src/client/` | Sweekly Apps with Claude | SVG and CSS shapes written for this entry; system font stack only (no font files shipped) | Sweekly Apps LLC, MIT |
| Sounds | `src/client/audio.js` | Sweekly Apps with Claude | Generated in code with WebAudio oscillators and noise; no sample files | Sweekly Apps LLC, MIT |
| App icon | `assets/icon.png` | Sweekly Apps with Claude | Drawn as SVG shapes and rendered to PNG with headless Chromium; no stock images or third-party art | Sweekly Apps LLC |
| Daily vaults | generated at run time | the game's seeded generator | From the hand-made layouts and a seed per post; no external dataset | Sweekly Apps LLC |
| Demo community in the local preview | `dev/demo.ts`, `dev/fake-platform.ts` | the local preview | Made-up players named `demo-…` with bot-played escapes; never deployed; no real people's data | n/a |
| Devvit SDK and dependencies | `node_modules/@devvit/*` and others | Reddit Inc. and open-source authors | Used under their own licences; listed in `NOTICE` | Their owners |

**Not used anywhere:** third-party names, logos, characters, likenesses, music, images, memes or datasets. Reddit appears only as the platform the game runs on, through Reddit's own Devvit features (posts, comments, upvotes); no Reddit logos or Snoo art are included. No claims are made about other companies.

**Data:** see the Privacy section of `README.md`.
