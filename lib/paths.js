const path = require('path');

// Packaged builds run from a read-only app.asar. Logins, macros, screenshots,
// and logs go to the per-user data folder so a newer installer can replace the
// exe without wiping them. Dev (`npm start`) and plain node keep the project folder.
function dataRoot() {
  try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.app && electron.app.isPackaged) {
      return electron.app.getPath('userData');
    }
  } catch {
    // electron is absent when a script is run with plain node
  }
  return path.join(__dirname, '..');
}

const ROOT = dataRoot();
const AUTH_DIR = path.join(ROOT, 'auth');
const STORAGE_STATE = path.join(AUTH_DIR, 'storageState.json');
const MACROS_DIR = path.join(AUTH_DIR, 'macros');
const MACRO_PATH = path.join(MACROS_DIR, 'trained-macro.json');
const SCREENSHOTS_DIR = path.join(ROOT, 'screenshots');
const JOURNAL_PATH = path.join(AUTH_DIR, 'logs', 'journal.jsonl');
const TARGET_URL = 'https://actuaryspace.co.za/';

module.exports = {
  ROOT,
  AUTH_DIR,
  STORAGE_STATE,
  MACROS_DIR,
  MACRO_PATH,
  SCREENSHOTS_DIR,
  JOURNAL_PATH,
  TARGET_URL,
};
