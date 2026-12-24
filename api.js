/**
 * Wan 2.1 Colab FastAPI backend client + local storage re-exports for Senpai Videos.
 * Supports async submit -> poll -> authenticated MP4 blob download to avoid
 * Cloudflare Quick Tunnel's 125s Error 524 request timeout.
 */

import * as storage from './storage.js';

export {
  clearAllVideos,
  deleteVideoRecord,
  getDraftPrompt,
  getHistoryMetadata,
  getPreferences,
  getTotalStorageBytes,
  getVideoBlob,
  saveDraftPrompt,
  savePreferences,
  saveVideoRecord
} from './storage.js';

const BACKEND_URL_KEY = 'senpai_videos_backend_url_v1';
const BACKEND_KEY_KEY = 'senpai_videos_backend_api_key_v1';

export const POLL_INTERVAL_MS = 5000;
export const DEFAULT_INFERENCE_STEPS = 40;
export const DEFAULT_GUIDANCE_SCALE = 6.0;

export const ASPECT_RESOLUTIONS = Object.freeze({
  '16:9': { width: 832, height: 480 },
  '9:16': { width: 480, height: 832 },
  '1:1': { width: 640, height: 640 }
});

// 16 fps Wan 2.1 frame counts (num_frames - 1 divisible by 4)
export const DURATION_TO_FRAMES = Object.freeze({
  3: 49,
  4: 65,
  5: 81
});

export class ApiError extends Error {
  constructor(message, { code = 'API_ERROR', status = null, cause = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

export function getBackendConfig() {
  try {
    return {
      baseUrl: normalizeBaseUrl(window.localStorage.getItem(BACKEND_URL_KEY) || ''),
      apiKey: (window.localStorage.getItem(BACKEND_KEY_KEY) || '').trim()
    };
  } catch {
    return { baseUrl: '', apiKey: '' };
  }
}

export function saveBackendConfig({ baseUrl, apiKey }) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const cleanKey = String(apiKey || '').trim();

  try {
    if (cleanUrl) {
      window.localStorage.setItem(BACKEND_URL_KEY, cleanUrl);
    } else {
      window.localStorage.removeItem(BACKEND_URL_KEY);
    }

    if (cleanKey) {
      window.localStorage.setItem(BACKEND_KEY_KEY, cleanKey);
    } else {
      window.localStorage.removeItem(BACKEND_KEY_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }

  return { baseUrl: cleanUrl, apiKey: cleanKey };
}

export function getGenerationParams(aspect = '16:9', duration = 4) {
  const dims = ASPECT_RESOLUTIONS[aspect] || ASPECT_RESOLUTIONS['16:9'];
  const durNum = Number(duration);
  const normalizedDuration = DURATION_TO_FRAMES[durNum] ? durNum : 4;
  const num_frames = DURATION_TO_FRAMES[normalizedDuration];

  return {
    aspect: ASPECT_RESOLUTIONS[aspect] ? aspect : '16:9',
    duration: normalizedDuration,
    width: dims.width,
    height: dims.height,
    num_frames,
    num_inference_steps: DEFAULT_INFERENCE_STEPS,
    guidance_scale: DEFAULT_GUIDANCE_SCALE
  };
}

function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Request aborted', 'AbortError'));
      return;
    }

    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Request aborted', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function parseErrorDetail(response) {
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      if (typeof data?.detail === 'string') return data.detail;
      if (typeof data?.error === 'string') return data.error;
      if (typeof data?.message === 'string') return data.message;
    } else {
      const text = (await response.text()).trim();
      if (text) return text.slice(0, 180);
    }
  } catch {
    // Fall back to HTTP status text
  }
  return response.statusText || `HTTP ${response.status}`;
}

async function safeFetch(url, options = {}) {
  try {
    return await fetch(url, options);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'Unable to reach backend. Check that your Colab server and Cloudflare tunnel are running.',
      { code: 'NETWORK', cause: err }
    );
  }
}

async function ensureOk(response) {
  if (response.ok) return response;

  const detail = await parseErrorDetail(response);

  if (response.status === 401 || response.status === 403) {
    throw new ApiError('Invalid API key (401). Check your Backend Settings.', {
      code: 'UNAUTHORIZED',
      status: response.status
    });
  }

  throw new ApiError(`Backend error (${response.status}): ${detail}`, {
    code: 'HTTP_ERROR',
    status: response.status
  });
}

/**
 * GET /health (no X-API-Key header required)
 * Expected response: { ok: true, queued_or_running: number }
 */
