// Wall murals on the inner ring: the owner-supplied photos of the real corridor walls (MSA-wall-textures,
// 2026-11-05), each matched to one outer face of the ring of rooms around the 莲花球场 by its door plaques and
// equipment-room signs. GAMEPLAY_AUTHORED presentation only: no collider, the source walls are untouched.
//
// Faces F1–F12 are the twelve sides of the inner ring seen from the ring corridor, numbered clockwise from north
// (F1 north, F4 east, F7 south, F10 west), each centred (face − 1) × 30° from north around the arena centre.
// A face's pictures are laid side by side at the full wall height (aspect kept) and drawn only on solid wall:
// real openings stay open. Offline: tools/prepareMurals.py (pictures) → tools/deriveMuralsCli.ts (placement).

export type WallMural = {
    face: number;
    /** Pictures in public/assets/campus/murals, left to right as seen from the corridor. */
    images: readonly string[];
    /** Where the strip sits on the face: centred on its solid wall, or flush with its right-hand end. */
    align: 'centre' | 'end';
    /** Rooms behind the face (FF-01 ids) and the evidence for the match. */
    rooms: readonly string[];
    evidence: string;
};

const L4_DOOR = ['l4-left', 'l4-door', 'l4-right'] as const;

export const WALL_MURALS: readonly WallMural[] = [
    {
        face: 1,
        images: ['f01-north-gate'],
        align: 'centre',
        rooms: ['S310', 'S208'],
        evidence: 'S310 plaque, S Wing signs, folding door at the north gate'
    },
    {
        face: 2,
        images: ['f02-self-caring'],
        align: 'end',
        rooms: ['WC-04', 'ROOM-01'],
        evidence: 'restrooms beside 设备间⑩⑪ (WC-04 in the model)'
    },
    {
        face: 3,
        images: ['f03-s308-s309'],
        align: 'centre',
        rooms: ['S309', 'S308'],
        evidence: 'S308 and S309 plaques, OFFICE door'
    },
    { face: 4, images: L4_DOOR, align: 'centre', rooms: [], evidence: 'one of the four L4 door walls' },
    {
        face: 5,
        images: ['f05-imagination'],
        align: 'centre',
        rooms: ['SVC-17'],
        evidence: '配电间 02 plaque (SVC-17 配电室)'
    },
    { face: 6, images: ['f06-s406'], align: 'centre', rooms: ['S406'], evidence: 'S406 panel' },
    { face: 7, images: ['f07-s100'], align: 'centre', rooms: ['S100'], evidence: 'S100 panel (owner confirmed)' },
    {
        face: 8,
        images: ['f08-restrooms'],
        align: 'end',
        rooms: ['SVC-21'],
        evidence: 'CC21 plaque; museum statement next to S100 MoonArX'
    },
    { face: 9, images: L4_DOOR, align: 'centre', rooms: ['SVC-14'], evidence: 'one of the four L4 door walls' },
    {
        face: 10,
        images: L4_DOOR,
        align: 'centre',
        rooms: ['SVC-13', 'S210'],
        evidence: 'one of the four L4 door walls'
    },
    { face: 11, images: L4_DOOR, align: 'centre', rooms: ['S209'], evidence: 'one of the four L4 door walls' },
    {
        face: 12,
        images: ['f12-lighting-room'],
        align: 'centre',
        rooms: ['ROOM-02'],
        evidence: '设备间⑬ 灯光控制室 (ROOM-02 灯光室)'
    }
];

export const WALL_MURALS_URL = '/assets/campus/derived/murals.json';
export const muralImageUrl = (image: string) => `/assets/campus/murals/${image}.webp`;
