// Local filesystem & Git sync engine for Developer Mode custom wall textures.
// Stores one JSON file per wall under public/assets/custom-walls/walls/ so multiple team members editing different
// walls never hit Git merge conflicts, and aggregates public/assets/custom-walls/index.json for static builds.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CUSTOM_WALLS_REL = 'public/assets/custom-walls';
const WALL_ID_RE = /^W-[A-Z0-9-]+$/;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB hard cap

export type WallFitMode = 'cover' | 'fill' | 'tile';
export type PushMode = 'direct' | 'pr';

export type RepoWallEntry = {
    schema: 1;
    wallId: string;
    /** Relative to public/assets/custom-walls/, e.g. "images/W-19MT2D-8f3a91c2.webp" */
    image: string;
    fileName: string;
    fit: WallFitMode;
    tileScale: number;
    flipX: boolean;
    author: string;
    updatedAt: string;
};

export type WallIndexFile = {
    schema: 1;
    walls: RepoWallEntry[];
};

export type SaveWallPayload = {
    wallId: string;
    dataUrl: string;
    fileName: string;
    fit: WallFitMode;
    tileScale: number;
    flipX: boolean;
};

export type GitSyncStatus = {
    available: boolean;
    branch: string;
    userName: string;
    remoteUrl: string;
    pendingCount: number;
    pendingFiles: string[];
};

export type GitSyncResult = {
    ok: boolean;
    committed: boolean;
    pushed: boolean;
    conflict?: boolean;
    message: string;
    prUrl?: string;
};

export const validateWallId = (wallId: string) => {
    if (typeof wallId !== 'string' || !WALL_ID_RE.test(wallId)) {
        throw new Error(`非法的墙面 ID：${String(wallId)}`);
    }
    return wallId;
};

const pathsFor = (repoRoot: string) => {
    const base = path.join(repoRoot, CUSTOM_WALLS_REL);
    return {
        base,
        images: path.join(base, 'images'),
        walls: path.join(base, 'walls'),
        index: path.join(base, 'index.json')
    };
};

const git = async (repoRoot: string, args: string[]) => {
    const { stdout, stderr } = await execFileAsync('git', args, {
        cwd: repoRoot,
        maxBuffer: 4 * 1024 * 1024
    });
    return { stdout: stdout.trim(), stderr: stderr.trim() };
};

const gitUserName = async (repoRoot: string) => {
    try {
        const { stdout } = await git(repoRoot, ['config', 'user.name']);
        return stdout || 'member';
    } catch {
        return 'member';
    }
};

const parseDataUrl = (dataUrl: string) => {
    const match = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) throw new Error('仅支持 WebP / PNG / JPEG 图片格式');
    const mime = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0) throw new Error('图片内容为空');
    if (buffer.byteLength > MAX_IMAGE_BYTES) throw new Error('图片体积超过 2MB 上限，请压缩后再上传');
    const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
    return { buffer, ext };
};

