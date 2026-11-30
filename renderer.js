const els = {
  appVersion: document.getElementById('appVersion'),
  sessionPill: document.getElementById('sessionPill'),
  runPill: document.getElementById('runPill'),
  targetUrl: document.getElementById('targetUrl'),
  targetInput: document.getElementById('targetInput'),
  btnApplyTarget: document.getElementById('btnApplyTarget'),
  profileGroup: document.getElementById('profileGroup'),
  sessionGroup: document.getElementById('sessionGroup'),
  profileSelect: document.getElementById('profileSelect'),
  profileHint: document.getElementById('profileHint'),
  macroHint: document.getElementById('macroHint'),
  recordingName: document.getElementById('recordingName'),
  recordingList: document.getElementById('recordingList'),
  btnSaveRecording: document.getElementById('btnSaveRecording'),
  activityRecordingSelect: document.getElementById('activityRecordingSelect'),
  simRemaining: document.getElementById('simRemaining'),
  simStarted: document.getElementById('simStarted'),
  simEnds: document.getElementById('simEnds'),
  simDuration: document.getElementById('simDuration'),
  btnApplyProfile: document.getElementById('btnApplyProfile'),
  btnCloneProfile: document.getElementById('btnCloneProfile'),
  btnSaveLogin: document.getElementById('btnSaveLogin'),
  btnConfirmLogin: document.getElementById('btnConfirmLogin'),
  btnCloseSite: document.getElementById('btnCloseSite'),
  btnScreenshots: document.getElementById('btnScreenshots'),
  btnRunTests: document.getElementById('btnRunTests'),
  btnStartActivity: document.getElementById('btnStartActivity'),
  btnStartTrain: document.getElementById('btnStartTrain'),
  btnStopTests: document.getElementById('btnStopTests'),
  btnClearLog: document.getElementById('btnClearLog'),
  loopTests: document.getElementById('loopTests'),
  maxLoops: document.getElementById('maxLoops'),
  durationSelect: document.getElementById('durationSelect'),
  customMinutesWrap: document.getElementById('customMinutesWrap'),
  customMinutes: document.getElementById('customMinutes'),
  trainSecondsSelect: document.getElementById('trainSecondsSelect'),
  customTrainWrap: document.getElementById('customTrainWrap'),
  customTrainSeconds: document.getElementById('customTrainSeconds'),
  activityModeSelect: document.getElementById('activityModeSelect'),
  progressWrap: document.getElementById('progressWrap'),
  progressClicks: document.getElementById('progressClicks'),
  sequenceFields: document.getElementById('sequenceFields'),
  sequenceFrom: document.getElementById('sequenceFrom'),
  sequenceTo: document.getElementById('sequenceTo'),
  sequenceStep: document.getElementById('sequenceStep'),
  sequenceTemplate: document.getElementById('sequenceTemplate'),
  sequenceKey: document.getElementById('sequenceKey'),
  sequenceClickHint: document.getElementById('sequenceClickHint'),
  btnCaptureClick: document.getElementById('btnCaptureClick'),
  btnSaveSequence: document.getElementById('btnSaveSequence'),
  logFilter: document.getElementById('logFilter'),
  log: document.getElementById('log'),
};

let logFilter = 'all';
let pendingStartClick = null;

let countdownTimer = null;
let latestStatus = null;

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function appendLog(entry) {
  const row = document.createElement('div');
  row.className = `log-line ${entry.level || 'info'}`;
  row.innerHTML = `
    <span class="time">${formatTime(entry.time)}</span>
    <span class="level">${entry.level || 'info'}</span>
    <span class="msg"></span>
  `;
  row.querySelector('.msg').textContent = entry.message;
  row.dataset.category = entry.category || 'other';
  row.hidden = logFilter !== 'all' && row.dataset.category !== logFilter;
  els.log.appendChild(row);
  els.log.scrollTop = els.log.scrollHeight;
}

function selectedDurationMinutes() {
  if (els.durationSelect.value === 'custom') {
    const n = Number(els.customMinutes.value);
    if (!Number.isFinite(n)) return 15;
    return Math.min(120, Math.max(1, Math.round(n)));
  }
  return Number(els.durationSelect.value) || 15;
}

function selectedTrainSeconds() {
  if (els.trainSecondsSelect.value === 'custom') {
    const n = Number(els.customTrainSeconds.value);
    if (!Number.isFinite(n)) return 5;
    return Math.min(60, Math.max(1, Math.round(n)));
  }
  return Number(els.trainSecondsSelect.value) || 5;
}

