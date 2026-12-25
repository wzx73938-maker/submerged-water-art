const MAX_IMPULSES = 16;

const FULLSCREEN_VERT = `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  // Fullscreen triangle via gl_VertexID (no vertex buffer needed)
  vec2 pos = vec2(
    float((gl_VertexID & 1) << 2) - 1.0,
    float((gl_VertexID & 2) << 1) - 1.0
  );
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

function buildSimFrag(useRgba8) {
  return `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevTex;
uniform sampler2D uCurrTex;
uniform vec2 uTexelSize;
uniform float uAspect;
uniform float uDamping;

uniform int uImpulseCount;
uniform vec4 uImpulsePos[${MAX_IMPULSES}];    // (x0, y0, x1, y1) in UV [0..1]
uniform vec4 uImpulseParams[${MAX_IMPULSES}]; // (radius, strength, softness, mode)

float decodeHeight(vec4 c) {
  ${
    useRgba8
      ? `
  float hi = floor(c.r * 255.0 + 0.5);
  float lo = floor(c.g * 255.0 + 0.5);
  float code = hi * 256.0 + lo;
  return (code - 32768.0) / 32767.0;
  `
      : `
  return c.r;
  `
  }
}

vec4 encodeHeight(float h) {
  ${
    useRgba8
      ? `
  float clamped = clamp(h, -1.0, 1.0);
  float code = floor(clamp(clamped * 32767.0 + 32768.5, 0.0, 65535.0));
  float hi = floor(code / 256.0);
  float lo = code - hi * 256.0;
  return vec4(hi / 255.0, lo / 255.0, 0.5, 1.0);
  `
      : `
  return vec4(h, 0.0, 0.0, 1.0);
  `
  }
}

float sampleH(sampler2D tex, vec2 uv) {
  return decodeHeight(texture(tex, uv));
}

float segDistAspect(vec2 p, vec2 a, vec2 b, float aspect) {
  vec2 pa = vec2((p.x - a.x) * aspect, p.y - a.y);
  vec2 ba = vec2((b.x - a.x) * aspect, b.y - a.y);
  float baDot = dot(ba, ba);
  float t = baDot > 1e-7 ? clamp(dot(pa, ba) / baDot, 0.0, 1.0) : 0.0;
  return length(pa - ba * t);
}

void main() {
  vec2 dx = vec2(uTexelSize.x, 0.0);
  vec2 dy = vec2(0.0, uTexelSize.y);

  float c = sampleH(uCurrTex, vUv);
  float p = sampleH(uPrevTex, vUv);

  // 9-point isotropic Laplacian for circular wave propagation
  float n  = sampleH(uCurrTex, vUv + dy);
  float s  = sampleH(uCurrTex, vUv - dy);
  float e  = sampleH(uCurrTex, vUv + dx);
  float w  = sampleH(uCurrTex, vUv - dx);
  float ne = sampleH(uCurrTex, vUv + dx + dy);
  float nw = sampleH(uCurrTex, vUv - dx + dy);
  float se = sampleH(uCurrTex, vUv + dx - dy);
  float sw = sampleH(uCurrTex, vUv - dx - dy);

  float avg9 = (n + s + e + w) * 0.2 + (ne + nw + se + sw) * 0.05;

  // Soft boundary absorption near viewport edges to avoid harsh ringing
  vec2 edgeDist = min(vUv, 1.0 - vUv) / max(uTexelSize * 12.0, vec2(1e-4));
  float edgeMask = smoothstep(0.0, 1.0, min(edgeDist.x, edgeDist.y));
  float edgeDamp = mix(0.955, 1.0, edgeMask);

  float nextH = (2.0 * c - p + 1.32 * (avg9 - c)) * uDamping * edgeDamp;

  for (int i = 0; i < ${MAX_IMPULSES}; i++) {
    if (i >= uImpulseCount) break;
    vec4 pos = uImpulsePos[i];
    vec4 prm = uImpulseParams[i];
    float radius = max(prm.x, 0.004);
    float strength = prm.y;
    float mode = prm.w;

    float d = segDistAspect(vUv, pos.xy, pos.zw, uAspect);
    if (d < radius * 1.45) {
      float u = clamp(d / radius, 0.0, 1.0);
      if (mode < 0.5) {
        // Smooth cos^2 plunge profile for finger / palm wakes
        float bell = cos(u * 1.5707963);
        nextH += strength * bell * bell;
      } else {
        // Crisp concentric drop / pinch pulse with positive outer crest
        float core = cos(u * 1.5707963);
        float ring = sin(u * 3.14159265) * (1.0 - u);
        nextH += strength * (core * core * 0.88 - ring * 0.34);
      }
    }
  }

  nextH = clamp(nextH, -0.95, 0.95);
  fragColor = encodeHeight(nextH);
}
`;
}

function buildRenderFrag(useRgba8) {
  return `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uHeightTex;
