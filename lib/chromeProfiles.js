const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execSync } = require('child_process');
const { AUTH_DIR } = require('./paths');

const BOT_USER_DATA = path.join(AUTH_DIR, 'chrome-bot-profile');
const CLONES_DIR = path.join(AUTH_DIR, 'chrome-clones');
const SETTINGS_PATH = path.join(AUTH_DIR, 'chromeSettings.json');

const COPY_EXCLUDE_DIR_NAMES = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'ShaderCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'Service Worker',
  'Blob',
  'File System',
  'Sessions',
  'Session Storage',
  'VideoDecodeStats',
  'JumpListIcons',
  'JumpListIconsOld',
  'optimization_guide_model_store',
  'BrowserMetrics',
  'Crashpad',
  'Safe Browsing',
  'WasmTtsEngine',
]);

function defaultChromeUserData() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
  }
  return path.join(os.homedir(), '.config', 'google-chrome');
}

function readLocalState(userDataDir) {
  const localStatePath = path.join(userDataDir, 'Local State');
  if (!fs.existsSync(localStatePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
  } catch {
    return null;
  }
}

function listSystemProfiles() {
  const userDataDir = defaultChromeUserData();
  if (!userDataDir || !fs.existsSync(userDataDir)) {
    return { userDataDir, profiles: [] };
  }

  const localState = readLocalState(userDataDir);
  const info = localState?.profile?.info_cache || {};
  const profiles = [];

  for (const [directory, meta] of Object.entries(info)) {
    const dirPath = path.join(userDataDir, directory);
    if (!fs.existsSync(dirPath)) continue;
    profiles.push({
      id: `system:${directory}`,
      mode: 'system',
      directory,
      name: meta?.name || directory,
      userDataDir,
      label: `${meta?.name || directory}`,
      sourcePath: dirPath,
    });
  }

  if (!profiles.length) {
    for (const entry of fs.readdirSync(userDataDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name !== 'Default' && !/^Profile \d+$/i.test(entry.name)) continue;
      profiles.push({
        id: `system:${entry.name}`,
        mode: 'system',
        directory: entry.name,
        name: entry.name,
        userDataDir,
        label: entry.name,
        sourcePath: path.join(userDataDir, entry.name),
      });
    }
  }

  profiles.sort((a, b) => a.label.localeCompare(b.label));
  return { userDataDir, profiles };
}

function getBotProfile() {
  return {
    id: 'bot:persistent',
    mode: 'bot',
    directory: 'Default',
    name: 'AS Bot Profile',
    userDataDir: BOT_USER_DATA,
    label: 'AS Bot Profile (empty — sign in manually)',
    cloned: false,
  };
}

function cloneDirFor(directory) {
  const safe = String(directory).replace(/[^\w.-]+/g, '_');
  return path.join(CLONES_DIR, safe);
}

function cloneExists(directory) {
  return fs.existsSync(path.join(cloneDirFor(directory), 'Default'));
}

function listAllProfiles() {
  const { profiles } = listSystemProfiles();
  const mapped = profiles.map((p) => {
    const cloned = cloneExists(p.directory);
    return {
      ...p,
      // We never launch the real Chrome User Data path (Chrome blocks DevTools on it).
      launchMode: 'clone',
      userDataDir: cloneDirFor(p.directory),
      launchDirectory: 'Default',
      cloned,
      label: cloned
        ? `${p.label} (cloned — ready)`
        : `${p.label} (needs clone)`,
    };
  });
  return [getBotProfile(), ...mapped];
}

function loadSettings() {
  const fallback = {
    profileId: 'system:Profile 1',
    keepBrowserOpenOnConfirm: true,
  };
  try {
    if (!fs.existsSync(SETTINGS_PATH)) return fallback;
    return { ...fallback, ...JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) };
  } catch {
    return fallback;
  }
}

function saveSettings(partial) {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const next = { ...loadSettings(), ...partial };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function resolveProfile(profileId) {
  const all = listAllProfiles();
  return (
    all.find((p) => p.id === profileId) ||
    all.find((p) => p.id === 'system:Profile 1') ||
    getBotProfile()
  );
}

function isChromeProcessRunning() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'tasklist',
        ['/FI', 'IMAGENAME eq chrome.exe', '/FO', 'CSV', '/NH'],
        { encoding: 'utf8' }
      );
      return /chrome\.exe/i.test(out);
    }
    const out = execSync('ps -ax -o comm=', { encoding: 'utf8' });
    return out.split('\n').some((line) => /^(Google Chrome|chrome)$/i.test(line.trim()));
  } catch {
    return false;
  }
}

