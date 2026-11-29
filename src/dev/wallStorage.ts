// Wall texture storage bridge:
// - Reads synced repository textures from /assets/custom-walls/index.json (works in both dev & static production).
// - In local `npm run dev`, writes/updates/deletes directly in the Git repo via /__dev/walls/* and syncs to GitHub.
// - Falls back to IndexedDB only when the local dev bridge is unavailable (e.g. static preview).
export type WallFitMode = 'cover' | 'fill' | 'tile';
export type PushMode = 'direct' | 'pr';

export type WallTextureRecord = {
    wallId: string;
    /** Either a repository asset URL (/assets/custom-walls/images/...) or a local dataUrl. */
    imageUrl: string;
    fileName: string;
    fit: WallFitMode;
    tileScale: number;
    flipX: boolean;
    author?: string;
    updatedAt: number;
};

export type RepoSyncStatus = {
    bridgeOnline: boolean;
    available: boolean;
    branch: string;
    userName: string;
    remoteUrl: string;
    pendingCount: number;
};

export type RepoSyncResult = {
    ok: boolean;
    committed: boolean;
    pushed: boolean;
    conflict?: boolean;
    message: string;
    prUrl?: string;
    status?: RepoSyncStatus;
};

type RepoWallEntry = {
    schema: 1;
    wallId: string;
    image: string;
    fileName: string;
    fit: WallFitMode;
    tileScale: number;
    flipX: boolean;
    author?: string;
    updatedAt: string;
};

const REPO_INDEX_URL = '/assets/custom-walls/index.json';
const REPO_BASE_URL = '/assets/custom-walls/';
const DEV_API = '/__dev/walls';

const DB_NAME = 'msa-space-dev-walls';
const STORE_NAME = 'textures';
const DB_VERSION = 1;
const MAX_TEXTURE_DIM = 1600;

const entryToRecord = (entry: RepoWallEntry): WallTextureRecord => ({
    wallId: entry.wallId,
    imageUrl: `${REPO_BASE_URL}${entry.image}`,
    fileName: entry.fileName,
    fit: entry.fit,
    tileScale: entry.tileScale,
    flipX: entry.flipX,
    author: entry.author,
    updatedAt: Date.parse(entry.updatedAt) || Date.now()
});

const openDb = (): Promise<IDBDatabase | null> =>
    new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') {
            resolve(null);
            return;
        }
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'wallId' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });

const loadIndexedDbTextures = async (): Promise<WallTextureRecord[]> => {
    const db = await openDb();
    if (!db) return [];
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).getAll();
            req.onsuccess = () => {
                const rows = (req.result as (WallTextureRecord & { dataUrl?: string })[]) ?? [];
                resolve(
                    rows
                        .map((row) => ({ ...row, imageUrl: row.imageUrl || row.dataUrl || '' }))
                        .filter((row) => Boolean(row.imageUrl))
                );
            };
            req.onerror = () => resolve([]);
        } catch {
            resolve([]);
        }
    });
};

const saveIndexedDbTexture = async (record: WallTextureRecord): Promise<void> => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch {
            resolve();
        }
    });
};

const deleteIndexedDbTexture = async (wallId: string): Promise<void> => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(wallId);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch {
            resolve();
        }
    });
};

const clearIndexedDbTextures = async (): Promise<void> => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch {
            resolve();
        }
    });
};

