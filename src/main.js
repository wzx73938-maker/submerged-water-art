import { WaterSimulation } from './waterSim.js';
import { HandTracker } from './handTracker.js';
import { WaterAudio } from './audio.js';

const waterCanvas = document.getElementById('water-canvas');
const debugCanvas = document.getElementById('debug-canvas');
const debugCtx = debugCanvas.getContext('2d');
const videoEl = document.getElementById('webcam');

const uiRoot = document.getElementById('ui-root');
const statusPill = document.getElementById('status-pill');
const statusText = document.getElementById('status-text');
const panelToggle = document.getElementById('panel-toggle');
const panelBody = document.getElementById('panel-body');
const panelModeDot = document.getElementById('panel-mode-dot');

const btnModeCamera = document.getElementById('btn-mode-camera');
const btnModeDemo = document.getElementById('btn-mode-demo');
const btnReset = document.getElementById('btn-reset');

const ctrlDamping = document.getElementById('ctrl-damping');
const ctrlRefraction = document.getElementById('ctrl-refraction');
const ctrlDispersion = document.getElementById('ctrl-dispersion');
const ctrlMood = document.getElementById('ctrl-mood');

const valDamping = document.getElementById('val-damping');
const valRefraction = document.getElementById('val-refraction');
const valDispersion = document.getElementById('val-dispersion');
const valMood = document.getElementById('val-mood');

const ctrlAmbient = document.getElementById('ctrl-ambient');
const ctrlSkeleton = document.getElementById('ctrl-skeleton');
const ctrlAudio = document.getElementById('ctrl-audio');

const sim = new WaterSimulation(waterCanvas);
const audio = new WaterAudio();

const state = {
  mode: 'demo', // 'camera' | 'demo'
  ambientRipples: true,
  showSkeleton: false,
  uiHidden: false,
  nextAmbientMs: performance.now() + 900,
};

function setStatus(kind, text) {
  statusPill.dataset.state = kind;
  statusText.textContent = text;
}

function syncModeUi(mode) {
  state.mode = mode;
  const isCam = mode === 'camera';
  sim.setUseCamera(isCam);
  btnModeCamera.classList.toggle('is-active', isCam);
  btnModeDemo.classList.toggle('is-active', !isCam);
  panelModeDot.classList.toggle('is-camera', isCam);
}

const handTracker = new HandTracker(videoEl, {
  onStatus(kind, message) {
    setStatus(kind, message);
    if (kind === 'demo') {
      syncModeUi('demo');
    } else if (kind === 'camera') {
      syncModeUi('camera');
    }
  },
});

function resizeAll() {
  sim.resize();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  debugCanvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  debugCanvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
}

window.addEventListener('resize', resizeAll);
resizeAll();

// Control panel collapse/expand
panelToggle.addEventListener('click', () => {
  const expanded = panelToggle.getAttribute('aria-expanded') === 'true';
  const next = !expanded;
  panelToggle.setAttribute('aria-expanded', String(next));
  panelBody.hidden = !next;
});

// Mode switch buttons
btnModeCamera.addEventListener('click', async () => {
  const res = await handTracker.startCamera();
  if (res.ok) {
    syncModeUi('camera');
  } else {
    syncModeUi('demo');
  }
});

btnModeDemo.addEventListener('click', () => {
  handTracker.stopCamera();
  syncModeUi('demo');
  setStatus('demo', '水下光影演示模式 · 支持鼠标/触屏交互');
});

// Sliders
function bindSlider(inputEl, readoutEl, key, decimals) {
  const apply = () => {
    const num = Number(inputEl.value);
    readoutEl.textContent = num.toFixed(decimals);
    sim.setParams({ [key]: num });
  };
  inputEl.addEventListener('input', apply);
  apply();
}

bindSlider(ctrlDamping, valDamping, 'damping', 3);
bindSlider(ctrlRefraction, valRefraction, 'refraction', 2);
bindSlider(ctrlDispersion, valDispersion, 'dispersion', 2);
bindSlider(ctrlMood, valMood, 'mood', 2);

// Toggles
ctrlAmbient.addEventListener('change', () => {
  state.ambientRipples = ctrlAmbient.checked;
  if (state.ambientRipples) {
    state.nextAmbientMs = performance.now() + 300;
  }
});

ctrlSkeleton.addEventListener('change', () => {
  state.showSkeleton = ctrlSkeleton.checked;
  if (!state.showSkeleton) {
    debugCtx.clearRect(0, 0, debugCanvas.width, debugCanvas.height);
  }
});

ctrlAudio.addEventListener('change', async () => {
  const ok = await audio.setEnabled(ctrlAudio.checked);
  if (ctrlAudio.checked && !ok) {
    ctrlAudio.checked = false;
  }
});

btnReset.addEventListener('click', () => {
  sim.resetWater();
});

