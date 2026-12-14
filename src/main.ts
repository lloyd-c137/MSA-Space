// MSA Space: the FF-01 campus as a visitor tour. Reuses the game's world, physics and walking (see UPSTREAM.md) and
// adds wayfinding, a directory, a guided tour, a bird's-eye view and touch-friendly controls. No game systems.
import '@fontsource/noto-sans-sc/400.css';
import '@fontsource/noto-sans-sc/500.css';
import '@fontsource/noto-sans-sc/700.css';
import './ui/style.css';

import {
    ADDRESS_CLAMP_TO_EDGE,
    AppBase,
    AppOptions,
    CameraComponentSystem,
    CollisionComponentSystem,
    ContainerHandler,
    createGraphicsDevice,
    FILLMODE_FILL_WINDOW,
    FILTER_LINEAR,
    LightComponentSystem,
    RenderComponentSystem,
    RESOLUTION_AUTO,
    RigidBodyComponentSystem,
    ScriptComponentSystem,
    TextureHandler,
    Vec3,
    WasmModule
} from 'playcanvas';
import type { Entity, Texture } from 'playcanvas';
import { FirstPersonController } from 'playcanvas/scripts/esm/first-person-controller.mjs';

import { LABEL_ONLY_TRIGGER_RADIUS, PLAYER, SAFE_SPAWN } from './config/gameplay';
import { CEILING_MASK_URL, DERIVED_WORLD_URL } from './config/presentation';
import { ROOM_NAMING } from './config/roomNaming';
import { ARENA_ID, DEFAULT_TOUR, WALKING_SPEED } from './config/tour';
import { fileToTextureDataUrl } from './dev/wallStorage';
import { createWallTextureManager } from './dev/wallTextureManager';
import { input } from './input/InputManager';
import type { Route } from './nav/navGrid';
import { loadNavGrid } from './nav/navGrid';
import { addCampusCollisions } from './physics/collisionWorld';
import { createPlayer, isOutOfWorld, recoverPlayer, setLook } from './player/playerController';
import { createStepAssist } from './player/stepAssist';
import { createLightPool, setupAtmosphere } from './render/atmosphere';
import type { Destination } from './tour/directory';
import { buildDirectory, publicRooms, roomCode } from './tour/directory';
import { createOverview } from './tour/overview';
import { createRouteView } from './tour/routeView';
import { createWalker, yawToward } from './tour/walker';
import { createMapView } from './ui/mapView';
import type { DevHandlers, TourAction, TourView } from './ui/shell';
import { createShell, isTouch } from './ui/shell';
import { buildAuthoredRoom } from './world/authoredRoom';
import { CAMPUS_ASSET_URL, loadCampus } from './world/campusLoader';
import { cutDoorwaysInto } from './world/doorwayCutter';
import { arenaLocation, buildDressing, parseDerivedWorld } from './world/dressing';
import { buildExterior } from './world/exterior';
import { fetchGlb } from './world/glbBytes';
import { applyWallHeightAdapter } from './world/presentation';
import type { CampusRoom, Point2 } from './world/roomIndex';
import { createAnchorTriggers, parseCampusRooms, RoomTracker } from './world/roomIndex';
import { applyRoomNaming } from './world/roomNaming';
import { AUTHORED_ROOM_IDS, authoredRoomScenes } from './world/rooms';
import { buildSigns } from './world/signage';
import { buildStadium } from './world/stadium';
import { loadWallMurals } from './world/wallMurals';

/** Calmer than the game: a visitor's walking pace (upstream controller force units). */
const WALK_FORCE = 30;
/** Off the route by more than this (m) and the route is planned again. */
const OFF_ROUTE = 3.5;
/** Within this distance (m) of the arrival point counts as arrived. */
const ARRIVED = 1.6;

const waitForAmmo = () =>
    new Promise<void>((resolve, reject) => {
        WasmModule.setConfig('Ammo', {
            glueUrl: '/ammo/ammo.wasm.js',
            wasmUrl: '/ammo/ammo.wasm.wasm',
            fallbackUrl: '/ammo/ammo.js',
            errorHandler: reject
        });
        WasmModule.getInstance('Ammo', (module) => (module ? resolve() : reject(new Error('物理引擎没有启动'))));
    });

