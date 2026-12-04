import { defineConfig } from 'vite';
import { velaUiSource } from './scripts/vela-ui-source.mjs';

/** LEDGR Charts app: `npm run app` for local dev, `npm run app:build` → dist-app/ (static, deploy anywhere). */
export default defineConfig({
    root: 'app',
    plugins: [velaUiSource()],
    server: { port: 5191 },
    build: { outDir: '../dist-app', emptyOutDir: true },
});
