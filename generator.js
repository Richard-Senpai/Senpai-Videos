/**
 * Prompt-reactive client-side HTML5 Canvas + MediaRecorder video synthesizer.
 * Renders real, playable, downloadable WebM/MP4 video files directly in the browser.
 */

const ASPECT_DIMENSIONS = {
  '16:9': { width: 854, height: 480 },
  '9:16': { width: 480, height: 854 },
  '1:1': { width: 640, height: 640 }
};

const SCENE_THEMES = [
  {
    name: 'Golden Horizon',
    keywords: ['sunset', 'sunrise', 'golden', 'amber', 'dusk', 'desert', 'dune', 'sun', 'warm', 'autumn', 'beach'],
    bgTop: [28, 18, 22],
    bgBottom: [112, 48, 34],
    orbs: [
      [245, 162, 86],
      [226, 96, 56],
      [255, 214, 153]
    ],
    motion: 'horizon'
  },
  {
    name: 'Ocean Drift',
    keywords: ['ocean', 'sea', 'wave', 'water', 'tide', 'coast', 'blue', 'lagoon', 'lake', 'underwater'],
    bgTop: [12, 26, 40],
    bgBottom: [24, 68, 86],
    orbs: [
      [82, 178, 198],
      [44, 118, 146],
      [182, 232, 238]
    ],
    motion: 'waves'
  },
  {
    name: 'Midnight Rain',
    keywords: ['rain', 'tokyo', 'city', 'street', 'night', 'neon', 'window', 'glass', 'cyber', 'storm', 'wet'],
    bgTop: [13, 16, 22],
    bgBottom: [24, 30, 38],
    orbs: [
      [234, 118, 64],
      [76, 172, 188],
      [244, 194, 118]
    ],
    motion: 'rain'
  },
  {
    name: 'Alpine Mist',
    keywords: ['forest', 'tree', 'pine', 'nature', 'moss', 'mountain', 'valley', 'mist', 'fog', 'green', 'garden'],
    bgTop: [16, 26, 22],
    bgBottom: [42, 68, 54],
    orbs: [
      [142, 196, 152],
      [84, 134, 102],
      [226, 236, 208]
    ],
    motion: 'mist'
  },
  {
    name: 'Polar Aurora',
    keywords: ['aurora', 'northern', 'space', 'star', 'galaxy', 'cosmos', 'snow', 'winter', 'ice', 'arctic', 'moon'],
    bgTop: [10, 15, 24],
    bgBottom: [18, 42, 52],
    orbs: [
      [78, 214, 176],
      [96, 178, 224],
      [212, 244, 236]
    ],
    motion: 'aurora'
  },
  {
    name: 'Ember Glow',
    keywords: ['fire', 'ember', 'flame', 'lava', 'volcano', 'spark', 'red', 'heat', 'forge', 'candle'],
    bgTop: [22, 12, 12],
    bgBottom: [72, 24, 18],
    orbs: [
      [236, 90, 46],
      [250, 168, 72],
      [184, 48, 34]
    ],
    motion: 'embers'
  },
  {
    name: 'Studio Light',
    keywords: [],
    bgTop: [22, 20, 18],
    bgBottom: [48, 42, 36],
    orbs: [
      [228, 188, 146],
      [186, 126, 86],
      [246, 232, 212]
    ],
    motion: 'silk'
  }
];

