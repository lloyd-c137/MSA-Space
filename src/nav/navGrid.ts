// Wayfinding over the derived walkable grid (tools/deriveNavCli.ts): A* that prefers open floor over hugging walls,
// then string-pulling into a few straight legs. Pure (no DOM, no engine): used by the browser and the node tests.
import type { Point2 } from '../world/roomIndex.ts';

/** Grid frame: same origin and extent as the derived minimap, one cell per minimap pixel. */
export const NAV_GRID = { x0: -69, z0: -62, width: 700, height: 610, resolution: 0.2 } as const;

export const NAV_META_URL = '/assets/campus/derived/nav.json';
export const NAV_CELLS_URL = '/assets/campus/derived/nav.bin.gz';

export type NavMeta = {
    schema: 1;
    status: 'GAMEPLAY_AUTHORED';
    grid: typeof NAV_GRID;
    capsuleRadius: number;
    walkableArea: number;
    /** Where a route to each room (FF-01/naming id, ARENA, label-only spaces) ends. */
    arrivals: Record<string, Point2>;
};

export type Route = { points: Point2[]; length: number };

/** Clearance (m) beyond which floor counts as fully open. */
const OPEN = 0.9;
/** How much extra a step next to a wall costs (×) compared with one on open floor. */
const WALL_PENALTY = 2.5;
/** Walking through a room (rather than a corridor) costs this much more, so routes only cut through when they must. */
const ROOM_PENALTY = 8;
/** Shortcut legs must keep at least this clearance (m) unless their ends are tighter (doorways). */
const LEG_CLEARANCE = 0.2;

class MinHeap {
    private keys: number[] = [];
    private values: number[] = [];
    get size() {
        return this.keys.length;
    }
    push(value: number, key: number) {
        const { keys, values } = this;
        let i = keys.length;
        keys.push(key);
        values.push(value);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (keys[parent] <= key) break;
            keys[i] = keys[parent];
            values[i] = values[parent];
            i = parent;
        }
        keys[i] = key;
        values[i] = value;
    }
    pop() {
        const { keys, values } = this;
        const top = values[0];
        const lastKey = keys.pop()!;
        const lastValue = values.pop()!;
        if (keys.length) {
            let i = 0;
            for (;;) {
                const left = i * 2 + 1;
                if (left >= keys.length) break;
                const child = left + 1 < keys.length && keys[left + 1] < keys[left] ? left + 1 : left;
                if (keys[child] >= lastKey) break;
                keys[i] = keys[child];
                values[i] = values[child];
                i = child;
            }
            keys[i] = lastKey;
            values[i] = lastValue;
        }
        return top;
    }
}

export class NavGrid {
    readonly width: number;
    readonly height: number;
    readonly x0: number;
    readonly z0: number;
    readonly resolution: number;
    /** 0 blocked, else bit 7 = inside a room, bits 0–6 = 1 + clearance in 5 cm steps. */
    readonly cells: Uint8Array;

    constructor(
        cells: Uint8Array,
        frame: { x0: number; z0: number; width: number; height: number; resolution: number } = NAV_GRID
    ) {
        if (cells.length !== frame.width * frame.height)
            throw new Error('Navigation grid size does not match its frame');
        this.cells = cells;
        this.width = frame.width;
        this.height = frame.height;
        this.x0 = frame.x0;
        this.z0 = frame.z0;
        this.resolution = frame.resolution;
    }

    index(x: number, z: number) {
        const i = Math.floor((x - this.x0) / this.resolution);
        const j = Math.floor((z - this.z0) / this.resolution);
        return i < 0 || j < 0 || i >= this.width || j >= this.height ? -1 : j * this.width + i;
    }

    centre(k: number): Point2 {
        return [
            this.x0 + ((k % this.width) + 0.5) * this.resolution,
            this.z0 + (Math.floor(k / this.width) + 0.5) * this.resolution
        ];
    }

    /** Clearance (m) at a point; -1 off the walkable floor. */
    clearance(x: number, z: number) {
        const k = this.index(x, z);
        return k < 0 || !this.cells[k] ? -1 : ((this.cells[k] & 0x7f) - 1) * 0.05;
    }

    walkable(x: number, z: number) {
        return this.clearance(x, z) >= 0;
    }

    /** The walkable cell nearest a point, searched in growing rings out to `reach` metres; -1 if none. */
    nearestCell(x: number, z: number, reach = 6) {
        const k = this.index(x, z);
        if (k >= 0 && this.cells[k]) return k;
        const ci = Math.floor((x - this.x0) / this.resolution);
        const cj = Math.floor((z - this.z0) / this.resolution);
        const rings = Math.ceil(reach / this.resolution);
        for (let r = 1; r <= rings; r++) {
            let best = -1;
            let bestDistance = Infinity;
            for (let dj = -r; dj <= r; dj++) {
                for (let di = -r; di <= r; di++) {
                    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
                    const i = ci + di;
                    const j = cj + dj;
                    if (i < 0 || j < 0 || i >= this.width || j >= this.height) continue;
                    const n = j * this.width + i;
                    if (!this.cells[n]) continue;
                    const d = di * di + dj * dj;
                    if (d < bestDistance) {
                        bestDistance = d;
                        best = n;
                    }
                }
            }
            if (best >= 0) return best;
        }
        return -1;
    }