// Clean screen recording toggle (H key)
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'h' || e.key === 'H') {
    state.uiHidden = !state.uiHidden;
    uiRoot.classList.toggle('ui-hidden', state.uiHidden);
  }
});

// Pointer & Multi-touch water interaction
const activePointers = new Map();

function clientToUv(clientX, clientY) {
  const rect = waterCanvas.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  const y = Math.min(1, Math.max(0, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
  return { x, y };
}

waterCanvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  waterCanvas.setPointerCapture?.(e.pointerId);
  const uv = clientToUv(e.clientX, e.clientY);
  const now = performance.now();
  activePointers.set(e.pointerId, { x: uv.x, y: uv.y, time: now });

  sim.addImpulse(uv.x, uv.y, uv.x, uv.y, 0.036, -0.78, 1);
  audio.playDrop(0.8, uv.x);
});

waterCanvas.addEventListener('pointermove', (e) => {
  const prev = activePointers.get(e.pointerId);
  if (!prev) return;

  const uv = clientToUv(e.clientX, e.clientY);
  const now = performance.now();
  const dt = Math.max((now - prev.time) / 1000, 1 / 120);
  const aspect = waterCanvas.width / Math.max(1, waterCanvas.height);
  const dist = Math.hypot((uv.x - prev.x) * aspect, uv.y - prev.y);

  if (dist > 0.0015) {
    const speed = dist / dt;
    const radius = Math.min(0.044, Math.max(0.018, 0.018 + speed * 0.008));
    const strength = -Math.min(0.75, Math.max(0.22, 0.22 + speed * 0.16));
    sim.addImpulse(prev.x, prev.y, uv.x, uv.y, radius, strength, 0);
    audio.playSwish(speed, uv.x);
    prev.x = uv.x;
    prev.y = uv.y;
    prev.time = now;
  }
});

function releasePointer(e) {
  activePointers.delete(e.pointerId);
}

waterCanvas.addEventListener('pointerup', releasePointer);
waterCanvas.addEventListener('pointercancel', releasePointer);

// Initial ambient welcome ripples so water comes alive immediately
setTimeout(() => {
  sim.addImpulse(0.46, 0.52, 0.46, 0.52, 0.035, -0.52, 1);
}, 120);
setTimeout(() => {
  sim.addImpulse(0.56, 0.45, 0.56, 0.45, 0.028, -0.38, 1);
}, 540);

// Auto-attempt camera on startup, silently entering Demo Mode if unavailable
(async () => {
  const res = await handTracker.startCamera();
  if (res.ok) {
    syncModeUi('camera');
  } else {
    syncModeUi('demo');
  }
})();

// Main 60Hz fixed-step simulation + render loop
const STEP_DT = 1 / 60;
let lastFrameMs = performance.now();
let accumulator = 0;

function tick(nowMs) {
  const frameDt = Math.min((nowMs - lastFrameMs) / 1000, 0.05);
  lastFrameMs = nowMs;
  accumulator += frameDt;

  if (state.mode === 'camera') {
    sim.updateVideoFrame(videoEl);
    handTracker.processFrame({
      nowMs,
      dtSeconds: frameDt,
      coverScale: sim.getCoverScale(),
      aspect: waterCanvas.width / Math.max(1, waterCanvas.height),
      addImpulse: (x0, y0, x1, y1, r, s, m) => sim.addImpulse(x0, y0, x1, y1, r, s, m),
      onDrop: (intensity, normX) => audio.playDrop(intensity, normX),
    });
  }

  if (state.ambientRipples && nowMs >= state.nextAmbientMs) {
    state.nextAmbientMs = nowMs + 950 + Math.random() * 950;
    const rx = 0.16 + Math.random() * 0.68;
    const ry = 0.16 + Math.random() * 0.68;
    const rr = 0.018 + Math.random() * 0.014;
    const rs = -(0.14 + Math.random() * 0.16);
    sim.addImpulse(rx, ry, rx, ry, rr, rs, 1);
  }

  let substeps = 0;
  while (accumulator >= STEP_DT && substeps < 3) {
    sim.step();
    accumulator -= STEP_DT;
    substeps++;
  }

  sim.render(nowMs * 0.001);

  if (state.showSkeleton) {
    handTracker.drawDebugOverlay(debugCtx, debugCanvas.width, debugCanvas.height, true);
  }

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

// Diagnostic inspection surface for automated verification
window.__WATER_ART__ = {
  getDiagnostics: () => sim.getDiagnostics(),
  getParams: () => ({ ...sim.params, ambientRipples: state.ambientRipples, showSkeleton: state.showSkeleton }),
  getMode: () => state.mode,
  isUiHidden: () => state.uiHidden,
  getWaveActivity: () => sim.measureWaveActivity(),
};
