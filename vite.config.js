// The VRMXA Hair Editor: a small Vue app on the VRMXG engine .
//
// It is built the way the studio's app is (app/vite.config.js), from the same pieces:
// - fromEngine: three, three/*, @pixiv/* and @vrmxg/* resolve in the engine's workspace pinned by vrmxg.json (three r187,
//   three-vrm 3.5.5 with the engine's MToonNodeMaterial patch), from every importer, so there is one copy of each.
// - oneCopy: after a build, checks that, and writes engine.json.
// - thirdPartyNotices: THIRD-PARTY-NOTICES.txt from the bundled packages' licence files.
// `@` is src/studio: the pieces of VRMXA Avatar Studio the editor uses (its tokens, styles, components and stage),
// copied from the studio's app/src so this repository builds on its own. `@editor` is this app's src.
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
import { fromEngine, oneCopy } from './scripts/vite-engine.mjs';
import { enginePath } from './scripts/engine.mjs';
import { thirdPartyNotices } from './scripts/notices.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const engine = enginePath();

export default defineConfig({
  base: './',
  plugins: [fromEngine({ engine, without: ['@vrmxg/post'] }), vue(), thirdPartyNotices(), oneCopy({ engine })],
  resolve: {
    alias: {
      '@editor': here('./src'),
      '@': here('./src/studio'),
      '@stage-effects': here('./src/stage-effects/index.js'),
      '@hair-locks': here('./packages/hair-locks/src/index.js'),
      '@vrmxa-core': here('./node_modules/@xocialize/vrmxa-core/src'),
    },
    dedupe: ['vue', 'lucide-vue-next'],
  },
  // vrmxa-core comes from node_modules: served as source, not pre-bundled, so its `three` resolves in the engine
  optimizeDeps: { exclude: ['@xocialize/vrmxa-core', '@vrmxa-core'] },
  server: { port: 5230, strictPort: true, host: '127.0.0.1', fs: { allow: [here('.'), engine] } },
  preview: { port: 5231, strictPort: true, host: '127.0.0.1' },
  build: { outDir: 'dist', emptyOutDir: true, target: 'safari16', chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.js'],
    // vrmxa-core is installed into node_modules; inline it so its `three` import resolves in the engine like the rest
    server: { deps: { inline: [/@xocialize\/vrmxa-core/] } },
  },
});
