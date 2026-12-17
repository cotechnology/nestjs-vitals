import { defineConfig } from 'vitest/config';

export default defineConfig({
  // PostgreSQL testleri gerçek sunucu ister: `docker compose up -d`.
  test: { include: ['test/**/*.spec.ts'], setupFiles: ['reflect-metadata'] },
});
