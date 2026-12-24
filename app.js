import {
  DURATION_TO_FRAMES,
  buildDownloadFilename,
  checkHealth,
  clearAllVideos,
  deleteVideoRecord,
  enhancePrompt,
  generateRemoteVideo,
  getBackendConfig,
  getDraftPrompt,
  getHistoryMetadata,
  getPreferences,
  getTotalStorageBytes,
  getVideoBlob,
  normalizeBaseUrl,
  saveBackendConfig,
  saveDraftPrompt,
  savePreferences,
  saveVideoRecord
} from './api.js';

const MAX_PROMPT_LENGTH = 1000;

const STATUS_LABELS = Object.freeze({
  queued: 'Queued…',
  waiting_for_gpu: 'Waiting for GPU…',
  running: 'Generating on Colab…',
  downloading: 'Downloading clip…'
});

const els = {
  installBtn: document.getElementById('install-pwa-btn'),
  backendSettingsBtn: document.getElementById('backend-settings-btn'),
  backendStatusDot: document.getElementById('backend-status-dot'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  themeIconSun: document.getElementById('theme-icon-sun'),
  themeIconMoon: document.getElementById('theme-icon-moon'),

  backendSettingsPanel: document.getElementById('backend-settings-panel'),
  backendSettingsForm: document.getElementById('backend-settings-form'),
  backendUrlInput: document.getElementById('backend-url-input'),
  backendKeyInput: document.getElementById('backend-key-input'),
  backendSaveTestBtn: document.getElementById('backend-save-test-btn'),
  backendCloseBtn: document.getElementById('backend-close-btn'),
  backendStatusText: document.getElementById('backend-status-text'),

  form: document.getElementById('prompt-form'),
  promptInput: document.getElementById('prompt-input'),
  enhanceBtn: document.getElementById('enhance-btn'),
  enhanceBtnLabel: document.getElementById('enhance-btn-label'),
  charCount: document.getElementById('char-count'),
  suggestionChips: document.querySelectorAll('.suggestion-chip'),
  aspectButtons: document.querySelectorAll('[data-aspect]'),
  durationButtons: document.querySelectorAll('[data-duration]'),
  generateBtn: document.getElementById('generate-btn'),
  generateBtnLabel: document.getElementById('generate-btn-label'),
  generateIconIdle: document.getElementById('generate-icon-idle'),
  generateTallyDot: document.getElementById('generate-tally-dot'),
  cancelBtn: document.getElementById('cancel-btn'),
  formHint: document.getElementById('form-hint'),

  stageSection: document.getElementById('stage-section'),
  stageStatusMeta: document.getElementById('stage-status-meta'),
  stageViewport: document.getElementById('stage-viewport'),
  stageEmpty: document.getElementById('stage-empty'),
  stageRendering: document.getElementById('stage-rendering'),
  renderStatusText: document.getElementById('render-status-text'),
  renderPercent: document.getElementById('render-percent'),
  renderProgressbar: document.getElementById('render-progressbar'),
  renderProgressFill: document.getElementById('render-progress-fill'),
  activeVideo: document.getElementById('active-video'),
  stageDetails: document.getElementById('stage-details'),
  activeVideoPrompt: document.getElementById('active-video-prompt'),
  activeVideoMeta: document.getElementById('active-video-meta'),
  downloadActiveBtn: document.getElementById('download-active-btn'),
  reusePromptBtn: document.getElementById('reuse-prompt-btn'),
  deleteActiveBtn: document.getElementById('delete-active-btn'),

  historyCount: document.getElementById('history-count'),
  storageUsage: document.getElementById('storage-usage'),
  clearHistoryBtn: document.getElementById('clear-history-btn'),
  historyEmpty: document.getElementById('history-empty'),
  historyList: document.getElementById('history-list'),

  toast: document.getElementById('toast')
};

const state = {
  history: [],
  activeId: null,
  activeObjectUrl: null,
  aspect: '16:9',
  duration: 4,
  theme: 'auto',
  isGenerating: false,
  isEnhancing: false,
  currentStageStatus: 'queued',
  generationStartedAt: 0,
  elapsedTimer: null,
  abortController: null,
  deferredInstallPrompt: null,
  clearConfirmTimer: null,
  toastTimer: null
};

/* ==========================================================================
   Formatting Helpers
   ========================================================================== */

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatRelativeTime(timestamp) {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  });
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 3000);
}