function shouldSkipCopy(srcPath, sourceRoot) {
  const rel = path.relative(sourceRoot, srcPath);
  if (!rel || rel.startsWith('..')) return false;
  const parts = rel.split(path.sep);
  return parts.some((part) => COPY_EXCLUDE_DIR_NAMES.has(part));
}

function writeCloneLocalState(cloneRoot, profileName) {
  const localState = {
    profile: {
      info_cache: {
        Default: {
          name: profileName || 'AS Bot Clone',
          active_time: Date.now() / 1000,
        },
      },
      last_used: ['Default'],
      last_active_profiles: ['Default'],
    },
  };
  fs.writeFileSync(path.join(cloneRoot, 'Local State'), JSON.stringify(localState), 'utf8');
  fs.writeFileSync(path.join(cloneRoot, 'First Run'), '', 'utf8');
}

/**
 * Copy a real Chrome profile into auth/chrome-clones/...
 * Chrome forbids automation against the default User Data path, so we clone it.
 */
function cloneSystemProfile(profileId, logger = console) {
  const profile = resolveProfile(profileId);
  if (profile.mode === 'bot') {
    throw new Error('AS Bot Profile does not need cloning — just open it and sign in.');
  }

  const sourceRoot = profile.sourcePath || path.join(defaultChromeUserData(), profile.directory);
  if (!fs.existsSync(sourceRoot)) {
    throw new Error(`Chrome profile folder not found: ${sourceRoot}`);
  }

  if (isChromeProcessRunning()) {
    throw new Error(
      'Chrome is still running. End every chrome.exe in Task Manager, then click Clone again.'
    );
  }

  const cloneRoot = cloneDirFor(profile.directory);
  const destDefault = path.join(cloneRoot, 'Default');

  logger.info?.(`Cloning "${profile.name}" → ${cloneRoot}`);
  fs.rmSync(cloneRoot, { recursive: true, force: true });
  fs.mkdirSync(destDefault, { recursive: true });

  if (process.platform === 'win32') {
    // robocopy is more reliable for large Chrome profiles on Windows
    const excludeDirs = [...COPY_EXCLUDE_DIR_NAMES];
    const args = [sourceRoot, destDefault, '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/nc', '/ns', '/np'];
    for (const dir of excludeDirs) {
      args.push('/XD', dir);
    }
    try {
      execFileSync('robocopy', args, { stdio: 'pipe' });
    } catch (err) {
      // robocopy exit codes 0-7 indicate success with differing copy stats
      const code = err.status;
      if (typeof code !== 'number' || code >= 8) {
        throw new Error(`Profile copy failed (robocopy exit ${code}). Is Chrome fully closed?`);
      }
    }
  } else {
    fs.cpSync(sourceRoot, destDefault, {
      recursive: true,
      filter: (src) => !shouldSkipCopy(src, sourceRoot),
    });
  }

  writeCloneLocalState(cloneRoot, profile.name);
  saveSettings({
    profileId: profile.id,
    lastClonedAt: new Date().toISOString(),
    lastClonedProfile: profile.directory,
  });

  logger.success?.(`Clone ready for automation: ${profile.name}`);
  return {
    ok: true,
    cloneRoot,
    profile,
  };
}

function launchTargetFor(profile) {
  if (profile.mode === 'bot') {
    fs.mkdirSync(profile.userDataDir, { recursive: true });
    return {
      userDataDir: profile.userDataDir,
      profileDirectory: 'Default',
      label: profile.label,
    };
  }

  const userDataDir = cloneDirFor(profile.directory);
  if (!cloneExists(profile.directory)) {
    throw new Error(
      `No clone yet for "${profile.name}". Click "Clone Profile from Chrome" first (Chrome must be fully closed).`
    );
  }

  return {
    userDataDir,
    profileDirectory: 'Default',
    label: `${profile.name} (clone)`,
  };
}

module.exports = {
  BOT_USER_DATA,
  CLONES_DIR,
  SETTINGS_PATH,
  defaultChromeUserData,
  listSystemProfiles,
  listAllProfiles,
  getBotProfile,
  loadSettings,
  saveSettings,
  resolveProfile,
  isChromeProcessRunning,
  cloneSystemProfile,
  cloneExists,
  launchTargetFor,
};
