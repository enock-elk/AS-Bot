const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { TARGET_URL, SCREENSHOTS_DIR, STORAGE_STATE } = require('./paths');
const {
  loadSettings,
  saveSettings,
  resolveProfile,
  listAllProfiles,
  launchTargetFor,
  cloneSystemProfile,
  isChromeProcessRunning,
  cloneExists,
} = require('./chromeProfiles');

function normalizeTargetUrl(value) {
  const raw = String(value || '').trim();
  const candidate = raw || TARGET_URL;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Enter a valid website URL, including https://');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// website URLs are supported');
  }
  return parsed.href;
}

class BrowserSession {
  constructor(logger, options = {}) {
    this.logger = logger;
    this.browserMode = options.browserMode === 'electron' ? 'electron' : 'chrome';
    this.cdpEndpoint = options.cdpEndpoint || null;
    this.openWindow = options.openWindow || null;
    this.closeWindow = options.closeWindow || null;
    this.cdpBrowser = null;
    /** @type {import('playwright').BrowserContext | null} */
    this.context = null;
    /** @type {import('playwright').Page | null} */
    this.page = null;
    this.profile = null;
    this.closingIntentionally = false;
  }

  isOpen() {
    return Boolean(this.context && this.page && !this.page.isClosed());
  }

  getStatus() {
    const settings = loadSettings();
    const profile = resolveProfile(settings.profileId);
    return {
      isOpen: this.isOpen(),
      browserMode: this.browserMode,
      profileId: profile.id,
      profileLabel: profile.label,
      profileMode: profile.mode,
      profileCloned: Boolean(profile.cloned || profile.mode === 'bot'),
      chromeRunning: isChromeProcessRunning(),
      keepBrowserOpenOnConfirm: settings.keepBrowserOpenOnConfirm !== false,
    };
  }

  listProfiles() {
    return listAllProfiles();
  }

  getTargetUrl() {
    const settings = loadSettings();
    try {
      return normalizeTargetUrl(settings.targetUrl || TARGET_URL);
    } catch {
      return TARGET_URL;
    }
  }

  setTargetUrl(targetUrl) {
    const normalized = normalizeTargetUrl(targetUrl);
    saveSettings({ targetUrl: normalized });
    this.logger.info(`Default target set to: ${normalized}`);
    return normalized;
  }

  setProfile(profileId) {
    const profile = resolveProfile(profileId);
    saveSettings({ profileId: profile.id });
    if (this.browserMode === 'chrome') {
      this.logger.info(`Chrome profile set to: ${profile.label}`);
    }
    return profile;
  }

  cloneSelectedProfile() {
    const settings = loadSettings();
    return cloneSystemProfile(settings.profileId, this.logger);
  }

  async screenshot(name) {
    if (!this.page) return null;
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    const safe = String(name).replace(/[^\w.-]+/g, '_');
    const filePath = path.join(SCREENSHOTS_DIR, `${Date.now()}_${safe}.png`);
    await this.page.screenshot({ path: filePath, fullPage: true });
    return filePath;
  }

  async ensureOpen(options = {}) {
    const run = (this._openQueue || Promise.resolve())
      .catch(() => {})
      .then(() => this._ensureOpenUnlocked(options));
    this._openQueue = run;
    return run;
  }

