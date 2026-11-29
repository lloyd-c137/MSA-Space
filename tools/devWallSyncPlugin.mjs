// Vite plugin: exposes local-only /__dev/walls/* endpoints during `npm run dev` to write wall textures into
// public/assets/custom-walls/ and sync them to GitHub, and rebuilds index.json on buildStart.
import {
    clearWallAssets,
    deleteWallAsset,
    getGitSyncStatus,
    pullWallsFromGitHub,
    rebuildWallIndex,
    saveWallAsset,
    syncWallsToGitHub,
    updateWallAsset
} from './gitWallSync.ts';

const MAX_BODY_BYTES = 4 * 1024 * 1024;

const isLocalRequest = (req) => {
    const addr = req.socket.remoteAddress ?? '';
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
};

const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error('请求体过大'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8');
                resolve(raw ? JSON.parse(raw) : {});
            } catch {
                reject(new Error('JSON 格式错误'));
            }
        });
        req.on('error', reject);
    });

const sendJson = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
};

export const devWallSyncPlugin = () => {
    let repoRoot = process.cwd();
    return {
        name: 'msa-dev-wall-sync',
        configResolved(config) {
            repoRoot = config.root;
        },
        async buildStart() {
            await rebuildWallIndex(repoRoot).catch(() => undefined);
        },
        configureServer(server) {
            void rebuildWallIndex(repoRoot).catch(() => undefined);

            server.middlewares.use('/__dev/walls', (req, res, next) => {
                if (!isLocalRequest(req)) {
                    sendJson(res, 403, { ok: false, message: '仅允许本机访问开发者同步接口' });
                    return;
                }
                const url = (req.url ?? '/').split('?')[0];
                const method = req.method ?? 'GET';

                void (async () => {
                    try {
                        if (method === 'GET' && url === '/status') {
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, 200, status);
                            return;
                        }
                        if (method === 'POST' && url === '/save') {
                            const body = await readJsonBody(req);
                            const entry = await saveWallAsset(repoRoot, body);
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, 200, { ok: true, entry, status });
                            return;
                        }
                        if (method === 'PATCH' && url === '/update') {
                            const body = await readJsonBody(req);
                            const entry = await updateWallAsset(repoRoot, body.wallId, body);
                            if (!entry) {
                                sendJson(res, 404, { ok: false, message: '未找到该墙面配置' });
                                return;
                            }
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, 200, { ok: true, entry, status });
                            return;
                        }
                        if (method === 'DELETE' && url.startsWith('/')) {
                            const wallId = decodeURIComponent(url.slice(1));
                            const removed = await deleteWallAsset(repoRoot, wallId);
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, 200, { ok: removed, status });
                            return;
                        }
                        if (method === 'POST' && url === '/clear') {
                            await clearWallAssets(repoRoot);
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, 200, { ok: true, status });
                            return;
                        }
                        if (method === 'POST' && url === '/sync') {
                            const body = await readJsonBody(req);
                            const result = await syncWallsToGitHub(repoRoot, body.mode === 'pr' ? 'pr' : 'direct');
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, result.ok ? 200 : 409, { ...result, status });
                            return;
                        }
                        if (method === 'POST' && url === '/pull') {
                            const result = await pullWallsFromGitHub(repoRoot);
                            const status = await getGitSyncStatus(repoRoot);
                            sendJson(res, result.ok ? 200 : 409, { ...result, status });
                            return;
                        }
                        next();
                    } catch (err) {
                        sendJson(res, 400, {
                            ok: false,
                            message: err instanceof Error ? err.message : '请求处理失败'
                        });
                    }
                })();
            });
        }
    };
};
