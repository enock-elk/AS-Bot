const { cases } = require('./cases');

class TestSuiteRunner {
  /**
   * @param {import('../lib/logger').Logger} logger
   * @param {import('../lib/session').BrowserSession} session
   */
  constructor(logger, session) {
    this.logger = logger;
    this.session = session;
    this.stopped = false;
    this.running = false;
  }

  isRunning() {
    return this.running;
  }

  stop() {
    this.stopped = true;
    this.logger.warn('Stop requested — finishing current step, then aborting');
  }

  async run({ loop = false, maxLoops = 1 } = {}) {
    if (this.running) {
      throw new Error('Test suite is already running');
    }

    this.running = true;
    this.stopped = false;
    const results = [];

    try {
      const loops = loop ? Math.max(1, maxLoops) : 1;
      const { page, reused } = await this.session.ensureOpen({ navigate: true });
      const targetUrl = this.session.getTargetUrl();
      if (reused) this.logger.info('Reusing open Chrome window for test suite');

      for (let loopIndex = 1; loopIndex <= loops; loopIndex += 1) {
        if (this.stopped) break;
        this.logger.info(`═══ Test suite run ${loopIndex}/${loops} ═══`);

        for (const testCase of cases) {
          if (this.stopped) {
            this.logger.warn('Suite stopped by user');
            break;
          }

          this.logger.info(`▶ ${testCase.name} [${testCase.id}]`);
          const started = Date.now();
          try {
            await testCase.run(page, this.logger, targetUrl);
            const ms = Date.now() - started;
            this.logger.success(`✔ PASS ${testCase.id} (${ms}ms)`);
            results.push({ id: testCase.id, status: 'pass', ms });
          } catch (err) {
            const ms = Date.now() - started;
            this.logger.error(`✘ FAIL ${testCase.id}: ${err.message}`);
            results.push({ id: testCase.id, status: 'fail', ms, error: err.message });
          }
        }
      }

      const passed = results.filter((r) => r.status === 'pass').length;
      const failed = results.filter((r) => r.status === 'fail').length;
      this.logger.info(`═══ Done: ${passed} passed, ${failed} failed ═══`);
      return { passed, failed, results };
    } finally {
      this.running = false;
      this.stopped = false;
    }
  }
}

module.exports = { TestSuiteRunner, cases };