  async _ensureOpenUnlocked({ navigate = true } = {}) {
    if (this.context && this.page && !this.page.isClosed()) {
      if (this.browserMode === 'electron' && this.openWindow) {
        await this.openWindow(this.getTargetUrl(), { navigate: false });
      }
      if (navigate) {
        await this.page.goto(this.getTargetUrl(), {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
      }
      return { context: this.context, page: this.page, reused: true };
    }

    if (this.browserMode === 'electron') {
      return this.ensureElectronOpen({ navigate });
    }

    const settings = loadSettings();
    const profile = resolveProfile(settings.profileId);
    this.profile = profile;

    // System profiles must be cloned — Chrome blocks DevTools on the real User Data path.
    if (profile.mode === 'system' && !cloneExists(profile.directory)) {
      this.logger.warn('Clone missing — creating one from your Chrome profile…');
      cloneSystemProfile(profile.id, this.logger);
    }

    const launch = launchTargetFor(resolveProfile(settings.profileId));
    this.logger.info(`Launching automated Chrome: ${launch.label}`);
    this.logger.info(`User data dir: ${launch.userDataDir}`);

    let context;
    try {
      context = await chromium.launchPersistentContext(launch.userDataDir, {
        channel: 'chrome',
        headless: false,
        viewport: null,
        ignoreHTTPSErrors: true,
        args: [
          `--profile-directory=${launch.profileDirectory}`,
          '--disable-blink-features=AutomationControlled',
          '--start-maximized',
        ],
      });
    } catch (err) {
      const msg = String(err.message || err);
      if (/non-default data directory|Target page, context or browser has been closed/i.test(msg)) {
        throw new Error(
          'Chrome refused automation. Use Clone Profile (not the live Chrome folder), fully quit chrome.exe, then retry.'
        );
      }
      if (/ProcessSingleton|profile|in use|SingletonLock/i.test(msg) || isChromeProcessRunning()) {
        throw new Error(
          'Chrome profile is locked. End all chrome.exe processes in Task Manager, then try again.'
        );
      }
      throw err;
    }

    this.context = context;
    this.closingIntentionally = false;

    context.on('close', () => {
      if (this.closingIntentionally) {
        this.context = null;
        this.page = null;
        return;
      }
      this.context = null;
      this.page = null;
      this.logger.info('Chrome session closed');
    });

    this.page = context.pages()[0] || (await context.newPage());

    if (navigate) {
      await this.page.goto(this.getTargetUrl(), {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      await this.page.waitForTimeout(1200);
    }

    return { context: this.context, page: this.page, reused: false };
  }

  async ensureElectronOpen({ navigate = true } = {}) {
    if (!this.cdpEndpoint || !this.openWindow) {
      throw new Error('OneSpace desktop browser is not configured');
    }

    if (!this.cdpBrowser || !this.cdpBrowser.isConnected()) {
      this.logger.info('Connecting automation to the OneSpace desktop window…');
      this.cdpBrowser = await chromium.connectOverCDP(this.cdpEndpoint, {
        timeout: 15_000,
      });
    }

    const context = this.cdpBrowser.contexts()[0];
    if (!context) {
      throw new Error('Could not access the OneSpace desktop browser context');
    }

    const targetUrl = this.getTargetUrl();
    const targetOrigin = new URL(targetUrl).origin;
    let page = context
      .pages()
      .find((candidate) => candidate.url().startsWith(targetOrigin));

    if (!page || page.isClosed()) {
      const pagePromise = context.waitForEvent('page', { timeout: 15_000 }).catch(() => null);
      await this.openWindow(targetUrl, { navigate: true });
      page =
        context
          .pages()
          .find((candidate) => candidate.url().startsWith(targetOrigin)) ||
        (await pagePromise);
    } else {
      await this.openWindow(targetUrl, { navigate: false });
      if (navigate && page.url() !== targetUrl) {
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      }
    }

    if (!page) {
      throw new Error('OneSpace desktop window opened, but automation could not attach to it');
    }

    this.context = context;
    this.page = page;
    this.closingIntentionally = false;
    page.once('close', () => {
      this.context = null;
      this.page = null;
      if (!this.closingIntentionally) this.logger.info('OneSpace desktop window closed');
    });

    return { context, page, reused: false };
  }

  async openWebsite() {
    const { page, reused } = await this.ensureOpen({ navigate: true });
    if (reused) {
      this.logger.info(
        this.browserMode === 'electron'
          ? 'Reusing the OneSpace desktop window'
          : 'Reusing existing Chrome window'
      );
    } else {
      this.logger.info(
        this.browserMode === 'electron'
          ? 'Opened the controlled OneSpace desktop window'
          : 'Opened cloned Chrome profile'
      );
    }

    const shot = await this.screenshot('open_website');
    if (shot) this.logger.success(`Website opened. Screenshot: ${shot}`);
    return { page, context: this.context };
  }

  async startLoginCapture() {
    await this.ensureOpen({ navigate: true });
    this.logger.info(
      this.browserMode === 'electron'
        ? 'Complete Google sign-in in the OneSpace desktop window if needed.'
        : 'Complete Google sign-in in the Chrome window if needed.'
    );
    this.logger.info('When the authenticated app is visible, click Confirm Session.');
    return { page: this.page, context: this.context };
  }

  async looksLoggedOut() {
    if (!this.page || this.page.isClosed()) return true;
    const body = (await this.page.locator('body').innerText().catch(() => '')).toLowerCase();
    const googleCount = await this.page.getByRole('button', { name: /sign in with google/i }).count();
    const passwordFields = await this.page.locator('input[type="password"]:visible').count();
    return (
      googleCount > 0 ||
      passwordFields > 0 ||
      /sign in with google|google workspace|please sign in/i.test(body)
    );
  }

  async confirmSession() {
    if (!this.page) {
      throw new Error('No controlled browser window is open. Open OneSpace first.');
    }

    await this.page.bringToFront().catch(() => {});
    await this.page.waitForTimeout(500);

    if (await this.looksLoggedOut()) {
      const shot = await this.screenshot('confirm_still_logged_out');
      throw new Error(
        `Still on the Google sign-in page. Finish signing in first.${shot ? ` Screenshot: ${shot}` : ''}`
      );
    }

    try {
      fs.mkdirSync(path.dirname(STORAGE_STATE), { recursive: true });
      await this.context.storageState({ path: STORAGE_STATE });
    } catch (err) {
      this.logger.warn(`Could not export storageState backup: ${err.message}`);
    }

    saveSettings({
      lastConfirmedAt: new Date().toISOString(),
      profileId: this.profile?.id || loadSettings().profileId,
    });
    this.logger.success(
      this.browserMode === 'electron'
        ? 'Session confirmed — OneSpace stays open.'
        : 'Session confirmed — Chrome stays open.'
    );
    this.logger.info('You can Start Activity in this same window.');
    return true;
  }

  async close({ intentional = true } = {}) {
    if (!this.context) return;
    this.closingIntentionally = intentional;
    if (this.browserMode === 'electron') {
      this.context = null;
      this.page = null;
      await this.closeWindow?.();
      this.closingIntentionally = false;
      return;
    }
    const ctx = this.context;
    this.context = null;
    this.page = null;
    await ctx.close().catch(() => {});
    this.closingIntentionally = false;
  }
}

module.exports = { BrowserSession, normalizeTargetUrl };
