const { TARGET_URL } = require('../lib/paths');
const { screenshot } = require('../lib/browser');

/**
 * Functional QA cases for https://actuaryspace.co.za/ (OneSpace - Siya).
 * Cases are resilient: they probe the live DOM rather than assuming fixed routes.
 */

async function waitForAppShell(page, logger, targetUrl = TARGET_URL) {
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('body', { timeout: 30_000 });

  // For the default React SPA, wait until its loading shell has resolved.
  await page
    .waitForFunction(
      () => {
        const root = document.querySelector('#root');
        if (!root) return Boolean(document.body?.textContent?.trim());
        const text = (root.textContent || '').trim();
        if (!text) return false;
        if (/loading onespace/i.test(text) && text.length < 40) return false;
        return true;
      },
      { timeout: 45_000 }
    )
    .catch(() => {
      logger.warn('App shell still showing loading state — continuing with current DOM');
    });

  await page.waitForTimeout(1500);
}

function visibleButtons(page) {
  return page.locator('button:visible, [role="button"]:visible, a:visible');
}

async function collectNavHints(page) {
  const links = page.locator('a:visible, nav :visible, [role="navigation"] :visible');
  const count = Math.min(await links.count(), 40);
  const labels = [];
  for (let i = 0; i < count; i += 1) {
    const text = (await links.nth(i).innerText().catch(() => '')).trim();
    if (text && text.length < 80) labels.push(text.replace(/\s+/g, ' '));
  }
  return [...new Set(labels)].slice(0, 20);
}

const cases = [
  {
    id: 'home_loads',
    name: 'Target page loads usable content',
    async run(page, logger, targetUrl) {
      await waitForAppShell(page, logger, targetUrl);
      const title = await page.title();
      logger.info(`Document title: ${title}`);
      if (/actuaryspace\.co\.za/i.test(targetUrl) && !/onespace|siya|actuary/i.test(title)) {
        logger.warn(`Unexpected title "${title}" — site may have changed branding`);
      }
      const bodyText = await page.locator('body').innerText().catch(() => '');
      if (!bodyText.trim()) {
        throw new Error('Page body is empty after load');
      }
      const shot = await screenshot(page, 'home_loads');
      logger.success(`Home loaded. Screenshot: ${shot}`);
    },
  },
  {
    id: 'session_probe',
    name: 'Probe login vs authenticated state',
    async run(page, logger, targetUrl) {
      await waitForAppShell(page, logger, targetUrl);

      const body = (await page.locator('body').innerText()).toLowerCase();
      const googleSignIn = page.getByRole('button', { name: /sign in with google/i });
      const googleCount = await googleSignIn.count();
      const passwordFields = await page.locator('input[type="password"]:visible').count();

      const looksLoggedOut =
        googleCount > 0 ||
        passwordFields > 0 ||
        /sign in with google|google workspace|please sign in/i.test(body);

      if (looksLoggedOut) {
        logger.warn('Login screen detected (Google Workspace SSO)');
        logger.info('Use Save Login Session → sign in with Google → Confirm Session Saved');
        if (googleCount > 0) {
          logger.success('Found "Sign in with Google" button');
        }
        const shot = await screenshot(page, 'session_logged_out');
        logger.info(`Login screen screenshot: ${shot}`);
      } else {
        logger.success('Authenticated app shell detected');
        const hints = await collectNavHints(page);
        if (hints.length) {
          logger.info(`Visible nav/labels: ${hints.join(' | ')}`);
        }
        const shot = await screenshot(page, 'session_authenticated');
        logger.info(`Authenticated screenshot: ${shot}`);
      }
    },
  },
  {
    id: 'interactive_controls',
    name: 'Discover and exercise visible interactive controls',
    async run(page, logger, targetUrl) {
      await waitForAppShell(page, logger, targetUrl);

      const controls = visibleButtons(page);
      const total = await controls.count();
      logger.info(`Found ${total} visible buttons/links`);

      if (total === 0) {
        throw new Error('No visible interactive controls found');
      }

      // Prefer safe, non-destructive labels (avoid logout / OAuth / delete / pay)
      const skip =
        /log\s*out|sign\s*out|sign in with google|delete|remove|pay|cancel\s*account|unsubscribe/i;
      const prefer =
        /home|dashboard|menu|profile|settings|help|about|people|property|visitor|access|report|document|book/i;

      let clicked = 0;
      const maxClicks = 3;
      const tried = new Set();

      for (let i = 0; i < total && clicked < maxClicks; i += 1) {
        const el = controls.nth(i);
        const label = (await el.innerText().catch(() => '')).trim().replace(/\s+/g, ' ');
        if (!label || tried.has(label) || skip.test(label)) continue;
        if (!prefer.test(label) && clicked > 0) continue;

        tried.add(label);
        logger.info(`Clicking: "${label}"`);
        await el.click({ timeout: 10_000 }).catch((err) => {
          logger.warn(`Click failed for "${label}": ${err.message}`);
        });
        await page.waitForTimeout(1500);
        const shot = await screenshot(page, `click_${label.slice(0, 24)}`);
        logger.info(`Screenshot after click: ${shot}`);
        clicked += 1;
      }

      if (clicked === 0) {
        // Fallback: click the first non-destructive control
        const first = controls.first();
        const label = (await first.innerText().catch(() => 'first-control')).trim();
        if (skip.test(label)) {
          logger.warn('Only destructive controls found — skipping clicks');
          return;
        }
        logger.info(`Fallback click: "${label || 'first visible control'}"`);
        await first.click({ timeout: 10_000 });
        await page.waitForTimeout(1500);
        await screenshot(page, 'click_fallback');
        clicked = 1;
      }

      logger.success(`Exercised ${clicked} control(s)`);
    },
  },
  {
    id: 'reload_stability',
    name: 'Reload page and confirm app recovers',
    async run(page, logger, targetUrl) {
      await waitForAppShell(page, logger, targetUrl);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
      await waitForAppShell(page, logger, targetUrl);
      const shot = await screenshot(page, 'reload_stability');
      logger.success(`Reload succeeded. Screenshot: ${shot}`);
    },
  },
  {
    id: 'console_errors',
    name: 'Capture page console errors during idle',
    async run(page, logger, targetUrl) {
      const errors = [];
      const onConsole = (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      };
      const onPageError = (err) => errors.push(err.message);

      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      try {
        await waitForAppShell(page, logger, targetUrl);
        await page.waitForTimeout(3000);
      } finally {
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
      }

      if (errors.length) {
        logger.warn(`Captured ${errors.length} console/page error(s):`);
        errors.slice(0, 10).forEach((e) => logger.warn(`  • ${e}`));
      } else {
        logger.success('No console/page errors during idle window');
      }

      await screenshot(page, 'console_errors_check');
    },
  },
];

module.exports = { cases, waitForAppShell };
