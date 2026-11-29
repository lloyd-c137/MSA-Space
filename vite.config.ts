import { defineConfig } from 'vite';

import { devWallSyncPlugin } from './tools/devWallSyncPlugin.mjs';

// https://vite.dev/config/
export default defineConfig({
    // Hashed build output lives apart from the hand-placed files in public/assets.
    build: { assetsDir: 'build' },
    plugins: [
        devWallSyncPlugin(),
        {
            // Dev only: install the PlayCanvas Inspector before the app starts (press ` to toggle).
            name: 'playcanvas-inspector',
            apply: 'serve',
            config: () => ({ optimizeDeps: { include: ['@playcanvas/inspector'] } }),
            transformIndexHtml: () => [
                { tag: 'script', attrs: { type: 'module', src: '/src/inspector.ts' }, injectTo: 'head-prepend' }
            ]
        }
    ]
});
