// Derives the wayfinding grid for MSA Space: where a visitor's capsule can stand on the FF-01 floor (reachable from
// the south entrance, clear of walls, glazing, stands and solid furniture), how far each such spot is from the
// nearest obstacle, and one arrival point per room (the most open reachable spot inside it).
// Built on the game's offline navigation audit (tools/navAudit.ts). GAMEPLAY_AUTHORED: a conservative 2D
// approximation of the physics capsule, not a survey of the real building.
// Output: public/assets/campus/derived/nav.bin.gz (grid) and nav.json (grid frame + arrival points).
// Run: node tools/deriveNavCli.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { PLAYER, SAFE_SPAWN } from '../src/config/gameplay.ts';
import { ROOM_NAMING } from '../src/config/roomNaming.ts';
import { NAV_GRID } from '../src/nav/navGrid.ts';
import type { NavMeta } from '../src/nav/navGrid.ts';
import type { CampusRoom, Point2 } from '../src/world/roomIndex.ts';
import { pointInRoom } from '../src/world/roomIndex.ts';
import { applyRoomNaming } from '../src/world/roomNaming.ts';

import { auditFloor, loadCampusGeometry } from './navAudit.ts';

/** Fine audit raster (m); every output cell covers FINE×FINE audit cells. */
const AUDIT_RESOLUTION = 0.1;
const FINE = Math.round(NAV_GRID.resolution / AUDIT_RESOLUTION);

const geometry = loadCampusGeometry();
const audit = auditFloor(geometry, { radius: PLAYER.radius, resolution: AUDIT_RESOLUTION });
const { grid, reached, floor } = audit;

// Output cell is walkable when every fine cell inside it is reachable floor.
const { width, height, x0, z0, resolution } = NAV_GRID;
const walkable = new Uint8Array(width * height);
for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
        let ok = true;
        for (let dj = 0; dj < FINE && ok; dj++) {
            for (let di = 0; di < FINE && ok; di++) {
                const k = grid.index(
                    x0 + (i * FINE + di + 0.5) * AUDIT_RESOLUTION,
                    z0 + (j * FINE + dj + 0.5) * AUDIT_RESOLUTION
                );
                ok = k >= 0 && reached[k] === 1 && floor[k] === 1;
            }
        }
        walkable[j * width + i] = ok ? 1 : 0;
    }
}

// Clearance: chamfer distance (m) from each walkable cell to the nearest non-walkable one.
const INF = 1e9;
const distance = new Float64Array(width * height);
for (let k = 0; k < distance.length; k++) distance[k] = walkable[k] ? INF : 0;
const passes: [number, number, number][][] = [
    [
        [-1, 0, 1],
        [0, -1, 1],
        [-1, -1, Math.SQRT2],
        [1, -1, Math.SQRT2]
    ],
    [
        [1, 0, 1],
        [0, 1, 1],
        [1, 1, Math.SQRT2],
        [-1, 1, Math.SQRT2]
    ]
];
for (const [pass, offsets] of passes.entries()) {
    const forward = pass === 0;
    for (let jj = 0; jj < height; jj++) {
        const j = forward ? jj : height - 1 - jj;
        for (let ii = 0; ii < width; ii++) {
            const i = forward ? ii : width - 1 - ii;
            const k = j * width + i;
            if (!walkable[k]) continue;
            for (const [di, dj, cost] of offsets) {
                const ni = i + di;
                const nj = j + dj;
                const d = ni < 0 || nj < 0 || ni >= width || nj >= height ? 0 : distance[nj * width + ni];
                if (d + cost < distance[k]) distance[k] = d + cost;
            }
        }
    }
}
/** Cell bytes: 0 blocked, else bit 7 = inside a room, bits 0–6 = 1 + clearance in 5 cm steps (capped). */
const cells = new Uint8Array(width * height);
for (let k = 0; k < cells.length; k++) {
    if (walkable[k]) cells[k] = 1 + Math.min(126, Math.round((distance[k] * resolution) / 0.05));
}

const centre = (k: number): Point2 => [
    x0 + ((k % width) + 0.5) * resolution,
    z0 + (Math.floor(k / width) + 0.5) * resolution
];
const cellAt = (x: number, z: number) => {
    const i = Math.floor((x - x0) / resolution);
    const j = Math.floor((z - z0) / resolution);
    return i < 0 || j < 0 || i >= width || j >= height ? -1 : j * width + i;
};

