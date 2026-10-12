const path = require('path');

const ROOT = path.join(__dirname, '..');
const AUTH_DIR = path.join(ROOT, 'auth');
const STORAGE_STATE = path.join(AUTH_DIR, 'storageState.json');
const MACROS_DIR = path.join(AUTH_DIR, 'macros');
const MACRO_PATH = path.join(MACROS_DIR, 'trained-macro.json');
const SCREENSHOTS_DIR = path.join(ROOT, 'screenshots');
const TARGET_URL = 'https://actuaryspace.co.za/';

module.exports = {
  ROOT,
  AUTH_DIR,
  STORAGE_STATE,
  MACROS_DIR,
  MACRO_PATH,
  SCREENSHOTS_DIR,
  TARGET_URL,
};
