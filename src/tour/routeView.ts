// The route in the world: an animated arrow ribbon on the floor along the remaining legs, and a light column at the
// destination. Visual only (no colliders). Rebuilt cheaply when the remaining route changes.
import type { AppBase, Entity as EntityType } from 'playcanvas';
import {
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    BLEND_ADDITIVE,
    BLEND_NORMAL,
    Color,
    CULLFACE_NONE,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    MeshInstance,
    PIXELFORMAT_RGBA8,
    StandardMaterial,
    Texture,
    Vec2
} from 'playcanvas';

import { MeshBuilder } from '../render/meshBuilder';
import type { Point2 } from '../world/roomIndex';

/** Ribbon width (m), height above the floor (m) and length of one arrow tile (m). */
const WIDTH = 0.55;
const LIFT = 0.035;
const TILE = 1.1;
const BEACON_HEIGHT = 7;

const canvasTexture = (app: AppBase, name: string, canvas: HTMLCanvasElement, repeat: boolean) => {
    const texture = new Texture(app.graphicsDevice, {
        name,
        width: canvas.width,
        height: canvas.height,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_CLAMP_TO_EDGE,
        addressV: repeat ? ADDRESS_REPEAT : ADDRESS_CLAMP_TO_EDGE,
        anisotropy: 8
    });
    texture.setSource(canvas);
    return texture;
};

/** One arrow tile: a soft band with a chevron pointing toward v = 0 (the direction of travel). */
const paintArrow = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const g = canvas.getContext('2d')!;
    const band = g.createLinearGradient(0, 0, 128, 0);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.18, 'rgba(255,255,255,0.32)');
    band.addColorStop(0.82, 'rgba(255,255,255,0.32)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = band;
    g.fillRect(0, 0, 128, 256);
    g.fillStyle = 'rgba(255,255,255,1)';
    g.beginPath();
    g.moveTo(64, 46);
    g.lineTo(112, 120);
    g.lineTo(88, 120);
    g.lineTo(64, 84);
    g.lineTo(40, 120);
    g.lineTo(16, 120);
    g.closePath();
    g.fill();
    return canvas;
};

/** Light column: bright at the floor, fading out upward (v = 0 at the top). */
const paintBeam = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 128;
    const g = canvas.getContext('2d')!;
    const fade = g.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, 'rgba(255,255,255,0)');
    fade.addColorStop(0.75, 'rgba(255,255,255,0.35)');
    fade.addColorStop(1, 'rgba(255,255,255,0.85)');
    g.fillStyle = fade;
    g.fillRect(0, 0, 4, 128);
    return canvas;
};

const glowMaterial = (name: string, texture: Texture, colour: Color, additive: boolean) => {
    const material = new StandardMaterial();
    material.name = name;
    material.useLighting = false;
    material.useFog = false;
    material.diffuse = new Color(0, 0, 0);
    material.emissive = colour;
    material.emissiveMap = texture;
    material.opacityMap = texture;
    material.opacityMapChannel = 'a';
    material.blendType = additive ? BLEND_ADDITIVE : BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = CULLFACE_NONE;
    material.update();
    return material;
};

