const fs = require('fs');
const path = require('path');
const { MACROS_DIR, MACRO_PATH, TARGET_URL } = require('./paths');
const INDEX_PATH = path.join(MACROS_DIR, 'index.json');

function clampObserveSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 5;
  return Math.min(60, Math.max(1, Math.round(n)));
}

function recordingFile(id) {
  return path.join(MACROS_DIR, `${id}.json`);
}

const SEQUENCE_KEYS = ['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'];

function sequenceValueCount(sequence) {
  const start = Number(sequence?.start);
  const end = Number(sequence?.end);
  const step = Math.abs(Number(sequence?.step) || 1);
  if (!Number.isFinite(start) || !Number.isFinite(end) || step <= 0) return 0;
  return Math.floor(Math.abs(end - start) / step) + 1;
}

function summarize(recording) {
  const kind = recording.kind === 'sequence' ? 'sequence' : 'recording';
  return {
    id: recording.id,
    name: recording.name,
    savedAt: recording.savedAt || null,
    actionCount: kind === 'sequence'
      ? sequenceValueCount(recording.sequence)
      : (Array.isArray(recording.actions) ? recording.actions.length : 0),
    observeSeconds: recording.observeSeconds || null,
    kind,
  };
}

function writeIndex(index) {
  fs.mkdirSync(MACROS_DIR, { recursive: true });
  fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2), 'utf8');
}

function ensureRecordingIndex() {
  if (fs.existsSync(INDEX_PATH)) return;
  const recordings = [];
  let activeId = null;
  if (fs.existsSync(MACRO_PATH)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(MACRO_PATH, 'utf8'));
      const id = 'recording-1';
      const payload = {
        ...legacy,
        id,
        name: legacy.name || 'Recording 1',
      };
      fs.mkdirSync(MACROS_DIR, { recursive: true });
      fs.writeFileSync(recordingFile(id), JSON.stringify(payload, null, 2), 'utf8');
      recordings.push(summarize(payload));
      activeId = id;
    } catch {
      activeId = null;
    }
  }
  writeIndex({ activeId, recordings });
}

function readIndex() {
  ensureRecordingIndex();
  try {
    const index = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
    const recordings = Array.isArray(index.recordings) ? index.recordings : [];
    if (!index.appended) {
      recordings.reverse();
      const next = { activeId: index.activeId || null, recordings, appended: true };
      writeIndex(next);
      return next;
    }
    return {
      activeId: index.activeId || null,
      recordings,
      appended: true,
    };
  } catch {
    return { activeId: null, recordings: [] };
  }
}

function hasMacro() {
  const macro = loadMacro();
  return Boolean(macro?.actions?.length);
}

function loadMacro() {
  const index = readIndex();
  if (!index.activeId) return null;
  try {
    return JSON.parse(fs.readFileSync(recordingFile(index.activeId), 'utf8'));
  } catch {
    return null;
  }
}

function saveMacro(macro) {
  const index = readIndex();
  const id = `recording-${Date.now()}`;
  const name = String(macro.name || '').trim() || `Recording ${index.recordings.length + 1}`;
  const payload = {
    version: 1,
    id,
    name,
    savedAt: new Date().toISOString(),
    startUrl: macro.startUrl || TARGET_URL,
    observeSeconds: macro.observeSeconds || null,
    actions: macro.actions || [],
  };
  fs.mkdirSync(MACROS_DIR, { recursive: true });
  fs.writeFileSync(recordingFile(id), JSON.stringify(payload, null, 2), 'utf8');
  index.recordings.push(summarize(payload));
  index.activeId = id;
  writeIndex(index);
  return payload;
}

function renameRecording(id, name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('Enter a recording name');
  const index = readIndex();
  const entry = index.recordings.find((recording) => recording.id === id);
  if (!entry) throw new Error('Recording not found');
  const payload = JSON.parse(fs.readFileSync(recordingFile(id), 'utf8'));
  payload.name = trimmed;
  entry.name = trimmed;
  fs.writeFileSync(recordingFile(id), JSON.stringify(payload, null, 2), 'utf8');
  index.recordings = index.recordings.filter((recording) => recording.id !== id);
  index.recordings.push(entry);
  writeIndex(index);
  return entry;
}