uniform sampler2D uVideoTex;
uniform vec2 uTexelSize;
uniform vec2 uResolution;
uniform vec2 uCoverScale;
uniform float uTime;
uniform float uUseCamera;
uniform float uRefraction;
uniform float uDispersion;
uniform float uMood;

float decodeHeight(vec4 c) {
  ${
    useRgba8
      ? `
  float hi = floor(c.r * 255.0 + 0.5);
  float lo = floor(c.g * 255.0 + 0.5);
  float code = hi * 256.0 + lo;
  return (code - 32768.0) / 32767.0;
  `
      : `
  return c.r;
  `
  }
}

float sampleHeight(vec2 uv) {
  ${
    useRgba8
      ? `
  // Manual bilinear filtering for smooth 16-bit RGBA8 height reads
  vec2 texSize = 1.0 / uTexelSize;
  vec2 fuv = uv * texSize - 0.5;
  vec2 iuv = floor(fuv);
  vec2 frac = fract(fuv);
  vec2 base = (iuv + 0.5) * uTexelSize;
  float h00 = decodeHeight(texture(uHeightTex, base));
  float h10 = decodeHeight(texture(uHeightTex, base + vec2(uTexelSize.x, 0.0)));
  float h01 = decodeHeight(texture(uHeightTex, base + vec2(0.0, uTexelSize.y)));
  float h11 = decodeHeight(texture(uHeightTex, base + uTexelSize));
  return mix(mix(h00, h10, frac.x), mix(h01, h11, frac.x), frac.y);
  `
      : `
  return decodeHeight(texture(uHeightTex, uv));
  `
  }
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Organic procedural underwater caustic lattice
float causticPattern(vec2 uv, float t) {
  vec2 p = uv * 4.4;
  float c = 0.0;
  float amp = 1.0;
  for (int i = 0; i < 3; i++) {
    vec2 q = p + vec2(
      sin(p.y * 1.35 + t * (0.42 + float(i) * 0.14)),
      cos(p.x * 1.25 - t * (0.37 + float(i) * 0.11))
    ) * 0.72;
    float w = abs(sin(q.x + sin(q.y + t * 0.35)) + cos(q.y - cos(q.x - t * 0.28)));
    float ridge = pow(clamp(1.0 - w * 0.48, 0.0, 1.0), 4.2);
    c += ridge * amp;
    p = p * 1.52 + vec2(2.3, 1.7);
    amp *= 0.58;
  }
  return clamp(c * 0.65, 0.0, 1.4);
}

// Sunlit submerged lagoon backdrop used in Demo Mode
vec3 sampleDemoBackdrop(vec2 uv, float t) {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

  // Deep ocean-to-surface luminance gradient
  float depthT = clamp(uv.y * 0.92 + 0.08, 0.0, 1.0);
  vec3 abyssCol = vec3(0.015, 0.075, 0.145);
  vec3 midCol   = vec3(0.035, 0.225, 0.345);
  vec3 topCol   = vec3(0.145, 0.565, 0.690);
  vec3 col = mix(abyssCol, midCol, smoothstep(0.0, 0.62, depthT));
  col = mix(col, topCol, pow(smoothstep(0.38, 1.0, depthT), 1.35));

  // Slanted volumetric sun shafts piercing from upper-left surface
  float shaftCoord = p.x * 1.15 - p.y * 0.52;
  float shaft1 = pow(0.5 + 0.5 * sin(shaftCoord * 5.2 + t * 0.35), 3.0);
  float shaft2 = pow(0.5 + 0.5 * sin(shaftCoord * 9.7 - t * 0.24 + 1.4), 4.0);
  float shaftMask = smoothstep(-0.35, 0.55, p.y) * exp(-abs(p.x - 0.08) * 0.85);
  col += vec3(0.18, 0.56, 0.66) * (shaft1 * 0.42 + shaft2 * 0.28) * shaftMask;

  // Sunlit coral-sand floor glow & undulating depth bands
  float floorBand = smoothstep(0.32, -0.46, p.y);
  float sandWave = 0.5 + 0.5 * sin(p.x * 4.5 + sin(p.y * 6.0 + t * 0.2) * 0.7);
  col += vec3(0.04, 0.18, 0.24) * floorBand * (0.45 + 0.55 * sandWave);

  // Soft translucent aquatic light orbs for rich refraction & dispersion contrast
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec2 center = vec2(
      sin(fi * 1.93 + t * (0.11 + fi * 0.02)) * 0.58 * aspect,
      cos(fi * 2.41 - t * (0.09 + fi * 0.015)) * 0.34 + 0.04
    );
    float rad = 0.12 + 0.045 * sin(fi * 3.1 + t * 0.3);
    float d = length(p - center);
    float orb = smoothstep(rad, rad * 0.15, d);
    float rim = smoothstep(rad * 1.08, rad * 0.78, d) - smoothstep(rad * 0.78, rad * 0.52, d);
    vec3 orbTint = mix(vec3(0.28, 0.84, 0.94), vec3(0.68, 0.96, 1.0), fract(fi * 0.37));
    col += orbTint * (orb * 0.24 + rim * 0.28);
  }

  // Subtle background caustic mesh
  float bgCaustic = causticPattern(uv + vec2(t * 0.015, -t * 0.01), t * 0.85);
  col += vec3(0.16, 0.54, 0.64) * bgCaustic * (0.28 + 0.45 * smoothstep(0.1, 0.9, uv.y));

  return col;
}

