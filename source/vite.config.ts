import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Deployed as a GitHub Pages project site: https://kiraorganization.github.io/universe/
const buildId = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);

/** Writes version.json next to index.html so an old copy can see it is old. */
const versionFile = () => ({
  name: 'kira-version-file',
  apply: 'build' as const,
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: buildId }) });
  },
});

export default defineConfig({
  base: '/universe/',
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  // The app is split into cached files instead of one inlined page: the service
  // worker must revalidate the HTML on every visit, so a 1.4 MB page meant a
  // 1.4 MB download before anything could render. Code files are hashed and
  // cached for good, so a returning reader pays for the HTML alone.
  plugins: [react(), versionFile()],
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['tests/setup.ts'],
  },
} as any);