export const createRouteView = (app: AppBase) => {
    const root = new Entity('Tour_Route');
    app.root.addChild(root);
    const colour = new Color(0.91, 0.42, 0.09);
    const ribbonMaterial = glowMaterial(
        'route-ribbon',
        canvasTexture(app, 'route-arrow', paintArrow(), true),
        colour,
        false
    );
    const beamMaterial = glowMaterial(
        'route-beacon',
        canvasTexture(app, 'route-beam', paintBeam(), false),
        new Color(0.96, 0.56, 0.16),
        true
    );
    let ribbon: EntityType | null = null;
    const beacon = new Entity('Tour_Beacon');
    {
        const builder = new MeshBuilder();
        const segments = 24;
        const radius = 0.5;
        for (let i = 0; i <= segments; i++) {
            const a = (i / segments) * Math.PI * 2;
            const x = Math.cos(a) * radius;
            const z = Math.sin(a) * radius;
            builder.vertex([x, 0, z], [x, 0, z], [i / segments, 1]);
            builder.vertex([x * 0.6, BEACON_HEIGHT, z * 0.6], [x, 0, z], [i / segments, 0]);
        }
        for (let i = 0; i < segments; i++) {
            builder.triangle(i * 2, i * 2 + 2, i * 2 + 3);
            builder.triangle(i * 2, i * 2 + 3, i * 2 + 1);
        }
        beacon.addComponent('render', {
            meshInstances: [new MeshInstance(builder.build(app.graphicsDevice), beamMaterial)],
            castShadows: false
        });
    }
    beacon.enabled = false;
    root.addChild(beacon);

    const offset = new Vec2();
    let time = 0;
    let beaconAt: Point2 | null = null;
    return {
        /** Shows the ribbon along `points` (from the walker onward) and the beacon at the last point. */
        show(points: readonly Point2[]) {
            ribbon?.destroy();
            ribbon = null;
            if (points.length >= 2) {
                const builder = new MeshBuilder();
                let travelled = 0;
                for (let i = 1; i < points.length; i++) {
                    const [ax, az] = points[i - 1];
                    const [bx, bz] = points[i];
                    const length = Math.hypot(bx - ax, bz - az);
                    if (length < 0.05) continue;
                    // Perpendicular half-width; v grows along the leg so arrows point toward the destination.
                    const px = (-(bz - az) / length) * (WIDTH / 2);
                    const pz = ((bx - ax) / length) * (WIDTH / 2);
                    const v0 = -travelled / TILE;
                    const v1 = -(travelled + length) / TILE;
                    builder.quad(
                        [
                            [ax + px, LIFT, az + pz],
                            [ax - px, LIFT, az - pz],
                            [bx - px, LIFT, bz - pz],
                            [bx + px, LIFT, bz + pz]
                        ],
                        [0, 1, 0],
                        [
                            [0, v0],
                            [1, v0],
                            [1, v1],
                            [0, v1]
                        ]
                    );
                    travelled += length;
                }
                if (!builder.empty) {
                    ribbon = new Entity('Tour_RouteRibbon');
                    ribbon.addComponent('render', {
                        meshInstances: [new MeshInstance(builder.build(app.graphicsDevice), ribbonMaterial)],
                        castShadows: false
                    });
                    root.addChild(ribbon);
                }
            }
            const end = points[points.length - 1];
            if (end) {
                beaconAt = [end[0], end[1]];
                beacon.setPosition(end[0], 0, end[1]);
                beacon.enabled = true;
            }
        },
        /** Beacon only (destination picked, route not drawn). */
        mark(point: Point2 | null) {
            if (!point) {
                beaconAt = null;
                beacon.enabled = false;
                return;
            }
            beaconAt = [point[0], point[1]];
            beacon.setPosition(point[0], 0, point[1]);
            beacon.enabled = true;
        },
        clear() {
            ribbon?.destroy();
            ribbon = null;
            beaconAt = null;
            beacon.enabled = false;
        },
        update(deltaTime: number, viewer?: Point2) {
            time += deltaTime;
            // Arrows flow toward the destination.
            offset.set(0, (time * 0.9) % 1);
            ribbonMaterial.emissiveMapOffset = offset;
            ribbonMaterial.opacityMapOffset = offset;
            ribbonMaterial.update();
            if (beaconAt) {
                // Hide the additive beacon when the visitor is standing right inside it so it never washes out the view.
                const tooClose = viewer ? Math.hypot(viewer[0] - beaconAt[0], viewer[1] - beaconAt[1]) < 2.4 : false;
                beacon.enabled = !tooClose;
                if (beacon.enabled) {
                    const pulse = 0.85 + Math.sin(time * 3) * 0.15;
                    beacon.setLocalScale(pulse, 1, pulse);
                }
            }
        }
    };
};

export type RouteView = ReturnType<typeof createRouteView>;
