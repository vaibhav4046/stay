import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** Tests that need a real PostgreSQL. `npm run db:up` then `npm run test:db`. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    globalSetup: ['tests/integration/globalSetup.ts'],
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://stay:stay-local-only@127.0.0.1:5535/stay_test' },
    fileParallelism: false,
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