function setHint(message, isError = false) {
  els.formHint.classList.toggle('is-error', isError);
  els.formHint.innerHTML = '';
  const left = document.createElement('span');
  left.textContent = message;
  const right = document.createElement('span');
  right.textContent = 'Ctrl + Enter';
  els.formHint.append(left, right);
}

/* ==========================================================================
   Theme, Backend Settings & PWA Setup
   ========================================================================== */

function getEffectiveTheme() {
  if (state.theme === 'light' || state.theme === 'dark') {
    return state.theme;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(themePref) {
  state.theme = themePref;
  const root = document.documentElement;

  if (themePref === 'light' || themePref === 'dark') {
    root.setAttribute('data-theme', themePref);
  } else {
    root.removeAttribute('data-theme');
  }

  const effective = getEffectiveTheme();
  els.themeIconSun.toggleAttribute('hidden', effective !== 'dark');
  els.themeIconMoon.toggleAttribute('hidden', effective === 'dark');
  els.themeToggleBtn.setAttribute(
    'aria-label',
    effective === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
  );
}

function setSettingsOpen(isOpen) {
  els.backendSettingsPanel.hidden = !isOpen;
  els.backendSettingsBtn.setAttribute('aria-expanded', String(isOpen));
}

function setBackendStatus(text, statusState = 'idle') {
  els.backendStatusText.textContent = text;
  if (statusState === 'ok' || statusState === 'error') {
    els.backendStatusText.dataset.state = statusState;
    els.backendStatusDot.dataset.state = statusState;
  } else {
    delete els.backendStatusText.dataset.state;
    delete els.backendStatusDot.dataset.state;
  }
}

function loadBackendSettingsUi() {
  const { baseUrl, apiKey } = getBackendConfig();
  els.backendUrlInput.value = baseUrl;
  els.backendKeyInput.value = apiKey;

  if (baseUrl && apiKey) {
    setBackendStatus('Configured — click Save & Test', 'idle');
  } else if (baseUrl) {
    setBackendStatus('API key missing', 'idle');
  } else {
    setBackendStatus('Not configured', 'idle');
  }
}

async function handleSaveAndTestBackend(event) {
  event.preventDefault();

  const normalizedUrl = normalizeBaseUrl(els.backendUrlInput.value);
  const apiKey = els.backendKeyInput.value.trim();

  els.backendUrlInput.value = normalizedUrl;
  saveBackendConfig({ baseUrl: normalizedUrl, apiKey });

  if (!normalizedUrl) {
    setBackendStatus('Enter a backend URL', 'error');
    showToast('Please enter your Cloudflare tunnel URL');
    els.backendUrlInput.focus();
    return;
  }

  els.backendSaveTestBtn.disabled = true;
  els.backendSaveTestBtn.textContent = 'Testing…';
  setBackendStatus('Checking /health…', 'idle');

  try {
    const health = await checkHealth(normalizedUrl);
    const count = health.queued_or_running;
    const queueLabel = count === 0 ? 'idle (0 active)' : `${count} queued/running`;

    if (!apiKey) {
      setBackendStatus(`Reachable · ${queueLabel} (API key missing)`, 'ok');
      showToast('Backend reachable — add API key to generate');
    } else {
      setBackendStatus(`Connected · ${queueLabel}`, 'ok');
      showToast(`Connected to Colab backend (${queueLabel})`);
    }
  } catch (err) {
    const message = err?.message || 'Could not reach backend.';
    setBackendStatus(message, 'error');
    showToast(message);
  } finally {
    els.backendSaveTestBtn.disabled = false;
    els.backendSaveTestBtn.textContent = 'Save & Test';
  }
}

function initPwa() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Service worker registration requires HTTPS or localhost; fail silently otherwise
      });
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    els.installBtn.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    els.installBtn.hidden = true;
    showToast('Senpai Videos installed');
  });

  els.installBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    if (choice && choice.outcome === 'accepted') {
      els.installBtn.hidden = true;
    }
  });
}

