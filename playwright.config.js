/** @type {import('playwright').PlaywrightTestConfig} */
module.exports = {
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'https://actuaryspace.co.za',
    headless: false,
    viewport: { width: 1366, height: 768 },
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  outputDir: 'screenshots/test-results',
};
