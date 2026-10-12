const fs = require('fs');
const path = require('path');
const { SCREENSHOTS_DIR, STORAGE_STATE } = require('./paths');
const { loadSettings } = require('./chromeProfiles');

function hasSavedSession() {
  const settings = loadSettings();
  return Boolean(settings.lastConfirmedAt) && fs.existsSync(STORAGE_STATE);
}

async function screenshot(page, name) {
  if (!page) return null;
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const safe = String(name).replace(/[^\w.-]+/g, '_');
  const filePath = path.join(SCREENSHOTS_DIR, `${Date.now()}_${safe}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}

module.exports = {
  hasSavedSession,
  screenshot,
};