function syncCustomVisibility() {
  els.customMinutesWrap.classList.toggle('hidden', els.durationSelect.value !== 'custom');
  els.customTrainWrap.classList.toggle('hidden', els.trainSecondsSelect.value !== 'custom');
}

function formatCountdown(endsAt) {
  const remaining = Math.max(0, endsAt - Date.now());
  const totalSec = Math.ceil(remaining / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatClock(value) {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDuration(minutes) {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return n === 1 ? '1 minute' : `${n} minutes`;
}

function renderSimulationTimer() {
  const status = latestStatus;
  const running = Boolean(status?.activityRunning && status.activityEndsAt && status.activityStartedAt);
  els.simRemaining.classList.toggle('idle', !running);
  if (!running) {
    els.simRemaining.textContent = '--:--';
    els.simStarted.textContent = 'Started: not running';
    els.simEnds.textContent = 'Ends: —';
    els.simDuration.textContent = `Duration: ${formatDuration(selectedDurationMinutes())}`;
    return;
  }
  els.simRemaining.textContent = formatCountdown(status.activityEndsAt);
  els.simStarted.textContent = `Started: ${formatClock(status.activityStartedAt)}`;
  els.simEnds.textContent = `Ends: ${formatClock(status.activityEndsAt)}`;
  els.simDuration.textContent = `Duration: ${formatDuration(status.activityDurationMinutes)}`;
}

function renderRecordings(macro) {
  const recordings = macro?.recordings || [];
  els.recordingList.innerHTML = '';
  if (!recordings.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'No saved tests yet.';
    els.recordingList.appendChild(empty);
  } else {
    for (const recording of recordings) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `recording-row${recording.id === macro.activeId ? ' active' : ''}`;
      const name = document.createElement('span');
      name.textContent = recording.name;
      const meta = document.createElement('span');
      meta.className = 'recording-meta';
      meta.textContent = recording.kind === 'sequence'
        ? `${recording.actionCount} value(s)`
        : `${recording.actionCount} action(s)`;
      row.append(name, meta);
      row.addEventListener('click', async () => {
        if (recording.kind === 'sequence') els.activityModeSelect.value = 'sequence';
        else if (els.activityModeSelect.value === 'sequence') els.activityModeSelect.value = 'macro';
        syncActivityMode();
        const result = await window.asBot.selectRecording(recording.id);
        if (!result.ok) {
          appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
        }
        await refreshStatus();
      });
      els.recordingList.appendChild(row);
    }
  }

  const signature = recordings.map((recording) => `${recording.id}:${recording.kind}:${recording.name}:${recording.actionCount}`).join('|');
  if (els.activityRecordingSelect.dataset.signature !== signature) {
    els.activityRecordingSelect.innerHTML = '';
    if (!recordings.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No saved tests yet';
      els.activityRecordingSelect.appendChild(option);
    }
    for (const recording of recordings) {
      const option = document.createElement('option');
      option.value = recording.id;
      option.textContent = recording.kind === 'sequence'
        ? `${recording.name} · ${recording.actionCount} value(s)`
        : `${recording.name} · ${recording.actionCount} action(s)`;
      els.activityRecordingSelect.appendChild(option);
    }
    els.activityRecordingSelect.dataset.signature = signature;
  }
  if (macro?.activeId && [...els.activityRecordingSelect.options].some((option) => option.value === macro.activeId)) {
    els.activityRecordingSelect.value = macro.activeId;
  }
}

function clearCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdown(endsAt, label) {
  clearCountdown();
  const tick = () => {
    if (!endsAt) {
      clearCountdown();
      return;
    }
    if (label === 'Activity' && !latestStatus?.activityRunning) {
      clearCountdown();
      return;
    }
    if (label === 'Train' && !latestStatus?.training) {
      clearCountdown();
      return;
    }
    els.runPill.textContent = `${label} ${formatCountdown(endsAt)}`;
    els.runPill.className = 'status-pill pending';
    renderSimulationTimer();
  };
  tick();
  countdownTimer = setInterval(tick, 200);
}

function fillProfiles(status) {
  const profiles = status.profiles || [];
  const current = status.profileId;
  const prev = els.profileSelect.value;
  els.profileSelect.innerHTML = '';
  for (const p of profiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    els.profileSelect.appendChild(opt);
  }
  if (current && [...els.profileSelect.options].some((o) => o.value === current)) {
    els.profileSelect.value = current;
  } else if (prev && [...els.profileSelect.options].some((o) => o.value === prev)) {
    els.profileSelect.value = prev;
  }

  if (status.profileMode === 'system') {
    els.profileHint.innerHTML = status.profileCloned
      ? 'Cloned copy is ready. You can keep normal Chrome closed or open — the bot uses its own copy under <code>auth/chrome-clones</code>.'
      : 'Selected profile is <strong>not cloned yet</strong>. Fully end <strong>chrome.exe</strong> in Task Manager, then click <strong>Clone Profile from Chrome</strong>.';
  } else {
    els.profileHint.textContent =
      'Using the dedicated AS Bot Chrome profile. Sign in once with Google; it will be remembered here.';
  }
}

function applyStatus(status) {
  if (!status) return;
  latestStatus = status;

  if (status.appVersion) {
    els.appVersion.textContent = `v${status.appVersion}`;
  }

  const usesDesktopWindow = status.browserMode === 'electron';
  els.profileGroup.classList.toggle('hidden', usesDesktopWindow);
  els.sessionGroup.classList.toggle('span-3', usesDesktopWindow);

  if (status.targetUrl) {
    els.targetUrl.href = status.targetUrl;
    if (document.activeElement !== els.targetInput) {
      els.targetInput.value = status.targetUrl;
    }
  }

  fillProfiles(status);

  renderRecordings(status.macro);
  renderSimulationTimer();
  if (document.activeElement !== els.recordingName && status.macro?.name) {
    els.recordingName.value = status.macro.name;
  }
  if (status.macro?.hasMacro) {
    els.macroHint.textContent = `${status.macro.recordings.length} saved test(s). The selected test is highlighted.`;
  } else {
    els.macroHint.textContent = 'Train a workflow, name it, then press Save.';
  }

  if (status.hasSession) {
    els.sessionPill.textContent = status.siteOpen
      ? usesDesktopWindow
        ? 'Signed in · OneSpace open'
        : 'Signed in · Chrome open'
      : 'Session ready';
    els.sessionPill.className = 'status-pill ok';
  } else if (status.siteOpen) {
    els.sessionPill.textContent = `${
      usesDesktopWindow ? 'OneSpace' : 'Chrome'
    } open — confirm after login`;
    els.sessionPill.className = 'status-pill pending';
  } else {
    els.sessionPill.textContent = 'No confirmed session';
    els.sessionPill.className = 'status-pill';
  }

  if (status.training && status.trainEndsAt) {
    startCountdown(status.trainEndsAt, 'Train');
  } else if (status.activityRunning && status.activityEndsAt) {
    startCountdown(status.activityEndsAt, 'Activity');
  } else if (status.suiteRunning) {
    clearCountdown();
    els.runPill.textContent = 'Running tests…';
    els.runPill.className = 'status-pill pending';
  } else {
    clearCountdown();
    els.runPill.textContent = 'Idle';
    els.runPill.className = 'status-pill';
  }

  const busy = Boolean(status.busy || status.suiteRunning || status.activityRunning || status.training);

  els.btnConfirmLogin.disabled = !status.siteOpen || busy;
  els.btnSaveLogin.disabled = busy;
  els.btnCloseSite.disabled = !status.siteOpen || busy;
  els.btnRunTests.disabled = busy;
  els.btnStartActivity.disabled = busy;
  els.btnStartTrain.disabled = busy;
  els.btnSaveRecording.disabled = busy || !status.macro?.activeId;
  els.activityRecordingSelect.disabled = busy || !status.macro?.recordings?.length;
  els.btnStopTests.disabled = !busy;
  els.durationSelect.disabled = busy;
  els.customMinutes.disabled = busy;
  els.trainSecondsSelect.disabled = busy;
  els.customTrainSeconds.disabled = busy;
  els.activityModeSelect.disabled = busy;
  els.progressClicks.disabled = busy;
  els.btnCaptureClick.disabled = busy;
  els.btnSaveSequence.disabled = busy;
  els.sequenceFrom.disabled = busy;
  els.sequenceTo.disabled = busy;
  els.sequenceStep.disabled = busy;
  els.sequenceTemplate.disabled = busy;
  els.sequenceKey.disabled = busy;
  els.targetInput.disabled = busy;
  els.btnApplyTarget.disabled = busy;
  els.profileSelect.disabled = busy || status.siteOpen;
  els.btnApplyProfile.disabled = busy || status.siteOpen;
  els.btnCloneProfile.disabled = busy || status.siteOpen || status.profileMode === 'bot';
}

async function refreshStatus() {
  const status = await window.asBot.getStatus();
  applyStatus(status);
}

els.durationSelect.addEventListener('change', () => {
  syncCustomVisibility();
  renderSimulationTimer();
});
els.customMinutes.addEventListener('input', renderSimulationTimer);
els.trainSecondsSelect.addEventListener('change', syncCustomVisibility);
syncCustomVisibility();

els.btnApplyTarget.addEventListener('click', async () => {
  const result = await window.asBot.setTargetUrl(els.targetInput.value);
  appendLog({
    time: new Date().toISOString(),
    level: result.ok ? 'success' : 'error',
    message: result.ok ? `Default target saved: ${result.targetUrl}` : result.error,
  });
  await refreshStatus();
});

els.targetUrl.addEventListener('click', async (event) => {
  event.preventDefault();
  const result = await window.asBot.openWebsite();
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  }
  await refreshStatus();
});

els.targetInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') els.btnApplyTarget.click();
});