/** Rebuilds public/assets/custom-walls/index.json from all per-wall JSON files. */
export const rebuildWallIndex = async (repoRoot: string): Promise<WallIndexFile> => {
    const p = pathsFor(repoRoot);
    await mkdir(p.walls, { recursive: true });
    await mkdir(p.images, { recursive: true });

    const files = (await readdir(p.walls)).filter((name) => name.endsWith('.json')).sort();
    const walls: RepoWallEntry[] = [];
    for (const file of files) {
        try {
            const raw = await readFile(path.join(p.walls, file), 'utf8');
            const parsed = JSON.parse(raw) as RepoWallEntry;
            if (parsed && parsed.schema === 1 && WALL_ID_RE.test(parsed.wallId) && typeof parsed.image === 'string') {
                walls.push(parsed);
            }
        } catch {
            // Skip malformed files gracefully.
        }
    }
    const index: WallIndexFile = { schema: 1, walls };
    await writeFile(p.index, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
    return index;
};

/** Writes a wall image (content-hashed) + per-wall JSON, cleans up old image, and updates index.json. */
export const saveWallAsset = async (repoRoot: string, payload: SaveWallPayload): Promise<RepoWallEntry> => {
    const wallId = validateWallId(payload.wallId);
    const { buffer, ext } = parseDataUrl(payload.dataUrl);
    const p = pathsFor(repoRoot);
    await mkdir(p.images, { recursive: true });
    await mkdir(p.walls, { recursive: true });

    const wallJsonPath = path.join(p.walls, `${wallId}.json`);
    let previousImage: string | null = null;
    try {
        const old = JSON.parse(await readFile(wallJsonPath, 'utf8')) as Partial<RepoWallEntry>;
        if (typeof old.image === 'string') previousImage = old.image;
    } catch {
        // New wall entry.
    }

    const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 8);
    const relImage = `images/${wallId}-${hash}.${ext}`;
    const absImage = path.join(p.base, relImage);
    await writeFile(absImage, buffer);

    if (previousImage && previousImage !== relImage) {
        const oldAbs = path.join(p.base, previousImage);
        await rm(oldAbs, { force: true }).catch(() => undefined);
    }

    const author = await gitUserName(repoRoot);
    const entry: RepoWallEntry = {
        schema: 1,
        wallId,
        image: relImage,
        fileName: String(payload.fileName || `${wallId}.${ext}`).slice(0, 120),
        fit: payload.fit === 'fill' || payload.fit === 'tile' ? payload.fit : 'cover',
        tileScale: Math.max(0.25, Math.min(10, Number(payload.tileScale) || 2)),
        flipX: Boolean(payload.flipX),
        author,
        updatedAt: new Date().toISOString()
    };
    await writeFile(wallJsonPath, `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
    await rebuildWallIndex(repoRoot);
    return entry;
};

/** Updates display settings (fit / tileScale / flipX) of an existing wall without rewriting its image. */
export const updateWallAsset = async (
    repoRoot: string,
    wallId: string,
    patch: Partial<Pick<RepoWallEntry, 'fit' | 'tileScale' | 'flipX'>>
): Promise<RepoWallEntry | null> => {
    const validId = validateWallId(wallId);
    const p = pathsFor(repoRoot);
    const wallJsonPath = path.join(p.walls, `${validId}.json`);
    let current: RepoWallEntry;
    try {
        current = JSON.parse(await readFile(wallJsonPath, 'utf8')) as RepoWallEntry;
    } catch {
        return null;
    }
    const next: RepoWallEntry = {
        ...current,
        fit: patch.fit === 'cover' || patch.fit === 'fill' || patch.fit === 'tile' ? patch.fit : current.fit,
        tileScale:
            patch.tileScale !== undefined
                ? Math.max(0.25, Math.min(10, Number(patch.tileScale) || 2))
                : current.tileScale,
        flipX: patch.flipX !== undefined ? Boolean(patch.flipX) : current.flipX,
        author: await gitUserName(repoRoot),
        updatedAt: new Date().toISOString()
    };
    await writeFile(wallJsonPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    await rebuildWallIndex(repoRoot);
    return next;
};

/** Deletes a single wall's JSON and image file, then rebuilds index.json. */
export const deleteWallAsset = async (repoRoot: string, wallId: string): Promise<boolean> => {
    const validId = validateWallId(wallId);
    const p = pathsFor(repoRoot);
    const wallJsonPath = path.join(p.walls, `${validId}.json`);
    try {
        const current = JSON.parse(await readFile(wallJsonPath, 'utf8')) as Partial<RepoWallEntry>;
        if (typeof current.image === 'string') {
            await rm(path.join(p.base, current.image), { force: true }).catch(() => undefined);
        }
        await rm(wallJsonPath, { force: true });
        await rebuildWallIndex(repoRoot);
        return true;
    } catch {
        return false;
    }
};

/** Clears all custom walls and images, rebuilding an empty index.json. */
export const clearWallAssets = async (repoRoot: string): Promise<void> => {
    const p = pathsFor(repoRoot);
    await rm(p.walls, { recursive: true, force: true }).catch(() => undefined);
    await rm(p.images, { recursive: true, force: true }).catch(() => undefined);
    await rebuildWallIndex(repoRoot);
};

/** Inspects Git repo status restricted strictly to public/assets/custom-walls/. */
export const getGitSyncStatus = async (repoRoot: string): Promise<GitSyncStatus> => {
    try {
        const [{ stdout: branch }, userName, { stdout: remoteUrl }, { stdout: porcelain }] = await Promise.all([
            git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']),
            gitUserName(repoRoot),
            git(repoRoot, ['remote', 'get-url', 'origin']).catch(() => ({ stdout: '' })),
            git(repoRoot, ['status', '--porcelain', '--', CUSTOM_WALLS_REL])
        ]);
        const pendingFiles = porcelain
            ? porcelain
                  .split('\n')
                  .map((line) => line.trim())
                  .filter(Boolean)
            : [];
        // Count per-wall JSON files changed as logical wall edits (fallback to file count if only index changed).
        const wallChanges = pendingFiles.filter((f) => f.includes('/walls/')).length;
        return {
            available: Boolean(remoteUrl),
            branch: branch || 'main',
            userName,
            remoteUrl,
            pendingCount: wallChanges || pendingFiles.length,
            pendingFiles
        };
    } catch {
        return {
            available: false,
            branch: '',
            userName: '',
            remoteUrl: '',
            pendingCount: 0,
            pendingFiles: []
        };
    }
};

const githubPrUrl = (remoteUrl: string, baseBranch: string, headBranch: string) => {
    const cleaned = remoteUrl
        .replace(/^git@github\.com:/, 'https://github.com/')
        .replace(/\.git$/, '');
    if (!cleaned.startsWith('https://github.com/')) return undefined;
    return `${cleaned}/compare/${encodeURIComponent(baseBranch)}...${encodeURIComponent(headBranch)}?expand=1`;
};

let syncLock: Promise<unknown> = Promise.resolve();
const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = syncLock.then(fn, fn);
    syncLock = next.then(
        () => undefined,
        () => undefined
    );
    return next;
};

/**
 * Commits ONLY public/assets/custom-walls/ changes, rebases onto remote, rebuilds index.json, and pushes to GitHub.
 * Never touches or stages any source code files outside public/assets/custom-walls/.
 */
export const syncWallsToGitHub = (repoRoot: string, mode: PushMode = 'direct'): Promise<GitSyncResult> =>
    serialized(async () => {
        const status = await getGitSyncStatus(repoRoot);
        if (!status.available) {
            return {
                ok: false,
                committed: false,
                pushed: false,
                message: '未检测到 Git 远程仓库 origin，仅保存在本地目录'
            };
        }

        await rebuildWallIndex(repoRoot);
        await git(repoRoot, ['add', '-A', '--', CUSTOM_WALLS_REL]);

        let hasStaged = false;
        try {
            await git(repoRoot, ['diff', '--cached', '--quiet', '--', CUSTOM_WALLS_REL]);
        } catch {
            hasStaged = true;
        }

        let committed = false;
        if (hasStaged) {
            const { stdout: diffNames } = await git(repoRoot, [
                'diff',
                '--cached',
                '--name-only',
                '--',
                `${CUSTOM_WALLS_REL}/walls`
            ]);
            const wallIds = diffNames
                .split('\n')
                .map((f) => path.basename(f, '.json'))
                .filter((id) => WALL_ID_RE.test(id));
            const summary =
                wallIds.length === 0
                    ? 'sync wall index'
                    : wallIds.length <= 3
                      ? wallIds.join(', ')
                      : `${wallIds.slice(0, 2).join(', ')} 等 ${wallIds.length} 面墙`;
            await git(repoRoot, [
                'commit',
                '-m',
                `assets(walls): update ${summary} (${status.userName})`,
                '--',
                CUSTOM_WALLS_REL
            ]);
            committed = true;
        }

        const branch = status.branch || 'main';
        try {
            await git(repoRoot, ['fetch', 'origin', branch]);
            await git(repoRoot, ['rebase', '--autostash', `origin/${branch}`]);
        } catch (err) {
            await git(repoRoot, ['rebase', '--abort']).catch(() => undefined);
            const msg = err instanceof Error ? err.message : String(err);
            return {
                ok: false,
                committed,
                pushed: false,
                conflict: true,
                message: `拉取远端合并时发生冲突（可能多人同时修改了同一面墙）：${msg.slice(0, 140)}`
            };
        }

        // Rebuild index.json after rebase so remote walls and local walls are both indexed cleanly.
        await rebuildWallIndex(repoRoot);
        await git(repoRoot, ['add', '--', `${CUSTOM_WALLS_REL}/index.json`]);
        let indexDirty = false;
        try {
            await git(repoRoot, ['diff', '--cached', '--quiet', '--', `${CUSTOM_WALLS_REL}/index.json`]);
        } catch {
            indexDirty = true;
        }
        if (indexDirty) {
            if (committed) {
                await git(repoRoot, ['commit', '--amend', '--no-edit', '--', CUSTOM_WALLS_REL]);
            } else {
                await git(repoRoot, [
                    'commit',
                    '-m',
                    `assets(walls): rebuild wall index (${status.userName})`,
                    '--',
                    CUSTOM_WALLS_REL
                ]);
                committed = true;
            }
        }

        try {
            if (mode === 'pr') {
                const safeUser = status.userName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'member';
                const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                const prBranch = `walls/${safeUser}-${day}`;
                await git(repoRoot, ['push', '-u', 'origin', `HEAD:refs/heads/${prBranch}`]);
                const prUrl = githubPrUrl(status.remoteUrl, branch, prBranch);
                return {
                    ok: true,
                    committed,
                    pushed: true,
                    prUrl,
                    message: `已推送至审核分支 ${prBranch}`
                };
            }
            await git(repoRoot, ['push', 'origin', `HEAD:${branch}`]);
            return {
                ok: true,
                committed,
                pushed: true,
                message: committed ? `已同步到 GitHub (${branch})` : `已是最新，与 GitHub (${branch}) 保持一致`
            };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                ok: false,
                committed,
                pushed: false,
                message: `推送 GitHub 失败（请检查 Git 登录凭证或权限）：${msg.slice(0, 160)}`
            };
        }
    });

/** Pulls the latest wall textures from GitHub and rebuilds index.json. */
export const pullWallsFromGitHub = (repoRoot: string): Promise<{ ok: boolean; message: string; index: WallIndexFile }> =>
    serialized(async () => {
        const status = await getGitSyncStatus(repoRoot);
        if (!status.available) {
            const index = await rebuildWallIndex(repoRoot);
            return { ok: false, message: '未检测到 Git 远程仓库 origin', index };
        }
        const branch = status.branch || 'main';
        try {
            await git(repoRoot, ['fetch', 'origin', branch]);
            await git(repoRoot, ['rebase', '--autostash', `origin/${branch}`]);
            const index = await rebuildWallIndex(repoRoot);
            return { ok: true, message: `已拉取团队最新贴图（共 ${index.walls.length} 面墙）`, index };
        } catch (err) {
            await git(repoRoot, ['rebase', '--abort']).catch(() => undefined);
            const index = await rebuildWallIndex(repoRoot);
            const msg = err instanceof Error ? err.message : String(err);
            return { ok: false, message: `拉取失败：${msg.slice(0, 140)}`, index };
        }
    });
