import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { extractWallFaces, pickWallFace } from '../src/dev/wallFaces.ts';
import {
    CUSTOM_WALLS_REL,
    deleteWallAsset,
    rebuildWallIndex,
    saveWallAsset,
    updateWallAsset,
    validateWallId
} from '../tools/gitWallSync.ts';

const quad = (a, b, c, d) => [
    [a, b, c],
    [a, c, d]
];

// Minimal 1x1 valid PNG data URL.
const TINY_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('extractWallFaces clusters coplanar connected wall triangles and separates disjoint walls', () => {
    const wallA = quad([0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]);
    const wallB = quad([10, 0, 0], [14, 0, 0], [14, 3, 0], [10, 3, 0]);
    const floor = [
        [0, 0, 0],
        [4, 0, 0],
        [4, 0, 4]
    ];

    const faces = extractWallFaces([...wallA, ...wallB, floor]);
    assert.equal(faces.length, 2);
    assert.equal(faces[0].facingLabel, '朝南');
    assert.ok(Math.abs(faces[0].width - 4) < 1e-4);
    assert.ok(Math.abs(faces[0].height - 3) < 1e-4);
    assert.notEqual(faces[0].id, faces[1].id);
});

test('pickWallFace hits front-facing wall and ignores back-facing wall', () => {
    const wall = quad([0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]);
    const faces = extractWallFaces(wall);
    assert.equal(faces.length, 1);

    const hit = pickWallFace(faces, [2, 1.5, 5], [0, 0, -1]);
    assert.ok(hit);
    assert.equal(hit.face.id, faces[0].id);
    assert.ok(Math.abs(hit.distance - 5) < 1e-4);

    const backHit = pickWallFace(faces, [2, 1.5, -5], [0, 0, 1]);
    assert.equal(backHit, null);
});

test('validateWallId rejects path traversal and accepts valid wall IDs', () => {
    assert.equal(validateWallId('W-19MT2D'), 'W-19MT2D');
    assert.equal(validateWallId('W-ABC123-2'), 'W-ABC123-2');
    assert.throws(() => validateWallId('../etc/passwd'));
    assert.throws(() => validateWallId('W-19MT2D/foo'));
    assert.throws(() => validateWallId('bad-id'));
});

test('saveWallAsset, updateWallAsset, deleteWallAsset maintain per-wall files and index.json', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'msa-walls-'));
    try {
        const entry = await saveWallAsset(tmp, {
            wallId: 'W-TEST01',
            dataUrl: TINY_PNG,
            fileName: 'poster.png',
            fit: 'cover',
            tileScale: 2,
            flipX: false
        });
        assert.equal(entry.wallId, 'W-TEST01');
        assert.ok(entry.image.startsWith('images/W-TEST01-'));
        assert.ok(entry.image.endsWith('.png'));

        const idxPath = path.join(tmp, CUSTOM_WALLS_REL, 'index.json');
        const idx1 = JSON.parse(await readFile(idxPath, 'utf8'));
        assert.equal(idx1.schema, 1);
        assert.equal(idx1.walls.length, 1);
        assert.equal(idx1.walls[0].wallId, 'W-TEST01');

        const updated = await updateWallAsset(tmp, 'W-TEST01', { fit: 'tile', tileScale: 1.5, flipX: true });
        assert.equal(updated?.fit, 'tile');
        assert.equal(updated?.tileScale, 1.5);
        assert.equal(updated?.flipX, true);

        const removed = await deleteWallAsset(tmp, 'W-TEST01');
        assert.equal(removed, true);
        const idx2 = await rebuildWallIndex(tmp);
        assert.equal(idx2.walls.length, 0);
    } finally {
        await rm(tmp, { recursive: true, force: true });
    }
});
