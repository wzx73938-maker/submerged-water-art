const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const MODEL_CDN =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const FINGERTIPS = [4, 8, 12, 16, 20];

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function withTimeout(promise, ms, label) {
  let id = null;
  const timeout = new Promise((_, reject) => {
    id = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (id !== null) clearTimeout(id);
  });
}

export class HandTracker {
  constructor(videoEl, { onStatus } = {}) {
    this.videoEl = videoEl;
    this.onStatus = onStatus || (() => {});

    this.stream = null;
    this.landmarker = null;
    this.modelLoading = false;
    this.modelReady = false;
    this.cameraActive = false;

    this.lastVideoTime = -1;
    this.lastTimestamp = 0;

    this.handStates = [this.#createEmptySlot(), this.#createEmptySlot()];
    this.trackedHands = [];
  }

  #createEmptySlot() {
    return {
      active: false,
      lastSeenMs: 0,
      palmUv: null,
      indexUv: null,
      tipUvs: null,
      pinching: false,
      lastPinchMs: 0,
    };
  }

  #resetSlots() {
    for (const slot of this.handStates) {
      slot.active = false;
      slot.palmUv = null;
      slot.indexUv = null;
      slot.tipUvs = null;
      slot.pinching = false;
    }
    this.trackedHands = [];
  }

  async startCamera() {
    if (this.cameraActive && this.stream) {
      return { ok: true, reason: 'already-active' };
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.onStatus('demo', '未检测到摄像头接口，已切换至水下光影演示');
      return { ok: false, reason: 'no-media-devices' };
    }

    this.onStatus('loading', '正在请求摄像头权限...');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
          frameRate: { ideal: 30 },
        },
        audio: false,
      });

      this.videoEl.srcObject = this.stream;
      await this.#waitForVideoReady();
      this.cameraActive = true;
      this.lastVideoTime = -1;

      if (!this.modelReady && !this.modelLoading) {
        this.#initLandmarker();
      } else if (this.modelReady) {
        this.onStatus('camera', '摄像头手势追踪已就绪');
      }

      return { ok: true, reason: '' };
    } catch (err) {
      this.stopCamera();
      const reason =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'permission-denied'
          : 'camera-unavailable';
      const msg =
        reason === 'permission-denied'
          ? '未授予摄像头权限，已进入水下光影演示模式'
          : '未检测到可用摄像头，已进入水下光影演示模式';
      this.onStatus('demo', msg);
      return { ok: false, reason };
    }
  }

  async #waitForVideoReady() {
    if (this.videoEl.readyState >= 2) {
      await withTimeout(this.videoEl.play(), 8000, 'video-play');
      return;
    }

    await withTimeout(
      new Promise((resolve, reject) => {
        const cleanup = () => {
          this.videoEl.removeEventListener('loadeddata', onReady);
          this.videoEl.removeEventListener('error', onError);
        };
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onError = (e) => {
          cleanup();
          reject(e);
        };
        this.videoEl.addEventListener('loadeddata', onReady, { once: true });
        this.videoEl.addEventListener('error', onError, { once: true });
      }),
      8000,
      'video-loadeddata'
    );

    await withTimeout(this.videoEl.play(), 8000, 'video-play');
  }

  async #initLandmarker() {
    this.modelLoading = true;
    this.onStatus('loading', '正在加载 MediaPipe 手势模型...');

    try {
      const { FilesetResolver, HandLandmarker } = await withTimeout(
        import('@mediapipe/tasks-vision'),
        15000,
        'mediapipe-import'
      );

      const vision = await withTimeout(
        FilesetResolver.forVisionTasks(WASM_CDN),
        20000,
        'mediapipe-wasm'
      );

      let landmarker = null;
      for (const delegate of ['GPU', 'CPU']) {
        try {
          landmarker = await withTimeout(
            HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_CDN,
                delegate,
              },
              runningMode: 'VIDEO',
              numHands: 2,
              minHandDetectionConfidence: 0.55,
              minHandPresenceConfidence: 0.55,
              minTrackingConfidence: 0.5,
            }),
            20000,
            `hand-landmarker-${delegate}`
          );
          break;
        } catch {
          // Try fallback delegate
        }
      }

      if (!landmarker) {
        throw new Error('HandLandmarker creation failed on GPU and CPU delegates');
      }

      this.landmarker = landmarker;
      this.modelReady = true;
      this.modelLoading = false;
      if (this.cameraActive) {
        this.onStatus('camera', '摄像头与双手识别已就绪');
      }
    } catch {
      this.modelLoading = false;
      this.modelReady = false;
      if (this.cameraActive) {
        this.onStatus('camera', '手势模型加载失败，仍支持鼠标/触屏交互');
      }
    }
  }

  stopCamera() {
    this.cameraActive = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.#resetSlots();
  }

  // Convert normalized MediaPipe landmark to WebGL UV (0..1, Y-up, mirrored & cover-cropped)
  #toMirrorUv(lm, coverScale) {
    const sx = 0.5 - (lm.x - 0.5) / coverScale.scaleX;
    const sy = 0.5 - (lm.y - 0.5) / coverScale.scaleY;
    return {
      x: clamp(sx, 0.0, 1.0),
      y: clamp(sy, 0.0, 1.0),
    };
  }

  #countExtendedFingers(landmarks) {
    const wrist = landmarks[0];
    const fingerPairs = [
      [8, 6],
      [12, 10],
      [16, 14],
      [20, 18],
    ];
    let count = 0;
    for (const [tipIdx, pipIdx] of fingerPairs) {
      if (dist2D(landmarks[tipIdx], wrist) > dist2D(landmarks[pipIdx], wrist) * 1.08) {
        count++;
      }
    }
    // Thumb extension relative to index MCP
    if (dist2D(landmarks[4], landmarks[17]) > dist2D(landmarks[3], landmarks[17]) * 1.06) {
      count++;
    }
    return count;
  }

  processFrame({ nowMs, dtSeconds, coverScale, aspect, addImpulse, onDrop }) {
    if (!this.cameraActive || !this.modelReady || !this.landmarker) {
      this.trackedHands = [];
      return this.trackedHands;
    }
    if (this.videoEl.readyState < 2 || this.videoEl.videoWidth <= 0) {
      return this.trackedHands;
    }
    if (this.videoEl.currentTime === this.lastVideoTime) {
      return this.trackedHands;
    }
    this.lastVideoTime = this.videoEl.currentTime;

    const timestamp = Math.max(this.lastTimestamp + 1, Math.floor(nowMs));
    this.lastTimestamp = timestamp;

    const result = this.landmarker.detectForVideo(this.videoEl, timestamp);
    const hands = result?.landmarks || [];

    if (hands.length === 0) {
      for (const slot of this.handStates) {
        if (nowMs - slot.lastSeenMs > 180) {
          slot.active = false;
          slot.palmUv = null;
          slot.indexUv = null;
          slot.tipUvs = null;
          slot.pinching = false;
        }
      }
      this.trackedHands = [];
      return this.trackedHands;
    }

    // Match detected hands to slots by nearest previous palm position
    const assigned = new Set();
    const mappings = hands.map((landmarks) => {
      const palm = this.#toMirrorUv(landmarks[9], coverScale);
      let bestSlot = -1;
      let bestDist = Infinity;
      for (let s = 0; s < this.handStates.length; s++) {
        if (assigned.has(s)) continue;
        const slot = this.handStates[s];
        const d = slot.active && slot.palmUv ? Math.hypot(palm.x - slot.palmUv.x, palm.y - slot.palmUv.y) : 10;
        if (d < bestDist) {
          bestDist = d;
          bestSlot = s;
        }
      }
      if (bestSlot === -1) {
        bestSlot = assigned.has(0) ? 1 : 0;
      }
      assigned.add(bestSlot);
      return { landmarks, slotIdx: bestSlot, rawPalm: palm };
    });

    for (let s = 0; s < this.handStates.length; s++) {
      if (!assigned.has(s)) {
        this.handStates[s].active = false;
        this.handStates[s].palmUv = null;
        this.handStates[s].indexUv = null;
        this.handStates[s].tipUvs = null;
        this.handStates[s].pinching = false;
      }
    }

    const safeDt = Math.max(dtSeconds, 1 / 120);
    const alpha = 0.58;
    const visualHands = [];

    for (const { landmarks, slotIdx, rawPalm } of mappings) {
      const slot = this.handStates[slotIdx];
      slot.active = true;
      slot.lastSeenMs = nowMs;

      const rawIndex = this.#toMirrorUv(landmarks[8], coverScale);
      const rawThumb = this.#toMirrorUv(landmarks[4], coverScale);

      const prevPalm = slot.palmUv ? { ...slot.palmUv } : { ...rawPalm };
      const prevIndex = slot.indexUv ? { ...slot.indexUv } : { ...rawIndex };

      const palmUv = slot.palmUv
        ? {
            x: prevPalm.x + (rawPalm.x - prevPalm.x) * alpha,
            y: prevPalm.y + (rawPalm.y - prevPalm.y) * alpha,
          }
        : rawPalm;

      const indexUv = slot.indexUv
        ? {
            x: prevIndex.x + (rawIndex.x - prevIndex.x) * alpha,
            y: prevIndex.y + (rawIndex.y - prevIndex.y) * alpha,
          }
        : rawIndex;

      const tipUvs = FINGERTIPS.map((idx, i) => {
        const uv = this.#toMirrorUv(landmarks[idx], coverScale);
        if (slot.tipUvs && slot.tipUvs[i]) {
          return {
            x: slot.tipUvs[i].x + (uv.x - slot.tipUvs[i].x) * alpha,
            y: slot.tipUvs[i].y + (uv.y - slot.tipUvs[i].y) * alpha,
          };
        }
        return uv;
      });

      // Gesture 1: Pinch Drop (thumb 4 & index 8)
      const handScale = Math.max(dist2D(landmarks[0], landmarks[9]), 0.04);
      const pinchRatio = dist2D(landmarks[4], landmarks[8]) / handScale;
      let gesture = 'INDEX_DRAW';

      if (!slot.pinching && pinchRatio < 0.28) {
        slot.pinching = true;
        if (nowMs - slot.lastPinchMs > 220) {
          slot.lastPinchMs = nowMs;
          const pinchUv = {
            x: (rawThumb.x + rawIndex.x) * 0.5,
            y: (rawThumb.y + rawIndex.y) * 0.5,
          };
          addImpulse(pinchUv.x, pinchUv.y, pinchUv.x, pinchUv.y, 0.056, -0.92, 1);
          if (onDrop) onDrop(0.9, pinchUv.x);
          gesture = 'PINCH_DROP';
        }
      } else if (slot.pinching && pinchRatio > 0.38) {
        slot.pinching = false;
      }

      // Gesture 2: Open Palm Push (4+ fingers extended)
      const extendedCount = this.#countExtendedFingers(landmarks);
      const palmMove = Math.hypot((palmUv.x - prevPalm.x) * aspect, palmUv.y - prevPalm.y);
      const palmSpeed = palmMove / safeDt;

      if (extendedCount >= 4 && palmSpeed > 0.055) {
        gesture = 'OPEN_PALM';
        const pushStrength = -clamp(0.18 + palmSpeed * 0.22, 0.18, 0.62);
        const pushRadius = clamp(0.062 + palmSpeed * 0.018, 0.062, 0.105);
        addImpulse(prevPalm.x, prevPalm.y, palmUv.x, palmUv.y, pushRadius, pushStrength, 0);

        // Trailing fingertip wakes for wide palm swirl
        for (let i = 0; i < tipUvs.length; i++) {
          const prevTip = slot.tipUvs ? slot.tipUvs[i] : tipUvs[i];
          addImpulse(prevTip.x, prevTip.y, tipUvs[i].x, tipUvs[i].y, 0.022, pushStrength * 0.45, 0);
        }
      } else {
        // Gesture 3: Index Finger Draw (landmark 8)
        const idxMove = Math.hypot((indexUv.x - prevIndex.x) * aspect, indexUv.y - prevIndex.y);
        const idxSpeed = idxMove / safeDt;
        if (idxSpeed > 0.03) {
          const drawStrength = -clamp(0.20 + idxSpeed * 0.24, 0.20, 0.72);
          const drawRadius = clamp(0.020 + idxSpeed * 0.011, 0.020, 0.044);
          addImpulse(prevIndex.x, prevIndex.y, indexUv.x, indexUv.y, drawRadius, drawStrength, 0);
        }
      }

      slot.palmUv = palmUv;
      slot.indexUv = indexUv;
      slot.tipUvs = tipUvs;

      const mappedLandmarks = landmarks.map((lm) => this.#toMirrorUv(lm, coverScale));
      visualHands.push({
        landmarks: mappedLandmarks,
        gesture,
        pinching: slot.pinching,
        indexUv,
        palmUv,
      });
    }

    this.trackedHands = visualHands;
    return visualHands;
  }

  drawDebugOverlay(ctx, width, height, enabled) {
    ctx.clearRect(0, 0, width, height);
    if (!enabled || this.trackedHands.length === 0) return;

    ctx.save();
    for (const hand of this.trackedHands) {
      const pts = hand.landmarks.map((uv) => ({
        x: uv.x * width,
        y: (1.0 - uv.y) * height,
      }));

      ctx.strokeStyle = 'rgba(130, 238, 255, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.shadowColor = 'rgba(110, 226, 245, 0.85)';
      ctx.shadowBlur = 10;

      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
      }
      ctx.stroke();

      for (let i = 0; i < pts.length; i++) {
        const isTip = FINGERTIPS.includes(i);
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, isTip ? 4.2 : 2.4, 0, Math.PI * 2);
        ctx.fillStyle = isTip ? 'rgba(225, 252, 255, 0.95)' : 'rgba(110, 226, 245, 0.78)';
        ctx.fill();
      }

      if (hand.pinching) {
        const midX = (pts[4].x + pts[8].x) * 0.5;
        const midY = (pts[4].y + pts[8].y) * 0.5;
        ctx.beginPath();
        ctx.arc(midX, midY, 14, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 245, 190, 0.92)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
