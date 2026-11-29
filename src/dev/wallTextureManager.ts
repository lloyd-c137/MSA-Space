// Developer Mode 3D wall picking, hover/selection highlights, dynamic custom wall texture overlays,
// and debounced automatic synchronization with the local Git repository / GitHub.
import type { AppBase } from 'playcanvas';
import {
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    BLEND_NORMAL,
    Color,
    CULLFACE_BACK,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    MeshInstance,
    PIXELFORMAT_RGBA8,
    StandardMaterial,
    Texture,
    Vec2
} from 'playcanvas';

import type { Vec3Tuple } from '../physics/boundaryBarriers';
import { worldTriangles } from '../physics/collisionWorld';
import { MeshBuilder } from '../render/meshBuilder';

import type { WallFace } from './wallFaces';
import { extractWallFaces, pickWallFace } from './wallFaces';
import type { PushMode, RepoSyncStatus, WallFitMode, WallTextureRecord } from './wallStorage';
import {
    clearAllWallTextures,
    deleteWallTexture,
    fetchRepoSyncStatus,
    loadAllWallTextures,
    pullWallsFromGitHubApi,
    saveWallTexture,
    syncWallsToGitHubApi,
    updateWallTexture
} from './wallStorage';

const TEXTURE_OFFSET = 0.009;
const HOVER_OFFSET = 0.016;
const SELECTED_OFFSET = 0.019;
const AUTO_SYNC_DEBOUNCE_MS = 3000;

const buildWallFaceMesh = (app: AppBase, face: WallFace, normalOffset: number) => {
    const builder = new MeshBuilder();
    const [nx, ny, nz] = face.normal;
    const [rx, , rz] = face.right;
    const w = Math.max(face.width, 0.01);
    const h = Math.max(face.height, 0.01);

    for (const tri of face.triangles) {
        const ids: number[] = [];
        for (const v of tri) {
            const px = v[0] + nx * normalOffset;
            const py = v[1] + ny * normalOffset;
            const pz = v[2] + nz * normalOffset;
            const u = (v[0] * rx + v[2] * rz - face.uMin) / w;
            // PlayCanvas canvas/image textures map v = 0 to the top edge and v = 1 to the bottom edge.
            const tv = (face.yMax - v[1]) / h;
            ids.push(builder.vertex([px, py, pz], [nx, ny, nz], [u, tv]));
        }
        builder.triangle(ids[0], ids[1], ids[2]);
    }
    return builder.build(app.graphicsDevice);
};

const createHighlightMaterial = (name: string, color: Color, opacity: number) => {
    const material = new StandardMaterial();
    material.name = name;
    material.useLighting = false;
    material.diffuse = new Color(0, 0, 0);
    material.emissive = color;
    material.opacity = opacity;
    material.blendType = BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = CULLFACE_BACK;
    material.depthBias = -2;
    material.slopeDepthBias = -2;
    material.update();
    return material;
};

const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('贴图加载失败'));
        img.src = src;
    });

const applyUvMapping = (
    material: StandardMaterial,
    texture: Texture,
    face: WallFace,
    imgW: number,
    imgH: number,
    fit: WallFitMode,
    tileScale: number,
    flipX: boolean
) => {
    let sx = 1;
    let sy = 1;
    let ox = 0;
    let oy = 0;

    if (fit === 'cover') {
        const wallAspect = face.width / Math.max(face.height, 0.01);
        const imgAspect = imgW / Math.max(imgH, 1);
        if (imgAspect > wallAspect) {
            sx = wallAspect / imgAspect;
            ox = (1 - sx) * 0.5;
        } else {
            sy = imgAspect / wallAspect;
            oy = (1 - sy) * 0.5;
        }
        texture.addressU = ADDRESS_CLAMP_TO_EDGE;
        texture.addressV = ADDRESS_CLAMP_TO_EDGE;
    } else if (fit === 'tile') {
        const unit = Math.max(0.25, tileScale);
        const imgAspect = imgW / Math.max(imgH, 1);
        sx = face.width / (unit * imgAspect);
        sy = face.height / unit;
        texture.addressU = ADDRESS_REPEAT;
        texture.addressV = ADDRESS_REPEAT;
    } else {
        texture.addressU = ADDRESS_CLAMP_TO_EDGE;
        texture.addressV = ADDRESS_CLAMP_TO_EDGE;
    }

    if (flipX) {
        ox = ox + sx;
        sx = -sx;
    }

    const tiling = new Vec2(sx, sy);
    const offset = new Vec2(ox, oy);
    material.diffuseMapTiling = tiling;
    material.diffuseMapOffset = offset;
    material.emissiveMapTiling = tiling;
    material.emissiveMapOffset = offset;
    material.update();
};