const fetchJson = async (url: string, label: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${label}加载失败（HTTP ${response.status}）`);
    return response.json() as Promise<unknown>;
};

const loadTexture = (app: AppBase, url: string) =>
    new Promise<Texture>((resolve, reject) => {
        app.assets.loadFromUrl(url, 'texture', (error, asset) => {
            const texture = asset?.resource as Texture | undefined;
            if (error || !texture) {
                reject(new Error(`贴图加载失败：${url}`));
                return;
            }
            texture.mipmaps = false;
            texture.minFilter = FILTER_LINEAR;
            texture.addressU = ADDRESS_CLAMP_TO_EDGE;
            texture.addressV = ADDRESS_CLAMP_TO_EDGE;
            resolve(texture);
        });
    });

/** Nearest point on a polyline: the leg it falls on, the point, and the distance to it. */
const project = (points: readonly Point2[], [x, z]: Point2) => {
    let best = { leg: 0, point: points[0], distance: Infinity };
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1];
        const [bx, bz] = points[i];
        const dx = bx - ax;
        const dz = bz - az;
        const lengthSq = dx * dx + dz * dz;
        const t = lengthSq ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
        const point: Point2 = [ax + dx * t, az + dz * t];
        const distance = Math.hypot(x - point[0], z - point[1]);
        if (distance < best.distance) best = { leg: i, point, distance };
    }
    return best;
};

const polylineLength = (points: readonly Point2[]) =>
    points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);

const boot = async () => {
    let navigateHandler: (destination: Destination, auto: boolean) => void = () => undefined;
    let teleportHandler: (destination: Destination) => void = () => undefined;
    let startHandler: (mode: 'walk' | 'tour' | 'dev') => void = () => undefined;
    let tourHandler: (action: TourAction, index?: number) => void = () => undefined;
    let toggleAutoHandler = () => undefined as void;
    let endRouteHandler = () => undefined as void;
    let toggleOverviewHandler = () => undefined as void;
    let mapPickHandler: (x: number, y: number) => void = () => undefined;
    let resumeHandler = () => undefined as void;
    let panelHandler: (open: boolean) => void = () => undefined;
    let distanceHandler: (point: Point2) => number = () => NaN;
    let devHandlers: DevHandlers = {
        toggle: () => undefined,
        upload: () => undefined,
        update: () => undefined,
        remove: () => undefined,
        clearAll: () => undefined,
        focusWall: () => undefined,
        syncNow: () => undefined,
        pullLatest: () => undefined,
        setAutoSync: () => undefined,
        setPushMode: () => undefined
    };
    const shell = createShell({
        start: (mode) => startHandler(mode),
        resume: () => resumeHandler(),
        navigate: (destination, auto) => navigateHandler(destination, auto),
        teleport: (destination) => teleportHandler(destination),
        toggleAuto: () => toggleAutoHandler(),
        endRoute: () => endRouteHandler(),
        toggleOverview: () => toggleOverviewHandler(),
        mapPick: (x, y) => mapPickHandler(x, y),
        tour: (action, index) => tourHandler(action, index),
        panelChanged: (open) => panelHandler(open),
        distanceTo: (point) => distanceHandler(point),
        dev: {
            toggle: () => devHandlers.toggle(),
            upload: (wallId, file) => devHandlers.upload(wallId, file),
            update: (wallId, patch) => devHandlers.update(wallId, patch),
            remove: (wallId) => devHandlers.remove(wallId),
            clearAll: () => devHandlers.clearAll(),
            focusWall: (wallId) => devHandlers.focusWall(wallId),
            syncNow: () => devHandlers.syncNow(),
            pullLatest: () => devHandlers.pullLatest(),
            setAutoSync: (enabled) => devHandlers.setAutoSync(enabled),
            setPushMode: (mode) => devHandlers.setPushMode(mode)
        }
    });
    try {
        shell.progress(0.04, '正在下载校园模型…');
        const campusBytes = fetchGlb(CAMPUS_ASSET_URL);
        const ammoReady = waitForAmmo();
        ammoReady.catch(() => undefined);
        const navReady = loadNavGrid();
        navReady.catch(() => undefined);
        const roomsJson = fetchJson('/assets/campus/rooms.json', '房间数据');
        const worldJson = fetchJson(DERIVED_WORLD_URL, '场景数据');
        worldJson.catch(() => undefined);
        const rooms = parseCampusRooms(await roomsJson);
        const namedRooms = applyRoomNaming(rooms.rooms, ROOM_NAMING);
        const visibleRooms = publicRooms(namedRooms);
        const derivedWorld = parseDerivedWorld(await worldJson);
        const arena = arenaLocation(derivedWorld);
        shell.progress(0.15, '正在启动物理引擎…');
        await ammoReady;

        const canvas = document.getElementById('application-canvas') as HTMLCanvasElement;
        const device = await createGraphicsDevice(canvas);
        const options = new AppOptions();
        options.graphicsDevice = device;
        options.componentSystems = [
            RenderComponentSystem,
            CameraComponentSystem,
            LightComponentSystem,
            ScriptComponentSystem,
            CollisionComponentSystem,
            RigidBodyComponentSystem
        ];
        options.resourceHandlers = [ContainerHandler, TextureHandler];
        const app = new AppBase(canvas);
        app.init(options);
        app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(RESOLUTION_AUTO);
        app.start();
        window.addEventListener('resize', () => app.resizeCanvas());

        shell.progress(0.25, '正在下载校园模型…');
        const [campus, ceilingMask] = await Promise.all([
            loadCampus(
                app,
                (fraction) => shell.progress(0.25 + fraction * 0.4, '正在下载校园模型…'),
                await campusBytes
            ),
            loadTexture(app, CEILING_MASK_URL)
        ]);
        shell.progress(0.7, '正在搭建墙体与门洞…');
        applyWallHeightAdapter(campus.root);
        for (const [name, reveals] of [
            ['Walls', true],
            ['Glazing', false]
        ] as const) {
            cutDoorwaysInto(app, campus.root.findByName(name) as Entity, derivedWorld.doorways, reveals);
        }
        app.root.addChild(campus.root);
        addCampusCollisions(app, campus.root, derivedWorld.arena);

        shell.progress(0.8, '正在布置房间…');
        buildDressing(app, campus.root, derivedWorld, rooms.rooms, ceilingMask, AUTHORED_ROOM_IDS);
        const authoredScenes = authoredRoomScenes();
        for (const scene of authoredScenes) buildAuthoredRoom(app, campus.root, scene);
        buildSigns(app, campus.root, derivedWorld, visibleRooms);
        loadWallMurals(app, campus.root).catch((error) => console.warn('Wall murals unavailable', error));
        buildStadium(app, campus.root, campus.root, derivedWorld.arena);
        buildExterior(app, campus.root, visibleRooms);

        const { player, camera } = createPlayer(app, SAFE_SPAWN);
        const controller = player.script?.get(FirstPersonController) as unknown as { speedGround: number } | null;
        if (controller) controller.speedGround = WALK_FORCE;
        const stepAssist = createStepAssist(app, player, camera);
        const atmosphere = setupAtmosphere(app, camera);
        const lightPool = createLightPool(app, [
            ...derivedWorld.lights,
            ...authoredScenes.flatMap((scene) => scene.lights)
        ]);

        // Developer Mode: click any wall face to upload and sync custom textures to GitHub.
        let lastSelectedWall: string | null = null;
        const wallTextures = createWallTextureManager(
            app,
            campus.root,
            camera,
            (state) => {
                shell.setDevState(state);
                if (state.enabled && state.selected && state.selected.id !== lastSelectedWall) {
                    shell.openDev();
                }
                lastSelectedWall = state.selected?.id ?? null;
            },
            (msg) => shell.toast(msg)
        );
        devHandlers = {
            toggle: () => {
                const next = !wallTextures.enabled;
                wallTextures.setEnabled(next);
                if (next) {
                    shell.openDev();
                    shell.toast('开发者模式已开启：点击场景中任意墙面即可上传贴图');
                } else {
                    shell.closeAll();
                    shell.toast('已退出开发者模式');
                }
            },
            upload: (wallId, file) => {
                void fileToTextureDataUrl(file)
                    .then((dataUrl) =>
                        wallTextures.uploadRecord(
                            {
                                wallId,
                                imageUrl: dataUrl,
                                fileName: file.name,
                                fit: 'cover',
                                tileScale: 2,
                                flipX: false,
                                updatedAt: Date.now()
                            },
                            dataUrl
                        )
                    )
                    .then((ok) => {
                        if (ok) shell.toast(`已为墙面 ${wallId} 应用贴图`);
                    })
                    .catch((err) => shell.toast(err instanceof Error ? err.message : '贴图上传失败'));
            },
            update: (wallId, patch) => {
                void wallTextures.updateSettings(wallId, patch);
            },
            remove: (wallId) => {
                void wallTextures.removeTexture(wallId).then(() => shell.toast(`已恢复墙面 ${wallId}`));
            },
            clearAll: () => {
                void wallTextures.clearAll().then(() => shell.toast('已清空全部自定义墙面贴图'));
            },
            focusWall: (wallId) => {
                const face = wallTextures.getFace(wallId);
                if (!face) return;
                wallTextures.selectWall(wallId);
                if (overview.active) {
                    overview.focus([face.center[0], face.center[2]], 32);
                } else {
                    const [cx, , cz] = face.center;
                    const [nx, , nz] = face.normal;
                    const sx = cx + nx * 2.4;
                    const sz = cz + nz * 2.4;
                    player.rigidbody!.teleport(sx, 0.92, sz, 0, 0, 0);
                    player.rigidbody!.linearVelocity = Vec3.ZERO;
                    setLook(player, -2, yawToward(-nx, -nz));
                }
            },
            syncNow: () => {
                void wallTextures.syncNow();
            },
            pullLatest: () => {
                void wallTextures.pullLatest();
            },
            setAutoSync: (enabled) => wallTextures.setAutoSync(enabled),
            setPushMode: (mode) => wallTextures.setPushMode(mode)
        };

        shell.progress(0.92, '正在准备导航…');
        const { meta, grid } = await navReady;
        const directory = buildDirectory(namedRooms, meta.arrivals, arena);
        const byId = new Map(directory.map((item) => [item.id, item]));
        shell.setDirectory(directory);

        // Where the visitor is.
        const anchorPositions = new Map<string, Point2>();
        for (const room of visibleRooms) {
            if (room.hasRegion) continue;
            const anchor = campus.root.findByName(`Label_${room.sourceId ?? room.id}`);
            if (anchor) anchorPositions.set(room.id, [anchor.getPosition().x, anchor.getPosition().z]);
        }
        let place: CampusRoom | undefined;
        const tracker = new RoomTracker(
            visibleRooms.filter((room) => room.hasRegion),
            (room) => {
                place = room;
                shell.setPlace(room, room && room.id !== ARENA_ID ? roomCode(room) : '');
            },
            0.35,
            0.2,
            createAnchorTriggers(visibleRooms, anchorPositions, LABEL_ONLY_TRIGGER_RADIUS),
            [arena]
        );
        shell.setPlace(undefined, '');

        // Navigation state.
        const routeView = createRouteView(app);
        let destination: Destination | null = null;
        let route: Route | null = null;
        let remaining = 0;
        let arrived = false;
        let lastDrawnAt: Point2 = [Infinity, Infinity];
        let lastReplan = 0;
        let started = false;
        let tour: (TourView & { timer: number }) | null = null;

        const here = (): Point2 => {
            const p = player.getPosition();
            return [p.x, p.z];
        };
        distanceHandler = (point) => {
            const [hx, hz] = here();
            return Math.hypot(point[0] - hx, point[1] - hz);
        };
        const updateBar = () =>
            shell.route(
                destination
                    ? { name: destination.name, code: destination.code, remaining, auto: walker.active, arrived }
                    : null
            );
        const plan = () => {
            if (!destination) return false;
            route = grid.route(here(), destination.arrival);
            lastReplan = performance.now();
            if (!route) {
                shell.toast('暂时找不到去那里的路，可以试试「瞬移」');
                return false;
            }
            remaining = route.length;
            lastDrawnAt = [Infinity, Infinity];
            return true;
        };
        const arrive = () => {
            if (!destination || arrived) return;
            arrived = true;
            walker.stop();
            route = null;
            routeView.mark(destination.arrival);
            // The light column has done its job once the visitor stands in it.
            const reached = destination;
            setTimeout(() => {
                if (destination === reached && arrived) routeView.mark(null);
            }, 3500);
            shell.toast(`已到达 · ${destination.name}`);
            updateBar();
            if (tour) {
                tour.arrived = true;
                pushTour();
                if (tour.auto) {
                    clearTimeout(tour.timer);
                    tour.timer = window.setTimeout(() => tourHandler('next'), 6000);
                }
            }
        };
        const walker = createWalker(
            app,
            player,
            () => {
                updateBar();
                if (destination && !arrived) shell.toast('已切换为手动行走，跟着地面箭头走就好');
            },
            arrive
        );
        const navigate = (item: Destination, auto: boolean) => {
            if (overview.active) leaveOverview();
            destination = item;
            arrived = false;
            walker.stop();
            if (!plan()) {
                routeView.mark(item.arrival);
                updateBar();
                return;
            }
            if (route!.length < ARRIVED) {
                arrive();
                return;
            }
            if (auto) walker.start(route!.points);
            updateBar();
            if (!isTouch() && !shell.anyOpen) canvas.requestPointerLock?.()?.catch?.(() => undefined);
        };
        const endRoute = () => {
            destination = null;
            route = null;
            arrived = false;
            walker.stop();
            routeView.clear();
            updateBar();
        };
        const teleport = (item: Destination) => {
            if (overview.active) leaveOverview();
            walker.stop();
            const [x, z] = item.arrival;
            player.rigidbody!.teleport(x, 0.92, z, 0, 0, 0);
            player.rigidbody!.linearVelocity = Vec3.ZERO;
            destination = item;
            arrived = false;
            arrive();
        };

        // Guided tour.
        const tourStops = DEFAULT_TOUR.map((stop) => ({ stop, item: byId.get(stop.id) })).filter(
            (entry): entry is { stop: (typeof DEFAULT_TOUR)[number]; item: Destination } => !!entry.item
        );
        const pushTour = () => shell.tour(tour);
        const tourAt = (index: number, go: boolean) => {
            if (!tour) return;
            clearTimeout(tour.timer);
            tour.index = Math.max(0, Math.min(tourStops.length - 1, index));
            tour.arrived = false;
            tour.note = tourStops[tour.index].stop.note || tourStops[tour.index].item.blurb;
            pushTour();
            if (go) navigate(tourStops[tour.index].item, tour.auto);
        };
        tourHandler = (action, index) => {
            if (action === 'restart' || !tour) {
                tour = {
                    stops: tourStops.map((entry) => entry.item),
                    index: 0,
                    auto: false,
                    arrived: false,
                    note: '',
                    timer: 0
                };
                tourAt(0, true);
                return;
            }
            if (action === 'jump' && index !== undefined) {
                tourAt(index, true);
                return;
            }
            if (action === 'end') {
                clearTimeout(tour.timer);
                tour = null;
                pushTour();
                endRoute();
                return;
            }
            if (action === 'auto') {
                tour.auto = !tour.auto;
                pushTour();
                if (tour.auto) {
                    if (tour.arrived) tourHandler('next');
                    else navigate(tourStops[tour.index].item, true);
                    shell.closeAll();
                } else walker.stop();
                return;
            }
            if (action === 'previous') tourAt(tour.index - 1, true);
            else if (tour.arrived && tour.index >= tourStops.length - 1) {
                shell.toast('导览结束，欢迎继续自由参观');
                tourHandler('end');
            } else tourAt(tour.arrived ? tour.index + 1 : tour.index, true);
        };

        // Bird's-eye view.
        const overview = createOverview(app, player, camera, PLAYER.eyeOffset, (point) => {
            const item = pickDestination(point);
            if (item) shell.showDestination(item);
        });
        const pickDestination = (point: Point2) => {
            const room =
                visibleRooms.find(
                    (candidate) => candidate.hasRegion && candidate.polygon && pointInside(point, candidate)
                ) ?? (pointInside(point, arena) ? arena : undefined);
            return room ? (byId.get(room.id) ?? null) : null;
        };
        const pointInside = (point: Point2, room: CampusRoom) => {
            const outer = room.polygon?.outer;
            if (!outer) return false;
            let inside = false;
            for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
                const [xi, zi] = outer[i];
                const [xj, zj] = outer[j];
                if (zi > point[1] !== zj > point[1] && point[0] < ((xj - xi) * (point[1] - zi)) / (zj - zi) + xi)
                    inside = !inside;
            }
            return inside;
        };
        const leaveOverview = () => {
            overview.exit();
            shell.mode(false);
        };
        toggleOverviewHandler = () => {
            if (overview.active) leaveOverview();
            else {
                walker.stop();
                shell.closeAll();
                if (document.pointerLockElement) document.exitPointerLock();
                overview.enter();
                shell.mode(true);
                shell.toast('俯视模式：拖动旋转，滚轮或双指缩放，点击空间查看详情');
            }
        };

        // Maps.
        const maps = createMapView(shell.dockCanvas, shell.fullCanvas);
        mapPickHandler = (x, y) => {
            const point = maps.pickFull(x, y);
            const item = point && pickDestination(point);
            if (item) shell.showDestination(item, place?.id === item.id);
        };

        // Walking with the pointer (desktop).
        const touch = isTouch();
        const locked = () => document.pointerLockElement === canvas;
        resumeHandler = () => {
            shell.closeAll();
            canvas.requestPointerLock?.()?.catch?.(() => undefined);
        };
        panelHandler = (open) => {
            if (open && locked()) document.exitPointerLock();
        };
        // Chrome can deliver one large mouse jump just as the pointer locks, which would spin the view. The view only
        // turns by mouse while locked, so the angles from a few frames before locking are the visitor's real view.
        const controllerAngles = () =>
            (player.script?.get(FirstPersonController) as unknown as { _angles?: Vec3 } | null)?._angles;
        const recentLooks: [number, number][] = [];
        let holdLook: { frames: number; pitch: number; yaw: number } | null = null;
        document.addEventListener('pointerlockchange', () => {
            if (!locked()) return;
            shell.closeAll();
            const look = recentLooks[0];
            if (look) holdLook = { frames: 4, pitch: look[0], yaw: look[1] };
        });
        // A deep link can pick a destination (?to=S407 or ?room=S407).
        const query = new URLSearchParams(location.search);
        const linked = query.get('to') ?? query.get('room');
        navigateHandler = navigate;
        teleportHandler = teleport;
        toggleAutoHandler = () => {
            if (!destination || arrived) return;
            if (walker.active) {
                walker.stop();
            } else {
                if (overview.active) leaveOverview();
                // Always replan from the visitor's current position so resuming never steers back to an earlier leg.
                if (!plan()) return;
                if (route!.length < ARRIVED) {
                    arrive();
                    return;
                }
                routeView.show(route!.points);
                walker.start(route!.points);
            }
            if (tour) {
                tour.auto = walker.active;
                pushTour();
            }
            updateBar();
        };
        endRouteHandler = () => {
            if (tour) tourHandler('end');
            else endRoute();
        };
        startHandler = (mode) => {
            started = true;
            const link = linked ? (byId.get(linked) ?? directory.find((entry) => entry.code === linked)) : undefined;
            if (link && mode === 'walk') {
                // A shared link (?to=S407) opens on that space, ready to navigate.
                shell.showDestination(link);
                return;
            }
            if (mode === 'dev') {
                wallTextures.setEnabled(true);
                shell.openDev();
                shell.toast('开发者模式已开启：点击场景中任意墙面即可上传贴图');
                return;
            }
            if (mode === 'tour') {
                tourHandler('restart');
                shell.openTour();
            } else if (!touch) canvas.requestPointerLock?.()?.catch?.(() => undefined);
        };

        // Touch joystick feedback (the upstream controller fires these for its left-hand stick).
        app.on('joystick:left', (bx: number, by: number, sx: number, sy: number) => {
            shell.joystick(bx !== -1 && !overview.active, [bx, by], [sx, sy]);
        });

        window.addEventListener('keydown', (event) => {
            if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.isContentEditable)) return;
            if (!started) return;
            if (event.code === 'KeyF' || event.code === 'Slash') {
                event.preventDefault();
                shell.openSearch();
            } else if (event.code === 'KeyM') {
                shell.toggleFullMap();
                if (shell.fullMapOpen && locked()) document.exitPointerLock();
            } else if (event.code === 'KeyV') toggleOverviewHandler();
            else if (event.code === 'Escape' && shell.anyOpen) shell.closeAll();
        });
        const pause = () => {
            walker.stop();
            if (locked()) document.exitPointerLock();
        };
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) pause();
        });

        // Entry: facing north into the south lobby.
        setLook(player, 0, 0);

        app.on('update', (deltaTime: number) => {
            input.beginFrame();
            const position = player.getPosition();
            if (isOutOfWorld(position.y)) {
                recoverPlayer(player);
                shell.toast('已回到南入口');
            }
            if (holdLook) {
                setLook(player, holdLook.pitch, holdLook.yaw);
                if (--holdLook.frames <= 0) holdLook = null;
            } else if (!locked()) {
                const angles = controllerAngles();
                if (angles) recentLooks.push([angles.x, angles.y]);
                if (recentLooks.length > 4) recentLooks.shift();
            }
            stepAssist.update(deltaTime);
            walker.update(deltaTime);
            overview.update(deltaTime);
            atmosphere.update(deltaTime);
            lightPool.update(deltaTime, position);
            const at: Point2 = [position.x, position.z];
            routeView.update(deltaTime, at);
            tracker.update(at, deltaTime);
            if (destination && !arrived) {
                if (Math.hypot(at[0] - destination.arrival[0], at[1] - destination.arrival[1]) < ARRIVED) arrive();
                else if (route) {
                    const near = project(route.points, at);
                    if (near.distance > OFF_ROUTE && performance.now() - lastReplan > 1000) {
                        if (plan() && walker.active) walker.start(route!.points);
                    } else if (Math.hypot(at[0] - lastDrawnAt[0], at[1] - lastDrawnAt[1]) > 0.4) {
                        const rest = [near.point, ...route.points.slice(near.leg)];
                        remaining = polylineLength(rest);
                        routeView.show(rest);
                        lastDrawnAt = at;
                        updateBar();
                    }
                }
            }
            const forward = camera.forward;
            const mapState = {
                position: at,
                facing: [forward.x, forward.z] as Point2,
                route:
                    route && destination && !arrived ? [at, ...route.points.slice(project(route.points, at).leg)] : [],
                destination: destination?.arrival ?? null,
                labels: shell.fullMapOpen ? directory.filter((item) => item.highlight) : []
            };
            maps.drawDock(mapState);
            if (shell.fullMapOpen) maps.drawFull(mapState);
            shell.lockHint(started && !touch && !locked() && !overview.active && !wallTextures.enabled && !shell.anyOpen);
        });

        shell.progress(1, '准备就绪');
        shell.loaded();

        if (import.meta.env.DEV) {
            (window as unknown as { __MSA__: unknown }).__MSA__ = {
                position: () => player.getPosition().toArray(),
                teleport: (x: number, z: number) => {
                    player.rigidbody!.teleport(x, 0.92, z, 0, 0, 0);
                    player.rigidbody!.linearVelocity = Vec3.ZERO;
                },
                setLook: (pitch: number, yaw: number) => setLook(player, pitch, yaw),
                face: (x: number, z: number) => {
                    const p = player.getPosition();
                    setLook(player, -4, yawToward(x - p.x, z - p.z));
                },
                navigate: (id: string, auto = false) => {
                    const item = byId.get(id);
                    if (item) navigate(item, auto);
                    return !!item;
                },
                state: () => ({
                    place: place?.id ?? null,
                    destination: destination?.id ?? null,
                    arrived,
                    remaining,
                    walking: walker.active,
                    overview: overview.active,
                    routePoints: route?.points.length ?? 0,
                    tour: tour ? { index: tour.index, arrived: tour.arrived } : null,
                    angles: camera.getEulerAngles().toArray(),
                    walker: walker.debug(),
                    velocity: player.rigidbody!.linearVelocity.toArray(),
                    ribbon: !!app.root.findByName('Tour_RouteRibbon'),
                    beacon: app.root.findByName('Tour_Beacon')?.enabled ?? false
                }),
                overview: () => toggleOverviewHandler(),
                directory: () => directory.map((item) => item.id),
                walkSpeedCheck: WALKING_SPEED
            };
        }
    } catch (error) {
        console.error(error);
        shell.error(error instanceof Error ? error.message : String(error));
    }
};

void boot();