export async function checkHealth(baseUrl, { signal } = {}) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  if (!cleanUrl) {
    throw new ApiError('Please enter your Colab backend URL first.', {
      code: 'CONFIG_MISSING'
    });
  }

  let parsed;
  try {
    parsed = new URL(cleanUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Unsupported protocol');
    }
  } catch {
    throw new ApiError('Backend URL must start with https:// or http://.', {
      code: 'INVALID_URL'
    });
  }

  const response = await safeFetch(`${cleanUrl}/health`, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    signal
  });

  await ensureOk(response);

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new ApiError('Backend /health returned an invalid JSON response.', {
      code: 'INVALID_RESPONSE',
      cause: err
    });
  }

  if (!data || data.ok !== true) {
    throw new ApiError('Backend reported unhealthy status.', {
      code: 'UNHEALTHY'
    });
  }

  return {
    ok: true,
    queued_or_running: Number(data.queued_or_running) || 0
  };
}

/**
 * POST /generate (requires X-API-Key)
 */
export async function submitGeneration({
  baseUrl,
  apiKey,
  prompt,
  aspect = '16:9',
  duration = 4,
  signal
}) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const cleanKey = String(apiKey || '').trim();

  if (!cleanUrl || !cleanKey) {
    throw new ApiError('Configure your backend URL and API key in Settings first.', {
      code: 'CONFIG_MISSING'
    });
  }

  const params = getGenerationParams(aspect, duration);
  const payload = {
    prompt,
    height: params.height,
    width: params.width,
    num_frames: params.num_frames,
    num_inference_steps: params.num_inference_steps,
    guidance_scale: params.guidance_scale
  };

  const response = await safeFetch(`${cleanUrl}/generate`, {
    method: 'POST',
    mode: 'cors',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': cleanKey
    },
    body: JSON.stringify(payload),
    signal
  });

  await ensureOk(response);

  const data = await response.json();
  if (!data || !data.job_id) {
    throw new ApiError('Backend did not return a job_id.', {
      code: 'INVALID_RESPONSE'
    });
  }

  return {
    job_id: data.job_id,
    status: data.status || 'queued',
    params
  };
}

/**
 * GET /status/{job_id} (requires X-API-Key)
 */
export async function fetchJobStatus({ baseUrl, apiKey, jobId, signal }) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const response = await safeFetch(
    `${cleanUrl}/status/${encodeURIComponent(jobId)}`,
    {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers: {
        'X-API-Key': String(apiKey || '').trim()
      },
      signal
    }
  );

  await ensureOk(response);
  return response.json();
}

/**
 * Polls GET /status/{job_id} every 5000ms until status is "done" or "error".
 */
export async function pollJobUntilDone({
  baseUrl,
  apiKey,
  jobId,
  onStatus = () => {},
  pollIntervalMs = POLL_INTERVAL_MS,
  signal
}) {
  while (true) {
    await abortableDelay(pollIntervalMs, signal);

    const statusData = await fetchJobStatus({ baseUrl, apiKey, jobId, signal });
    const status = statusData?.status || 'queued';
    onStatus(statusData);

    if (status === 'done') {
      return statusData;
    }

    if (status === 'error') {
      throw new ApiError(
        statusData?.error || 'Video generation failed on the Colab backend.',
        { code: 'JOB_ERROR' }
      );
    }
  }
}

/**
 * GET /video/{job_id} (requires X-API-Key) -> Blob (video/mp4)
 */
export async function fetchJobVideoBlob({ baseUrl, apiKey, jobId, signal }) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const response = await safeFetch(
    `${cleanUrl}/video/${encodeURIComponent(jobId)}`,
    {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers: {
        'X-API-Key': String(apiKey || '').trim()
      },
      signal
    }
  );

  await ensureOk(response);

  const rawBlob = await response.blob();
  const mimeType =
    rawBlob.type && rawBlob.type.startsWith('video/')
      ? rawBlob.type
      : 'video/mp4';

  const blob =
    rawBlob.type === mimeType
      ? rawBlob
      : new Blob([rawBlob], { type: mimeType });

  return { blob, mimeType };
}

/**
 * Full Wan 2.1 remote generation pipeline:
 * submit job -> poll every 5s -> authenticated MP4 download -> optional poster frame capture.
 */
export async function generateRemoteVideo({
  prompt,
  aspect = '16:9',
  duration = 4,
  baseUrl,
  apiKey,
  onStatus = () => {},
  pollIntervalMs = POLL_INTERVAL_MS,
  signal
}) {
  onStatus({ status: 'queued' });

  const submission = await submitGeneration({
    baseUrl,
    apiKey,
    prompt,
    aspect,
    duration,
    signal
  });

  onStatus({ status: submission.status || 'queued', job_id: submission.job_id });

  const finalStatus = await pollJobUntilDone({
    baseUrl,
    apiKey,
    jobId: submission.job_id,
    onStatus,
    pollIntervalMs,
    signal
  });

  onStatus({ status: 'downloading', job_id: submission.job_id });

  const { blob, mimeType } = await fetchJobVideoBlob({
    baseUrl,
    apiKey,
    jobId: submission.job_id,
    signal
  });

  const thumbnailDataUrl = await extractVideoThumbnail(blob);

  return {
    jobId: submission.job_id,
    blob,
    mimeType,
    aspect: submission.params.aspect,
    duration: submission.params.duration,
    width: submission.params.width,
    height: submission.params.height,
    num_frames: submission.params.num_frames,
    seed: finalStatus?.seed ?? null,
    thumbnailDataUrl
  };
}

