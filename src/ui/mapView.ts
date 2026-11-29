// Floor-plan maps: the north-up dock that follows the visitor and the full-floor map (tap a space to pick it).
// Styled in the warm cream & Moonshot orange palette to match the UI shell.
import { DERIVED_GRID, MINIMAP_RESOLUTION, MINIMAP_URL } from '../config/presentation';
import type { Destination } from '../tour/directory';
import type { Point2 } from '../world/roomIndex';

export type MapState = {
    position: Point2;
    /** Facing direction on the floor (x, z). */
    facing: Point2;
    route: readonly Point2[];
    destination: Point2 | null;
    labels: readonly Destination[];
};

const DOCK_METRES = 44;

const PALETTE = {
    canvas: '#f4efe6',
    accent: '#e86a17',
    accentCone: 'rgba(232, 106, 23, 0.42)',
    accentConeFade: 'rgba(232, 106, 23, 0)',
    ink: '#231d18',
    pillBg: 'rgba(35, 29, 24, 0.88)',
    paper: '#fffdf9'
} as const;

const sizeCanvas = (canvas: HTMLCanvasElement) => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * ratio);
    const h = Math.round(canvas.clientHeight * ratio);
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
        canvas.width = w;
        canvas.height = h;
    }
    return ratio;
};

const toPixel = ([x, z]: Point2): Point2 => [
    (x - DERIVED_GRID.x0) / MINIMAP_RESOLUTION,
    (z - DERIVED_GRID.z0) / MINIMAP_RESOLUTION
];

export const createMapView = (dock: HTMLCanvasElement, full: HTMLCanvasElement) => {
    const image = new Image();
    let ready = false;
    image.onload = () => {
        ready = true;
    };
    image.src = MINIMAP_URL;
    /** Full map: image pixels → canvas pixels. */
    let fullTransform = { scale: 1, ox: 0, oy: 0 };

    const visitor = (g: CanvasRenderingContext2D, x: number, y: number, facing: Point2, size: number) => {
        const angle = Math.atan2(facing[1], facing[0]);
        g.save();
        g.translate(x, y);
        g.rotate(angle);
        const cone = g.createRadialGradient(0, 0, 0, 0, 0, size * 4.5);
        cone.addColorStop(0, PALETTE.accentCone);
        cone.addColorStop(1, PALETTE.accentConeFade);
        g.fillStyle = cone;
        g.beginPath();
        g.moveTo(0, 0);
        g.arc(0, 0, size * 4.5, -0.6, 0.6);
        g.closePath();
        g.fill();
        g.beginPath();
        g.arc(0, 0, size, 0, Math.PI * 2);
        g.fillStyle = PALETTE.accent;
        g.strokeStyle = PALETTE.paper;
        g.lineWidth = size * 0.48;
        g.fill();
        g.stroke();
        g.restore();
    };

    const pin = (g: CanvasRenderingContext2D, x: number, y: number, size: number) => {
        g.save();
        g.translate(x, y);
        g.beginPath();
        g.moveTo(0, 0);
        g.bezierCurveTo(-size * 0.2, -size * 0.6, -size, -size * 1.1, -size, -size * 1.7);
        g.arc(0, -size * 1.7, size, Math.PI, 0);
        g.bezierCurveTo(size, -size * 1.1, size * 0.2, -size * 0.6, 0, 0);
        g.fillStyle = PALETTE.accent;
        g.strokeStyle = PALETTE.paper;
        g.lineWidth = size * 0.32;
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(0, -size * 1.7, size * 0.38, 0, Math.PI * 2);
        g.fillStyle = PALETTE.paper;
        g.fill();
        g.restore();
    };

    const route = (g: CanvasRenderingContext2D, points: readonly Point2[], width: number) => {
        if (points.length < 2) return;
        g.save();
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        points.forEach((p, i) => {
            const [x, y] = toPixel(p);
            if (i) g.lineTo(x, y);
            else g.moveTo(x, y);
        });
        g.strokeStyle = 'rgba(255, 253, 249, 0.95)';
        g.lineWidth = width * 1.9;
        g.stroke();
        g.strokeStyle = PALETTE.accent;
        g.lineWidth = width;
        g.stroke();
        g.restore();
    };

    const drawDock = (state: MapState) => {
        const ratio = sizeCanvas(dock);
        const g = dock.getContext('2d')!;
        const { width, height } = dock;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, width, height);
        g.fillStyle = PALETTE.canvas;
        g.fillRect(0, 0, width, height);
        if (!ready) return;
        const scale = width / (DOCK_METRES / MINIMAP_RESOLUTION);
        const [px, py] = toPixel(state.position);
        g.setTransform(scale, 0, 0, scale, width / 2 - px * scale, height / 2 - py * scale);
        g.imageSmoothingEnabled = true;
        g.drawImage(image, 0, 0);
        route(g, state.route, (3 * ratio) / scale);
        if (state.destination) {
            const [dx, dy] = toPixel(state.destination);
            pin(g, dx, dy, (5 * ratio) / scale);
        }
        visitor(g, px, py, state.facing, (4.6 * ratio) / scale);
    };

    const drawFull = (state: MapState) => {
        const ratio = sizeCanvas(full);
        const g = full.getContext('2d')!;
        const { width, height } = full;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, width, height);
        if (!ready) return;
        const scale = Math.min(width / image.width, height / image.height) * 0.94;
        const ox = (width - image.width * scale) / 2;
        const oy = (height - image.height * scale) / 2;
        fullTransform = { scale: scale / ratio, ox: ox / ratio, oy: oy / ratio };
        g.setTransform(scale, 0, 0, scale, ox, oy);
        g.drawImage(image, 0, 0);
        route(g, state.route, (4 * ratio) / scale);
        g.font = `600 ${(11 * ratio) / scale}px "Noto Sans SC", system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        for (const item of state.labels) {
            const [x, y] = toPixel(item.arrival);
            const text = item.name;
            const w = g.measureText(text).width + (12 * ratio) / scale;
            const h = (19 * ratio) / scale;
            g.fillStyle = PALETTE.pillBg;
            g.beginPath();
            g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
            g.fill();
            g.fillStyle = PALETTE.paper;
            g.fillText(text, x, y + h * 0.04);
        }
        if (state.destination) {
            const [dx, dy] = toPixel(state.destination);
            pin(g, dx, dy, (8 * ratio) / scale);
        }
        const [px, py] = toPixel(state.position);
        visitor(g, px, py, state.facing, (6 * ratio) / scale);
    };

    return {
        drawDock,
        drawFull,
        /** World point under a CSS-pixel position on the full map, or null outside the plan. */
        pickFull(clientX: number, clientY: number): Point2 | null {
            if (!ready) return null;
            const rect = full.getBoundingClientRect();
            const ix = (clientX - rect.left - fullTransform.ox) / fullTransform.scale;
            const iy = (clientY - rect.top - fullTransform.oy) / fullTransform.scale;
            if (ix < 0 || iy < 0 || ix > image.width || iy > image.height) return null;
            return [DERIVED_GRID.x0 + ix * MINIMAP_RESOLUTION, DERIVED_GRID.z0 + iy * MINIMAP_RESOLUTION];
        }
    };
};

export type MapView = ReturnType<typeof createMapView>;
