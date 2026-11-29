// Extracts individual clickable planar wall faces from the campus Walls triangle mesh and performs fast
// ray-wall picking. Pure geometry (no DOM, no PlayCanvas dependency).
import type { Triangle, Vec3Tuple } from '../physics/boundaryBarriers.ts';

export type WallFace = {
    id: string;
    normal: Vec3Tuple;
    right: Vec3Tuple;
    triangles: Triangle[];
    uMin: number;
    uMax: number;
    yMin: number;
    yMax: number;
    width: number;
    height: number;
    center: Vec3Tuple;
    facingLabel: string;
    aabb: { min: Vec3Tuple; max: Vec3Tuple };
};

export type WallHit = {
    face: WallFace;
    distance: number;
    point: Vec3Tuple;
};

const EPS = 1e-6;

const dot3 = (a: Vec3Tuple, b: Vec3Tuple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const triNormalAndArea = ([a, b, c]: Triangle): { normal: Vec3Tuple; area: number } => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < EPS) return { normal: [0, 0, 0], area: 0 };
    return { normal: [nx / len, ny / len, nz / len], area: len * 0.5 };
};

const facingName = (nx: number, nz: number) => {
    const angle = (Math.atan2(nx, -nz) * 180) / Math.PI; // 0 = north (-Z), 90 = east (+X), 180 = south (+Z)
    const dirs = ['朝北', '朝东北', '朝东', '朝东南', '朝南', '朝西南', '朝西', '朝西北'];
    const idx = Math.round((((angle % 360) + 360) % 360) / 45) % 8;
    return dirs[idx];
};

/** Short deterministic FNV-1a hex hash so wall IDs remain stable across page reloads. */
const stableHash = (text: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
};

type TriEntry = {
    tri: Triangle;
    uMin: number;
    uMax: number;
    yMin: number;
    yMax: number;
    area: number;
};

/**
 * Groups vertical triangles of the campus Walls mesh into individual coplanar, spatially connected wall faces.
 * Doorways already cut into the mesh are preserved automatically in each face's triangle list.
 */
export const extractWallFaces = (triangles: readonly Triangle[]): WallFace[] => {
    // 1. Bucket vertical triangles by quantized horizontal normal + plane offset d.
    const buckets = new Map<string, { nx: number; nz: number; entries: TriEntry[] }>();
    for (const tri of triangles) {
        const { normal, area } = triNormalAndArea(tri);
        if (area < 1e-4 || Math.abs(normal[1]) > 0.25) continue;
        const hLen = Math.hypot(normal[0], normal[2]);
        if (hLen < EPS) continue;
        const nx = normal[0] / hLen;
        const nz = normal[2] / hLen;
        const d = nx * tri[0][0] + nz * tri[0][2];
        // Quantize normal to ~2.5 deg and plane offset to 6 cm.
        const qAngle = Math.round(((Math.atan2(nz, nx) * 180) / Math.PI) / 2.5);
        const qD = Math.round(d / 0.06);
        const key = `${qAngle}:${qD}`;
        const rx = nz;
        const rz = -nx;
        const u0 = tri[0][0] * rx + tri[0][2] * rz;
        const u1 = tri[1][0] * rx + tri[1][2] * rz;
        const u2 = tri[2][0] * rx + tri[2][2] * rz;
        const entry: TriEntry = {
            tri,
            uMin: Math.min(u0, u1, u2),
            uMax: Math.max(u0, u1, u2),
            yMin: Math.min(tri[0][1], tri[1][1], tri[2][1]),
            yMax: Math.max(tri[0][1], tri[1][1], tri[2][1]),
            area
        };
        const bucket = buckets.get(key);
        if (bucket) bucket.entries.push(entry);
        else buckets.set(key, { nx, nz, entries: [entry] });
    }

    // 2. Within each plane bucket, cluster triangles whose 2D (u, y) extents overlap or touch (within 0.12 m).
    const faces: WallFace[] = [];
    const usedIds = new Set<string>();
    const GAP = 0.12;

    for (const { nx, nz, entries } of buckets.values()) {
        const n = entries.length;
        const parent = Array.from({ length: n }, (_, i) => i);
        const find = (i: number): number => {
            while (parent[i] !== i) {
                parent[i] = parent[parent[i]];
                i = parent[i];
            }
            return i;
        };
        const union = (a: number, b: number) => {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent[rb] = ra;
        };

        for (let i = 0; i < n; i++) {
            const a = entries[i];
            for (let j = i + 1; j < n; j++) {
                const b = entries[j];
                if (
                    a.uMin <= b.uMax + GAP &&
                    b.uMin <= a.uMax + GAP &&
                    a.yMin <= b.yMax + GAP &&
                    b.yMin <= a.yMax + GAP
                ) {
                    union(i, j);
                }
            }
        }

        const clusters = new Map<number, TriEntry[]>();
        for (let i = 0; i < n; i++) {
            const root = find(i);
            const list = clusters.get(root);
            if (list) list.push(entries[i]);
            else clusters.set(root, [entries[i]]);
        }

        const right: Vec3Tuple = [nz, 0, -nx];
        const normal: Vec3Tuple = [nx, 0, nz];

        for (const cluster of clusters.values()) {
            let uMin = Infinity;
            let uMax = -Infinity;
            let yMin = Infinity;
            let yMax = -Infinity;
            let totalArea = 0;
            let minX = Infinity;
            let minY = Infinity;
            let minZ = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            let maxZ = -Infinity;
            const tris: Triangle[] = [];

            for (const e of cluster) {
                if (e.uMin < uMin) uMin = e.uMin;
                if (e.uMax > uMax) uMax = e.uMax;
                if (e.yMin < yMin) yMin = e.yMin;
                if (e.yMax > yMax) yMax = e.yMax;
                totalArea += e.area;
                tris.push(e.tri);
                for (const v of e.tri) {
                    if (v[0] < minX) minX = v[0];
                    if (v[1] < minY) minY = v[1];
                    if (v[2] < minZ) minZ = v[2];
                    if (v[0] > maxX) maxX = v[0];
                    if (v[1] > maxY) maxY = v[1];
                    if (v[2] > maxZ) maxZ = v[2];
                }
            }

            const width = uMax - uMin;
            const height = yMax - yMin;
            // Skip tiny trim slivers (e.g. door jamb reveals or thin edges).
            if (width < 0.28 || height < 0.5 || totalArea < 0.28) continue;

            const center: Vec3Tuple = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
            const sig = `${Math.round(nx * 20)},${Math.round(nz * 20)},${Math.round(center[0] * 10)},${Math.round(center[1] * 10)},${Math.round(center[2] * 10)},${Math.round(width * 10)}`;
            let id = `W-${stableHash(sig)}`;
            let suffix = 2;
            while (usedIds.has(id)) id = `W-${stableHash(sig)}-${suffix++}`;
            usedIds.add(id);

            faces.push({
                id,
                normal,
                right,
                triangles: tris,
                uMin,
                uMax,
                yMin,
                yMax,
                width,
                height,
                center,
                facingLabel: facingName(nx, nz),
                aabb: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
            });
        }
    }

    return faces;
};