vec3 sampleCameraMirrored(vec2 uv) {
  // Fit video with object-fit: cover and mirror horizontally like a reflection
  vec2 centered = (uv - 0.5) * uCoverScale + 0.5;
  vec2 clamped = clamp(centered, 0.001, 0.999);
  vec2 texUv = vec2(1.0 - clamped.x, 1.0 - clamped.y);
  return texture(uVideoTex, texUv).rgb;
}

vec3 sampleBackground(vec2 uv, float t) {
  if (uUseCamera > 0.5) {
    return sampleCameraMirrored(uv);
  }
  return sampleDemoBackdrop(uv, t);
}

// Rising underwater dust motes / micro-bubbles
float bubbleLayer(vec2 uv, float aspect, float t, float scale, float speed) {
  vec2 st = vec2(uv.x * aspect, uv.y) * scale;
  st.y -= t * speed;
  st.x += sin(st.y * 0.85 + t * 0.6) * 0.22;

  vec2 cell = floor(st);
  vec2 f = fract(st) - 0.5;
  float rnd = hash21(cell);
  if (rnd < 0.82) return 0.0;

  vec2 offset = vec2(hash21(cell + 13.7), hash21(cell + 29.3)) - 0.5;
  vec2 diff = f - offset * 0.52;
  float r = mix(0.035, 0.095, fract(rnd * 17.3));
  float dist = length(diff);
  float core = smoothstep(r, r * 0.22, dist);
  float glint = smoothstep(r * 0.55, 0.0, length(diff - vec2(-r * 0.28, r * 0.28)));
  return (core * 0.42 + glint * 0.55) * (0.55 + 0.45 * sin(t * 1.4 + rnd * 6.283));
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // Height field gradient & curvature (for normal + dynamic caustics)
  vec2 stepUv = uTexelSize * 1.35;
  float hC = sampleHeight(vUv);
  float hL = sampleHeight(vUv - vec2(stepUv.x, 0.0));
  float hR = sampleHeight(vUv + vec2(stepUv.x, 0.0));
  float hD = sampleHeight(vUv - vec2(0.0, stepUv.y));
  float hU = sampleHeight(vUv + vec2(0.0, stepUv.y));

  float gx = (hR - hL) * 0.5;
  float gy = (hU - hD) * 0.5;

  // Scale slope into optical normal
  float slopeScale = 2.65 * (0.45 + uRefraction * 0.65);
  vec3 N = normalize(vec3(-gx * slopeScale, -gy * slopeScale, 1.0));

  // Chromatic dispersion: R, G, B bend slightly differently through the water surface
  vec2 refractOffset = N.xy * (0.048 * uRefraction);
  float dispShift = 0.28 * uDispersion;

  vec2 uvR = vUv + refractOffset * (1.0 + dispShift);
  vec2 uvG = vUv + refractOffset;
  vec2 uvB = vUv + refractOffset * (1.0 - dispShift);

  float r = sampleBackground(uvR, uTime).r;
  float g = sampleBackground(uvG, uTime).g;
  float b = sampleBackground(uvB, uTime).b;
  vec3 refracted = vec3(r, g, b);

  // Dynamic wave caustics from surface convergence (negative Laplacian)
  float lap = (hL + hR + hD + hU) - 4.0 * hC;
  float waveFocus = clamp(-lap * 8.5, 0.0, 1.8) + length(N.xy) * 0.55;
  float ambientCaustic = causticPattern(vUv + N.xy * 0.14, uTime * 0.72);
  float totalCaustic = (waveFocus * 0.92 + ambientCaustic * 0.42) * uMood;

  // Underwater teal-cyan color grading & subtle absorption
  vec3 graded = refracted;
  if (uUseCamera > 0.5) {
    // Keep skin tones natural while bathing shadows and highlights in aquatic cyan
    vec3 waterTint = vec3(0.68, 0.93, 1.02);
    vec3 deepShadow = vec3(0.02, 0.16, 0.25);
    float luma = dot(graded, vec3(0.299, 0.587, 0.114));
    vec3 tinted = mix(deepShadow, graded * waterTint, smoothstep(-0.08, 0.95, luma + 0.12));
    graded = mix(graded, tinted, clamp(uMood * 0.52, 0.0, 0.85));
  } else {
    graded *= mix(vec3(1.0), vec3(0.86, 0.98, 1.04), clamp(uMood * 0.45, 0.0, 0.7));
  }

  // Project caustic light onto the submerged scene
  graded += vec3(0.26, 0.78, 0.92) * totalCaustic * 0.34;

  // Specular highlights (overhead key light + cool cyan rim light)
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 L1 = normalize(vec3(-0.28, 0.62, 0.73));
  vec3 H1 = normalize(L1 + V);
  float specSharp = pow(max(dot(N, H1), 0.0), 150.0);
  float specBroad = pow(max(dot(N, H1), 0.0), 26.0);

  vec3 L2 = normalize(vec3(0.45, -0.32, 0.83));
  vec3 H2 = normalize(L2 + V);
  float specRim = pow(max(dot(N, H2), 0.0), 64.0);

  // Schlick Fresnel surface reflection
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
  vec3 skyReflect = vec3(0.42, 0.86, 0.98);

  float rippleStrength = smoothstep(0.008, 0.09, length(N.xy));
  graded += vec3(0.95, 0.99, 1.0) * specSharp * (0.75 + 0.55 * rippleStrength);
  graded += vec3(0.38, 0.82, 0.95) * specBroad * 0.24 * rippleStrength;
  graded += vec3(0.24, 0.72, 0.88) * specRim * 0.32 * rippleStrength;
  graded = mix(graded, skyReflect, clamp(fresnel * 0.58 * rippleStrength, 0.0, 0.48));

  // Subtle slow-rising underwater micro-particles / bubbles
  vec2 bUv = vUv + N.xy * 0.035;
  float b1 = bubbleLayer(bUv, aspect, uTime, 9.0, 0.16);
  float b2 = bubbleLayer(bUv + vec2(0.37, 0.19), aspect, uTime, 15.0, 0.24);
  float bubbles = (b1 * 0.65 + b2 * 0.45) * clamp(uMood, 0.0, 1.5);
  graded += vec3(0.68, 0.94, 1.0) * bubbles * 0.32;

  // Soft deep-water edge vignette
  vec2 vigUv = (vUv - 0.5) * vec2(1.05, 1.08);
  float vig = smoothstep(0.86, 0.24, length(vigUv));
  vec3 edgeColor = vec3(0.01, 0.07, 0.12);
  graded = mix(edgeColor, graded, mix(1.0, vig, clamp(0.45 * uMood + 0.22, 0.0, 0.75)));

  // Soft filmic tone clamp
  graded = clamp(graded, 0.0, 1.0);
  fragColor = vec4(graded, 1.0);
}
`;
}

function buildProbeFrag(useRgba8) {
  return `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uHeightTex;

