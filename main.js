const { app, BrowserWindow, ipcMain, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { version: APP_VERSION } = require('./package.json');
const { Logger } = require('./lib/logger');
const { hasSavedSession } = require('./lib/browser');
const { BrowserSession } = require('./lib/session');
const { TestSuiteRunner } = require('./tests/suite');
const { ActivityRunner, clampDurationMinutes } = require('./tests/activity');
const { MacroTrainer } = require('./tests/trainer');
const { getMacroInfo, clampObserveSeconds, renameRecording, selectRecording, saveSequence, loadMacro, attachRecorder, detachRecorder } = require('./lib/macro');
const { SCREENSHOTS_DIR, STORAGE_STATE } = require('./lib/paths');
const { loadSettings } = require('./lib/chromeProfiles');

const ELECTRON_CDP_PORT = 9224;
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
app.commandLine.appendSwitch('remote-debugging-port', String(ELECTRON_CDP_PORT));
if (process.platform === 'win32') {
  app.setAppUserModelId('za.co.actuaryspace.onespace-automation');
}

let mainWindow = null;
let siteWindow = null;
const logger = new Logger();
const session = new BrowserSession(logger, {
  browserMode: 'electron',
  cdpEndpoint: `http://127.0.0.1:${ELECTRON_CDP_PORT}`,
  openWindow: openSiteWindow,
  closeWindow: closeSiteWindow,
});
const suite = new TestSuiteRunner(logger, session);
const activity = new ActivityRunner(logger, session);
const trainer = new MacroTrainer(logger, session);

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function isBusy() {
  return suite.isRunning() || activity.isRunning() || trainer.isRecording();
}

async function openSiteWindow(targetUrl, { navigate = true } = {}) {
  if (!siteWindow || siteWindow.isDestroyed()) {
    siteWindow = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 960,
      minHeight: 640,
      title: 'OneSpace',
      autoHideMenuBar: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    siteWindow.on('closed', () => {
      siteWindow = null;
    });
  }

  if (navigate || siteWindow.webContents.getURL() === 'about:blank') {
    await siteWindow.loadURL(targetUrl);
  }
  siteWindow.maximize();
  siteWindow.show();
  siteWindow.focus();
  return siteWindow;
}

async function closeSiteWindow() {
  if (siteWindow && !siteWindow.isDestroyed()) {
    siteWindow.close();
  }
  siteWindow = null;
}

function notifyTrainingComplete(summary) {
  const ok = Boolean(summary?.ok);
  if (Notification.isSupported()) {
    new Notification({
      title: `OneSpace Automation v${APP_VERSION}`,
      body: ok
        ? `Training complete — ${summary.actionCount} action(s) recorded.`
        : 'Training finished without recording any actions.',
    }).show();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.flashFrame(true);
    mainWindow.once('focus', () => mainWindow?.flashFrame(false));
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 920,
    minHeight: 680,
    title: 'OneSpace Automation',
    backgroundColor: '#0f1419',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function pushStatus() {
  const sessionStatus = session.getStatus();
  const macro = getMacroInfo();
  send('status', {
    appVersion: APP_VERSION,
    targetUrl: session.getTargetUrl(),
    hasSession: hasSavedSession(),
    suiteRunning: suite.isRunning(),
    activityRunning: activity.isRunning(),
    training: trainer.isRecording(),
    busy: isBusy(),
    siteOpen: session.isOpen(),
    loginPending: session.isOpen() && !hasSavedSession(),
    activityStartedAt: activity.getStartedAt(),
    activityEndsAt: activity.getEndsAt(),
    activityDurationMinutes: activity.durationMinutes || null,
    trainEndsAt: trainer.getEndsAt(),
    trainSeconds: trainer.observeSeconds || null,
    macro,
    profiles: session.listProfiles(),
    ...sessionStatus,
  });
}

app.whenReady().then(() => {
  createWindow();

  logger.on('log', (entry) => send('log', entry));
  logger.on('cleared', () => send('logs-cleared'));

  const settings = loadSettings();
  const profile = session.setProfile(settings.profileId);
  logger.info('OneSpace Automation ready');
  logger.info(`Default target: ${session.getTargetUrl()}`);
  logger.success('Browser mode: OneSpace desktop window');
  if (session.getStatus().browserMode === 'chrome') {
    logger.info(`Chrome profile: ${profile.label}`);
    logger.warn(
      'Chrome blocks automation on its real User Data folder. Use "Clone Profile from Chrome" first.'
    );
    if (profile.mode === 'system' && !profile.cloned) {
      logger.warn('Actuary Consulting is not cloned yet — quit Chrome, then click Clone Profile.');
    } else if (profile.cloned) {
      logger.success('Cloned profile found — ready to open');
    }
  }
  pushStatus();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  await session.close({ intentional: true });
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  suite.stop();
  activity.stop();
  trainer.stop();
  await session.close({ intentional: true });
});

ipcMain.handle('get-status', () => {
  const sessionStatus = session.getStatus();
  const macro = getMacroInfo();
  return {
    appVersion: APP_VERSION,
    targetUrl: session.getTargetUrl(),
    hasSession: hasSavedSession(),
    suiteRunning: suite.isRunning(),
    activityRunning: activity.isRunning(),
    training: trainer.isRecording(),
    busy: isBusy(),
    siteOpen: session.isOpen(),
    loginPending: false,
    activityStartedAt: activity.getStartedAt(),
    activityEndsAt: activity.getEndsAt(),
    activityDurationMinutes: activity.durationMinutes || null,
    trainEndsAt: trainer.getEndsAt(),
    trainSeconds: trainer.observeSeconds || null,
    macro,
    profiles: session.listProfiles(),
    ...sessionStatus,
  };
});

ipcMain.handle('get-logs', () => logger.getLines());

ipcMain.handle('clear-logs', () => {
  logger.clear();
  return true;
});

ipcMain.handle('set-target-url', async (_event, targetUrl) => {
  if (isBusy()) {
    return { ok: false, error: 'Stop the current run before changing the target' };
  }
  try {
    const normalized = session.setTargetUrl(targetUrl);
    pushStatus();
    return { ok: true, targetUrl: normalized };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('list-profiles', () => session.listProfiles());

ipcMain.handle('set-profile', async (_event, profileId) => {
  if (session.isOpen()) {
    return {
      ok: false,
      error: 'Close the Chrome window first before switching profiles',
    };
  }
  if (isBusy()) {
    return { ok: false, error: 'Stop activity/tests before switching profiles' };
  }
  const profile = session.setProfile(profileId);
  pushStatus();
  return { ok: true, profile };
});

ipcMain.handle('clone-profile', async () => {
  if (session.isOpen()) {
    return { ok: false, error: 'Close the bot Chrome window first, then clone.' };
  }
  if (isBusy()) {
    return { ok: false, error: 'Stop activity/tests before cloning' };
  }
  try {
    const result = session.cloneSelectedProfile();
    pushStatus();
    return { ok: true, cloneRoot: result.cloneRoot, profile: result.profile };
  } catch (err) {
    logger.error(`Clone failed: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('open-website', async () => {
  if (isBusy()) {
    return { ok: false, error: 'Stop tests/activity first' };
  }
  try {
    await session.openWebsite();
    pushStatus();
    return { ok: true };
  } catch (err) {
    logger.error(`Open website failed: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('close-website', async () => {
  await session.close({ intentional: true });
  pushStatus();
  logger.info('Chrome window closed');
  return { ok: true };
});

ipcMain.handle('start-save-login', async () => {
  if (isBusy()) {
    return { ok: false, error: 'Stop tests/activity before login capture' };
  }
  try {
    logger.info('Opening selected Chrome profile for login…');
    await session.startLoginCapture();
    pushStatus();
    logger.info('Sign in if needed, then click Confirm Session (browser stays open).');
    return { ok: true };
  } catch (err) {
    logger.error(`Open login failed: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('confirm-save-login', async () => {
  try {
    if (!session.isOpen()) {
      await session.ensureOpen({ navigate: true });
    }
    await session.confirmSession();
    pushStatus();
    return { ok: true };
  } catch (err) {
    logger.error(`Confirm session failed: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('cancel-save-login', async () => {
  await session.close({ intentional: true });
  pushStatus();
  logger.warn('Login window closed');
  return { ok: true };
});

ipcMain.handle('run-tests', async (_event, options = {}) => {
  if (isBusy()) {
    return { ok: false, error: 'Suite or activity already running' };
  }

  pushStatus();
  logger.info('Starting test suite…');

  try {
    const summary = await suite.run({
      loop: Boolean(options.loop),
      maxLoops: Number(options.maxLoops) || 1,
    });
    pushStatus();
    const ok = summary.failed === 0;
    return {
      ok,
      summary,
      error: ok ? null : `${summary.failed} test(s) failed`,
    };
  } catch (err) {
    logger.error(`Suite error: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('run-activity', async (_event, options = {}) => {
  if (isBusy()) {
    return { ok: false, error: 'Suite, activity, or training already running' };
  }

  const durationMinutes = clampDurationMinutes(options.durationMinutes);
  const mode = options.mode === 'macro' || options.mode === 'sequence' ? options.mode : 'explore';
  if (mode === 'macro' || mode === 'sequence') {
    if (!options.recordingId) {
      return { ok: false, error: 'Choose a saved test first' };
    }
    try {
      selectRecording(options.recordingId);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
  const selectedName = mode === 'explore' ? 'explore' : (loadMacro()?.name || 'saved test');
  pushStatus();
  logger.info(
    `Starting timed activity for ${durationMinutes} minute(s) [${mode}] · ${selectedName}`,
    'activity'
  );
  setTimeout(pushStatus, 250);

  try {
    const summary = await activity.run({
      durationMinutes,
      mode,
      progress: mode === 'macro' && Boolean(options.progress),
    });
    pushStatus();
    return { ok: Boolean(summary?.ok), summary };
  } catch (err) {
    logger.error(`Activity error: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('rename-recording', async (_event, id, name) => {
  try {
    const recording = renameRecording(id, name);
    logger.success(`Saved test: ${recording.name}`, 'saved');
    pushStatus();
    return { ok: true, recording };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('select-recording', async (_event, id) => {
  if (isBusy()) return { ok: false, error: 'Stop the current run before changing recordings' };
  try {
    selectRecording(id);
    pushStatus();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('save-sequence', async (_event, spec = {}) => {
  if (isBusy()) return { ok: false, error: 'Stop the current run before saving a sequence' };
  try {
    const sequence = saveSequence(spec);
    logger.success(
      `Saved sequence: ${sequence.name} (${sequence.sequence.end >= sequence.sequence.start ? 'forward' : 'backward'} ${sequence.sequence.start} to ${sequence.sequence.end})`,
      'saved'
    );
    pushStatus();
    return { ok: true, sequence };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('capture-click', async () => {
  if (isBusy()) return { ok: false, error: 'Stop the current run before capturing a click' };
  let captured = null;
  let page = null;
  try {
    ({ page } = await session.ensureOpen({ navigate: false }));
    await attachRecorder(page, (action) => {
      if (!captured && action?.type === 'click') captured = action;
    });
    const started = Date.now();
    while (!captured && Date.now() - started < 20000) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!captured) return { ok: false, error: 'No click captured. Click the starting cell in OneSpace.' };
    logger.success('Captured starting click for a sequence', 'saved');
    return { ok: true, click: captured };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (page) await detachRecorder(page).catch(() => {});
  }
});

ipcMain.handle('start-train', async (_event, options = {}) => {
  if (isBusy()) {
    return { ok: false, error: 'Stop activity/tests before training' };
  }

  const seconds = clampObserveSeconds(options.seconds);
  const name = String(options.name || '').trim();
  pushStatus();
  setTimeout(pushStatus, 200);

  try {
    const summary = await trainer.record({ seconds, name });
    notifyTrainingComplete(summary);
    pushStatus();
    return { ok: Boolean(summary?.ok), summary };
  } catch (err) {
    logger.error(`Train failed: ${err.message}`);
    pushStatus();
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('stop-tests', async () => {
  if (suite.isRunning()) suite.stop();
  if (activity.isRunning()) activity.stop();
  if (trainer.isRecording()) trainer.stop();
  pushStatus();
  return { ok: true };
});

ipcMain.handle('open-screenshots', async () => {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  await shell.openPath(SCREENSHOTS_DIR);
  return { ok: true };
});

ipcMain.handle('open-session-file', async () => {
  if (fs.existsSync(STORAGE_STATE)) {
    await shell.showItemInFolder(STORAGE_STATE);
    return { ok: true };
  }
  return { ok: false, error: 'No storageState backup yet' };
});