function normalizeSequence(input = {}) {
  const start = Number(input.start);
  const end = Number(input.end);
  const step = Math.abs(Number(input.step) || 1);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new Error('Enter a start and end number');
  }
  if (!Number.isFinite(step) || step <= 0) {
    throw new Error('Step must be greater than 0');
  }
  const count = sequenceValueCount({ start, end, step });
  if (count < 1 || count > 500) {
    throw new Error('A sequence can contain 1 to 500 values');
  }
  const template = String(input.template || '{n}').slice(0, 80);
  if (!template.includes('{n}')) {
    throw new Error('The text to type must include {n}');
  }
  const keys = (Array.isArray(input.keys) ? input.keys : ['Enter']).filter((key) => SEQUENCE_KEYS.includes(key));
  if (!keys.length) throw new Error('Choose a key to press after each value');
  let startClick = null;
  if (input.startClick && typeof input.startClick.x === 'number' && typeof input.startClick.y === 'number') {
    startClick = {
      type: 'click',
      x: input.startClick.x,
      y: input.startClick.y,
      xRatio: typeof input.startClick.xRatio === 'number' ? input.startClick.xRatio : null,
      yRatio: typeof input.startClick.yRatio === 'number' ? input.startClick.yRatio : null,
      frameUrl: input.startClick.frameUrl || null,
      frameName: input.startClick.frameName || null,
      preferCoordinates: true,
      text: input.startClick.text || '',
      selector: input.startClick.selector || null,
      tag: input.startClick.tag || null,
    };
  }
  return { start, end, step, template, keys, startClick };
}

function saveSequence(spec) {
  const sequence = normalizeSequence(spec);
  const index = readIndex();
  const id = `sequence-${Date.now()}`;
  const name = String(spec.name || '').trim() || `Sequence ${index.recordings.length + 1}`;
  const payload = {
    version: 1,
    id,
    kind: 'sequence',
    name,
    savedAt: new Date().toISOString(),
    sequence,
    actions: [],
  };
  fs.mkdirSync(MACROS_DIR, { recursive: true });
  fs.writeFileSync(recordingFile(id), JSON.stringify(payload, null, 2), 'utf8');
  index.recordings.push(summarize(payload));
  index.activeId = id;
  writeIndex(index);
  return payload;
}

function selectRecording(id) {
  const index = readIndex();
  if (!index.recordings.some((recording) => recording.id === id)) {
    throw new Error('Recording not found');
  }
  index.activeId = id;
  writeIndex(index);
  return loadMacro();
}

function getMacroInfo() {
  const index = readIndex();
  const macro = loadMacro();
  return {
    hasMacro: Boolean(macro?.actions?.length) || macro?.kind === 'sequence',
    activeId: index.activeId,
    kind: macro?.kind === 'sequence' ? 'sequence' : (macro ? 'recording' : null),
    name: macro?.name || null,
    actionCount: Array.isArray(macro?.actions) ? macro.actions.length : 0,
    savedAt: macro?.savedAt || null,
    observeSeconds: macro?.observeSeconds || null,
    recordings: index.recordings,
  };
}

function withDelays(rawActions) {
  const actions = [];
  for (let i = 0; i < rawActions.length; i += 1) {
    const cur = rawActions[i];
    const prev = rawActions[i - 1];
    let delayMs = 0;
    if (prev && prev.timestamp && cur.timestamp) {
      delayMs = Math.min(8000, Math.max(0, cur.timestamp - prev.timestamp));
    } else if (i > 0) {
      delayMs = 300;
    }
    const { timestamp, ...rest } = cur;
    actions.push({ ...rest, delayMs });
  }
  return actions;
}

