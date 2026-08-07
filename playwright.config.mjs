import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.mjs',
  // A static server is all the kit needs; the pages are plain files.
  webServer: {
    command: 'python3 -m http.server 8799',
    url: 'http://127.0.0.1:8799/examples/schemas/gallery.html',
    reuseExistingServer: true,
    timeout: 30_000,
  },
  use: { baseURL: 'http://127.0.0.1:8799' },
  reporter: [['list']],
});