els.btnApplyProfile.addEventListener('click', async () => {
  const result = await window.asBot.setProfile(els.profileSelect.value);
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  } else {
    appendLog({
      time: new Date().toISOString(),
      level: 'success',
      message: `Using profile: ${result.profile.label}`,
    });
  }
  await refreshStatus();
});

els.btnCloneProfile.addEventListener('click', async () => {
  await window.asBot.setProfile(els.profileSelect.value);
  appendLog({
    time: new Date().toISOString(),
    level: 'info',
    message: 'Cloning Chrome profile (Chrome must be fully closed)…',
  });
  const result = await window.asBot.cloneProfile();
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  } else {
    appendLog({
      time: new Date().toISOString(),
      level: 'success',
      message: `Clone ready: ${result.profile.name}`,
    });
  }
  await refreshStatus();
});

els.btnSaveLogin.addEventListener('click', async () => {
  const result = await window.asBot.startSaveLogin();
  if (!result.ok) appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  await refreshStatus();
});

els.btnConfirmLogin.addEventListener('click', async () => {
  const result = await window.asBot.confirmSaveLogin();
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  }
  await refreshStatus();
});

els.btnCloseSite.addEventListener('click', async () => {
  await window.asBot.closeWebsite();
  await refreshStatus();
});

els.btnScreenshots.addEventListener('click', () => {
  window.asBot.openScreenshots();
});

