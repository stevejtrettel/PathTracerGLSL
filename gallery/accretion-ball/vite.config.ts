// Standalone build of the gallery page: a portable folder (relative paths).
//   npx vite build --config gallery/accretion-ball/vite.config.ts
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import glsl from 'vite-plugin-glsl';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
    root: here,
    base: './',
    plugins: [
        glsl(),
        // The spectral tables (12 MB) are emitted because the colour module imports their
        // URLs, but an RGB scene never fetches them: leave them out of the folder.
        {
            name: 'drop-spectral-tables',
            generateBundle(_options, bundle) {
                for (const name of Object.keys(bundle)) if (/(coefficients|curves)-.*\.bin$/.test(name)) delete bundle[name];
            },
        },
    ],
    define: { __GIT_HASH__: JSON.stringify('gallery') },
    build: {
        outDir: resolve(here, '../../dist-gallery/accretion-ball'),
        emptyOutDir: true,
    },
});
