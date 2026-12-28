import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** Training the local safety model (scripts/safety). Needs data/clinc150.json: run `npm run data:false-alarms` once. */
export default defineConfig({
  test: { environment: 'node', include: ['scripts/safety/**/*.pipeline.ts'] },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