/* ==========================================================================
   Composer Controls & Remote Progress HUD
   ========================================================================== */

function updateCharCount() {
  const maxLen = Number(els.promptInput.maxLength) || MAX_PROMPT_LENGTH;
  const len = els.promptInput.value.length;
  els.charCount.textContent = `${len} / ${maxLen}`;
}

function setAspect(aspect) {
  const valid = ['16:9', '9:16', '1:1'].includes(aspect) ? aspect : '16:9';
  state.aspect = valid;
  els.aspectButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.aspect === valid));
  });
  if (!state.activeId && !state.isGenerating) {
    els.stageViewport.dataset.aspect = valid;
  }
  savePreferences({ aspect: valid });
}

function setDuration(duration) {
  const num = Number(duration);
  const clamped = DURATION_TO_FRAMES[num] ? num : num >= 5 ? 5 : 4;
  state.duration = clamped;
  els.durationButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.duration) === clamped));
  });
  savePreferences({ duration: clamped });
}

function getElapsedFormatted() {
  if (!state.generationStartedAt) return '0:00';
  const elapsedSec = Math.floor((Date.now() - state.generationStartedAt) / 1000);
  return formatDuration(elapsedSec);
}

function refreshGenerationHud() {
  const label = STATUS_LABELS[state.currentStageStatus] || 'Generating on Colab…';
  const elapsed = getElapsedFormatted();
  els.renderStatusText.textContent = label;
  els.renderPercent.textContent = elapsed;
  els.generateBtnLabel.textContent = `${label} ${elapsed}`;
  els.stageStatusMeta.textContent = label.replace(/…$/, '');
}

function startElapsedTimer() {
  stopElapsedTimer();
  state.generationStartedAt = Date.now();
  refreshGenerationHud();
  state.elapsedTimer = setInterval(refreshGenerationHud, 1000);
}

function stopElapsedTimer() {
  if (state.elapsedTimer) {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }
  state.generationStartedAt = 0;
}

function setGenerationStatus(statusKey) {
  state.currentStageStatus = statusKey || 'queued';
  refreshGenerationHud();
}

function setGeneratingUi(active) {
  state.isGenerating = active;
  els.generateBtn.disabled = active;
  els.promptInput.disabled = active;
  els.enhanceBtn.disabled = active || state.isEnhancing;
  els.generateIconIdle.toggleAttribute('hidden', active);
  els.generateTallyDot.hidden = !active;
  els.cancelBtn.hidden = !active;
  els.aspectButtons.forEach((btn) => {
    btn.disabled = active;
  });
  els.durationButtons.forEach((btn) => {
    btn.disabled = active;
  });
  els.suggestionChips.forEach((btn) => {
    btn.disabled = active;
  });

  if (active) {
    state.currentStageStatus = 'queued';
    els.stageEmpty.hidden = true;
    els.activeVideo.hidden = true;
    els.stageDetails.hidden = true;
    els.stageRendering.hidden = false;
    els.stageViewport.dataset.aspect = state.aspect;
    els.renderProgressbar.classList.add('is-indeterminate');
    els.renderProgressFill.style.width = '';
    startElapsedTimer();
  } else {
    stopElapsedTimer();
    els.generateBtnLabel.textContent = 'Generate video';
    els.stageRendering.hidden = true;
  }
}

function setEnhancingUi(active) {
  state.isEnhancing = active;
  els.enhanceBtn.disabled = active || state.isGenerating;
  els.enhanceBtn.classList.toggle('is-loading', active);
  els.enhanceBtn.setAttribute('aria-busy', String(active));
  els.enhanceBtnLabel.textContent = active ? 'Enhancing…' : 'Enhance';
  els.generateBtn.disabled = active || state.isGenerating;
  els.promptInput.disabled = active || state.isGenerating;
}

