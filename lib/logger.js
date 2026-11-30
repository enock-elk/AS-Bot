const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const { version: APP_VERSION } = require('../package.json');
const { JOURNAL_PATH } = require('./paths');

function categoryFor(message) {
  const text = String(message);
  if (/saved (test|sequence|name)|renamed/i.test(text)) return 'saved';
  if (/train|captured|macro saved|workflow recorded/i.test(text)) return 'training';
  if (/activity|replay|sequence|cycle/i.test(text)) return 'activity';
  return 'other';
}

function loadJournal() {
  try {
    const raw = fs.readFileSync(JOURNAL_PATH, 'utf8');
    return raw
      .split(/\n/)
      .filter(Boolean)
      .slice(-400)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter((entry) => entry && entry.message);
  } catch {
    return [];
  }
}

function appendJournal(entry) {
  fs.mkdirSync(path.dirname(JOURNAL_PATH), { recursive: true });
  fs.appendFileSync(JOURNAL_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
}

class Logger extends EventEmitter {
  constructor() {
    super();
    this.lines = loadJournal();
  }

  log(level, message, category) {
    const text = String(message);
    const entry = {
      time: new Date().toISOString(),
      level,
      category: category || categoryFor(text),
      message: `[v${APP_VERSION}] ${text}`,
    };
    this.lines.push(entry);
    if (this.lines.length > 2000) {
      this.lines = this.lines.slice(-1500);
    }
    try {
      appendJournal(entry);
    } catch {
      // The on-screen log still works if the journal file cannot be written.
    }
    this.emit('log', entry);
  }

  info(message, category) {
    this.log('info', message, category);
  }

  warn(message, category) {
    this.log('warn', message, category);
  }

  error(message, category) {
    this.log('error', message, category);
  }

  success(message, category) {
    this.log('success', message, category);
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