export type DevSyncView = {
    bridgeOnline: boolean;
    available: boolean;
    branch: string;
    userName: string;
    pendingCount: number;
    syncing: boolean;
    autoSync: boolean;
    pushMode: PushMode;
    lastMessage: string;
    prUrl?: string;
};

export type DevWallState = {
    enabled: boolean;
    totalWalls: number;
    selected: WallFace | null;
    selectedRecord: WallTextureRecord | null;
    records: WallTextureRecord[];
    sync: DevSyncView;
};

export const createWallTextureManager = (
    app: AppBase,
    campusRoot: Entity,
    camera: Entity,
    onChange: (state: DevWallState) => void,
    onNotify?: (message: string) => void
) => {
    const wallsEntity = campusRoot.findByName('Walls') as Entity | null;
    const faces = wallsEntity ? extractWallFaces(worldTriangles(wallsEntity)) : [];
    const faceById = new Map(faces.map((f) => [f.id, f]));

    const root = new Entity('Dev_WallTextures');
    campusRoot.addChild(root);

    const hoverMaterial = createHighlightMaterial('dev-wall-hover', new Color(0.91, 0.42, 0.09), 0.24);
    const selectedMaterial = createHighlightMaterial('dev-wall-selected', new Color(0.95, 0.45, 0.1), 0.34);

    let hoverEntity: Entity | null = null;
    let selectedEntity: Entity | null = null;
    let hoveredId: string | null = null;
    let selectedId: string | null = null;
    let enabled = false;

    const sync: DevSyncView = {
        bridgeOnline: false,
        available: false,
        branch: '',
        userName: '',
        pendingCount: 0,
        syncing: false,
        autoSync: true,
        pushMode: 'direct',
        lastMessage: ''
    };
    let autoSyncTimer = 0;

    const applied = new Map<
        string,
        {
            entity: Entity;
            material: StandardMaterial;
            texture: Texture;
            imgW: number;
            imgH: number;
            record: WallTextureRecord;
        }
    >();

    const emit = () => {
        const selected = selectedId ? (faceById.get(selectedId) ?? null) : null;
        const selectedRecord = selectedId ? (applied.get(selectedId)?.record ?? null) : null;
        const records = [...applied.values()]
            .map((entry) => entry.record)
            .sort((a, b) => b.updatedAt - a.updatedAt);
        onChange({ enabled, totalWalls: faces.length, selected, selectedRecord, records, sync: { ...sync } });
    };

    const applyStatus = (status: RepoSyncStatus | null | undefined) => {
        if (!status) return;
        sync.bridgeOnline = status.bridgeOnline;
        sync.available = status.available;
        sync.branch = status.branch;
        sync.userName = status.userName;
        sync.pendingCount = status.pendingCount;
    };

    const scheduleAutoSync = () => {
        if (!sync.autoSync || !sync.bridgeOnline || !sync.available) return;
        clearTimeout(autoSyncTimer);
        autoSyncTimer = window.setTimeout(() => {
            void syncNow(true);
        }, AUTO_SYNC_DEBOUNCE_MS);
    };

    const syncNow = async (silent = false) => {
        if (sync.syncing || !sync.bridgeOnline) return;
        clearTimeout(autoSyncTimer);
        sync.syncing = true;
        sync.lastMessage = '正在同步到 GitHub…';
        sync.prUrl = undefined;
        emit();
        const res = await syncWallsToGitHubApi(sync.pushMode);
        sync.syncing = false;
        applyStatus(res.status);
        sync.lastMessage = res.message;
        sync.prUrl = res.prUrl;
        emit();
        if (!silent || !res.ok || res.committed) onNotify?.(res.message);
    };

    const setHighlight = (kind: 'hover' | 'selected', face: WallFace | null) => {
        if (kind === 'hover') {
            if ((face?.id ?? null) === hoveredId) return;
            hoveredId = face?.id ?? null;
            hoverEntity?.destroy();
            hoverEntity = null;
            if (!face || !enabled || face.id === selectedId) return;
            hoverEntity = new Entity('Dev_WallHover');
            hoverEntity.addComponent('render', {
                meshInstances: [new MeshInstance(buildWallFaceMesh(app, face, HOVER_OFFSET), hoverMaterial)],
                castShadows: false
            });
            root.addChild(hoverEntity);
        } else {
            selectedId = face?.id ?? null;
            selectedEntity?.destroy();
            selectedEntity = null;
            if (face && enabled) {
                selectedEntity = new Entity('Dev_WallSelected');
                selectedEntity.addComponent('render', {
                    meshInstances: [new MeshInstance(buildWallFaceMesh(app, face, SELECTED_OFFSET), selectedMaterial)],
                    castShadows: false
                });
                root.addChild(selectedEntity);
            }
            if (hoveredId && hoveredId === selectedId) {
                hoverEntity?.destroy();
                hoverEntity = null;
            }
            emit();
        }
    };

    const renderRecord = async (record: WallTextureRecord) => {
        const face = faceById.get(record.wallId);
        if (!face) return false;
        const img = await loadImage(record.imageUrl);
        const existing = applied.get(record.wallId);
        if (existing) {
            existing.entity.destroy();
            existing.texture.destroy();
            existing.material.destroy();
            applied.delete(record.wallId);
        }

        const texture = new Texture(app.graphicsDevice, {
            name: `dev-wall-tex-${record.wallId}`,
            width: img.naturalWidth,
            height: img.naturalHeight,
            format: PIXELFORMAT_RGBA8,
            mipmaps: true,
            minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE,
            anisotropy: 8
        });
        texture.setSource(img);

        const material = new StandardMaterial();
        material.name = `dev-wall-mat-${record.wallId}`;
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.14;
        material.diffuse = new Color(1, 1, 1);
        material.diffuseMap = texture;
        material.emissive = new Color(1, 1, 1);
        material.emissiveMap = texture;
        material.emissiveIntensity = 0.24;
        material.cull = CULLFACE_BACK;
        material.depthBias = -1.5;
        material.slopeDepthBias = -1.5;

        applyUvMapping(
            material,
            texture,
            face,
            img.naturalWidth,
            img.naturalHeight,
            record.fit,
            record.tileScale,
            record.flipX
        );

        const entity = new Entity(`Dev_WallTex_${record.wallId}`);
        entity.addComponent('render', {
            meshInstances: [new MeshInstance(buildWallFaceMesh(app, face, TEXTURE_OFFSET), material)],
            castShadows: false
        });
        root.addChild(entity);

        applied.set(record.wallId, {
            entity,
            material,
            texture,
            imgW: img.naturalWidth,
            imgH: img.naturalHeight,
            record
        });
        return true;
    };

    const uploadRecord = async (record: WallTextureRecord, dataUrl: string) => {
        const saved = await saveWallTexture(record, dataUrl);
        applyStatus(saved.status);
        const ok = await renderRecord(saved.record);
        emit();
        if (ok && saved.savedToRepo) scheduleAutoSync();
        return ok;
    };

    const updateSettings = async (
        wallId: string,
        patch: Partial<Pick<WallTextureRecord, 'fit' | 'tileScale' | 'flipX'>>
    ) => {
        const entry = applied.get(wallId);
        const face = faceById.get(wallId);
        if (!entry || !face) return;
        const next: WallTextureRecord = { ...entry.record, ...patch, updatedAt: Date.now() };
        entry.record = next;
        applyUvMapping(
            entry.material,
            entry.texture,
            face,
            entry.imgW,
            entry.imgH,
            next.fit,
            next.tileScale,
            next.flipX
        );
        const res = await updateWallTexture(next, patch);
        applyStatus(res.status);
        emit();
        if (res.savedToRepo) scheduleAutoSync();
    };

    const removeTexture = async (wallId: string) => {
        const entry = applied.get(wallId);
        if (!entry) return;
        entry.entity.destroy();
        entry.texture.destroy();
        entry.material.destroy();
        applied.delete(wallId);
        const status = await deleteWallTexture(wallId);
        applyStatus(status);
        emit();
        if (status) scheduleAutoSync();
    };

    const clearAll = async () => {
        for (const entry of applied.values()) {
            entry.entity.destroy();
            entry.texture.destroy();
            entry.material.destroy();
        }
        applied.clear();
        const status = await clearAllWallTextures();
        applyStatus(status);
        emit();
        if (status) scheduleAutoSync();
    };

    const replaceAllFromRecords = async (records: WallTextureRecord[]) => {
        const keep = new Set(records.map((r) => r.wallId));
        for (const [id, entry] of applied.entries()) {
            if (!keep.has(id)) {
                entry.entity.destroy();
                entry.texture.destroy();
                entry.material.destroy();
                applied.delete(id);
            }
        }
        await Promise.all(records.map((rec) => renderRecord(rec).catch(() => undefined)));
        emit();
    };

    const pullLatest = async () => {
        if (sync.syncing || !sync.bridgeOnline) return;
        clearTimeout(autoSyncTimer);
        sync.syncing = true;
        sync.lastMessage = '正在从 GitHub 拉取团队贴图…';
        emit();
        const res = await pullWallsFromGitHubApi();
        sync.syncing = false;
        applyStatus(res.status);
        sync.lastMessage = res.message;
        if (res.ok) await replaceAllFromRecords(res.records);
        else emit();
        onNotify?.(res.message);
    };

    const rayFromScreen = (clientX: number, clientY: number): { origin: Vec3Tuple; dir: Vec3Tuple } | null => {
        const cam = camera.camera;
        if (!cam) return null;
        const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
        const rect = canvas.getBoundingClientRect();
        const sx = clientX - rect.left;
        const sy = clientY - rect.top;
        const near = cam.screenToWorld(sx, sy, cam.nearClip);
        const far = cam.screenToWorld(sx, sy, cam.farClip);
        return {
            origin: [near.x, near.y, near.z],
            dir: [far.x - near.x, far.y - near.y, far.z - near.z]
        };
    };

    const pickAtScreen = (clientX: number, clientY: number) => {
        const ray = rayFromScreen(clientX, clientY);
        if (!ray) return null;
        return pickWallFace(faces, ray.origin, ray.dir);
    };

    // Initial load: fetch static repo index + check local Vite Git-sync bridge status.
    void Promise.all([loadAllWallTextures(), fetchRepoSyncStatus()]).then(([records, status]) => {
        applyStatus(status);
        void replaceAllFromRecords(records);
    });

    // Pointer interaction on the 3D canvas while Developer Mode is active.
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    let downAt = { x: 0, y: 0, time: 0 };

    const onPointerMove = (event: PointerEvent) => {
        if (!enabled || event.target !== canvas || document.pointerLockElement === canvas) {
            if (hoveredId) setHighlight('hover', null);
            return;
        }
        const hit = pickAtScreen(event.clientX, event.clientY);
        setHighlight('hover', hit?.face ?? null);
        canvas.style.cursor = hit ? 'pointer' : '';
    };

    const onPointerDown = (event: PointerEvent) => {
        if (!enabled || event.target !== canvas || event.button !== 0 || document.pointerLockElement === canvas) return;
        downAt = { x: event.clientX, y: event.clientY, time: performance.now() };
        if (pickAtScreen(event.clientX, event.clientY)) {
            event.stopPropagation();
        }
    };

    const onPointerUp = (event: PointerEvent) => {
        if (!enabled || event.target !== canvas || event.button !== 0 || document.pointerLockElement === canvas) return;
        const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
        if (moved > 8 || performance.now() - downAt.time > 450) return;
        const hit = pickAtScreen(event.clientX, event.clientY);
        if (hit) {
            event.stopPropagation();
            setHighlight('selected', hit.face);
        }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);

    return {
        get enabled() {
            return enabled;
        },
        get faces() {
            return faces;
        },
        getFace(wallId: string) {
            return faceById.get(wallId) ?? null;
        },
        setEnabled(next: boolean) {
            if (enabled === next) return;
            enabled = next;
            if (!enabled) {
                setHighlight('hover', null);
                setHighlight('selected', null);
                canvas.style.cursor = '';
            } else {
                if (document.pointerLockElement) document.exitPointerLock();
                void fetchRepoSyncStatus().then((status) => {
                    applyStatus(status);
                    emit();
                });
                emit();
            }
        },
        selectWall(wallId: string | null) {
            const face = wallId ? (faceById.get(wallId) ?? null) : null;
            setHighlight('selected', face);
        },
        setAutoSync(next: boolean) {
            sync.autoSync = next;
            if (!next) clearTimeout(autoSyncTimer);
            emit();
        },
        setPushMode(mode: PushMode) {
            sync.pushMode = mode;
            emit();
        },
        uploadRecord,
        updateSettings,
        removeTexture,
        clearAll,
        syncNow: () => syncNow(false),
        pullLatest
    };
};

export type WallTextureManager = ReturnType<typeof createWallTextureManager>;