/* ==========================================================================
   Dedicated Video Stage & Direct Download
   ========================================================================== */

function revokeActiveUrl() {
  if (state.activeObjectUrl) {
    URL.revokeObjectURL(state.activeObjectUrl);
    state.activeObjectUrl = null;
  }
}

function showEmptyStage() {
  revokeActiveUrl();
  state.activeId = null;
  els.activeVideo.pause();
  els.activeVideo.removeAttribute('src');
  els.activeVideo.load();
  els.activeVideo.hidden = true;
  els.stageRendering.hidden = true;
  els.stageDetails.hidden = true;
  els.stageEmpty.hidden = false;
  els.stageViewport.dataset.aspect = state.aspect;
  els.stageStatusMeta.textContent = 'Ready';
  renderHistory();
}

async function selectVideo(id, { autoplay = false, scrollIntoView = false } = {}) {
  const record = state.history.find((item) => item.id === id);
  if (!record) {
    showEmptyStage();
    return;
  }

  const blob = await getVideoBlob(id);
  if (!blob) {
    showToast('Video file missing from local storage');
    return;
  }

  revokeActiveUrl();
  const objectUrl = URL.createObjectURL(blob);
  state.activeId = id;
  state.activeObjectUrl = objectUrl;

  els.stageViewport.dataset.aspect = record.aspect || '16:9';
  els.stageEmpty.hidden = true;
  els.stageRendering.hidden = true;
  els.activeVideo.hidden = false;
  els.stageDetails.hidden = false;

  els.activeVideo.src = objectUrl;
  els.activeVideo.poster = record.thumbnailDataUrl || '';
  els.activeVideo.load();

  if (autoplay) {
    els.activeVideo.play().catch(() => {
      // Autoplay may be blocked by mobile browser policy; user can tap native play
    });
  }

  const formatLabel = (record.mimeType || 'video/mp4').includes('webm') ? 'WebM' : 'MP4';
  const durationLabel = record.num_frames
    ? `${record.duration}s (${record.num_frames}f)`
    : `${record.duration}s`;

  els.activeVideoPrompt.textContent = record.prompt;
  els.activeVideoMeta.innerHTML = '';

  const metaParts = [
    record.aspect,
    durationLabel,
    formatBytes(record.size),
    formatLabel,
    record.seed !== null && record.seed !== undefined ? `Seed ${record.seed}` : record.themeName
  ].filter(Boolean);

  metaParts.forEach((part, index) => {
    if (index > 0) {
      const sep = document.createElement('span');
      sep.className = 'meta-sep';
      sep.textContent = '·';
      els.activeVideoMeta.appendChild(sep);
    }
    const span = document.createElement('span');
    span.textContent = part;
    els.activeVideoMeta.appendChild(span);
  });

  els.stageStatusMeta.textContent =
    record.width && record.height ? `${record.width}×${record.height}` : record.aspect || 'Ready';
  renderHistory();

  if (scrollIntoView) {
    els.stageSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

async function downloadVideoById(id) {
  const record = state.history.find((item) => item.id === id);
  if (!record) return;

  const blob = await getVideoBlob(id);
  if (!blob) {
    showToast('Could not locate video file locally');
    return;
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildDownloadFilename(record.prompt, record.mimeType || 'video/mp4');
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast(`Downloading ${link.download}`);
}

async function removeVideoById(id) {
  state.history = await deleteVideoRecord(id);

  if (state.activeId === id) {
    if (state.history.length > 0) {
      await selectVideo(state.history[0].id);
    } else {
      showEmptyStage();
    }
  } else {
    renderHistory();
  }

  showToast('Removed from local history');
}

/* ==========================================================================
   History Rendering
   ========================================================================== */

function renderHistory() {
  const totalCount = state.history.length;
  els.historyCount.textContent = String(totalCount);
  els.storageUsage.textContent = `${formatBytes(getTotalStorageBytes(state.history))} local`;
  els.clearHistoryBtn.hidden = totalCount === 0;
  els.historyEmpty.hidden = totalCount > 0;

  els.historyList.innerHTML = '';

  const fragment = document.createDocumentFragment();

  for (const item of state.history) {
    const card = document.createElement('article');
    card.className = `history-item${item.id === state.activeId ? ' is-active' : ''}`;
    card.setAttribute('role', 'listitem');
    card.dataset.id = item.id;

    // Thumbnail play button
    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'history-thumb-btn';
    thumbBtn.setAttribute('aria-label', `Play video: ${item.prompt}`);
    thumbBtn.addEventListener('click', () => {
      selectVideo(item.id, { autoplay: true, scrollIntoView: true });
    });

    if (item.thumbnailDataUrl) {
      const img = document.createElement('img');
      img.className = 'history-thumb';
      img.src = item.thumbnailDataUrl;
      img.alt = '';
      img.loading = 'lazy';
      thumbBtn.appendChild(img);
    }

    const playBadge = document.createElement('span');
    playBadge.className = 'history-play-badge';
    playBadge.setAttribute('aria-hidden', 'true');
    playBadge.innerHTML =
      '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="7,5 19,12 7,19"/></svg>';

    const durBadge = document.createElement('span');
    durBadge.className = 'history-duration';
    durBadge.textContent = formatDuration(item.duration);

    thumbBtn.append(playBadge, durBadge);

    // Content column
    const content = document.createElement('div');
    content.className = 'history-content';

    const promptBtn = document.createElement('button');
    promptBtn.type = 'button';
    promptBtn.className = 'history-prompt';
    promptBtn.textContent = item.prompt;
    promptBtn.addEventListener('click', () => {
      selectVideo(item.id, { autoplay: true, scrollIntoView: true });
    });

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const seedPart =
      item.seed !== null && item.seed !== undefined ? ` · Seed ${item.seed}` : '';
    meta.textContent = `${item.aspect} · ${formatBytes(item.size)}${seedPart} · ${formatRelativeTime(item.createdAt)}`;

    const actions = document.createElement('div');
    actions.className = 'history-item-actions';

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'mini-btn';
    dlBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3v12" />
        <path d="m7 11 5 5 5-5" />
        <path d="M5 20h14" />
      </svg>
      <span>Download</span>
    `;
    dlBtn.addEventListener('click', () => downloadVideoById(item.id));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn mini-btn-danger';
    delBtn.setAttribute('aria-label', `Delete video: ${item.prompt}`);
    delBtn.title = 'Delete';
    delBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="M19 6l-1 14H6L5 6" />
      </svg>
    `;
    delBtn.addEventListener('click', () => removeVideoById(item.id));

    actions.append(dlBtn, delBtn);
    content.append(promptBtn, meta, actions);
    card.append(thumbBtn, content);
    fragment.appendChild(card);
  }

  els.historyList.appendChild(fragment);
}

/* ==========================================================================
   Remote Wan 2.1 Generation Flow
   ========================================================================== */

async function restorePreviousStage() {
  if (state.activeId) {
    await selectVideo(state.activeId);
  } else {
    showEmptyStage();
  }
}

async function handleEnhancePrompt() {
  if (state.isEnhancing || state.isGenerating) return;

  const rawPrompt = els.promptInput.value.trim();
  if (!rawPrompt) {
    setHint('Enter a prompt before enhancing.', true);
    showToast('Enter a prompt first');
    els.promptInput.focus();
    return;
  }

  const { baseUrl, apiKey } = getBackendConfig();
  if (!baseUrl || !apiKey) {
    setSettingsOpen(true);
    setBackendStatus(
      !baseUrl ? 'Enter your Colab tunnel URL' : 'Enter your X-API-Key',
      'error'
    );
    setHint('Configure your Colab backend URL and API key in Settings.', true);
    showToast('Set your Colab backend URL and API key first');
    (!baseUrl ? els.backendUrlInput : els.backendKeyInput).focus();
    return;
  }

  setHint('Enhancing prompt on Colab…');
  setEnhancingUi(true);

  try {
    const enhanced = await enhancePrompt(rawPrompt, { baseUrl, apiKey });
    const maxLen = Number(els.promptInput.maxLength) || MAX_PROMPT_LENGTH;
    const trimmed = enhanced.slice(0, maxLen).trim();

    els.promptInput.value = trimmed;
    updateCharCount();
    saveDraftPrompt(trimmed);
    setHint('Prompt enhanced. Ready to generate.');
    showToast(
      enhanced.length > maxLen
        ? `Prompt enhanced (trimmed to ${maxLen} chars)`
        : 'Prompt enhanced'
    );
  } catch (err) {
    const message = err?.message || 'Unable to enhance prompt.';
    setHint(message, true);
    showToast(message);

    if (err?.code === 'UNAUTHORIZED') {
      setBackendStatus('Unauthorized (401) — check API key', 'error');
      setSettingsOpen(true);
      els.backendKeyInput.focus();
    } else if (err?.code === 'NETWORK') {
      setBackendStatus('Tunnel offline or unreachable', 'error');
    }
  } finally {
    setEnhancingUi(false);
    if (!els.backendSettingsPanel.hidden && document.activeElement === els.backendKeyInput) {
      return;
    }
    els.promptInput.focus();
  }
}

async function handleGenerate(event) {
  event.preventDefault();
  if (state.isGenerating || state.isEnhancing) return;

  const prompt = els.promptInput.value.trim();
  if (!prompt) {
    setHint('Please enter a prompt before generating.', true);
    els.promptInput.focus();
    return;
  }

  const { baseUrl, apiKey } = getBackendConfig();
  if (!baseUrl || !apiKey) {
    setSettingsOpen(true);
    setBackendStatus(
      !baseUrl ? 'Enter your Colab tunnel URL' : 'Enter your X-API-Key',
      'error'
    );
    setHint('Configure your Colab backend URL and API key in Settings.', true);
    showToast('Set your Colab backend URL and API key first');
    (!baseUrl ? els.backendUrlInput : els.backendKeyInput).focus();
    return;
  }

  setHint('Submitting job to Wan 2.1 on Colab…');
  setGeneratingUi(true);

  const controller = new AbortController();
  state.abortController = controller;

  try {
    const result = await generateRemoteVideo({
      prompt,
      aspect: state.aspect,
      duration: state.duration,
      baseUrl,
      apiKey,
      onStatus: (statusPayload) => {
        const statusKey = statusPayload?.status || 'queued';
        setGenerationStatus(statusKey);
        const statusLabel = STATUS_LABELS[statusKey] || 'Generating on Colab…';
        setHint(`${statusLabel} Polling every 5s.`);
      },
      signal: controller.signal
    });

    const id = result.jobId || `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const metadata = {
      id,
      prompt,
      aspect: result.aspect,
      duration: result.duration,
      num_frames: result.num_frames,
      width: result.width,
      height: result.height,
      seed: result.seed,
      mimeType: result.mimeType,
      size: result.blob.size,
      thumbnailDataUrl: result.thumbnailDataUrl,
      createdAt: Date.now()
    };

    state.history = await saveVideoRecord(metadata, result.blob);
    saveDraftPrompt('');
    setGeneratingUi(false);
    setBackendStatus('Connected', 'ok');
    setHint('Saved locally on this device.');

    await selectVideo(id, { autoplay: true, scrollIntoView: false });
    showToast('Video ready and saved to history');
  } catch (err) {
    setGeneratingUi(false);

    if (err && err.name === 'AbortError') {
      setHint('Generation cancelled.');
      showToast('Generation cancelled');
      await restorePreviousStage();
      return;
    }

    const message = err?.message || 'Unable to generate video from backend.';
    setHint(message, true);
    showToast(message);

    if (err?.code === 'UNAUTHORIZED') {
      setBackendStatus('Unauthorized (401) — check API key', 'error');
      setSettingsOpen(true);
      els.backendKeyInput.focus();
    } else if (err?.code === 'NETWORK') {
      setBackendStatus('Tunnel offline or unreachable', 'error');
    }

    await restorePreviousStage();
  } finally {
    state.abortController = null;
  }
}

/* ==========================================================================
   Event Wiring & Bootstrap
   ========================================================================== */

function bindEvents() {
  els.backendSettingsBtn.addEventListener('click', () => {
    const isCurrentlyHidden = els.backendSettingsPanel.hidden;
    setSettingsOpen(isCurrentlyHidden);
    if (isCurrentlyHidden) {
      els.backendUrlInput.focus();
    }
  });

  els.backendCloseBtn.addEventListener('click', () => {
    setSettingsOpen(false);
  });

  els.backendSettingsForm.addEventListener('submit', handleSaveAndTestBackend);

  els.themeToggleBtn.addEventListener('click', () => {
    const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    savePreferences({ theme: next });
  });

  els.promptInput.addEventListener('input', () => {
    updateCharCount();
    saveDraftPrompt(els.promptInput.value);
    if (els.formHint.classList.contains('is-error')) {
      setHint('Saved locally on this device.');
    }
  });

  els.promptInput.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      els.form.requestSubmit();
    }
  });

  els.enhanceBtn.addEventListener('click', handleEnhancePrompt);

  els.suggestionChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const sample = chip.dataset.prompt || '';
      els.promptInput.value = sample;
      updateCharCount();
      saveDraftPrompt(sample);
      els.promptInput.focus();
      setHint('Saved locally on this device.');
    });
  });

  els.aspectButtons.forEach((btn) => {
    btn.addEventListener('click', () => setAspect(btn.dataset.aspect));
  });

  els.durationButtons.forEach((btn) => {
    btn.addEventListener('click', () => setDuration(btn.dataset.duration));
  });

  els.form.addEventListener('submit', handleGenerate);

  els.cancelBtn.addEventListener('click', () => {
    if (state.abortController) {
      state.abortController.abort();
    }
  });

  els.downloadActiveBtn.addEventListener('click', () => {
    if (state.activeId) {
      downloadVideoById(state.activeId);
    }
  });

  els.reusePromptBtn.addEventListener('click', () => {
    const record = state.history.find((item) => item.id === state.activeId);
    if (!record) return;
    els.promptInput.value = record.prompt;
    updateCharCount();
    saveDraftPrompt(record.prompt);
    els.promptInput.focus();
    showToast('Prompt loaded into editor');
  });

  els.deleteActiveBtn.addEventListener('click', () => {
    if (state.activeId) {
      removeVideoById(state.activeId);
    }
  });

  els.clearHistoryBtn.addEventListener('click', async () => {
    if (!els.clearHistoryBtn.classList.contains('is-confirming')) {
      els.clearHistoryBtn.classList.add('is-confirming');
      els.clearHistoryBtn.textContent = 'Confirm clear?';
      clearTimeout(state.clearConfirmTimer);
      state.clearConfirmTimer = setTimeout(() => {
        els.clearHistoryBtn.classList.remove('is-confirming');
        els.clearHistoryBtn.textContent = 'Clear all';
      }, 4000);
      return;
    }

    clearTimeout(state.clearConfirmTimer);
    els.clearHistoryBtn.classList.remove('is-confirming');
    els.clearHistoryBtn.textContent = 'Clear all';

    state.history = await clearAllVideos();
    showEmptyStage();
    showToast('Cleared all local videos');
  });
}

async function init() {
  initPwa();
  bindEvents();
  loadBackendSettingsUi();

  const prefs = getPreferences();
  applyTheme(prefs.theme || 'auto');
  setAspect(prefs.aspect || '16:9');
  setDuration(prefs.duration || 4);

  const draft = getDraftPrompt();
  if (draft) {
    els.promptInput.value = draft;
  }
  updateCharCount();

  state.history = getHistoryMetadata();
  renderHistory();

  if (state.history.length > 0) {
    await selectVideo(state.history[0].id);
  } else {
    showEmptyStage();
  }
}

init();
