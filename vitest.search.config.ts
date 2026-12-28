import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** Measuring search on the blind set (scripts/search). Needs public/models: `npm run eval:find` fetches it. */
export default defineConfig({
  test: { environment: 'node', include: ['scripts/search/**/*.pipeline.ts'] },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
