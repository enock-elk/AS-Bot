const { TARGET_URL } = require('../lib/paths');
const { screenshot } = require('../lib/browser');
const { hasMacro, replayMacro, getMacroInfo, loadMacro, runSequence } = require('../lib/macro');

const SKIP =
  /log\s*out|sign\s*out|sign in with google|delete|remove|pay|cancel\s*account|unsubscribe|clear\s*all|archive|dismiss|add\s+(a\s+)?card/i;
const PREFER =
  /home|dashboard|menu|profile|settings|help|about|people|property|visitor|access|report|document|book|message|inbox|calendar|task/i;

function clampDurationMinutes(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 15;
  return Math.min(120, Math.max(1, Math.round(n)));
}

function formatRemaining(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function summarizeClickFailure(error) {
  const message = String(error?.message || error);
  if (/intercepts pointer events/i.test(message)) return 'covered by another panel';
  if (/outside of the viewport/i.test(message)) return 'outside the visible area';
  if (/timeout/i.test(message)) return 'timed out';
  return message.split('\n')[0];
}

async function waitForApp(page, targetUrl = TARGET_URL) {
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('body', { timeout: 30_000 });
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
    .catch(() => {});
  await page.waitForTimeout(800);
}

async function looksLoggedOut(page) {
  const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
  const googleCount = await page.getByRole('button', { name: /sign in with google/i }).count();
  const passwordFields = await page.locator('input[type="password"]:visible').count();
  return (
    googleCount > 0 ||
    passwordFields > 0 ||
    /sign in with google|google workspace|please sign in/i.test(body)
  );
}

async function scrollAround(page, logger) {
  const steps = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < steps; i += 1) {
    const y = 200 + Math.floor(Math.random() * 500);
    await page.mouse.wheel(0, y);
    await page.waitForTimeout(600 + Math.floor(Math.random() * 900));
  }
  await page.mouse.wheel(0, -400);
  logger.info(`Scrolled page (${steps} steps)`);
}

async function clickSafeControls(page, logger, maxClicks = 2, shouldStop = () => false) {
  const controls = page.locator('button:visible, [role="button"]:visible, a:visible');
  const total = await controls.count();
  if (total === 0) {
    logger.warn('No visible controls to click');
    return 0;
  }

  let clicked = 0;
  const tried = new Set();
  const order = Array.from({ length: total }, (_, i) => i).sort(() => Math.random() - 0.5);

  for (const i of order) {
    if (shouldStop()) break;
    if (clicked >= maxClicks) break;
    const el = controls.nth(i);
    const label = (await el.innerText().catch(() => '')).trim().replace(/\s+/g, ' ');
    if (label.length < 2 || tried.has(label) || SKIP.test(label)) continue;

    const preferred = PREFER.test(label);
    if (!preferred) continue;

    await el.scrollIntoViewIfNeeded().catch(() => {});
    const unobstructed = await el
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        const x = Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
        const y = Math.max(0, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
        const hit = document.elementFromPoint(x, y);
        return Boolean(hit && (hit === node || node.contains(hit)));
      })
      .catch(() => false);
    if (!unobstructed) {
      logger.info(`Activity skipped covered control: "${label}"`);
      continue;
    }

    tried.add(label);
    logger.info(`Activity click: "${label}"`);
    let clickSucceeded = true;
    await el.click({ timeout: 2_000 }).catch((err) => {
      clickSucceeded = false;
      logger.warn(`Click skipped for "${label}": ${summarizeClickFailure(err)}`);
    });
    await page.waitForTimeout(1200 + Math.floor(Math.random() * 1800));
    if (clickSucceeded) clicked += 1;
  }

  return clicked;
}

async function idlePause(page, logger) {
  const ms = 4000 + Math.floor(Math.random() * 8000);
  logger.info(`Idle pause ${Math.round(ms / 1000)}s`);
  await page.waitForTimeout(ms);
}

class ActivityRunner {
  /**
   * @param {import('../lib/logger').Logger} logger
   * @param {import('../lib/session').BrowserSession} session
   */
  constructor(logger, session) {
    this.logger = logger;
    this.session = session;
    this.stopped = false;
    this.running = false;
    this.startedAt = null;
    this.endsAt = null;
    this.durationMinutes = 0;
    this.mode = 'explore';
  }

  isRunning() {
    return this.running;
  }

  getEndsAt() {
    return this.endsAt;
  }

  getStartedAt() {
    return this.startedAt;
  }

  stop() {
    this.stopped = true;
    this.logger.warn('Stop requested — finishing current action, then stopping');
  }

