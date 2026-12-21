import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The PostgreSQL tests need a real server: `docker compose up -d`.
  test: { include: ['test/**/*.spec.ts'], setupFiles: ['reflect-metadata'] },
});
