import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { SAFE_SPAWN } from '../src/config/gameplay.ts';
import { ROOM_NAMING } from '../src/config/roomNaming.ts';
import { DEFAULT_TOUR, HIGHLIGHTS } from '../src/config/tour.ts';
import { NAV_GRID, NavGrid } from '../src/nav/navGrid.ts';
import { buildDirectory, isHidden, publicRooms, roomCode, searchDirectory } from '../src/tour/directory.ts';
import { parseCampusRooms } from '../src/world/roomIndex.ts';
import { applyRoomNaming } from '../src/world/roomNaming.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const meta = JSON.parse(read('public/assets/campus/derived/nav.json'));
const grid = new NavGrid(new Uint8Array(gunzipSync(read('public/assets/campus/derived/nav.bin.gz'))), meta.grid);
const rooms = applyRoomNaming(parseCampusRooms(JSON.parse(read('public/assets/campus/rooms.json'))).rooms, ROOM_NAMING);
const arena = {
    id: 'ARENA',
    name: '莲花球场',
    nameEnglish: 'Lotus Arena',
    kind: 'hall',
    kindLabel: '',
    hasRegion: true,
    geometryStatus: ''
};
const directory = buildDirectory(rooms, meta.arrivals, arena);
const spawn = [SAFE_SPAWN.x, SAFE_SPAWN.z];

test('the derived grid matches its frame and the south entrance stands on it', () => {
    assert.deepEqual(meta.grid, NAV_GRID);
    assert.equal(grid.cells.length, NAV_GRID.width * NAV_GRID.height);
    assert.ok(grid.walkable(...spawn), 'south entrance is walkable');
    assert.ok(meta.walkableArea > 5000, `walkable area ${meta.walkableArea} m²`);
});

test('every arrival point is on the grid and reachable from the south entrance', () => {
    for (const [id, point] of Object.entries(meta.arrivals)) {
        assert.ok(grid.walkable(...point), `${id} arrival is walkable`);
    }
    for (const id of ['ARENA', 'S100', 'S407', 'A114', 'M104']) {
        const route = grid.route(spawn, meta.arrivals[id]);
        assert.ok(route, `route to ${id}`);
        assert.ok(route.length > 5 && route.length < 250, `${id}: ${route.length.toFixed(1)} m`);
    }
});

test('routes are made of clear straight legs that keep off the walls', () => {
    const route = grid.route(spawn, meta.arrivals.A114);
    for (let i = 1; i < route.points.length; i++) {
        const [a, b] = [route.points[i - 1], route.points[i]];
        const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05);
        for (let s = 0; s <= steps; s++) {
            const x = a[0] + ((b[0] - a[0]) * s) / steps;
            const z = a[1] + ((b[1] - a[1]) * s) / steps;
            assert.ok(
                grid.clearance(x, z) >= 0,
                `leg ${i} stays on walkable floor at ${x.toFixed(2)}, ${z.toFixed(2)}`
            );
        }
    }
    // A route from a point slightly off the floor snaps onto it.
    assert.ok(grid.route([spawn[0], spawn[1] + 0.05], meta.arrivals.S100));
});

test('routes keep to corridors rather than cutting through rooms', () => {
    const route = grid.route(spawn, meta.arrivals.S407);
    let inRoom = 0;
    let total = 0;
    for (let i = 1; i < route.points.length; i++) {
        const [a, b] = [route.points[i - 1], route.points[i]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.ceil(length / 0.1);
        for (let s = 0; s < steps; s++) {
            total += length / steps;
            if (grid.inRoom(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps))
                inRoom += length / steps;
        }
    }
    assert.ok(inRoom / total < 0.25, `${((inRoom / total) * 100).toFixed(0)}% of the way is inside rooms`);
});

test('the public directory hides equipment, security and unverified spaces', () => {
    const ids = new Set(directory.map((item) => item.id));
    for (const hidden of ['S103', 'M117', 'SVC-07', 'SVC-01', 'ROOM-01', 'STAIR-01', 'S208'])
        assert.ok(!ids.has(hidden), `${hidden} is not listed`);
    for (const item of directory)
        assert.ok(!/机房|配电|配线|监控|待核实|隔离/.test(item.name), `${item.id} ${item.name}`);
    const relabelled = publicRooms(rooms).find((room) => room.id === 'S103');
    assert.equal(relabelled.name, '非开放区域');
    assert.ok(isHidden(rooms.find((room) => room.id === 'SVC-07')));
});

test('the directory lists each public room once, with its number and an arrival point', () => {
    const ids = directory.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(directory.length > 80, `${directory.length} destinations`);
    assert.equal(directory.find((item) => item.id === 'S407').code, 'S407');
    assert.equal(roomCode({ id: 'M-COFFEE' }), '');
    for (const id of HIGHLIGHTS) assert.ok(ids.includes(id), `highlight ${id} is listed`);
    for (const stop of DEFAULT_TOUR) assert.ok(ids.includes(stop.id), `tour stop ${stop.id} is listed`);
});

test('search finds rooms by number, name, English name and category', () => {
    assert.equal(searchDirectory(directory, 's407')[0].id, 'S407');
    assert.equal(searchDirectory(directory, '图书馆')[0].name, '图书馆');
    assert.ok(searchDirectory(directory, '卫生间').length >= 5);
    assert.ok(searchDirectory(directory, 'arena').some((item) => item.id === 'ARENA'));
    assert.equal(searchDirectory(directory, '不存在的房间').length, 0);
});