const rayHitsAabb = (origin: Vec3Tuple, invDir: Vec3Tuple, aabb: WallFace['aabb'], maxDist: number) => {
    let tMin = 0;
    let tMax = maxDist;
    for (let axis = 0; axis < 3; axis++) {
        let t1 = (aabb.min[axis] - origin[axis]) * invDir[axis];
        let t2 = (aabb.max[axis] - origin[axis]) * invDir[axis];
        if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax + 1e-4) return false;
    }
    return true;
};

/** Möller–Trumbore ray-triangle intersection; returns hit distance > 0 or -1. */
const rayTriangle = (origin: Vec3Tuple, dir: Vec3Tuple, [v0, v1, v2]: Triangle) => {
    const e1x = v1[0] - v0[0];
    const e1y = v1[1] - v0[1];
    const e1z = v1[2] - v0[2];
    const e2x = v2[0] - v0[0];
    const e2y = v2[1] - v0[1];
    const e2z = v2[2] - v0[2];

    const px = dir[1] * e2z - dir[2] * e2y;
    const py = dir[2] * e2x - dir[0] * e2z;
    const pz = dir[0] * e2y - dir[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < EPS) return -1;

    const invDet = 1 / det;
    const tx = origin[0] - v0[0];
    const ty = origin[1] - v0[1];
    const tz = origin[2] - v0[2];
    const u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < -1e-4 || u > 1 + 1e-4) return -1;

    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * invDet;
    if (v < -1e-4 || u + v > 1 + 1e-4) return -1;

    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    return t > 0.05 ? t : -1;
};

/** Returns the closest front-facing wall hit by the ray `(origin, dir)`, or null. */
export const pickWallFace = (
    faces: readonly WallFace[],
    origin: Vec3Tuple,
    dir: Vec3Tuple,
    maxDistance = 60
): WallHit | null => {
    const len = Math.hypot(dir[0], dir[1], dir[2]);
    if (len < EPS) return null;
    const d: Vec3Tuple = [dir[0] / len, dir[1] / len, dir[2] / len];
    const invDir: Vec3Tuple = [
        Math.abs(d[0]) > EPS ? 1 / d[0] : 1e12,
        Math.abs(d[1]) > EPS ? 1 / d[1] : 1e12,
        Math.abs(d[2]) > EPS ? 1 / d[2] : 1e12
    ];

    let bestFace: WallFace | null = null;
    let bestDist = maxDistance;

    for (const face of faces) {
        // Ignore back-facing walls (only pick walls facing toward the viewer).
        if (dot3(d, face.normal) > -0.02) continue;
        if (!rayHitsAabb(origin, invDir, face.aabb, bestDist)) continue;
        for (const tri of face.triangles) {
            const dist = rayTriangle(origin, d, tri);
            if (dist > 0 && dist < bestDist) {
                bestDist = dist;
                bestFace = face;
            }
        }
    }

    if (!bestFace) return null;
    return {
        face: bestFace,
        distance: bestDist,
        point: [origin[0] + d[0] * bestDist, origin[1] + d[1] * bestDist, origin[2] + d[2] * bestDist]
    };
};