function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createPrng(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function selectSceneTheme(prompt) {
  const lower = prompt.toLowerCase();
  for (const theme of SCENE_THEMES) {
    if (theme.keywords.some((kw) => lower.includes(kw))) {
      return theme;
    }
  }
  const fallbackIndex = hashString(lower) % SCENE_THEMES.length;
  return SCENE_THEMES[fallbackIndex];
}

function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined') {
    return '';
  }

  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4'
  ];

  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function rgba(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function createSceneElements(rand, width, height, theme) {
  const orbs = Array.from({ length: 5 }, (_, idx) => ({
    x: rand() * width,
    y: rand() * height,
    radius: (0.28 + rand() * 0.34) * Math.max(width, height),
    vx: (rand() - 0.5) * 0.24,
    vy: (rand() - 0.5) * 0.18,
    phase: rand() * Math.PI * 2,
    color: theme.orbs[idx % theme.orbs.length]
  }));

  const particles = Array.from({ length: theme.motion === 'rain' ? 95 : 64 }, () => ({
    x: rand() * width,
    y: rand() * height,
    size: theme.motion === 'rain' ? 1 + rand() * 1.4 : 1.2 + rand() * 3.2,
    speed: 0.35 + rand() * 1.15,
    drift: (rand() - 0.5) * 0.4,
    alpha: 0.22 + rand() * 0.65,
    phase: rand() * Math.PI * 2
  }));

  const ribbons = Array.from({ length: 4 }, (_, idx) => ({
    yBase: height * (0.28 + idx * 0.16),
    amp: height * (0.04 + rand() * 0.07),
    freq: 0.004 + rand() * 0.005,
    speed: (0.7 + rand() * 0.9) * (idx % 2 === 0 ? 1 : -1),
    phase: rand() * Math.PI * 2,
    color: theme.orbs[idx % theme.orbs.length]
  }));

  return { orbs, particles, ribbons };
}

function drawFrame(ctx, width, height, tNorm, elapsedSec, theme, elements) {
  // 1. Rich vertical atmospheric gradient
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, `rgb(${theme.bgTop.join(',')})`);
  bg.addColorStop(1, `rgb(${theme.bgBottom.join(',')})`);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Soft drifting volumetric light orbs
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const orb of elements.orbs) {
    const ox = orb.x + Math.sin(elapsedSec * 0.55 + orb.phase) * width * 0.14 + orb.vx * elapsedSec * 90;
    const oy = orb.y + Math.cos(elapsedSec * 0.45 + orb.phase) * height * 0.12 + orb.vy * elapsedSec * 70;
    const rad = orb.radius * (0.92 + 0.08 * Math.sin(elapsedSec * 0.9 + orb.phase));
    const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
    g.addColorStop(0, rgba(orb.color, 0.42));
    g.addColorStop(0.5, rgba(orb.color, 0.14));
    g.addColorStop(1, rgba(orb.color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();

  // 3. Motion-specific cinematic layer
  if (theme.motion === 'waves' || theme.motion === 'silk' || theme.motion === 'aurora' || theme.motion === 'mist') {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of elements.ribbons) {
      ctx.beginPath();
      const step = Math.max(12, Math.floor(width / 42));
      for (let x = 0; x <= width + step; x += step) {
        const wave =
          Math.sin(x * r.freq + elapsedSec * r.speed + r.phase) * r.amp +
          Math.cos(x * r.freq * 0.5 - elapsedSec * r.speed * 0.7) * (r.amp * 0.45);
        const y = r.yBase + wave;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();

      const fillGrad = ctx.createLinearGradient(0, r.yBase - r.amp, 0, height);
      fillGrad.addColorStop(0, rgba(r.color, theme.motion === 'aurora' ? 0.2 : 0.14));
      fillGrad.addColorStop(0.55, rgba(r.color, 0.05));
      fillGrad.addColorStop(1, rgba(r.color, 0));
      ctx.fillStyle = fillGrad;
      ctx.fill();
    }
    ctx.restore();
  }

  if (theme.motion === 'horizon') {
    // Glowing solar disc descending gently behind subtle atmospheric horizon
    const sunX = width * (0.46 + 0.08 * tNorm);
    const sunY = height * (0.52 + 0.07 * tNorm);
    const sunR = Math.min(width, height) * 0.17;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, sunR * 0.1, sunX, sunY, sunR * 2.4);
    sunGlow.addColorStop(0, 'rgba(255, 240, 206, 0.92)');
    sunGlow.addColorStop(0.32, rgba(theme.orbs[0], 0.52));
    sunGlow.addColorStop(1, rgba(theme.orbs[1], 0));
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Horizon reflection plane
    const horizonY = height * 0.66;
    const waterGrad = ctx.createLinearGradient(0, horizonY, 0, height);
    waterGrad.addColorStop(0, 'rgba(18, 12, 16, 0.52)');
    waterGrad.addColorStop(1, 'rgba(12, 8, 10, 0.88)');
    ctx.fillStyle = waterGrad;
    ctx.fillRect(0, horizonY, width, height - horizonY);

    // Shimmering reflection lines
    ctx.strokeStyle = 'rgba(255, 214, 153, 0.24)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 14; i += 1) {
      const y = horizonY + 8 + i * ((height - horizonY) / 14);
      const halfW = (1 - i / 16) * sunR * 1.45 * (0.85 + 0.15 * Math.sin(elapsedSec * 3 + i));
      const wobble = Math.sin(elapsedSec * 2.4 + i * 0.9) * 10;
      ctx.beginPath();
      ctx.moveTo(sunX - halfW + wobble, y);
      ctx.lineTo(sunX + halfW + wobble, y);
      ctx.stroke();
    }
  }

  // 4. Particles (rain streaks, embers, stars, or drifting dust motes)
  ctx.save();
  for (const p of elements.particles) {
    if (theme.motion === 'rain') {
      const px = (p.x - elapsedSec * 65 * p.speed + width * 4) % width;
      const py = (p.y + elapsedSec * 520 * p.speed) % height;
      ctx.strokeStyle = `rgba(218, 234, 246, ${p.alpha * 0.45})`;
      ctx.lineWidth = p.size * 0.85;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - 6, py + 24 * p.speed);
      ctx.stroke();
    } else if (theme.motion === 'embers') {
      const px = (p.x + Math.sin(elapsedSec * 2 + p.phase) * 24 + width) % width;
      const py = (p.y - elapsedSec * 120 * p.speed + height * 10) % height;
      ctx.fillStyle = rgba(theme.orbs[1], p.alpha);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const px = (p.x + elapsedSec * 22 * p.drift + Math.sin(elapsedSec + p.phase) * 14 + width * 4) % width;
      const py = (p.y - elapsedSec * 16 * p.speed + height * 4) % height;
      const twinkle = 0.55 + 0.45 * Math.sin(elapsedSec * 2.6 + p.phase);
      ctx.fillStyle = `rgba(255, 250, 242, ${p.alpha * twinkle * 0.72})`;
      ctx.beginPath();
      ctx.arc(px, py, p.size * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // 5. Subtle cinema vignette & smooth fade-in / fade-out envelope
  const vig = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * 0.25,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(6, 5, 5, 0.52)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // Gentle fade in (first 0.35s) and fade out (last 0.35s)
  let edgeFade = 0;
  if (tNorm < 0.08) {
    edgeFade = 1 - tNorm / 0.08;
  } else if (tNorm > 0.92) {
    edgeFade = (tNorm - 0.92) / 0.08;
  }
  if (edgeFade > 0) {
    ctx.fillStyle = `rgba(12, 11, 10, ${Math.min(0.85, edgeFade * 0.85)})`;
    ctx.fillRect(0, 0, width, height);
  }
}

export async function generateVideoFromPrompt({
  prompt,
  aspect = '16:9',
  duration = 4,
  previewCanvas = null,
  onProgress = () => {},
  signal = null
}) {
  const { width, height } = ASPECT_DIMENSIONS[aspect] || ASPECT_DIMENSIONS['16:9'];
  const theme = selectSceneTheme(prompt);
  const seed = hashString(`${prompt}:${Date.now()}`);
  const rand = createPrng(seed);
  const elements = createSceneElements(rand, width, height, theme);

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = width;
  renderCanvas.height = height;
  const ctx = renderCanvas.getContext('2d', { alpha: false });

  let previewCtx = null;
  if (previewCanvas) {
    previewCanvas.width = width;
    previewCanvas.height = height;
    previewCtx = previewCanvas.getContext('2d', { alpha: false });
  }

  const mimeType = pickSupportedMimeType();
  if (!mimeType || typeof renderCanvas.captureStream !== 'function') {
    throw new Error('This browser does not support in-browser video recording (MediaRecorder).');
  }

  const fps = 30;
  const durationMs = Math.max(2, Number(duration) || 4) * 1000;
  const stream = renderCanvas.captureStream(fps);
  const chunks = [];

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 2_400_000
  });

  let thumbnailDataUrl = '';
  let aborted = false;

  const stopTracks = () => {
    stream.getTracks().forEach((track) => track.stop());
  };

  return new Promise((resolve, reject) => {
    let rafId = null;

    const handleAbort = () => {
      aborted = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during abort
        }
      }
      stopTracks();
      reject(new DOMException('Generation cancelled', 'AbortError'));
    };

    if (signal) {
      if (signal.aborted) {
        handleAbort();
        return;
      }
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onerror = (event) => {
      if (rafId) cancelAnimationFrame(rafId);
      stopTracks();
      reject(event.error || new Error('Video encoding failed.'));
    };

    recorder.onstop = () => {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
      stopTracks();
      if (aborted) return;

      const cleanMime = mimeType.split(';')[0] || 'video/webm';
      const blob = new Blob(chunks, { type: cleanMime });

      if (!thumbnailDataUrl) {
        thumbnailDataUrl = captureThumbnail(renderCanvas);
      }

      resolve({
        blob,
        mimeType: cleanMime,
        width,
        height,
        duration: durationMs / 1000,
        aspect,
        themeName: theme.name,
        thumbnailDataUrl
      });
    };

    // Draw initial frame before starting recorder so frame 0 is populated
    drawFrame(ctx, width, height, 0, 0, theme, elements);
    if (previewCtx) {
      previewCtx.drawImage(renderCanvas, 0, 0);
    }

    recorder.start(120);
    const startTime = performance.now();

    const step = (now) => {
      if (aborted) return;

      const elapsedMs = now - startTime;
      const tNorm = Math.min(1, elapsedMs / durationMs);

      drawFrame(ctx, width, height, tNorm, elapsedMs / 1000, theme, elements);

      if (previewCtx) {
        previewCtx.drawImage(renderCanvas, 0, 0);
      }

      if (!thumbnailDataUrl && tNorm >= 0.45) {
        thumbnailDataUrl = captureThumbnail(renderCanvas);
      }

      onProgress(tNorm);

      if (elapsedMs < durationMs) {
        rafId = requestAnimationFrame(step);
      } else {
        onProgress(1);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }
    };

    rafId = requestAnimationFrame(step);
  });
}

function captureThumbnail(sourceCanvas) {
  const thumbCanvas = document.createElement('canvas');
  const maxW = 320;
  const scale = maxW / sourceCanvas.width;
  thumbCanvas.width = Math.round(sourceCanvas.width * scale);
  thumbCanvas.height = Math.round(sourceCanvas.height * scale);
  const tctx = thumbCanvas.getContext('2d');
  tctx.drawImage(sourceCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  return thumbCanvas.toDataURL('image/jpeg', 0.8);
}

export function buildDownloadFilename(prompt, mimeType) {
  const ext = mimeType && mimeType.includes('mp4') ? 'mp4' : 'webm';
  const slug = (prompt || 'video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `senpai-${slug || 'clip'}.${ext}`;
}