    private stepCost(k: number) {
        const cell = this.cells[k];
        const clear = ((cell & 0x7f) - 1) * 0.05;
        return (1 + WALL_PENALTY * Math.max(0, (OPEN - clear) / OPEN)) * (cell & 0x80 ? ROOM_PENALTY : 1);
    }

    /** Cell path from `from` to `to` (both snapped onto walkable floor), or null when they are not connected. */
    cellPath(from: Point2, to: Point2): number[] | null {
        const start = this.nearestCell(from[0], from[1]);
        const goal = this.nearestCell(to[0], to[1]);
        if (start < 0 || goal < 0) return null;
        if (start === goal) return [start];
        const { width, height, cells } = this;
        const cost = new Float32Array(cells.length).fill(Infinity);
        const parent = new Int32Array(cells.length).fill(-1);
        const closed = new Uint8Array(cells.length);
        const gi = goal % width;
        const gj = Math.floor(goal / width);
        const heuristic = (k: number) => {
            const dx = Math.abs((k % width) - gi);
            const dz = Math.abs(Math.floor(k / width) - gj);
            return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
        };
        const open = new MinHeap();
        cost[start] = 0;
        open.push(start, heuristic(start));
        while (open.size) {
            const k = open.pop();
            if (closed[k]) continue;
            if (k === goal) break;
            closed[k] = 1;
            const i = k % width;
            const j = Math.floor(k / width);
            for (let dj = -1; dj <= 1; dj++) {
                for (let di = -1; di <= 1; di++) {
                    if (!di && !dj) continue;
                    const ni = i + di;
                    const nj = j + dj;
                    if (ni < 0 || nj < 0 || ni >= width || nj >= height) continue;
                    const n = nj * width + ni;
                    if (!cells[n] || closed[n]) continue;
                    // No corner cutting: a diagonal step needs both of its side cells open.
                    if (di && dj && (!cells[j * width + ni] || !cells[nj * width + i])) continue;
                    const step = (di && dj ? Math.SQRT2 : 1) * this.stepCost(n);
                    const next = cost[k] + step;
                    if (next < cost[n]) {
                        cost[n] = next;
                        parent[n] = k;
                        open.push(n, next + heuristic(n));
                    }
                }
            }
        }
        if (parent[goal] < 0) return null;
        const path = [goal];
        for (let k = goal; k !== start; k = parent[k]) path.push(parent[k]);
        return path.reverse();
    }

    /** Inside a room (rather than a corridor or hall)? */
    inRoom(x: number, z: number) {
        const k = this.index(x, z);
        return k >= 0 && (this.cells[k] & 0x80) !== 0;
    }

    /**
     * True when the straight leg a→b stays on walkable floor with enough clearance and crosses no more room floor
     * (m) than `roomAllowance`, so a shortcut never cuts through a room the cell path went around.
     */
    clearLeg(a: Point2, b: Point2, roomAllowance = Infinity) {
        const need = Math.min(LEG_CLEARANCE, this.clearance(a[0], a[1]), this.clearance(b[0], b[1]));
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / (this.resolution / 4)));
        let room = 0;
        for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const x = a[0] + (b[0] - a[0]) * t;
            const z = a[1] + (b[1] - a[1]) * t;
            if (this.clearance(x, z) < need) return false;
            if (this.inRoom(x, z)) room += length / steps;
        }
        return room <= roomAllowance;
    }

    /** A walkable route of straight legs from `from` to `to`; null when no route exists. */
    route(from: Point2, to: Point2): Route | null {
        const cells = this.cellPath(from, to);
        if (!cells) return null;
        const raw = cells.map((k) => this.centre(k));
        // Room floor (m) walked by the cell path up to each point, so shortcuts cannot add room crossings.
        const roomSoFar = [0];
        for (let i = 1; i < cells.length; i++) {
            const step = Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
            roomSoFar.push(roomSoFar[i - 1] + (this.cells[cells[i]] & 0x80 ? step : 0));
        }
        // String pulling: from each anchor, jump to the farthest raw point reachable in a clear straight leg.
        const points: Point2[] = [raw[0]];
        let anchor = 0;
        while (anchor < raw.length - 1) {
            let next = anchor + 1;
            for (let candidate = raw.length - 1; candidate > anchor + 1; candidate--) {
                if (this.clearLeg(raw[anchor], raw[candidate], roomSoFar[candidate] - roomSoFar[anchor] + 0.6)) {
                    next = candidate;
                    break;
                }
            }
            points.push(raw[next]);
            anchor = next;
        }
        let length = 0;
        for (let i = 1; i < points.length; i++)
            length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
        return { points, length };
    }
}

/** Fetches the grid (gzip; servers that already decoded it hand back the raw bytes) and its metadata. */
export const loadNavGrid = async () => {
    const [metaResponse, cellResponse] = await Promise.all([fetch(NAV_META_URL), fetch(NAV_CELLS_URL)]);
    if (!metaResponse.ok || !cellResponse.ok) throw new Error('导航数据加载失败');
    const meta = (await metaResponse.json()) as NavMeta;
    if (meta.schema !== 1) throw new Error('导航数据版本不符');
    let bytes = new Uint8Array(await cellResponse.arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return { meta, grid: new NavGrid(bytes, meta.grid) };
};