  async run({ durationMinutes = 15, mode = 'explore', progress = false } = {}) {
    if (this.running) {
      throw new Error('Activity runner is already running');
    }

    const minutes = clampDurationMinutes(durationMinutes);
    const runMode = mode === 'macro' || mode === 'sequence' ? mode : 'explore';
    const selected = runMode === 'explore' ? null : loadMacro();

    if (runMode === 'macro' && selected?.kind === 'sequence') {
      throw new Error('That saved test is a sequence. Choose Programmed sequence.');
    }
    if (runMode === 'macro' && !hasMacro()) {
      throw new Error('No trained macro found. Use Train / Observe first.');
    }
    if (runMode === 'sequence' && selected?.kind !== 'sequence') {
      throw new Error('Choose a programmed sequence first.');
    }

    this.running = true;
    this.stopped = false;
    this.durationMinutes = minutes;
    this.mode = runMode;
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + minutes * 60 * 1000;

    let cycles = 0;
    let clicks = 0;

    try {
      this.logger.info(`═══ Activity run for ${minutes} minute(s) [${runMode}] ═══`);
      this.logger.info(`Will stop around ${new Date(this.endsAt).toLocaleTimeString()}`);

      // Never reload an already-open page — stay on Google Sheet / current tab.
      const { page, reused } = await this.session.ensureOpen({ navigate: false });
      await page.bringToFront().catch(() => {});
      if (reused) {
        this.logger.success('Reusing the controlled browser window (no reload)');
      }

      let url = page.url();
      if (!url || url === 'about:blank' || url.startsWith('chrome://')) {
        this.logger.warn('No website open yet — loading the default target once');
        await waitForApp(page, this.session.getTargetUrl());
        url = page.url();
      }

      this.logger.info(`Working on: ${url}`);

      // Only treat ActuarySpace login wall as logged-out (not Google Sheets / other tabs).
      if (/actuaryspace\.co\.za/i.test(url) && (await looksLoggedOut(page))) {
        this.logger.error('Still on login screen.');
        this.logger.info('In the controlled window, sign in with Google, then Confirm Session.');
        const shot = await screenshot(page, 'activity_logged_out');
        this.logger.info(`Screenshot: ${shot}`);
        return { ok: false, cycles, clicks, reason: 'logged_out', mode: runMode };
      }

      const macroInfo = runMode === 'explore' ? null : getMacroInfo();
      if (runMode === 'sequence') {
        this.logger.success(
          `Running sequence "${macroInfo.name}" (${macroInfo.actionCount} value(s)) forward`
        );
        const result = await runSequence(page, selected.sequence, this.logger, {
          shouldStop: () => this.stopped || Date.now() >= this.endsAt,
        });
        cycles = 1;
        clicks = result.played;
      } else if (macroInfo) {
        this.logger.success(
          `Replaying trained macro (${macroInfo.actionCount} action(s)) in a loop on the current page`
        );
      } else {
        this.logger.success('Starting explore loop on the current page (no periodic reload)');
      }

      while (runMode !== 'sequence' && !this.stopped && Date.now() < this.endsAt) {
        cycles += 1;
        const remaining = this.endsAt - Date.now();
        this.logger.info(`── Cycle ${cycles} | remaining ${formatRemaining(remaining)} ──`);

        if (runMode === 'macro') {
          const result = await replayMacro(page, this.logger, {
            shouldStop: () => this.stopped || Date.now() >= this.endsAt,
            skipOpeningClick: Boolean(progress) && cycles > 1,
          });
          clicks += result.played;
          this.logger.info(`Macro cycle dispatched ${result.played}/${result.total} action(s)`);
          if (result.played === 0) {
            const shot = await screenshot(page, 'macro_target_not_found');
            this.logger.error(
              `Macro stopped because none of its targets could be used.${
                shot ? ` Screenshot: ${shot}` : ''
              }`
            );
            return {
              ok: false,
              cycles,
              clicks,
              reason: 'macro_target_not_found',
              durationMinutes: minutes,
              mode: runMode,
            };
          }
          if (cycles === 1) {
            const shot = await screenshot(page, 'macro_cycle_1');
            this.logger.info(`Visible result screenshot: ${shot}`);
          }
          // Preserve the observed workflow cadence instead of hammering the same target.
          if (!this.stopped && Date.now() < this.endsAt) {
            const intervalMs = Math.max(
              1000,
              (Number(macroInfo.observeSeconds) || 5) * 1000
            );
            await page.waitForTimeout(intervalMs);
          }
        } else {
          if (this.stopped || Date.now() >= this.endsAt) break;

          await scrollAround(page, this.logger);
          if (this.stopped || Date.now() >= this.endsAt) break;

          clicks += await clickSafeControls(
            page,
            this.logger,
            1,
            () => this.stopped || Date.now() >= this.endsAt
          );
          if (this.stopped || Date.now() >= this.endsAt) break;

          await idlePause(page, this.logger);

          if (cycles === 1 || cycles % 8 === 0) {
            const shot = await screenshot(page, `activity_cycle_${cycles}`);
            this.logger.info(`Checkpoint screenshot: ${shot}`);
          }
        }
      }

      const reason = this.stopped
        ? 'stopped'
        : (runMode === 'sequence' && Date.now() < this.endsAt ? 'sequence_complete' : 'duration_elapsed');
      this.logger.success(
        `═══ Activity finished (${reason}): ${cycles} cycle(s), ${clicks} action(s), mode=${runMode}, test=${macroInfo?.name || 'none'} ═══`
      );
      return { ok: true, cycles, clicks, reason, durationMinutes: minutes, mode: runMode };
    } finally {
      this.running = false;
      this.stopped = false;
      this.startedAt = null;
      this.endsAt = null;
    }
  }
}

module.exports = {
  ActivityRunner,
  clampDurationMinutes,
};
