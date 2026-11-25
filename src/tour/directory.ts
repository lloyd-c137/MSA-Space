// The visitor directory: public destinations built from the named FF-01 rooms, with hidden spaces removed and
// staff-only spaces relabelled. Pure (no DOM, no engine): used by the browser and the node tests.
import {
    ARENA_ID,
    CATEGORIES,
    HIDDEN_KINDS,
    HIDDEN_ROOMS,
    HIGHLIGHTS,
    KIND_BLURB,
    STAFF_ONLY
} from '../config/tour.ts';
import type { CampusRoom, Point2 } from '../world/roomIndex.ts';

export type Destination = {
    id: string;
    name: string;
    english: string | null;
    /** Room number shown to visitors ('' when the space has none). */
    code: string;
    category: string;
    kindLabel: string;
    blurb: string;
    /** Where a route to it ends. */
    arrival: Point2;
    highlight: boolean;
};

/** Spaces visitors are not shown by name. */
export const isHidden = (room: Pick<CampusRoom, 'id' | 'kind' | 'name'>) =>
    HIDDEN_KINDS.has(room.kind) || HIDDEN_ROOMS.has(room.id) || room.name.includes('待核实');

/** The rooms as visitors see them: hidden spaces renamed 非开放区域 (signs and the location plate use this). */
export const publicRooms = (rooms: readonly CampusRoom[]): CampusRoom[] =>
    rooms.map((room) =>
        isHidden(room) ? { ...room, name: STAFF_ONLY.name, nameEnglish: STAFF_ONLY.nameEnglish, code: '' } : room
    );

/** The number on a room's door: its drawing code, else its id when that reads like a room number. */
export const roomCode = (room: Pick<CampusRoom, 'id' | 'code'>) =>
    room.code !== undefined ? room.code : /^[A-Z]{1,2}\d{2,3}(-\d)?$/.test(room.id) ? room.id : '';

export const categoryOf = (room: Pick<CampusRoom, 'kind' | 'kindLabel'>) =>
    CATEGORIES.find((category) => category.match(room.kind, room.kindLabel))?.id ?? 'services';

/** One destination per room id (a room split into several regions is listed once). */
export const buildDirectory = (rooms: readonly CampusRoom[], arrivals: Record<string, Point2>, arena?: CampusRoom) => {
    const seen = new Set<string>();
    const list: Destination[] = [];
    for (const room of [...(arena ? [arena] : []), ...rooms]) {
        if (seen.has(room.id) || isHidden(room)) continue;
        seen.add(room.id);
        const arrival = arrivals[room.id];
        if (!arrival) continue;
        const kind = room.id === ARENA_ID ? 'hall' : room.kind;
        list.push({
            id: room.id,
            name: room.name,
            english: room.nameEnglish,
            code: room.id === ARENA_ID ? '' : roomCode(room),
            category: room.id === ARENA_ID ? 'arts' : categoryOf(room),
            kindLabel: room.id === ARENA_ID ? '运动与集会' : room.kindLabel,
            blurb: room.id === ARENA_ID ? '校园中心的露天球场与看台。' : (KIND_BLURB[kind] ?? ''),
            arrival,
            highlight: HIGHLIGHTS.includes(room.id)
        });
    }
    return list.sort(
        (a, b) =>
            CATEGORIES.findIndex((c) => c.id === a.category) - CATEGORIES.findIndex((c) => c.id === b.category) ||
            a.code.localeCompare(b.code, 'en', { numeric: true }) ||
            a.name.localeCompare(b.name, 'zh')
    );
};

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, '');

/** Destinations matching a query (name, English name, room number, category), best matches first. */
export const searchDirectory = (list: readonly Destination[], query: string) => {
    const q = normalise(query);
    if (!q) return [...list];
    const scored: [Destination, number][] = [];
    for (const item of list) {
        const name = normalise(item.name);
        const code = normalise(item.code);
        const english = normalise(item.english ?? '');
        const category = CATEGORIES.find((c) => c.id === item.category);
        let score = 0;
        if (code && code === q) score = 100;
        else if (name === q) score = 90;
        else if (code.startsWith(q)) score = 80;
        else if (name.startsWith(q)) score = 70;
        else if (name.includes(q)) score = 60;
        else if (english.includes(q)) score = 50;
        else if (
            normalise(item.kindLabel).includes(q) ||
            (category && (normalise(category.label).includes(q) || normalise(category.english).includes(q)))
        )
            score = 30;
        if (score) scored.push([item, score + (item.highlight ? 1 : 0)]);
    }
    return scored.sort((a, b) => b[1] - a[1]).map(([item]) => item);
};
