// The inner-ring wall murals (src/config/wallMurals.ts): photo strips laid on the solid stretches of the ring's
// corridor-side walls, one mesh per picture. Loaded after the level is playable; until a picture arrives that wall
// keeps its plain paint. GAMEPLAY_AUTHORED presentation: no colliders.
import type { AppBase, Texture } from 'playcanvas';
import {
    ADDRESS_CLAMP_TO_EDGE,
    Color,
    CULLFACE_BACK,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    MeshInstance,
    StandardMaterial
} from 'playcanvas';

import { muralImageUrl, WALL_MURALS_URL } from '../config/wallMurals';
import { MeshBuilder } from '../render/meshBuilder';

type V2 = [number, number];
export type MuralQuad = { image: string; face: number; a: V2; b: V2; normal: V2; u: V2 };
export type DerivedMurals = { schema: 1; status: 'GAMEPLAY_AUTHORED'; height: number; murals: MuralQuad[] };

export const parseDerivedMurals = (value: unknown): DerivedMurals => {
    const data = value as DerivedMurals;
    if (!data || data.schema !== 1 || data.status !== 'GAMEPLAY_AUTHORED' || !Array.isArray(data.murals)) {
        throw new Error('Mural data has an unexpected schema; run node tools/deriveMuralsCli.ts');
    }
    return data;
};

/** One quad per solid stretch: bottom-left, bottom-right, top-right, top-left as seen from the corridor. */
export const muralMesh = (quads: readonly MuralQuad[], height: number) => {
    const builder = new MeshBuilder();
    for (const { a, b, normal, u } of quads) {
        builder.quad(
            [
                [a[0], 0, a[1]],
                [b[0], 0, b[1]],
                [b[0], height, b[1]],
                [a[0], height, a[1]]
            ],
            [normal[0], 0, normal[1]],
            // Picture rows run top to bottom (v = 0 at the top edge).
            [
                [u[0], 1],
                [u[1], 1],
                [u[1], 0],
                [u[0], 0]
            ]
        );
    }
    return builder;
};

const loadPicture = (app: AppBase, url: string) =>
    new Promise<Texture>((resolve, reject) => {
        app.assets.loadFromUrl(url, 'texture', (error, asset) => {
            const texture = asset?.resource as Texture | undefined;
            if (error || !texture) {
                reject(new Error(`mural ${url} ${error ?? ''}`));
                return;
            }
            texture.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
            texture.magFilter = FILTER_LINEAR;
            texture.addressU = ADDRESS_CLAMP_TO_EDGE;
            texture.addressV = ADDRESS_CLAMP_TO_EDGE;
            texture.anisotropy = 8;
            resolve(texture);
        });
    });

/** Fetches the placements and pictures and adds each mural as it arrives. Failures leave the plain walls. */
export const loadWallMurals = async (app: AppBase, campus: Entity) => {
    const response = await fetch(WALL_MURALS_URL);
    if (!response.ok) throw new Error(`mural placements ${response.status}`);
    const data = parseDerivedMurals(await response.json());
    const root = new Entity('GameplayAuthored_WallMurals');
    campus.addChild(root);
    const byImage = new Map<string, MuralQuad[]>();
    for (const quad of data.murals) byImage.set(quad.image, [...(byImage.get(quad.image) ?? []), quad]);
    await Promise.all(
        [...byImage].map(async ([image, quads]) => {
            const texture = await loadPicture(app, muralImageUrl(image));
            const material = new StandardMaterial();
            material.name = `mural-${image}`;
            material.useMetalness = true;
            material.metalness = 0;
            material.gloss = 0.15;
            material.diffuse = new Color(1, 1, 1);
            material.diffuseMap = texture;
            // The photos carry their own lighting: a little self-light keeps them close to the original exposure.
            material.emissive = new Color(1, 1, 1);
            material.emissiveMap = texture;
            material.emissiveIntensity = 0.25;
            material.cull = CULLFACE_BACK;
            material.depthBias = -1;
            material.slopeDepthBias = -1;
            material.update();
            const entity = new Entity(`Mural_${image}`);
            entity.addComponent('render', {
                meshInstances: [new MeshInstance(muralMesh(quads, data.height).build(app.graphicsDevice), material)],
                castShadows: false
            });
            root.addChild(entity);
        })
    );
    return root;
};