els.btnSaveRecording.addEventListener('click', async () => {
  const activeId = latestStatus?.macro?.activeId;
  if (!activeId) {
    appendLog({
      time: new Date().toISOString(),
      level: 'error',
      message: 'Train a workflow before saving its name.',
    });
    return;
  }
  const result = await window.asBot.renameRecording(activeId, els.recordingName.value);
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  }
  await refreshStatus();
});

els.activityRecordingSelect.addEventListener('change', async () => {
  if (!els.activityRecordingSelect.value) return;
  const chosen = latestStatus?.macro?.recordings?.find((recording) => recording.id === els.activityRecordingSelect.value);
  if (chosen?.kind === 'sequence') els.activityModeSelect.value = 'sequence';
  else if (chosen && els.activityModeSelect.value === 'sequence') els.activityModeSelect.value = 'macro';
  syncActivityMode();
  const result = await window.asBot.selectRecording(els.activityRecordingSelect.value);
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
  }
  await refreshStatus();
});

els.btnStartTrain.addEventListener('click', async () => {
  const seconds = selectedTrainSeconds();
  const name = els.recordingName.value.trim();
  applyStatus({
    ...(await window.asBot.getStatus()),
    busy: true,
    training: true,
    trainEndsAt: Date.now() + seconds * 1000,
  });
  const result = await window.asBot.startTrain({ seconds, name });
  if (!result.ok) {
    appendLog({
      time: new Date().toISOString(),
      level: 'error',
      message: result.error || result.summary?.reason || 'Training failed',
    });
  } else {
    els.activityModeSelect.value = 'macro';
    appendLog({
      time: new Date().toISOString(),
      level: 'success',
      message: 'Workflow recorded. Activity is now set to replay your macro.',
    });
  }
  await refreshStatus();
});

