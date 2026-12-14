// Walking input for the visitor: the game's key remapping (WASD/arrows through the input manager) plus an autopilot
// that walks the route by steering the upstream first-person controller's view and holding "forward", so automatic
// walking moves exactly like a person walking (same physics, same doors). Any manual movement takes over.
import type { AppBase, Entity, Vec3 } from 'playcanvas';
import { KeyboardMouseSource } from 'playcanvas';
import { FirstPersonController } from 'playcanvas/scripts/esm/first-person-controller.mjs';

import { applyKeyboardStateDeltas } from '../input/controllerAdapter';
import { input } from '../input/InputManager';
import type { Point2 } from '../world/roomIndex';

type DesktopInput = { read: () => { key: number[]; [key: string]: unknown }; destroy: () => void };
type Controller = { _desktopInput?: DesktopInput & { tourRemapped?: true }; _angles?: Vec3 };

/** Turn rate (deg/s) and the heading error (deg) under which the autopilot walks while turning. */
const TURN_RATE = 150;
const WALK_WITHIN = 35;
/** A waypoint counts as passed within this distance (m); the last one ends the walk a little earlier. */
const PASS = 0.6;
const ARRIVE = 0.9;
/** Beyond this much route still ahead (m), the autopilot walks briskly. */
const BRISK_BEYOND = 18;

const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** Heading (deg, the controller's yaw) that looks along (dx, dz): yaw 0 faces −Z (north). */
export const yawToward = (dx: number, dz: number) => (Math.atan2(-dx, -dz) * 180) / Math.PI;

export const createWalker = (app: AppBase, player: Entity, onTakeover: () => void, onArrive: () => void) => {
    const controller = () => player.script?.get(FirstPersonController) as unknown as Controller | null;
    let route: Point2[] = [];
    let next = 0;
    let active = false;
    let forward = false;
    let hurry = false;
    /** Simulated seconds since the walker last made headway (frame time, so slow devices are not misjudged). */
    let stalled = 0;
    let lastPosition: Point2 = [0, 0];

    const manualMove = () =>
        input.isDown('moveForward') ||
        input.isDown('moveBackward') ||
        input.isDown('strafeLeft') ||
        input.isDown('strafeRight');

    const install = () => {
        const c = controller();
        const source = c?._desktopInput;
        if (!c || !source || source.tourRemapped) return;
        const { keyCode } = KeyboardMouseSource;
        const previous = Array(6).fill(0) as number[];
        const slots = [keyCode.W, keyCode.S, keyCode.A, keyCode.D, keyCode.SPACE, keyCode.SHIFT];
        c._desktopInput = {
            tourRemapped: true,
            destroy: () => source.destroy(),
            read: () => {
                const frame = source.read();
                applyKeyboardStateDeltas(
                    frame.key,
                    [
                        Number(input.isDown('moveForward') || (active && forward)),
                        Number(input.isDown('moveBackward')),
                        Number(input.isDown('strafeLeft')),
                        Number(input.isDown('strafeRight')),
                        Number(input.isDown('jump')),
                        Number(input.isDown('sprint') || (active && forward && hurry))
                    ],
                    previous,
                    slots
                );
                return frame;
            }
        };
    };

    const stop = () => {
        active = false;
        forward = false;
        hurry = false;
    };

    // A touch on the left joystick is a visitor walking by hand.
    app.on('joystick:left', (bx: number, by: number, sx: number, sy: number) => {
        if (active && Math.hypot(sx - bx, sy - by) > 12) {
            stop();
            onTakeover();
        }
    });

    return {
        get active() {
            return active;
        },
        debug: () => ({
            active,
            forward,
            next,
            points: route.length,
            installed: !!controller()?._desktopInput?.tourRemapped
        }),
        /** Walk `points` (the first one is the nearest walkable cell to where the visitor stands). */
        start(points: readonly Point2[]) {
            install();
            route = points.map((p) => [p[0], p[1]] as Point2);
            const p = player.getPosition();
            lastPosition = [p.x, p.z];
            // If the visitor stands slightly off the walkable grid (e.g. tucked in a corner), step onto points[0]
            // first before turning toward points[1] so we don't scrape or clip the corner wall.
            const distToStart = route.length ? Math.hypot(route[0][0] - p.x, route[0][1] - p.z) : 0;
            next = route.length > 1 && distToStart <= PASS ? 1 : 0;
            active = route.length > 0 && (route.length > 1 || distToStart > ARRIVE);
            forward = false;
            hurry = false;
            stalled = 0;
        },
        stop,
        update(deltaTime: number) {
            install();
            if (!active) return;
            if (manualMove()) {
                stop();
                onTakeover();
                return;
            }
            const p = player.getPosition();
            const here: Point2 = [p.x, p.z];
            // Pass waypoints (also any later one already reached, e.g. after a shortcut).
            while (next < route.length) {
                const [tx, tz] = route[next];
                const last = next === route.length - 1;
                if (Math.hypot(tx - here[0], tz - here[1]) > (last ? ARRIVE : PASS)) break;
                next++;
            }
            if (next >= route.length) {
                stop();
                onArrive();
                return;
            }
            const [tx, tz] = route[next];
            const angles = controller()?._angles;
            if (!angles) return;
            const error = wrap(yawToward(tx - here[0], tz - here[1]) - angles.y);
            const turn = Math.sign(error) * Math.min(Math.abs(error), TURN_RATE * deltaTime);
            angles.y += turn;
            angles.x += (-6 - angles.x) * Math.min(1, deltaTime * 3);
            forward = Math.abs(error - turn) < WALK_WITHIN;
            // Long way still to go: walk briskly (the controller's sprint), easing off for the last stretch.
            let ahead = Math.hypot(tx - here[0], tz - here[1]);
            for (let i = next + 1; i < route.length; i++)
                ahead += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
            hurry = ahead > BRISK_BEYOND;
            // Blocked (a door leaf, furniture): give up after 3 s of walking without headway.
            if (Math.hypot(here[0] - lastPosition[0], here[1] - lastPosition[1]) > 0.3) {
                lastPosition = here;
                stalled = 0;
            } else if (forward && (stalled += deltaTime) > 3) {
                stop();
                onTakeover();
            }
        }
    };
};

export type Walker = ReturnType<typeof createWalker>;