const RECORDER_INIT = `(() => {
  if (window.__asBotRecorderInstalled) return;
  window.__asBotRecorderInstalled = true;
  window.__asBotRecordingActive = window.__asBotRecordingActive || false;

  function cssEscape(value) {
    if (window.CSS && CSS.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.id) return '#' + cssEscape(el.id);

    const testId =
      el.getAttribute('data-testid') ||
      el.getAttribute('data-test') ||
      el.getAttribute('data-qa');
    if (testId) return '[data-testid="' + testId + '"]';

    const aria = el.getAttribute('aria-label');
    if (aria) {
      return el.tagName.toLowerCase() + '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]';
    }

    const parts = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 5 && node.tagName !== 'BODY') {
      let part = node.tagName.toLowerCase();
      if (node.id) {
        parts.unshift('#' + cssEscape(node.id));
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (siblings.length > 1) {
          part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
        }
      }
      parts.unshift(part);
      node = parent;
      depth += 1;
    }
    return parts.join(' > ');
  }

  function labelFor(el) {
    const text = (el.innerText || el.value || el.getAttribute('aria-label') || '')
      .trim()
      .replace(/\\s+/g, ' ');
    return text.slice(0, 80);
  }

  function isSensitiveInput(el) {
    const type = (el.type || '').toLowerCase();
    const autocomplete = (el.autocomplete || '').toLowerCase();
    const identity = [el.name, el.id, el.getAttribute('aria-label')]
      .filter(Boolean)
      .join(' ');
    return (
      type === 'password' ||
      ['current-password', 'new-password', 'one-time-code'].includes(autocomplete) ||
      /(password|passcode|secret|token|otp|one.?time)/i.test(identity)
    );
  }

  function emit(action) {
    if (!window.__asBotRecordingActive) return;
    if (typeof window.asBotRecordAction === 'function') {
      window.asBotRecordAction(action);
    }
  }

  document.addEventListener(
    'click',
    (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      emit({
        type: 'click',
        selector: buildSelector(t),
        text: labelFor(t),
        tag: t.tagName,
        x: Math.round(e.clientX),
        y: Math.round(e.clientY),
        xRatio: e.clientX / (window.innerWidth || 1),
        yRatio: e.clientY / (window.innerHeight || 1),
        preferCoordinates:
          t.tagName === 'CANVAS' ||
          !(
            (t.tagName === 'A' || t.tagName === 'BUTTON' || t.getAttribute('role') === 'button') &&
            labelFor(t).length > 1
          ),
        timestamp: Date.now(),
      });
    },
    true
  );

  document.addEventListener(
    'input',
    (e) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
      if (isSensitiveInput(t)) return;
      if (!e.inputType || e.inputType === 'insertText' || e.inputType === 'insertCompositionText') return;
      emit({
        type: 'input',
        selector: buildSelector(t),
        value: t.value,
        inputType: t.type || 'text',
        timestamp: Date.now(),
      });
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      const t = e.target;
      const isPrintable = e.key.length === 1 && !e.repeat;
      const isSpecial = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);
      const isShortcut = e.ctrlKey || e.metaKey || e.altKey;
      const sensitive =
        (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) &&
        isSensitiveInput(t);
      if (sensitive || e.repeat) return;
      if (!isSpecial && !isShortcut && !isPrintable) return;
      emit({
        type: 'keydown',
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        metaKey: e.metaKey,
        timestamp: Date.now(),
      });
    },
    true
  );

  let scrollTimer = null;
  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        emit({
          type: 'scroll',
          x: Math.round(window.scrollX),
          y: Math.round(window.scrollY),
          timestamp: Date.now(),
        });
      }, 120);
    },
    true
  );
})();`;

async function attachRecorder(page, onAction) {
  page.__asBotRecordHandler = onAction;

  if (!page.__asBotBindingReady) {
    await page.exposeBinding('asBotRecordAction', (source, action) => {
      const handler = page.__asBotRecordHandler;
      if (action && typeof handler === 'function') {
        handler({
          ...action,
          frameUrl: source.frame.url(),
          frameName: source.frame.name() || null,
        });
      }
    });
    page.__asBotBindingReady = true;
  }

  if (!page.__asBotInitScript) {
    await page.addInitScript(RECORDER_INIT);
    page.__asBotInitScript = true;
  }

  const activateFrame = async (frame) => {
    try {
      await frame.evaluate(RECORDER_INIT);
      return await frame.evaluate(() => {
        window.__asBotRecordingActive = true;
        return {
          installed: Boolean(window.__asBotRecorderInstalled),
          active: Boolean(window.__asBotRecordingActive),
          bindingReady: typeof window.asBotRecordAction === 'function',
        };
      });
    } catch (err) {
      return {
        installed: false,
        active: false,
        bindingReady: false,
        error: String(err.message || err).split('\n')[0],
      };
    }
  };

  const frames = page.frames();
  const statuses = await Promise.all(frames.map(activateFrame));
  page.__asBotFrameListener = (frame) => {
    if (page.__asBotRecordHandler) activateFrame(frame);
  };
  page.on('frameattached', page.__asBotFrameListener);
  page.on('framenavigated', page.__asBotFrameListener);
  return statuses.map((status, index) => ({
    ...status,
    frameOrigin: (() => {
      try {
        return new URL(frames[index].url()).origin;
      } catch {
        return 'unknown';
      }
    })(),
  }));
}

