import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** The data pipeline (scripts/data). It downloads a public set and needs PostgreSQL, so it is not part of the unit tests. */
export default defineConfig({
  test: { environment: 'node', include: ['scripts/data/**/*.pipeline.ts'], fileParallelism: false },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
