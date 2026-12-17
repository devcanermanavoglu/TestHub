import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  reporter: [['list']],
  use: { baseURL: process.env.API_URL ?? 'http://localhost:3000/api/v1/' },
});
