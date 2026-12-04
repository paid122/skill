import { defineConfig } from 'vite';

/** LEDGR Charts: `npm run dev` locally, `npm run build` → dist/ (static, deploy anywhere). */
export default defineConfig({
    root: 'app',
    server: { port: 5191 },
    build: { outDir: '../dist', emptyOutDir: true },
});
