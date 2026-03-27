import { resolve } from 'node:path';

import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          notification: resolve(__dirname, 'src/renderer/notification.html'),
          'external-link-confirmation': resolve(__dirname, 'src/renderer/external-link-confirmation.html'),
        },
      },
    },
  },
});
