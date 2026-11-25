# MSA Space · 探月校园 3D 导览

An immersive 3D tour and wayfinding site for the Moonshot Academy FF-01 campus. Visitors (families, guests) walk
the campus in first person, search any public space, follow arrows on the floor or let the guide walk them there,
take a guided tour, or look down on the whole floor from above. Works with mouse and keyboard and on phones.

It runs entirely in the browser (static files, no backend).

## What it does

| Feature | How |
| --- | --- |
| Free walking | WASD / arrows + mouse (desktop, click to lock the pointer, Esc to release); left-half drag to walk and right-half drag to look (touch) |
| Directory and search | 90+ public spaces by number, name, English name or category; equipment rooms, the security room, medical isolation, counselling and unverified spaces are never listed and show as 非开放区域 on signs |
| Wayfinding | A* over a walkable grid derived offline from the campus collision geometry; routes prefer open corridor floor and avoid cutting through rooms; animated arrows on the floor, a light column at the destination, distance and walking time |
| Walk me there | Autopilot steers the same physics controller a visitor uses (same doors and collisions); any manual input takes over |
| Guided tour | Ten stops from the south entrance (`src/config/tour.ts`), step by step or fully automatic |
| Bird's-eye view | Roof and ceilings lifted off; drag to orbit, wheel/pinch to zoom, tap a space for its card |
| Maps | North-up dock map that follows the visitor, full-floor map with highlights (tap a space) |
| Links | `?to=S407` opens on a space, ready to navigate (for QR codes on site) |

## Develop

```bash
npm install
npm run dev          # http://localhost:5173
npm run check        # typecheck + lint + unit tests
npm run build        # static site in dist/
npm run derive:nav   # rebuild public/assets/campus/derived/nav.* after world or room changes
```

Node ≥ 22.23 (see `.nvmrc`).

## Relationship to the game

The campus world, physics, walking controller and their tests come from the game repository
[`lloyd-c137/moonshot-csgo`](https://github.com/lloyd-c137/moonshot-csgo) (copied at `f2369f5`, 2026-11-25). The
game is not modified by this project and this project does not depend on it at build or run time. `UPSTREAM.json`
records every copied file and its hash; `node tools/upstreamDiff.ts <path to moonshot-csgo>` lists what changed on
either side so fixes can be carried over by hand. See `AGENTS.md`.

New here: `src/main.ts`, `src/config/tour.ts`, `src/nav/`, `src/tour/`, `src/ui/shell.ts`, `src/ui/mapView.ts`,
`src/ui/style.css`, `tools/deriveNavCli.ts`, `tools/upstreamDiff.ts`, `test/wayfinding.test.js`.

## Status and limits

- One floor only (FF-01). Other floors need their own model and room data.
- The 3D campus is inferred from drawings (`SOURCE_DERIVED_3D_UNVERIFIED`): sizes, furniture and some room uses are
  illustrative, not surveyed. The site says so on the welcome screen and in help.
- Room descriptions are generic placeholders per room type until the school supplies its own copy.
- Before a public deployment: the shipped `rooms.json` and the bundled naming table still contain the names of the
  hidden spaces (the UI never shows them); produce redacted copies for the public build. Review the wall photos
  (`public/assets/campus/murals`) for people and personal details.
