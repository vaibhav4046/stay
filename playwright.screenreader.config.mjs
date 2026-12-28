// NVDA on Windows (CI only): needs @guidepup/playwright, installed by that job and not part of the project.
import { withGuidepup } from '@guidepup/playwright';

export default withGuidepup({
  testDir: './tests/screenreader',
  testMatch: '*.spec.mjs',
  timeout: 180_000,
  retries: 1,
  reporter: 'list',
  use: { baseURL: 'http://localhost:3000' },
  webServer: { command: 'npx next start -p 3000', port: 3000, reuseExistingServer: true },
});