/**
 * Extracts a lightweight JPEG thumbnail from a downloaded MP4 Blob for history cards.
 * Gracefully resolves to '' if the browser cannot decode the frame immediately.
 */
export function extractVideoThumbnail(blob) {
  return new Promise((resolve) => {
    if (!blob || typeof document === 'undefined') {
      resolve('');
      return;
    }

    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    let settled = false;

    const finish = (dataUrl) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(dataUrl);
    };

    const timeoutId = setTimeout(() => finish(''), 4000);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    const capture = () => {
      try {
        if (!video.videoWidth || !video.videoHeight) {
          finish('');
          return;
        }
        const canvas = document.createElement('canvas');
        const maxW = 320;
        const scale = Math.min(1, maxW / video.videoWidth);
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.8));
      } catch {
        finish('');
      }
    };

    video.addEventListener('loadeddata', () => {
      if (video.duration && Number.isFinite(video.duration) && video.duration > 0.25) {
        try {
          video.currentTime = Math.min(0.4, video.duration * 0.25);
        } catch {
          capture();
        }
      } else {
        capture();
      }
    }, { once: true });

    video.addEventListener('seeked', capture, { once: true });
    video.addEventListener('error', () => finish(''), { once: true });

    video.src = url;
  });
}

export function buildDownloadFilename(prompt, mimeType = 'video/mp4') {
  const ext = mimeType && mimeType.includes('webm') ? 'webm' : 'mp4';
  const slug = (prompt || 'video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `senpai-${slug || 'clip'}.${ext}`;
}

/**
 * Enhances a raw video prompt via the Colab backend (POST /enhance).
 * Authenticated solely via X-API-Key; Gemini credentials live strictly on the backend.
 * Returns the enhanced prompt string (data.enhanced_prompt).
 */
export async function enhancePrompt(rawPrompt, { baseUrl, apiKey, signal } = {}) {
  const cleanPrompt = String(rawPrompt || '').trim();
  if (!cleanPrompt) {
    throw new ApiError('Please enter a prompt to enhance.', {
      code: 'EMPTY_PROMPT'
    });
  }

  const config = getBackendConfig();
  const cleanUrl = normalizeBaseUrl(baseUrl || config.baseUrl);
  const cleanKey = String(apiKey || config.apiKey || '').trim();

  if (!cleanUrl || !cleanKey) {
    throw new ApiError('Configure your backend URL and API key in Settings first.', {
      code: 'CONFIG_MISSING'
    });
  }

  const response = await safeFetch(`${cleanUrl}/enhance`, {
    method: 'POST',
    mode: 'cors',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': cleanKey
    },
    body: JSON.stringify({ prompt: cleanPrompt }),
    signal
  });

  if (response.status === 501) {
    const detail = await parseErrorDetail(response);
    throw new ApiError(
      detail && detail !== 'Not Implemented'
        ? `Prompt enhancer not enabled on Colab (501): ${detail}`
        : 'Prompt enhancer is not enabled on your Colab backend (501).',
      { code: 'NOT_ENABLED', status: 501 }
    );
  }

  await ensureOk(response);

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new ApiError('Backend /enhance returned an invalid JSON response.', {
      code: 'INVALID_RESPONSE',
      cause: err
    });
  }

  const enhanced = typeof data?.enhanced_prompt === 'string' ? data.enhanced_prompt.trim() : '';
  if (!enhanced) {
    throw new ApiError('Backend /enhance did not return an enhanced_prompt.', {
      code: 'INVALID_RESPONSE'
    });
  }

  return enhanced;
}

// Expose cleanly on window for debugging / non-module consumers
if (typeof window !== 'undefined') {
  window.WanAPI = {
    ASPECT_RESOLUTIONS,
    DURATION_TO_FRAMES,
    POLL_INTERVAL_MS,
    ApiError,
    normalizeBaseUrl,
    getBackendConfig,
    saveBackendConfig,
    getGenerationParams,
    checkHealth,
    submitGeneration,
    fetchJobStatus,
    pollJobUntilDone,
    fetchJobVideoBlob,
    generateRemoteVideo,
    extractVideoThumbnail,
    buildDownloadFilename,
    enhancePrompt,
    storage
  };
}