float decodeHeight(vec4 c) {
  ${
    useRgba8
      ? `
  float hi = floor(c.r * 255.0 + 0.5);
  float lo = floor(c.g * 255.0 + 0.5);
  float code = hi * 256.0 + lo;
  return (code - 32768.0) / 32767.0;
  `
      : `
  return c.r;
  `
  }
}

void main() {
  float h = abs(decodeHeight(texture(uHeightTex, vUv)));
  float v = clamp(h * 4.0, 0.0, 1.0);
  fragColor = vec4(v, v, v, 1.0);
}
`;
}

export class WaterSimulation {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!this.gl) {
      throw new Error('WebGL2 is not supported in this browser.');
    }

    const gl = this.gl;
    this.extColorFloat = gl.getExtension('EXT_color_buffer_float');
    this.extFloatLinear = gl.getExtension('OES_texture_float_linear');

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.fboProfile = this.#selectFboProfile();
    this.useRgba8 = this.fboProfile.isRgba8;

    this.simProgram = this.#createProgram(FULLSCREEN_VERT, buildSimFrag(this.useRgba8));
    this.renderProgram = this.#createProgram(FULLSCREEN_VERT, buildRenderFrag(this.useRgba8));
    this.probeProgram = this.#createProgram(FULLSCREEN_VERT, buildProbeFrag(this.useRgba8));

    this.#cacheUniforms();

    this.videoTexture = this.#createVideoTexture();
    this.coverScale = { scaleX: 1, scaleY: 1 };
    this.useCamera = false;

    this.params = {
      damping: 0.986,
      refraction: 1.15,
      dispersion: 1.0,
      mood: 1.0,
    };

    this.impulseQueue = [];
    this.simWidth = 512;
    this.simHeight = 512;
    this.fbos = [];
    this.idxPrev = 0;
    this.idxCurr = 1;
    this.idxNext = 2;

    this.probeFbo = this.#createProbeFbo();
    this.probeBuffer = new Uint8Array(16 * 16 * 4);

    this.resize();
    this.resetWater();
  }

  #compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile error: ${log}`);
    }
    return shader;
  }

  #createProgram(vertSrc, fragSrc) {
    const gl = this.gl;
    const vs = this.#compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = this.#compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`Program link error: ${log}`);
    }
    return prog;
  }

  #selectFboProfile() {
    const gl = this.gl;
    const candidates = [];

    if (this.extColorFloat && this.extFloatLinear) {
      candidates.push({
        label: 'RGBA32F',
        internalFormat: gl.RGBA32F,
        format: gl.RGBA,
        type: gl.FLOAT,
        filter: gl.LINEAR,
        isRgba8: false,
      });
    }

    if (this.extColorFloat) {
      candidates.push({
        label: 'RGBA16F',
        internalFormat: gl.RGBA16F,
        format: gl.RGBA,
        type: gl.HALF_FLOAT,
        filter: gl.LINEAR,
        isRgba8: false,
      });
    }

    candidates.push({
      label: 'RGBA8',
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
      isRgba8: true,
    });

    for (const profile of candidates) {
      if (this.#testFboProfile(profile)) {
        return profile;
      }
    }

    throw new Error('No complete WebGL2 FBO format available.');
  }

  #testFboProfile(profile) {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, profile.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, profile.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      profile.internalFormat,
      16,
      16,
      0,
      profile.format,
      profile.type,
      null
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return status === gl.FRAMEBUFFER_COMPLETE;
  }

  #createSimTarget(width, height) {
    const gl = this.gl;
    const p = this.fboProfile;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, p.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, p.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, p.internalFormat, width, height, 0, p.format, p.type, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (!complete) {
      throw new Error(`Simulation FBO incomplete for ${p.label}`);
    }

    return { tex, fbo, complete };
  }

  #createProbeFbo() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { tex, fbo };
  }

  #createVideoTexture() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([8, 42, 62, 255])
    );
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  #cacheUniforms() {
    const gl = this.gl;
    this.simUniforms = {
      uPrevTex: gl.getUniformLocation(this.simProgram, 'uPrevTex'),
      uCurrTex: gl.getUniformLocation(this.simProgram, 'uCurrTex'),
      uTexelSize: gl.getUniformLocation(this.simProgram, 'uTexelSize'),
      uAspect: gl.getUniformLocation(this.simProgram, 'uAspect'),
      uDamping: gl.getUniformLocation(this.simProgram, 'uDamping'),
      uImpulseCount: gl.getUniformLocation(this.simProgram, 'uImpulseCount'),
      uImpulsePos: gl.getUniformLocation(this.simProgram, 'uImpulsePos'),
      uImpulseParams: gl.getUniformLocation(this.simProgram, 'uImpulseParams'),
    };

    this.renderUniforms = {
      uHeightTex: gl.getUniformLocation(this.renderProgram, 'uHeightTex'),
      uVideoTex: gl.getUniformLocation(this.renderProgram, 'uVideoTex'),
      uTexelSize: gl.getUniformLocation(this.renderProgram, 'uTexelSize'),
      uResolution: gl.getUniformLocation(this.renderProgram, 'uResolution'),
      uCoverScale: gl.getUniformLocation(this.renderProgram, 'uCoverScale'),
      uTime: gl.getUniformLocation(this.renderProgram, 'uTime'),
      uUseCamera: gl.getUniformLocation(this.renderProgram, 'uUseCamera'),
      uRefraction: gl.getUniformLocation(this.renderProgram, 'uRefraction'),
      uDispersion: gl.getUniformLocation(this.renderProgram, 'uDispersion'),
      uMood: gl.getUniformLocation(this.renderProgram, 'uMood'),
    };

    this.probeUniforms = {
      uHeightTex: gl.getUniformLocation(this.probeProgram, 'uHeightTex'),
    };
  }

  #disposeFbos() {
    const gl = this.gl;
    for (const item of this.fbos) {
      gl.deleteFramebuffer(item.fbo);
      gl.deleteTexture(item.tex);
    }
    this.fbos = [];
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(window.innerWidth * dpr));
    const height = Math.max(1, Math.floor(window.innerHeight * dpr));

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    const aspect = width / height;
    const nextSimW = Math.min(704, Math.max(256, Math.round(512 * Math.sqrt(aspect))));
    const nextSimH = Math.min(704, Math.max(256, Math.round(512 / Math.sqrt(aspect))));

    if (this.fbos.length === 0 || nextSimW !== this.simWidth || nextSimH !== this.simHeight) {
      this.simWidth = nextSimW;
      this.simHeight = nextSimH;
      this.#disposeFbos();
      this.fbos = [
        this.#createSimTarget(this.simWidth, this.simHeight),
        this.#createSimTarget(this.simWidth, this.simHeight),
        this.#createSimTarget(this.simWidth, this.simHeight),
      ];
      this.idxPrev = 0;
      this.idxCurr = 1;
      this.idxNext = 2;
      this.resetWater();
    }
  }

  resetWater() {
    const gl = this.gl;
    const clearVal = this.useRgba8 ? [128 / 255, 0, 0.5, 1] : [0, 0, 0, 1];
    for (const target of this.fbos) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, this.simWidth, this.simHeight);
      gl.clearColor(clearVal[0], clearVal[1], clearVal[2], clearVal[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.impulseQueue.length = 0;
  }

  setParams(partial) {
    Object.assign(this.params, partial);
  }

  setUseCamera(enabled) {
    this.useCamera = Boolean(enabled);
  }

  getCoverScale() {
    return this.coverScale;
  }

  updateVideoFrame(videoEl) {
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
      return;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
    gl.bindTexture(gl.TEXTURE_2D, null);

    const canvasAspect = this.canvas.width / Math.max(1, this.canvas.height);
    const videoAspect = videoEl.videoWidth / Math.max(1, videoEl.videoHeight);

    if (canvasAspect > videoAspect) {
      this.coverScale.scaleX = 1.0;
      this.coverScale.scaleY = videoAspect / canvasAspect;
    } else {
      this.coverScale.scaleX = canvasAspect / videoAspect;
      this.coverScale.scaleY = 1.0;
    }
  }

  addImpulse(x0, y0, x1, y1, radius, strength, mode = 0) {
    if (this.impulseQueue.length >= MAX_IMPULSES) {
      this.impulseQueue.shift();
    }
    this.impulseQueue.push({ x0, y0, x1, y1, radius, strength, mode });
  }

  step() {
    const gl = this.gl;
    const prevTarget = this.fbos[this.idxPrev];
    const currTarget = this.fbos[this.idxCurr];
    const nextTarget = this.fbos[this.idxNext];

    gl.bindFramebuffer(gl.FRAMEBUFFER, nextTarget.fbo);
    gl.viewport(0, 0, this.simWidth, this.simHeight);
    gl.useProgram(this.simProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prevTarget.tex);
    gl.uniform1i(this.simUniforms.uPrevTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, currTarget.tex);
    gl.uniform1i(this.simUniforms.uCurrTex, 1);

    gl.uniform2f(this.simUniforms.uTexelSize, 1.0 / this.simWidth, 1.0 / this.simHeight);
    gl.uniform1f(this.simUniforms.uAspect, this.canvas.width / Math.max(1, this.canvas.height));
    gl.uniform1f(this.simUniforms.uDamping, this.params.damping);

    const count = Math.min(this.impulseQueue.length, MAX_IMPULSES);
    gl.uniform1i(this.simUniforms.uImpulseCount, count);

    if (count > 0) {
      const posArr = new Float32Array(MAX_IMPULSES * 4);
      const prmArr = new Float32Array(MAX_IMPULSES * 4);
      for (let i = 0; i < count; i++) {
        const imp = this.impulseQueue[i];
        const o = i * 4;
        posArr[o] = imp.x0;
        posArr[o + 1] = imp.y0;
        posArr[o + 2] = imp.x1;
        posArr[o + 3] = imp.y1;

        prmArr[o] = imp.radius;
        prmArr[o + 1] = imp.strength;
        prmArr[o + 2] = 1.0;
        prmArr[o + 3] = imp.mode;
      }
      gl.uniform4fv(this.simUniforms.uImpulsePos, posArr);
      gl.uniform4fv(this.simUniforms.uImpulseParams, prmArr);
      this.impulseQueue.length = 0;
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Rotate 3-buffer ring: prev <- curr, curr <- next, next <- old prev
    const oldPrev = this.idxPrev;
    this.idxPrev = this.idxCurr;
    this.idxCurr = this.idxNext;
    this.idxNext = oldPrev;
  }

  render(timeSeconds) {
    const gl = this.gl;
    const currTarget = this.fbos[this.idxCurr];

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.renderProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, currTarget.tex);
    gl.uniform1i(this.renderUniforms.uHeightTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.uniform1i(this.renderUniforms.uVideoTex, 1);

    gl.uniform2f(this.renderUniforms.uTexelSize, 1.0 / this.simWidth, 1.0 / this.simHeight);
    gl.uniform2f(this.renderUniforms.uResolution, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.renderUniforms.uCoverScale, this.coverScale.scaleX, this.coverScale.scaleY);
    gl.uniform1f(this.renderUniforms.uTime, timeSeconds);
    gl.uniform1f(this.renderUniforms.uUseCamera, this.useCamera ? 1.0 : 0.0);
    gl.uniform1f(this.renderUniforms.uRefraction, this.params.refraction);
    gl.uniform1f(this.renderUniforms.uDispersion, this.params.dispersion);
    gl.uniform1f(this.renderUniforms.uMood, this.params.mood);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // On-demand energy probe (never called in 60fps loop; used by diagnostics/verification)
  measureWaveActivity() {
    const gl = this.gl;
    const currTarget = this.fbos[this.idxCurr];

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo.fbo);
    gl.viewport(0, 0, 16, 16);
    gl.useProgram(this.probeProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, currTarget.tex);
    gl.uniform1i(this.probeUniforms.uHeightTex, 0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, this.probeBuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    let sum = 0;
    let peak = 0;
    for (let i = 0; i < this.probeBuffer.length; i += 4) {
      const val = this.probeBuffer[i] / 255;
      sum += val;
      if (val > peak) peak = val;
    }
    return {
      mean: Number((sum / 256).toFixed(4)),
      peak: Number(peak.toFixed(4)),
    };
  }

  getDiagnostics() {
    return {
      webgl2: true,
      fboFormat: this.fboProfile.label,
      fboComplete: this.fbos.length === 3 && this.fbos.every((f) => f.complete),
      simWidth: this.simWidth,
      simHeight: this.simHeight,
      extColorFloat: Boolean(this.extColorFloat),
      extFloatLinear: Boolean(this.extFloatLinear),
    };
  }
}