async function detachRecorder(page) {
  page.__asBotRecordHandler = null;
  if (page.__asBotFrameListener) {
    page.off('frameattached', page.__asBotFrameListener);
    page.off('framenavigated', page.__asBotFrameListener);
    page.__asBotFrameListener = null;
  }
  await Promise.all(
    page.frames().map((frame) =>
      frame
        .evaluate(() => {
          window.__asBotRecordingActive = false;
          window.clearInterval(window.__asBotBadgeTimer);
          document.getElementById('__asBotRecordingBadge')?.remove();
        })
        .catch(() => {})
    )
  );
}

function frameForAction(page, action) {
  if (!action.frameUrl || action.frameUrl === page.url()) return page.mainFrame();
  let expected;
  try {
    expected = new URL(action.frameUrl);
  } catch {
    return page.mainFrame();
  }
  return (
    page.frames().find((frame) => {
      try {
        const current = new URL(frame.url());
        return current.origin === expected.origin && current.pathname === expected.pathname;
      } catch {
        return false;
      }
    }) ||
    page.frames().find((frame) => action.frameName && frame.name() === action.frameName) ||
    page.mainFrame()
  );
}

async function clickRecordedPoint(page, frame, action) {
  let x = action.x;
  let y = action.y;
  if (typeof action.xRatio === 'number' && typeof action.yRatio === 'number') {
    const size = await frame.evaluate(() => ({
      width: window.innerWidth || 1,
      height: window.innerHeight || 1,
    })).catch(() => null);
    if (size) {
      x = action.xRatio * size.width;
      y = action.yRatio * size.height;
    }
  }
  if (frame !== page.mainFrame()) {
    const frameElement = await frame.frameElement();
    const box = await frameElement.boundingBox();
    if (!box) return false;
    x += box.x;
    y += box.y;
  }
  await page.mouse.click(x, y);
  return true;
}