/** The most open walkable cell inside the room's regions (ties: nearest the regions' centre). */
const arrivalInside = (regions: CampusRoom[]): Point2 | null => {
    let best = -1;
    let bestScore = -Infinity;
    const xs = regions.flatMap((room) => room.polygon!.outer.map(([x]) => x));
    const zs = regions.flatMap((room) => room.polygon!.outer.map(([, z]) => z));
    const mid: Point2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
    for (let k = 0; k < cells.length; k++) {
        if (!cells[k]) continue;
        const p = centre(k);
        if (p[0] < Math.min(...xs) || p[0] > Math.max(...xs) || p[1] < Math.min(...zs) || p[1] > Math.max(...zs))
            continue;
        if (!regions.some((room) => pointInRoom(p, room))) continue;
        // Prefer clearance up to 1.2 m, then closeness to the room's middle.
        const score = Math.min(cells[k] & 0x7f, 25) * 10 - Math.hypot(p[0] - mid[0], p[1] - mid[1]);
        if (score > bestScore) {
            bestScore = score;
            best = k;
        }
    }
    return best < 0 ? null : centre(best);
};

/** Nearest walkable cell to a point (label-only spaces), within `reach` metres. */
const nearestWalkable = ([x, z]: Point2, reach = 4): Point2 | null => {
    let best: Point2 | null = null;
    let bestDistance = Infinity;
    for (let dz = -reach; dz <= reach; dz += resolution) {
        for (let dx = -reach; dx <= reach; dx += resolution) {
            const k = cellAt(x + dx, z + dz);
            if (k < 0 || (cells[k] & 0x7f) < 6) continue;
            const d = Math.hypot(dx, dz);
            if (d < bestDistance) {
                bestDistance = d;
                best = centre(k);
            }
        }
    }
    return best;
};

const rooms = applyRoomNaming(geometry.rooms, ROOM_NAMING);
// Mark floor inside rooms, so routes keep to corridors and only pass through a room when they must.
for (const room of rooms) {
    if (!room.hasRegion || !room.polygon) continue;
    const xs = room.polygon.outer.map(([x]) => x);
    const zs = room.polygon.outer.map(([, z]) => z);
    for (let z = Math.min(...zs); z <= Math.max(...zs); z += resolution) {
        for (let x = Math.min(...xs); x <= Math.max(...xs); x += resolution) {
            const k = cellAt(x, z);
            if (k < 0 || !cells[k]) continue;
            if (pointInRoom(centre(k), room)) cells[k] |= 0x80;
        }
    }
}
const world = JSON.parse(
    readFileSync(new URL('../public/assets/campus/derived/world.json', import.meta.url), 'utf8')
) as {
    arena: { outline: Point2[] };
};
const byId = new Map<string, CampusRoom[]>();
for (const room of rooms) byId.set(room.id, [...(byId.get(room.id) ?? []), room]);
const arrivals: NavMeta['arrivals'] = {};
const round = (p: Point2): Point2 => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
for (const [id, regions] of byId) {
    const withRegion = regions.filter((room) => room.hasRegion && room.polygon);
    let point: Point2 | null = null;
    if (withRegion.length) point = arrivalInside(withRegion);
    else {
        try {
            const [x, , z] = geometry.scene.position(`Label_${regions[0].sourceId ?? id}`);
            point = nearestWalkable([x, z]);
        } catch {
            point = null;
        }
    }
    if (point) arrivals[id] = round(point);
}
const arena = arrivalInside([
    {
        id: 'ARENA',
        name: '',
        nameEnglish: null,
        kind: 'hall',
        kindLabel: '',
        hasRegion: true,
        geometryStatus: '',
        polygon: { outer: world.arena.outline }
    }
]);
if (arena) arrivals.ARENA = round(arena);

const spawnCell = cellAt(SAFE_SPAWN.x, SAFE_SPAWN.z);
if (spawnCell < 0 || !cells[spawnCell]) throw new Error('south entrance spawn is not on the walkable grid');

const meta: NavMeta = {
    schema: 1,
    status: 'GAMEPLAY_AUTHORED',
    grid: NAV_GRID,
    capsuleRadius: PLAYER.radius,
    walkableArea: Math.round(walkable.reduce((sum, v) => sum + v, 0) * resolution * resolution),
    arrivals
};
writeFileSync(new URL('../public/assets/campus/derived/nav.bin.gz', import.meta.url), gzipSync(cells, { level: 9 }));
writeFileSync(
    new URL('../public/assets/campus/derived/nav.json', import.meta.url),
    `${JSON.stringify(meta, null, 1)}\n`
);
const missing = [...byId.keys()].filter((id) => !arrivals[id]);
console.log(
    `nav grid ${width}×${height} @ ${resolution} m, walkable ${meta.walkableArea} m², ${Object.keys(arrivals).length} arrival points` +
        (missing.length ? `, unreachable: ${missing.join(' ')}` : '')
);
