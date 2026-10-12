const {
  clampObserveSeconds,
  attachRecorder,
  detachRecorder,
  withDelays,
  saveMacro,
  getMacroInfo,
} = require('../lib/macro');
const { version: APP_VERSION } = require('../package.json');

class MacroTrainer {
  /**
   * @param {import('../lib/logger').Logger} logger
   * @param {import('../lib/session').BrowserSession} session
   */
  constructor(logger, session) {
    this.logger = logger;
    this.session = session;
    this.recording = false;
    this.stopped = false;
    this.endsAt = null;
    this.observeSeconds = 0;
    this._rawActions = [];
  }

  isRecording() {
    return this.recording;
  }

  getEndsAt() {
    return this.endsAt;
  }

  stop() {
    this.stopped = true;
    this.logger.warn('Train stop requested');
  }

  async record({ seconds = 5, name = '' } = {}) {
    if (this.recording) {
      throw new Error('Already recording');
    }

    const observeSeconds = clampObserveSeconds(seconds);
    this.recordingName = String(name || '').trim();
    this.recording = true;
    this.stopped = false;
    this.observeSeconds = observeSeconds;
    this.endsAt = null;
    this._rawActions = [];

    let page = null;

    try {
      const opened = await this.session.ensureOpen({
        navigate: !this.session.isOpen(),
      });
      page = opened.page;

      await page.bringToFront().catch(() => {});
      const startUrl = page.url();

      this.logger.info(`═══ Train / Observe for ${observeSeconds}s ═══`);
      this.logger.info('Perform your clicks, typing, and scrolling in the OneSpace window now.');

      this._recordingStartedAt = Date.now();
      const recorderStatuses = await attachRecorder(page, (action) => {
        if (!this.recording || this.stopped) return;
        this._rawActions.push(action);
        const elapsed = Math.max(0, (action.timestamp - this._recordingStartedAt) / 1000).toFixed(1);
        const frameLabel = /docs\.google\.com\/spreadsheets/i.test(action.frameUrl || '')
          ? ' [Google Sheets]'
          : '';
        if (action.type === 'click') {
          this.logger.info(
            `Captured click${frameLabel} at ${elapsed}s: ${
              action.text || action.selector || `(${action.x},${action.y})`
            }`
          );
        } else if (action.type === 'input') {
          this.logger.info(`Captured input${frameLabel} at ${elapsed}s: ${action.selector || 'field'}`);
        } else if (action.type === 'scroll') {
          this.logger.info(`Captured scroll${frameLabel} at ${elapsed}s: y=${action.y}`);
        } else if (action.type === 'keydown') {
          this.logger.info(`Captured key${frameLabel} at ${elapsed}s: ${action.key}`);
        }
      });

      const activeFrames = recorderStatuses.filter(
        (status) => status.installed && status.active && status.bindingReady
      );
      if (!activeFrames.length) {
        const reason = recorderStatuses.map((status) => status.error).filter(Boolean).join('; ');
        throw new Error(`Recorder could not activate${reason ? `: ${reason}` : ''}`);
      }

      // Start the observation clock only after the controlled window and recorder are ready.
      this.endsAt = Date.now() + observeSeconds * 1000;
      await page
        .evaluate(({ version, endsAt }) => {
          window.clearInterval(window.__asBotBadgeTimer);
          document.getElementById('__asBotRecordingBadge')?.remove();
          const badge = document.createElement('div');
          badge.id = '__asBotRecordingBadge';
          Object.assign(badge.style, {
            position: 'fixed',
            top: '14px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: '2147483647',
            padding: '10px 16px',
            borderRadius: '8px',
            background: '#a33',
            color: '#fff',
            font: '600 14px Segoe UI, sans-serif',
          });
          const tick = () => {
            const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
            badge.textContent = `OneSpace Automation v${version} recording — ${remaining}s remaining`;
          };
          tick();
          window.__asBotBadgeTimer = window.setInterval(tick, 200);
          document.documentElement.appendChild(badge);
        }, { version: APP_VERSION, endsAt: this.endsAt })
        .catch(() => {});
      this.logger.success(
        `Recorder verified in ${activeFrames.length}/${recorderStatuses.length} frame(s) — ${observeSeconds}s starts now`
      );
      while (!this.stopped && Date.now() < this.endsAt) {
        await page.waitForTimeout(200);
      }

      await detachRecorder(page);

      const actions = withDelays(this._rawActions);
      const typedText = actions
        .filter((action) => action.type === 'keydown' && action.key?.length === 1)
        .map((action) => action.key)
        .join('');
      if (typedText) this.logger.success(`Captured typed text: ${typedText}`);
      if (!actions.length) {
        this.logger.warn('No actions captured. Try again and click inside the page.');
        await showTrainingToast(page, 'Training finished — no actions captured', false);
        return { ok: false, actionCount: 0, reason: 'empty' };
      }

      const saved = saveMacro({
        name: this.recordingName,
        startUrl,
        observeSeconds,
        actions,
      });

      this.logger.success(
        `Macro saved: ${saved.actions.length} action(s) from ${observeSeconds}s observation`
      );
      this.logger.info('Set Activity mode to "Replay trained macro", then Start Activity.');
      await showTrainingToast(
        page,
        `Training complete — ${saved.actions.length} action(s) captured`,
        true
      );
      return {
        ok: true,
        actionCount: saved.actions.length,
        observeSeconds,
        info: getMacroInfo(),
      };
    } finally {
      if (page) await detachRecorder(page).catch(() => {});
      this.recording = false;
      this.stopped = false;
      this.endsAt = null;
    }
  }
}

async function showTrainingToast(page, message, success) {
  await page
    .evaluate(({ message, success, version }) => {
      document.getElementById('__asBotTrainingToast')?.remove();
      const toast = document.createElement('div');
      toast.id = '__asBotTrainingToast';
      toast.textContent = `OneSpace Automation v${version}: ${message}`;
      Object.assign(toast.style, {
        position: 'fixed',
        top: '14px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        padding: '10px 16px',
        borderRadius: '8px',
        background: success ? '#1f7a4d' : '#8a5a12',
        color: '#fff',
        font: '600 14px Segoe UI, sans-serif',
      });
      document.documentElement.appendChild(toast);
      window.setTimeout(() => toast.remove(), 5000);
    }, { message, success, version: APP_VERSION })
    .catch(() => {});
}

module.exports = { MacroTrainer, clampObserveSeconds };