async function replayAction(page, action, logger) {
  const delay = Math.min(8000, Math.max(0, Number(action.delayMs) || 0));
  if (delay > 0) {
    await page.waitForTimeout(delay);
  }

  if (action.type === 'scroll') {
    const frame = frameForAction(page, action);
    await frame.evaluate(({ x, y }) => window.scrollTo(x || 0, y || 0), {
      x: action.x || 0,
      y: action.y || 0,
    });
    logger.info(`Replay scroll → (${action.x || 0}, ${action.y || 0})`);
    return true;
  }

  if (action.type === 'keydown') {
    const key = action.key || 'Enter';
    const hasCommandModifier = action.ctrlKey || action.altKey || action.metaKey;
    if (key.length === 1 && !hasCommandModifier) {
      await page.keyboard.type(key);
    } else {
      const modifiers = [];
      if (action.ctrlKey) modifiers.push('Control');
      if (action.altKey) modifiers.push('Alt');
      if (action.shiftKey) modifiers.push('Shift');
      if (action.metaKey) modifiers.push('Meta');
      await page.keyboard.press([...modifiers, key].join('+'));
    }
    logger.info(`Replay key: ${action.key}`);
    return true;
  }

  if (action.type === 'input') {
    const frame = frameForAction(page, action);
    let filled = false;
    let fillOperationSucceeded = false;
    if (action.selector) {
      const loc = frame.locator(action.selector).first();
      if ((await loc.count()) > 0) {
        await loc.fill(String(action.value ?? ''), { timeout: 5_000 }).then(() => {
          fillOperationSucceeded = true;
        }).catch(() => {});
        filled = true;
      }
    }
    if (!filled || !fillOperationSucceeded) {
      logger.warn(
        filled
          ? 'Replay input failed — field was found but could not be filled'
          : 'Replay input skipped — field not found'
      );
      return false;
    }
    logger.info(`Replay input into ${action.selector}`);
    return true;
  }

  if (action.type === 'click') {
    const frame = frameForAction(page, action);
    if (
      action.preferCoordinates &&
      typeof action.x === 'number' &&
      typeof action.y === 'number'
    ) {
      const preciseClickSucceeded = await clickRecordedPoint(page, frame, action).catch(() => false);
      if (preciseClickSucceeded) {
        logger.success(`Replay precise click dispatched: ${action.text || action.selector || 'point'}`);
        return true;
      }
    }

    // Prefer visible text because generated positional selectors become stale as the SPA changes.
    if (action.text && action.text.length > 1) {
      const byText = frame.getByText(action.text, { exact: false }).first();
      if ((await byText.count()) > 0) {
        const textClickSucceeded = await byText
          .click({ timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
        if (textClickSucceeded) {
          logger.success(`Replay click succeeded by text: "${action.text}"`);
          return true;
        }
        logger.warn(`Recorded text was found but could not be clicked: "${action.text}"`);
      }
    }

    let selectorClickSucceeded = false;
    if (action.selector) {
      const loc = frame.locator(action.selector).first();
      if ((await loc.count()) > 0) {
        selectorClickSucceeded = await loc.click({ timeout: 5_000 }).then(() => true).catch(async () => (
          loc.click({ force: true, timeout: 3_000 }).then(() => true).catch(() => false)
        ));
        if (selectorClickSucceeded) {
          logger.success(`Replay click succeeded: ${action.text || action.selector}`);
          return true;
        }
        logger.warn('Recorded selector was found but could not be clicked');
      }
    }

    const hasSemanticTarget = Boolean(action.selector || (action.text && action.text.length > 1));
    if (!hasSemanticTarget && typeof action.x === 'number' && typeof action.y === 'number') {
      await clickRecordedPoint(page, frame, action);
      logger.info(`Replay click xy: (${action.x}, ${action.y})`);
      return true;
    }

    logger.warn(`Replay click failed — target not found: ${action.text || action.selector || 'unknown'}`);
    return false;
  }

  logger.warn(`Unknown action type: ${action.type}`);
  return false;
}

async function replayMacro(page, logger, { shouldStop, skipOpeningClick = false } = {}) {
  const macro = loadMacro();
  if (!macro || !macro.actions?.length) {
    throw new Error('No trained macro saved. Use Train / Observe first.');
  }

  let played = 0;
  let skippedOpening = false;
  for (const action of macro.actions) {
    if (shouldStop && shouldStop()) break;
    const openingClick = action.type === 'click' && action.preferCoordinates && !skippedOpening;
    if (skipOpeningClick && openingClick) {
      skippedOpening = true;
      logger.info('Replay progress: left the cursor where the last Enter moved it');
      continue;
    }
    if (openingClick) skippedOpening = true;
    const ok = await replayAction(page, action, logger);
    if (ok) played += 1;
  }
  return { played, total: macro.actions.length };
}

async function runSequence(page, sequence, logger, { shouldStop } = {}) {
  const spec = normalizeSequence(sequence);
  const direction = spec.end >= spec.start ? 1 : -1;
  const values = [];
  for (let value = spec.start; direction > 0 ? value <= spec.end : value >= spec.end; value += spec.step * direction) {
    values.push(value);
  }
  logger.info(
    `Sequence start: ${spec.template} from ${spec.start} to ${spec.end}, then ${spec.keys.join(' + ')}`,
    'activity'
  );
  let played = 0;
  for (let index = 0; index < values.length; index += 1) {
    if (shouldStop && shouldStop()) break;
    if (index === 0 && spec.startClick) {
      const clicked = await replayAction(page, { ...spec.startClick, delayMs: 200 }, logger);
      if (!clicked) logger.warn('Sequence could not click the starting cell. Typing into the current focus.');
    }
    const text = spec.template.replaceAll('{n}', String(values[index]));
    await page.keyboard.type(text, { delay: 20 });
    logger.info(`Sequence typed ${text}`);
    for (const key of spec.keys) {
      await page.keyboard.press(key);
      logger.info(`Sequence key ${key}`);
    }
    played += 1;
    await page.waitForTimeout(80);
  }
  logger.success(`Sequence finished: ${played}/${values.length} value(s)`, 'activity');
  return { played, total: values.length };
}

module.exports = {
  clampObserveSeconds,
  hasMacro,
  loadMacro,
  saveMacro,
  saveSequence,
  getMacroInfo,
  renameRecording,
  selectRecording,
  withDelays,
  attachRecorder,
  detachRecorder,
  replayMacro,
  runSequence,
  MACRO_PATH,
};
