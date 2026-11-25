# AGENTS.md — MSA Space

Rules for anyone (people or coding agents) changing this repository.

## Scope

MSA Space is the visitor tour / wayfinding site for the Moonshot Academy FF-01 campus. It is a separate product from
the game in `lloyd-c137/moonshot-csgo`. All work for the tour happens here. **Never change the game repository on
behalf of this project.**

## Code taken from the game

- `UPSTREAM.json` lists every file copied from the game and the commit it came from. Those files (`src/world`,
  `src/physics`, `src/player`, `src/input`, `src/render`, most of `src/config`, `tools/glb.ts`, `tools/navAudit.ts`,
  their tests, `public/ammo`, `public/assets/campus`) should stay as close to the game's versions as possible so
  fixes can flow across.
- Prefer adding tour behaviour in new modules (`src/tour`, `src/nav`, `src/ui`) over editing copied files. If a copied
  file must change, keep the change small and say why in the commit.
- To pick up fixes from the game: `node tools/upstreamDiff.ts <path to a moonshot-csgo checkout>`, review, copy by
  hand, rerun `npm run derive:nav` if world geometry or rooms changed, and update `UPSTREAM.json`.

## Stack

PlayCanvas Engine + TypeScript + Vite, Ammo.js physics, plain DOM UI. No backend, no analytics, no trackers.

## Data integrity

- Coordinates: metres, X east, Y up, Z south (−Z north). Floor top at Y = 0.
- The campus model is `SOURCE_DERIVED_3D_UNVERIFIED`. Never present sizes, furniture or room uses as verified
  facts. Authored content (tour stops, descriptions, the nav grid) is `GAMEPLAY_AUTHORED`.
- Room copy shown to visitors must come from the school or stay generic. Do not invent facts about rooms or people.

## Privacy (public site)

- Visitors must never see equipment/plant rooms, the security room, medical isolation, counselling or spaces of
  unverified use by name (`src/config/tour.ts`: `HIDDEN_KINDS`, `HIDDEN_ROOMS`). Tests enforce this.
- No personal data, occupancy, sensors or cameras. Review photos for people and personal details before publishing.

## Checks

`npm run check` (typecheck, lint, unit tests) and `npm run build` must pass. Browser behaviour is verified with
Playwright against `npm run dev` (dev builds expose `window.__MSA__` for that).
