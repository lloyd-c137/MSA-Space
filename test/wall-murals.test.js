import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { WALL_HEIGHT } from '../src/config/presentation.ts';
import { WALL_MURALS } from '../src/config/wallMurals.ts';
import { doorwayContains } from '../src/world/doorways.ts';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const data = read('public/assets/campus/derived/murals.json');
const world = read('public/assets/campus/derived/world.json');
const images = read('public/assets/campus/murals/images.json');
const [cx, cz] = world.arena.center;

test('every inner-ring face F1–F12 has exactly one mural entry with prepared pictures', () => {
    assert.deepEqual(
        WALL_MURALS.map((mural) => mural.face).sort((a, b) => a - b),
        Array.from({ length: 12 }, (_, i) => i + 1)
    );
    for (const mural of WALL_MURALS) {
        for (const image of mural.images) {
            assert.ok(images[image], `${image} is in images.json`);
            assert.ok(
                existsSync(new URL(`../public/assets/campus/murals/${image}.webp`, import.meta.url)),
                `${image}.webp`
            );
        }
    }
});

test('derived murals cover all twelve faces at full wall height', () => {
    assert.equal(data.schema, 1);
    assert.equal(data.status, 'GAMEPLAY_AUTHORED');
    assert.equal(data.height, WALL_HEIGHT);
    assert.deepEqual(
        [...new Set(data.murals.map((quad) => quad.face))].sort((a, b) => a - b),
        Array.from({ length: 12 }, (_, i) => i + 1)
    );
});

test('each mural quad lies on its face just in front of the wall, with a valid slice of its picture', () => {
    for (const quad of data.murals) {
        const angle = ((quad.face - 1) * Math.PI) / 6;
        const n = [Math.sin(angle), -Math.cos(angle)];
        assert.ok(
            Math.abs(quad.normal[0] - n[0]) < 1e-3 && Math.abs(quad.normal[1] - n[1]) < 1e-3,
            `F${quad.face} normal`
        );
        for (const [x, z] of [quad.a, quad.b]) {
            const out = (x - cx) * n[0] + (z - cz) * n[1];
            assert.ok(out > 29 && out < 29.8, `F${quad.face} quad sits on the ring wall (${out.toFixed(3)} m)`);
        }
        assert.ok(Math.hypot(quad.b[0] - quad.a[0], quad.b[1] - quad.a[1]) >= 0.05, 'quad has width');
        assert.ok(quad.u[0] >= 0 && quad.u[1] <= 1 && quad.u[0] < quad.u[1], `F${quad.face} u ${quad.u}`);
        assert.ok(WALL_MURALS.find((mural) => mural.face === quad.face).images.includes(quad.image));
    }
});

test('murals never cover an authored doorway', () => {
    for (const quad of data.murals) {
        for (let t = 0; t <= 1; t += 0.05) {
            const x = quad.a[0] + (quad.b[0] - quad.a[0]) * t;
            const z = quad.a[1] + (quad.b[1] - quad.a[1]) * t;
            for (const cut of world.doorways)
                assert.ok(!doorwayContains(cut, x, z), `F${quad.face} covers ${cut.room}`);
        }
    }
});
