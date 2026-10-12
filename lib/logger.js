const EventEmitter = require('events');
const { version: APP_VERSION } = require('../package.json');

class Logger extends EventEmitter {
  constructor() {
    super();
    this.lines = [];
  }

  log(level, message) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message: `[v${APP_VERSION}] ${String(message)}`,
    };
    this.lines.push(entry);
    if (this.lines.length > 2000) {
      this.lines = this.lines.slice(-1500);
    }
    this.emit('log', entry);
  }

  info(message) {
    this.log('info', message);
  }

  warn(message) {
    this.log('warn', message);
  }

  error(message) {
    this.log('error', message);
  }

  success(message) {
    this.log('success', message);
  }

  getLines() {
    return [...this.lines];
  }

  clear() {
    this.lines = [];
    this.emit('cleared');
  }
}

module.exports = { Logger };