els.btnStartActivity.addEventListener('click', async () => {
  const durationMinutes = selectedDurationMinutes();
  const selectedMode = els.activityModeSelect.value;
  const mode = selectedMode === 'macro' || selectedMode === 'sequence' ? selectedMode : 'explore';
  if (mode === 'explore') {
    appendLog({
      time: new Date().toISOString(),
      level: 'warn',
      message: 'Random exploration selected. Choose “Replay my recorded workflow” to repeat training.',
    });
  }
  applyStatus({
    ...(await window.asBot.getStatus()),
    busy: true,
    activityRunning: true,
    activityEndsAt: Date.now() + durationMinutes * 60 * 1000,
  });
  const result = await window.asBot.runActivity({
    durationMinutes,
    mode,
    progress: mode === 'macro' && els.progressClicks.checked,
    recordingId: mode === 'explore' ? null : els.activityRecordingSelect.value,
  });
  if (!result.ok) {
    appendLog({
      time: new Date().toISOString(),
      level: 'error',
      message: result.error || result.summary?.reason || 'Activity failed',
    });
  }
  await refreshStatus();
});

els.btnRunTests.addEventListener('click', async () => {
  const loop = els.loopTests.checked;
  const maxLoops = Number(els.maxLoops.value) || 1;
  applyStatus({
    ...(await window.asBot.getStatus()),
    busy: true,
    suiteRunning: true,
  });
  const result = await window.asBot.runTests({ loop, maxLoops });
  if (!result.ok) {
    appendLog({
      time: new Date().toISOString(),
      level: 'error',
      message: result.error || 'One or more checks failed',
    });
  }
  await refreshStatus();
});

els.btnStopTests.addEventListener('click', async () => {
  await window.asBot.stopTests();
  await refreshStatus();
});

function bindAccordion(toggle, body) {
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
    body.hidden = open;
    toggle.closest('.accordion')?.classList.toggle('collapsed', open);
  });
}

function syncActivityMode() {
  const mode = els.activityModeSelect.value;
  els.sequenceFields.classList.toggle('hidden', mode !== 'sequence');
  els.progressWrap.classList.toggle('hidden', mode !== 'macro');
}

bindAccordion(document.getElementById('targetToggle'), document.getElementById('targetBody'));
bindAccordion(document.getElementById('sessionToggle'), document.getElementById('sessionBody'));
els.activityModeSelect.addEventListener('change', syncActivityMode);
syncActivityMode();

els.btnCaptureClick.addEventListener('click', async () => {
  els.btnCaptureClick.disabled = true;
  els.sequenceClickHint.textContent = 'Click the starting cell in OneSpace…';
  const result = await window.asBot.captureClick();
  els.btnCaptureClick.disabled = Boolean(latestStatus?.busy);
  if (!result.ok) {
    els.sequenceClickHint.textContent = result.error;
    return;
  }
  pendingStartClick = result.click;
  els.sequenceClickHint.textContent = 'Starting click captured. Save the sequence, then run Programmed sequence.';
});

els.btnSaveSequence.addEventListener('click', async () => {
  const result = await window.asBot.saveSequence({
    name: els.recordingName.value,
    start: Number(els.sequenceFrom.value),
    end: Number(els.sequenceTo.value),
    step: Number(els.sequenceStep.value),
    template: els.sequenceTemplate.value,
    keys: [els.sequenceKey.value],
    startClick: pendingStartClick,
  });
  if (!result.ok) {
    appendLog({ time: new Date().toISOString(), level: 'error', message: result.error });
    return;
  }
  els.activityModeSelect.value = 'sequence';
  syncActivityMode();
  await refreshStatus();
});

els.logFilter.addEventListener('change', () => {
  logFilter = els.logFilter.value;
  for (const row of els.log.children) {
    row.hidden = logFilter !== 'all' && row.dataset.category !== logFilter;
  }
});

els.btnClearLog.addEventListener('click', () => {
  window.asBot.clearLogs();
});

window.asBot.onLog(appendLog);
window.asBot.onStatus(applyStatus);
window.asBot.onLogsCleared(() => {
  els.log.innerHTML = '';
});

(async () => {
  const existing = await window.asBot.getLogs();
  existing.forEach(appendLog);
  await refreshStatus();
})();
