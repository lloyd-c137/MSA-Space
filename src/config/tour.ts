// Visitor-facing presentation of the FF-01 campus for MSA Space: which spaces are public destinations, how they are
// grouped, and the default guided tour. GAMEPLAY_AUTHORED editorial decisions; room names come from the room naming
// layer (src/config/roomNaming.ts) and are not field-verified. Descriptions stay generic until the school supplies
// its own copy: nothing here may be presented as a verified fact about the real campus.

/** Room kinds that are never shown to visitors by name (equipment, storage, plant). */
export const HIDDEN_KINDS: ReadonlySet<string> = new Set(['service', 'room', 'stair']);

/** Individual spaces kept off the public directory: security, medical isolation, counselling, unverified uses. */
export const HIDDEN_ROOMS: ReadonlySet<string> = new Set(['S103', 'M117', 'A207', 'S201', 'A209', 'FF01:A207']);

/** Name shown on signs and the location plate for spaces visitors cannot enter. */
export const STAFF_ONLY = { name: '非开放区域', nameEnglish: 'Staff only' } as const;

/** Directory categories, in display order. `kinds` match the room naming layer's kind/kindLabel. */
export const CATEGORIES: readonly {
    id: string;
    label: string;
    english: string;
    match: (kind: string, label: string) => boolean;
}[] = [
    { id: 'highlights', label: '推荐', english: 'Highlights', match: () => false },
    { id: 'learning', label: '教室', english: 'Classrooms', match: (kind) => kind === 'classroom' },
    { id: 'labs', label: '实验与创客', english: 'Labs & Making', match: (kind) => kind === 'lab' },
    { id: 'reading', label: '阅读与自习', english: 'Library & Study', match: (kind) => kind === 'library' },
    { id: 'arts', label: '艺术与表演', english: 'Arts', match: (kind) => kind === 'creative' || kind === 'hall' },
    { id: 'meeting', label: '会议与研讨', english: 'Meeting', match: (kind) => kind === 'meeting' },
    {
        id: 'life',
        label: '餐饮与生活',
        english: 'Dining & Life',
        match: (kind) => kind === 'dining' || kind === 'garden'
    },
    { id: 'services', label: '服务与办公', english: 'Services', match: (kind) => kind === 'office' },
    { id: 'restroom', label: '卫生间', english: 'Restrooms', match: (kind) => kind === 'restroom' },
    { id: 'entrance', label: '出入口', english: 'Entrances', match: (kind) => kind === 'public' }
];

/** Generic one-line descriptions per room kind (placeholders until the school supplies room copy). */
export const KIND_BLURB: Record<string, string> = {
    classroom: '日常授课的教室。',
    lab: '动手实践、实验与项目制学习的空间。',
    library: '阅读、自习与书院活动的空间。',
    creative: '音乐、艺术与创作的专业教室。',
    hall: '演出、集会与大型活动的场地。',
    meeting: '小组讨论与会议使用的房间。',
    dining: '用餐与休憩的地方。',
    garden: '室内外的休憩与活动空间。',
    office: '教职工办公与学生服务。',
    restroom: '卫生间。',
    public: '校园出入口与门厅。'
};

/** The arena is a derived region, not a room record. */
export const ARENA_ID = 'ARENA';

/**
 * The default guided tour: an ordered walk from the south entrance through the spaces a first-time visitor is most
 * likely to ask about. Ids are room naming ids; stops whose room is hidden or missing are skipped at runtime.
 */
export const DEFAULT_TOUR: readonly { id: string; note: string }[] = [
    { id: 'ENTRANCE-SOUTH', note: '从南入口门厅出发。' },
    { id: 'S100', note: '内环南侧的大自习室，墙面是 MoonArX 的实景照片。' },
    { id: ARENA_ID, note: '校园中心的露天莲花球场，四周环绕着内环走廊。' },
    { id: 'S407', note: '图书馆。' },
    { id: 'M104', note: '一小步空间。' },
    { id: 'M103', note: '创客空间。' },
    { id: 'M-T', note: '小剧场。' },
    { id: 'M-COFFEE', note: 'Moon Coffee。' },
    { id: 'A114', note: '餐厅。' },
    { id: 'A217', note: '多功能厅。' }
];

/** Rooms featured under 推荐 in the directory. */
export const HIGHLIGHTS: readonly string[] = [
    'S100',
    ARENA_ID,
    'S407',
    'M104',
    'M103',
    'M-T',
    'A217',
    'A114',
    'M-COFFEE',
    'COURTYARD-01'
];

/** Walking speed used for time estimates (m/s). */
export const WALKING_SPEED = 1.2;
