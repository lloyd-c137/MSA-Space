// Bird's-eye view: the walking camera lifts off and orbits the campus with the ceilings and roof hidden, so the whole
// floor reads like a model. Drag to turn, wheel or pinch to zoom, right-drag or two fingers to pan, tap to pick.
import type { AppBase } from 'playcanvas';
import { Color, Entity, StandardMaterial, Vec3 } from 'playcanvas';
import { FirstPersonController } from 'playcanvas/scripts/esm/first-person-controller.mjs';

import type { Point2 } from '../world/roomIndex';

/** Entities that cap the building from above: hidden while looking down on it. */
const COVERS = [
    'Ceiling',
    'Roof',
    'Light_Panels',
    'Exterior_unit',
    'Exterior_roofCap',
    'Door_Lintels',
    // The stadium's petal roof would hide the inner ring.
    'Stadium_RoofLight',
    'Stadium_RoofDark',
    'Stadium_RoofRibs',
    'Stadium_RoofUnder',
    'Stadium_PetalLight',
    'Stadium_PetalDark',
    'Stadium_ShellBase',
    'Stadium_Lettering',
    'Stadium_Floodlights'
];

/** Middle of the campus floor (the arena). */
const CENTRE: Point2 = [-8.4, -2.9];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const createOverview = (
    app: AppBase,
    player: Entity,
    camera: Entity,
    eyeHeight: number,
    onPick: (point: Point2) => void
) => {
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    let active = false;
    const target = new Vec3(-2, 0, -2);
    let yaw = 0;
    let pitch = 58;
    let distance = 95;
    // Flight from the eye to the orbit (and back).
    let flight = 1;
    const from = new Vec3();
    const fromLook = new Vec3();
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt = { x: 0, y: 0, time: 0, moved: false };
    let pinch = 0;
    let saved = { far: 180 };

    const orbitPosition = (out: Vec3) => {
        const p = (pitch * Math.PI) / 180;
        const y = (yaw * Math.PI) / 180;
        return out.set(
            target.x + Math.sin(y) * Math.cos(p) * distance,
            target.y + Math.sin(p) * distance,
            target.z + Math.cos(y) * Math.cos(p) * distance
        );
    };

    const setCovers = (visible: boolean) => {
        for (const name of COVERS) {
            for (const entity of app.root.find((node) => node.name === name) as Entity[]) entity.enabled = visible;
        }
    };

    const pan = (dx: number, dy: number) => {
        const scale = distance / 700;
        const y = (yaw * Math.PI) / 180;
        // Screen right and screen "up" projected on the floor.
        target.x += (-Math.cos(y) * dx - Math.sin(y) * dy) * scale;
        target.z += (Math.sin(y) * dx - Math.cos(y) * dy) * scale;
        target.x = clamp(target.x, -70, 70);
        target.z = clamp(target.z, -64, 62);
    };

    const pickAt = (clientX: number, clientY: number) => {
        const rect = canvas.getBoundingClientRect();
        const cam = camera.camera!;
        const near = cam.screenToWorld(clientX - rect.left, clientY - rect.top, cam.nearClip);
        const far = cam.screenToWorld(clientX - rect.left, clientY - rect.top, cam.farClip);
        const dy = far.y - near.y;
        if (Math.abs(dy) < 1e-6) return;
        const t = (0 - near.y) / dy;
        if (t < 0 || t > 1) return;
        onPick([near.x + (far.x - near.x) * t, near.z + (far.z - near.z) * t]);
    };

    // Listeners run first (window, capture phase) and keep the walking controller's own mouse/touch sources from
    // seeing presses on the scene while the view is up: a click must pick, not lock the pointer.
    const onDown = (event: PointerEvent) => {
        if (!active || event.target !== canvas) return;
        event.stopPropagation();
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        downAt = { x: event.clientX, y: event.clientY, time: performance.now(), moved: pointers.size > 1 };
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = Math.hypot(a.x - b.x, a.y - b.y);
        }
    };
    const onMove = (event: PointerEvent) => {
        if (!active || !pointers.has(event.pointerId)) return;
        event.stopPropagation();
        const last = pointers.get(event.pointerId)!;
        const dx = event.clientX - last.x;
        const dy = event.clientY - last.y;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 6) downAt.moved = true;
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const span = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinch > 0) distance = clamp(distance * (pinch / span), 18, 170);
            pinch = span;
            pan(dx / 2, dy / 2);
        } else if (event.buttons & 2 || event.shiftKey || event.buttons & 4) {
            pan(dx, dy);
        } else {
            yaw -= dx * 0.3;
            pitch = clamp(pitch + dy * 0.25, 20, 89);
        }
    };
    const onUp = (event: PointerEvent) => {
        if (!active || !pointers.has(event.pointerId)) return;
        event.stopPropagation();
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinch = 0;
        if (!downAt.moved && performance.now() - downAt.time < 450 && pointers.size === 0)
            pickAt(event.clientX, event.clientY);
    };
    const onWheel = (event: WheelEvent) => {
        if (!active) return;
        event.preventDefault();
        distance = clamp(distance * Math.exp(event.deltaY * 0.0012), 18, 170);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => {
        if (active) event.preventDefault();
    });

    // "You are here": a Moonshot orange pin over the visitor, only seen from above.
    const marker = new Entity('Tour_YouAreHere');
    const markerMaterial = new StandardMaterial();
    markerMaterial.diffuse = new Color(0.91, 0.42, 0.09);
    markerMaterial.emissive = new Color(0.75, 0.3, 0.05);
    markerMaterial.update();
    const stem = new Entity('stem');
    stem.addComponent('render', { type: 'cylinder', material: markerMaterial, castShadows: false });
    stem.setLocalScale(0.35, 4, 0.35);
    stem.setLocalPosition(0, 2, 0);
    const head = new Entity('head');
    head.addComponent('render', { type: 'sphere', material: markerMaterial, castShadows: false });
    head.setLocalScale(2.2, 2.2, 2.2);
    head.setLocalPosition(0, 4.8, 0);
    marker.addChild(stem);
    marker.addChild(head);
    marker.enabled = false;
    app.root.addChild(marker);

    const look = new Vec3();
    const position = new Vec3();
    return {
        get active() {
            return active;
        },
        enter(focus?: Point2) {
            if (active) return;
            active = true;
            const p = player.getPosition();
            // The whole campus first (centred between the visitor and the middle), unless asked to focus.
            target.set(focus?.[0] ?? (p.x + CENTRE[0]) / 2, 0, focus?.[1] ?? (p.z + CENTRE[1]) / 2);
            distance = focus ? 60 : 120;
            pitch = 62;
            marker.setPosition(p.x, 0, p.z);
            marker.enabled = true;
            pan(0, 0);
            const forward = camera.forward;
            yaw = (Math.atan2(-forward.x, -forward.z) * 180) / Math.PI;
            from.copy(camera.getPosition());
            fromLook.copy(from).add(forward);
            const script = player.script?.get(FirstPersonController);
            if (script) script.enabled = false;
            camera.reparent(app.root);
            saved = { far: camera.camera!.farClip };
            camera.camera!.farClip = 700;
            app.root.findByName('sky-dome')?.setLocalScale(4, 4, 4);
            setCovers(false);
            flight = 0;
        },
        exit() {
            if (!active) return;
            active = false;
            marker.enabled = false;
            pointers.clear();
            camera.reparent(player);
            camera.setLocalPosition(0, eyeHeight, 0);
            camera.camera!.farClip = saved.far;
            app.root.findByName('sky-dome')?.setLocalScale(1, 1, 1);
            setCovers(true);
            const script = player.script?.get(FirstPersonController);
            if (script) script.enabled = true;
        },
        /** Centres the orbit on a point. */
        focus(point: Point2, zoom?: number) {
            target.set(point[0], 0, point[1]);
            if (zoom) distance = zoom;
        },
        update(deltaTime: number) {
            if (!active) return;
            orbitPosition(position);
            look.copy(target);
            if (flight < 1) {
                flight = Math.min(1, flight + deltaTime / 0.9);
                const t = flight * flight * (3 - 2 * flight);
                position.lerp(from, position, t);
                look.lerp(fromLook, target, t);
            }
            camera.setPosition(position);
            camera.lookAt(look);
        }
    };
};

export type Overview = ReturnType<typeof createOverview>;