/** Loads all synced wall textures from the static repository index (plus any local-only fallback records). */
export const loadAllWallTextures = async (): Promise<WallTextureRecord[]> => {
    const byId = new Map<string, WallTextureRecord>();
    try {
        const res = await fetch(`${REPO_INDEX_URL}?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
            const data = (await res.json()) as { schema?: number; walls?: RepoWallEntry[] };
            if (data.schema === 1 && Array.isArray(data.walls)) {
                for (const entry of data.walls) byId.set(entry.wallId, entryToRecord(entry));
            }
        }
    } catch {
        // Repo index may not exist yet.
    }
    const local = await loadIndexedDbTextures();
    for (const rec of local) {
        if (!byId.has(rec.wallId)) byId.set(rec.wallId, rec);
    }
    return [...byId.values()];
};

/** Checks if the local Vite Git-sync bridge is reachable. */
export const fetchRepoSyncStatus = async (): Promise<RepoSyncStatus> => {
    if (!import.meta.env.DEV) {
        return { bridgeOnline: false, available: false, branch: '', userName: '', remoteUrl: '', pendingCount: 0 };
    }
    try {
        const res = await fetch(`${DEV_API}/status`, { cache: 'no-store' });
        if (!res.ok) throw new Error('offline');
        const data = (await res.json()) as Omit<RepoSyncStatus, 'bridgeOnline'>;
        return { ...data, bridgeOnline: true };
    } catch {
        return { bridgeOnline: false, available: false, branch: '', userName: '', remoteUrl: '', pendingCount: 0 };
    }
};

/** Saves a newly uploaded wall texture to the local Git repo (falling back to IndexedDB if offline). */
export const saveWallTexture = async (
    record: WallTextureRecord,
    dataUrl: string
): Promise<{ record: WallTextureRecord; status: RepoSyncStatus | null; savedToRepo: boolean }> => {
    if (import.meta.env.DEV) {
        try {
            const res = await fetch(`${DEV_API}/save`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    wallId: record.wallId,
                    dataUrl,
                    fileName: record.fileName,
                    fit: record.fit,
                    tileScale: record.tileScale,
                    flipX: record.flipX
                })
            });
            if (res.ok) {
                const payload = (await res.json()) as {
                    ok: boolean;
                    entry: RepoWallEntry;
                    status: Omit<RepoSyncStatus, 'bridgeOnline'>;
                };
                await deleteIndexedDbTexture(record.wallId);
                return {
                    record: entryToRecord(payload.entry),
                    status: { ...payload.status, bridgeOnline: true },
                    savedToRepo: true
                };
            }
        } catch {
            // Fall through to IndexedDB fallback.
        }
    }
    const localRec: WallTextureRecord = { ...record, imageUrl: dataUrl };
    await saveIndexedDbTexture(localRec);
    return { record: localRec, status: null, savedToRepo: false };
};

/** Updates display settings for an existing wall in the local Git repo or IndexedDB. */
export const updateWallTexture = async (
    record: WallTextureRecord,
    patch: Partial<Pick<WallTextureRecord, 'fit' | 'tileScale' | 'flipX'>>
): Promise<{ status: RepoSyncStatus | null; savedToRepo: boolean }> => {
    if (import.meta.env.DEV) {
        try {
            const res = await fetch(`${DEV_API}/update`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wallId: record.wallId, ...patch })
            });
            if (res.ok) {
                const payload = (await res.json()) as { status: Omit<RepoSyncStatus, 'bridgeOnline'> };
                return { status: { ...payload.status, bridgeOnline: true }, savedToRepo: true };
            }
        } catch {
            // Fall through to IndexedDB.
        }
    }
    await saveIndexedDbTexture({ ...record, ...patch, updatedAt: Date.now() });
    return { status: null, savedToRepo: false };
};

export const deleteWallTexture = async (wallId: string): Promise<RepoSyncStatus | null> => {
    await deleteIndexedDbTexture(wallId);
    if (!import.meta.env.DEV) return null;
    try {
        const res = await fetch(`${DEV_API}/${encodeURIComponent(wallId)}`, { method: 'DELETE' });
        if (res.ok) {
            const payload = (await res.json()) as { status: Omit<RepoSyncStatus, 'bridgeOnline'> };
            return { ...payload.status, bridgeOnline: true };
        }
    } catch {
        // Ignore when offline.
    }
    return null;
};

export const clearAllWallTextures = async (): Promise<RepoSyncStatus | null> => {
    await clearIndexedDbTextures();
    if (!import.meta.env.DEV) return null;
    try {
        const res = await fetch(`${DEV_API}/clear`, { method: 'POST' });
        if (res.ok) {
            const payload = (await res.json()) as { status: Omit<RepoSyncStatus, 'bridgeOnline'> };
            return { ...payload.status, bridgeOnline: true };
        }
    } catch {
        // Ignore when offline.
    }
    return null;
};

export const syncWallsToGitHubApi = async (mode: PushMode): Promise<RepoSyncResult> => {
    try {
        const res = await fetch(`${DEV_API}/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode })
        });
        const data = (await res.json()) as RepoSyncResult & { status?: Omit<RepoSyncStatus, 'bridgeOnline'> };
        return {
            ...data,
            status: data.status ? { ...data.status, bridgeOnline: true } : undefined
        };
    } catch {
        return { ok: false, committed: false, pushed: false, message: '无法连接本地同步服务，请确认通过 npm run dev 启动' };
    }
};

export const pullWallsFromGitHubApi = async (): Promise<{
    ok: boolean;
    message: string;
    records: WallTextureRecord[];
    status?: RepoSyncStatus;
}> => {
    try {
        const res = await fetch(`${DEV_API}/pull`, { method: 'POST' });
        const data = (await res.json()) as {
            ok: boolean;
            message: string;
            index?: { walls?: RepoWallEntry[] };
            status?: Omit<RepoSyncStatus, 'bridgeOnline'>;
        };
        const records = (data.index?.walls ?? []).map(entryToRecord);
        return {
            ok: data.ok,
            message: data.message,
            records,
            status: data.status ? { ...data.status, bridgeOnline: true } : undefined
        };
    } catch {
        return { ok: false, message: '无法连接本地同步服务', records: [] };
    }
};

/** Reads an uploaded image File and compresses to WebP (max 1600px) so Git commits stay lean. */
export const fileToTextureDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            const scale = Math.min(1, MAX_TEXTURE_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
            const w = Math.max(1, Math.round(img.naturalWidth * scale));
            const h = Math.max(1, Math.round(img.naturalHeight * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                reject(new Error('无法创建图片画布'));
                return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const webp = canvas.toDataURL('image/webp', 0.86);
            // Fallback to PNG if browser doesn't support WebP encoding.
            const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
            resolve(dataUrl);
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('图片读取失败，请上传 PNG / JPG / WebP 格式'));
        };
        img.src = objectUrl;
    });
