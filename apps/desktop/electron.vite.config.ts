import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const workspacePackages = [
  '@quantum-race/shared',
  '@quantum-race/database',
  '@quantum-race/quantum-economy',
  '@quantum-race/ticket-engine',
  '@quantum-race/simulator',
  '@quantum-race/twitch-sdk',
];

export default defineConfig({
  main: {
    // Workspace packages are TypeScript sources: bundle them; keep native deps external.
    build: { externalizeDeps: { exclude: workspacePackages } },
  },
  preload: {
    build: {
      externalizeDeps: false,
      isolatedEntries: true,
      // Sandboxed preload scripts must be CommonJS.
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    publicDir: resolve(import.meta.dirname, 'src/renderer/public'),
    resolve: {
      alias: {
        '@locales': resolve(import.meta.dirname, '../../locales'),
        '@renderer': resolve(import.meta.dirname, 'src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
