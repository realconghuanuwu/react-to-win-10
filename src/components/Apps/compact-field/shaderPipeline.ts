import * as THREE from 'three';

export const SHADER_PRESETS = ['off', 'golden', 'overcast'] as const;
export type ShaderPreset = (typeof SHADER_PRESETS)[number];

export const SHADER_PRESET_LABELS: Record<ShaderPreset, string> = {
  off: 'Off (Vanilla)',
  golden: 'Golden Hour',
  overcast: 'Overcast',
};

export function defaultShaderPreset(touch: boolean): ShaderPreset {
  return touch ? 'off' : 'golden';
}

export interface ShaderPresetConfig {
  label: string;
  postEnabled: boolean;
  sunOffset: readonly [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogDensity: number;
  backgroundColor: string;
  exposure: number;
  envIntensity: number;
  // Sky dome parameters
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  skyGround: string;
  sunGlowColor: string;
  sunDiskColor: string;
  cloudColor: string;
  cloudShadowColor: string;
  cloudCoverage: number;
  cloudDensity: number;
  cloudSpeed: number;
  // Post-processing parameters
  bloomThreshold: number;
  bloomKnee: number;
  bloomStrength: number;
  sunGlareStrength: number;
  sunGlareColor: string;
  saturation: number;
  contrast: number;
  shadowTint: readonly [number, number, number];
  highlightTint: readonly [number, number, number];
  vignette: number;
  // Foliage sun translucency (fake SSS)
  sssColor: string;
  sssStrength: number;
}

export const SHADER_CONFIGS: Record<ShaderPreset, ShaderPresetConfig> = {
  off: {
    label: SHADER_PRESET_LABELS.off,
    postEnabled: false,
    sunOffset: [-16, 28, 12],
    sunColor: '#f4f2e8',
    sunIntensity: 1.95,
    hemiSky: '#e9eeed',
    hemiGround: '#4c533c',
    hemiIntensity: 1.9,
    fogColor: '#cbd1cf',
    fogDensity: 0.0028,
    backgroundColor: '#cbd1cf',
    exposure: 1.0,
    envIntensity: 0,
    skyZenith: '#7da2c8',
    skyMid: '#aec7db',
    skyHorizon: '#cbd1cf',
    skyGround: '#565c4a',
    sunGlowColor: '#fff3d6',
    sunDiskColor: '#fffaf0',
    cloudColor: '#ffffff',
    cloudShadowColor: '#a8b7c7',
    cloudCoverage: 0.45,
    cloudDensity: 0.0,
    cloudSpeed: 0.012,
    bloomThreshold: 1.15,
    bloomKnee: 0.4,
    bloomStrength: 0.0,
    sunGlareStrength: 0.0,
    sunGlareColor: '#ffe8b8',
    saturation: 1.0,
    contrast: 1.0,
    shadowTint: [1, 1, 1],
    highlightTint: [1, 1, 1],
    vignette: 0.0,
    sssColor: '#000000',
    sssStrength: 0.0,
  },
  golden: {
    label: SHADER_PRESET_LABELS.golden,
    postEnabled: true,
    sunOffset: [-34, 11.5, 16],
    sunColor: '#ffba73',
    sunIntensity: 2.65,
    hemiSky: '#98a9cc',
    hemiGround: '#4a3d30',
    hemiIntensity: 1.15,
    fogColor: '#e0b38a',
    fogDensity: 0.0027,
    backgroundColor: '#e0b38a',
    exposure: 1.08,
    envIntensity: 0.68,
    skyZenith: '#243c73',
    skyMid: '#7d6f96',
    skyHorizon: '#f2b179',
    skyGround: '#4a3c2f',
    sunGlowColor: '#ff9f4d',
    sunDiskColor: '#ffe3b3',
    cloudColor: '#ffd4a3',
    cloudShadowColor: '#665b78',
    cloudCoverage: 0.48,
    cloudDensity: 0.85,
    cloudSpeed: 0.013,
    bloomThreshold: 0.95,
    bloomKnee: 0.5,
    bloomStrength: 0.34,
    sunGlareStrength: 0.36,
    sunGlareColor: '#ffa959',
    saturation: 1.08,
    contrast: 1.07,
    shadowTint: [0.91, 0.95, 1.1],
    highlightTint: [1.08, 1.0, 0.89],
    vignette: 0.22,
    sssColor: '#e8a84a',
    sssStrength: 0.42,
  },
  overcast: {
    label: SHADER_PRESET_LABELS.overcast,
    postEnabled: true,
    sunOffset: [-18, 26, 12],
    sunColor: '#d9e3ed',
    sunIntensity: 1.45,
    hemiSky: '#b7c7d6',
    hemiGround: '#444b3c',
    hemiIntensity: 1.55,
    fogColor: '#aebbc4',
    fogDensity: 0.0033,
    backgroundColor: '#aebbc4',
    exposure: 1.02,
    envIntensity: 0.58,
    skyZenith: '#54687d',
    skyMid: '#7d90a1',
    skyHorizon: '#b5c1c9',
    skyGround: '#444a3f',
    sunGlowColor: '#d9e5f0',
    sunDiskColor: '#edf4fa',
    cloudColor: '#d2dce3',
    cloudShadowColor: '#637382',
    cloudCoverage: 0.68,
    cloudDensity: 0.92,
    cloudSpeed: 0.016,
    bloomThreshold: 1.05,
    bloomKnee: 0.4,
    bloomStrength: 0.22,
    sunGlareStrength: 0.09,
    sunGlareColor: '#d9e5f0',
    saturation: 0.94,
    contrast: 1.07,
    shadowTint: [0.94, 0.98, 1.05],
    highlightTint: [1.01, 1.02, 1.03],
    vignette: 0.2,
    sssColor: '#9fb886',
    sssStrength: 0.2,
  },
};

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenithColor;
uniform vec3 uMidColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uSunGlowColor;
uniform vec3 uSunDiskColor;
uniform vec3 uCloudColor;
uniform vec3 uCloudShadowColor;
uniform float uCloudCoverage;
uniform float uCloudDensity;
uniform float uCloudSpeed;
uniform float uTime;

varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmClouds(vec2 p) {
  float v = 0.0;
  float amp = 0.54;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.03 + vec2(17.3, 9.1);
    amp *= 0.48;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = dir.y;

  // Smooth atmospheric Rayleigh-style vertical gradient
  vec3 sky;
  if (h >= 0.0) {
    float t1 = pow(clamp(h, 0.0, 1.0), 0.42);
    float t2 = pow(clamp(h, 0.0, 1.0), 0.85);
    sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.52, t1));
    sky = mix(sky, uZenithColor, smoothstep(0.18, 1.0, t2));
  } else {
    sky = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.22, h));
  }

  // Mie forward scattering around the sun + HDR sun disk
  float sunDot = max(dot(dir, uSunDir), 0.0);
  float mieWide = pow(sunDot, 5.0) * 0.42;
  float mieTight = pow(sunDot, 48.0) * 0.65;
  float horizonBoost = 1.0 + (1.0 - smoothstep(0.0, 0.35, max(h, 0.0))) * 0.65;
  sky += uSunGlowColor * (mieWide * horizonBoost + mieTight);

  float sunDisk = smoothstep(0.9989, 0.99955, sunDot);
  sky += uSunDiskColor * sunDisk * 4.2 * smoothstep(-0.02, 0.04, h);

  // Soft animated procedural clouds projected onto sky plane
  if (uCloudDensity > 0.001 && h > 0.015) {
    vec2 cloudUv = dir.xz / (h + 0.16) * 0.88 + vec2(uTime * uCloudSpeed, uTime * uCloudSpeed * 0.37);
    float n = fbmClouds(cloudUv);
    float threshold = 1.0 - uCloudCoverage;
    float cloudMask = smoothstep(threshold, threshold + 0.36, n);
    float horizonFade = smoothstep(0.02, 0.24, h);
    float alpha = cloudMask * horizonFade * uCloudDensity;

    // Directional cloud lighting (brighter edges facing the sun)
    float nSun = fbmClouds(cloudUv + uSunDir.xz * 0.14);
    float lit = clamp((n - nSun) * 2.2 + 0.58 + pow(sunDot, 4.0) * 0.45, 0.0, 1.35);
    vec3 cCol = mix(uCloudShadowColor, uCloudColor, clamp(lit, 0.0, 1.0));
    cCol += uSunGlowColor * pow(sunDot, 6.0) * 0.42 * (1.0 - cloudMask * 0.4);
    sky = mix(sky, cCol, alpha);
  }

  gl_FragColor = vec4(sky, 1.0);
}
`;

const BLOOM_EXTRACT_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uThreshold;
uniform float uKnee;
uniform vec2 uTexelSize;

varying vec2 vUv;

vec3 prefilter(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / max(4.0 * uKnee, 0.0001);
  float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
  return c * max(contrib, 0.0);
}

void main() {
  // 4-tap box downsample to prevent shimmer on thin bright highlights
  vec2 o = uTexelSize * 0.5;
  vec3 c0 = prefilter(texture2D(tDiffuse, vUv + vec2(-o.x, -o.y)).rgb);
  vec3 c1 = prefilter(texture2D(tDiffuse, vUv + vec2( o.x, -o.y)).rgb);
  vec3 c2 = prefilter(texture2D(tDiffuse, vUv + vec2(-o.x,  o.y)).rgb);
  vec3 c3 = prefilter(texture2D(tDiffuse, vUv + vec2( o.x,  o.y)).rgb);
  gl_FragColor = vec4((c0 + c1 + c2 + c3) * 0.25, 1.0);
}
`;

const BLOOM_BLUR_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uDirection;

varying vec2 vUv;

void main() {
  // 5-tap bilinear-optimized Gaussian blur (9-tap effective kernel)
  vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
  vec2 off1 = uDirection * 1.384615;
  vec2 off2 = uDirection * 3.230769;
  sum += texture2D(tDiffuse, vUv + off1).rgb * 0.316216;
  sum += texture2D(tDiffuse, vUv - off1).rgb * 0.316216;
  sum += texture2D(tDiffuse, vUv + off2).rgb * 0.070270;
  sum += texture2D(tDiffuse, vUv - off2).rgb * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uVignette;
uniform vec2 uSunScreenPos;
uniform float uSunGlare;
uniform vec3 uSunGlareColor;
uniform float uAspect;

varying vec2 vUv;

vec3 acesFilmic(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 hdr = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;

  vec3 col = hdr + bloom * uBloomStrength;

  // Lightweight sun veil / atmospheric glare when looking toward the sun
  if (uSunGlare > 0.001) {
    vec2 sunUv = clamp(uSunScreenPos, vec2(0.02), vec2(0.98));
    // Sample quarter-res bloom near the sun to naturally dim glare when sun is occluded by terrain/buildings
    vec3 sunBloomSample = texture2D(tBloom, sunUv).rgb;
    float sunVisibility = clamp(dot(sunBloomSample, vec3(0.35, 0.45, 0.2)) * 1.4, 0.12, 1.0);

    vec2 delta = vUv - uSunScreenPos;
    delta.x *= uAspect;
    float dist = length(delta);
    float veil = exp(-dist * 2.4) * 0.55 + exp(-dist * 8.5) * 0.45;
    col += uSunGlareColor * veil * uSunGlare * sunVisibility;
  }

  // Exposure + ACES Filmic tone mapping
  col *= uExposure;
  col = acesFilmic(col);

  // Split-toning (warm highlights, cool shadows — BSL/Sildur's style)
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 tint = mix(uShadowTint, uHighlightTint, smoothstep(0.12, 0.82, luma));
  col *= tint;

  // Saturation / vibrance
  float luma2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma2), col, uSaturation);

  // Subtle S-curve contrast
  col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

  // Soft cinematic vignette
  if (uVignette > 0.001) {
    vec2 d = vUv - 0.5;
    float vig = 1.0 - dot(d, d) * uVignette * 1.45;
    col *= clamp(vig, 0.55, 1.0);
  }

  // Linear to sRGB output
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}
`;

function createFullscreenTriangleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  geo.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2),
  );
  return geo;
}

export interface ShaderPipelineOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  initialPreset: ShaderPreset;
  touchGraphics: boolean;
  onLightingChanged?: (
    sunOffset: THREE.Vector3,
    sunDir: THREE.Vector3,
    sssColor: THREE.Color,
    sssStrength: number,
  ) => void;
}

export function createShaderPipeline({
  renderer,
  scene,
  sun,
  hemi,
  initialPreset,
  touchGraphics,
  onLightingChanged,
}: ShaderPipelineOptions) {
  let activePreset: ShaderPreset = initialPreset;
  let config: ShaderPresetConfig = SHADER_CONFIGS[activePreset];

  const sunDir = new THREE.Vector3(-16, 28, 12).normalize();
  const sunOffsetVec = new THREE.Vector3(-16, 28, 12);
  const sssColorTmp = new THREE.Color();
  const drawSize = new THREE.Vector2();
  const camForward = new THREE.Vector3();
  const sunProjected = new THREE.Vector3();

  // --- Procedural Sky Dome ---
  const skyGeo = new THREE.SphereGeometry(1, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uZenithColor: { value: new THREE.Color() },
      uMidColor: { value: new THREE.Color() },
      uHorizonColor: { value: new THREE.Color() },
      uGroundColor: { value: new THREE.Color() },
      uSunGlowColor: { value: new THREE.Color() },
      uSunDiskColor: { value: new THREE.Color() },
      uCloudColor: { value: new THREE.Color() },
      uCloudShadowColor: { value: new THREE.Color() },
      uCloudCoverage: { value: 0.45 },
      uCloudDensity: { value: 0.78 },
      uCloudSpeed: { value: 0.011 },
      uTime: { value: 0 },
    },
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.scale.setScalar(1250);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = 100;
  skyDome.visible = false;
  scene.add(skyDome);

  // --- IBL Environment Map (PMREM baked once per preset change) ---
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const envSkyMat = skyMat.clone();
  const envSkyDome = new THREE.Mesh(skyGeo, envSkyMat);
  envSkyDome.scale.setScalar(50);
  envScene.add(envSkyDome);
  let envRT: THREE.WebGLRenderTarget | null = null;

  // --- Lightweight HDR Post-Processing Targets & Passes ---
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const msaaSamples = isWebGL2 && !touchGraphics ? 4 : 0;
  const targetType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;

  let rtWidth = 0;
  let rtHeight = 0;
  let sceneRT: THREE.WebGLRenderTarget | null = null;
  let bloomRT_A: THREE.WebGLRenderTarget | null = null;
  let bloomRT_B: THREE.WebGLRenderTarget | null = null;

  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = createFullscreenTriangleGeometry();

  const extractMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_EXTRACT_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: null },
      uThreshold: { value: 1.05 },
      uKnee: { value: 0.45 },
      uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    },
  });
  const extractScene = new THREE.Scene();
  extractScene.add(new THREE.Mesh(quadGeo, extractMat));

  const blurMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: null },
      uDirection: { value: new THREE.Vector2(1 / 256, 0) },
    },
  });
  const blurScene = new THREE.Scene();
  blurScene.add(new THREE.Mesh(quadGeo, blurMat));

  const compositeMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uBloomStrength: { value: 0.24 },
      uExposure: { value: 1.06 },
      uSaturation: { value: 1.12 },
      uContrast: { value: 1.05 },
      uShadowTint: { value: new THREE.Vector3(0.95, 0.98, 1.06) },
      uHighlightTint: { value: new THREE.Vector3(1.05, 1.01, 0.94) },
      uVignette: { value: 0.16 },
      uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
      uSunGlare: { value: 0.0 },
      uSunGlareColor: { value: new THREE.Color('#ffe2ad') },
      uAspect: { value: 16 / 9 },
    },
  });
  const compositeScene = new THREE.Scene();
  compositeScene.add(new THREE.Mesh(quadGeo, compositeMat));

  function disposeTargets() {
    sceneRT?.dispose();
    bloomRT_A?.dispose();
    bloomRT_B?.dispose();
    sceneRT = null;
    bloomRT_A = null;
    bloomRT_B = null;
    rtWidth = 0;
    rtHeight = 0;
  }

  function ensureTargets(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (sceneRT && rtWidth === w && rtHeight === h) return;

    disposeTargets();
    rtWidth = w;
    rtHeight = h;

    sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: msaaSamples,
    });

    const bw = Math.max(1, Math.floor(w / 4));
    const bh = Math.max(1, Math.floor(h / 4));
    const bloomOpts: THREE.RenderTargetOptions = {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    bloomRT_A = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    bloomRT_B = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
  }

  function syncSkyUniforms(mat: THREE.ShaderMaterial, cfg: ShaderPresetConfig) {
    mat.uniforms.uSunDir.value.copy(sunDir);
    mat.uniforms.uZenithColor.value.set(cfg.skyZenith);
    mat.uniforms.uMidColor.value.set(cfg.skyMid);
    mat.uniforms.uHorizonColor.value.set(cfg.skyHorizon);
    mat.uniforms.uGroundColor.value.set(cfg.skyGround);
    mat.uniforms.uSunGlowColor.value.set(cfg.sunGlowColor);
    mat.uniforms.uSunDiskColor.value.set(cfg.sunDiskColor);
    mat.uniforms.uCloudColor.value.set(cfg.cloudColor);
    mat.uniforms.uCloudShadowColor.value.set(cfg.cloudShadowColor);
    mat.uniforms.uCloudCoverage.value = cfg.cloudCoverage;
    mat.uniforms.uCloudDensity.value = cfg.cloudDensity;
    mat.uniforms.uCloudSpeed.value = cfg.cloudSpeed;
  }

  function bakeEnvironment(cfg: ShaderPresetConfig) {
    envRT?.dispose();
    envRT = null;
    if (!cfg.postEnabled || cfg.envIntensity <= 0) {
      scene.environment = null;
      return;
    }
    syncSkyUniforms(envSkyMat, cfg);
    envSkyMat.uniforms.uTime.value = 0;
    const prevToneMapping = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    envRT = pmrem.fromScene(envScene, 0.04);
    renderer.toneMapping = prevToneMapping;
    scene.environment = envRT.texture;
    scene.environmentIntensity = cfg.envIntensity;
  }

  function applyPreset(preset: ShaderPreset) {
    activePreset = preset;
    config = SHADER_CONFIGS[preset];

    sunOffsetVec.set(config.sunOffset[0], config.sunOffset[1], config.sunOffset[2]);
    sunDir.copy(sunOffsetVec).normalize();

    sun.color.set(config.sunColor);
    sun.intensity = config.sunIntensity;
    hemi.color.set(config.hemiSky);
    hemi.groundColor.set(config.hemiGround);
    hemi.intensity = config.hemiIntensity;

    scene.background = new THREE.Color(config.backgroundColor);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(config.fogColor);
      scene.fog.density = config.fogDensity;
    } else {
      scene.fog = new THREE.FogExp2(config.fogColor, config.fogDensity);
    }

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = config.exposure;

    skyDome.visible = config.postEnabled;
    if (config.postEnabled) {
      syncSkyUniforms(skyMat, config);
      extractMat.uniforms.uThreshold.value = config.bloomThreshold;
      extractMat.uniforms.uKnee.value = config.bloomKnee;
      compositeMat.uniforms.uBloomStrength.value = config.bloomStrength;
      compositeMat.uniforms.uExposure.value = config.exposure;
      compositeMat.uniforms.uSaturation.value = config.saturation;
      compositeMat.uniforms.uContrast.value = config.contrast;
      compositeMat.uniforms.uShadowTint.value.set(
        config.shadowTint[0],
        config.shadowTint[1],
        config.shadowTint[2],
      );
      compositeMat.uniforms.uHighlightTint.value.set(
        config.highlightTint[0],
        config.highlightTint[1],
        config.highlightTint[2],
      );
      compositeMat.uniforms.uVignette.value = config.vignette;
      compositeMat.uniforms.uSunGlareColor.value.set(config.sunGlareColor);
    } else {
      disposeTargets();
    }

    bakeEnvironment(config);

    sssColorTmp.set(config.sssColor);
    onLightingChanged?.(sunOffsetVec, sunDir, sssColorTmp, config.sssStrength);
  }

  applyPreset(initialPreset);

  return {
    getPreset: () => activePreset,
    setPreset(next: ShaderPreset) {
      if (next === activePreset) return;
      applyPreset(next);
    },
    setAirborneFogFactor(factor: number) {
      if (scene.fog instanceof THREE.FogExp2) {
        const clamped = Math.max(0.45, Math.min(1, factor));
        scene.fog.density = config.fogDensity * clamped;
      }
    },
    getSunOffset: () => sunOffsetVec,
    getSunDir: () => sunDir,
    getSssParams() {
      sssColorTmp.set(config.sssColor);
      return { color: sssColorTmp, strength: config.sssStrength };
    },
    render(camera: THREE.PerspectiveCamera, elapsedSeconds: number) {
      if (!config.postEnabled) {
        renderer.render(scene, camera);
        return;
      }

      // Keep sky dome infinitely far relative to camera & drift clouds smoothly
      skyDome.position.copy(camera.position);
      skyMat.uniforms.uTime.value = elapsedSeconds;

      renderer.getDrawingBufferSize(drawSize);
      if (drawSize.x < 1 || drawSize.y < 1) return;
      ensureTargets(drawSize.x, drawSize.y);
      if (!sceneRT || !bloomRT_A || !bloomRT_B) {
        renderer.render(scene, camera);
        return;
      }

      const prevToneMapping = renderer.toneMapping;
      const prevAutoClear = renderer.autoClear;

      // 1. Render main 3D scene into linear HDR MSAA render target
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, camera);

      // 2. Quarter-res bright extract
      renderer.autoClear = false;
      extractMat.uniforms.tDiffuse.value = sceneRT.texture;
      extractMat.uniforms.uTexelSize.value.set(1 / rtWidth, 1 / rtHeight);
      renderer.setRenderTarget(bloomRT_A);
      renderer.render(extractScene, postCam);

      // 3. Separable Gaussian blur (Horizontal -> Vertical)
      const bw = bloomRT_A.width;
      const bh = bloomRT_A.height;
      blurMat.uniforms.tDiffuse.value = bloomRT_A.texture;
      blurMat.uniforms.uDirection.value.set(1 / bw, 0);
      renderer.setRenderTarget(bloomRT_B);
      renderer.render(blurScene, postCam);

      blurMat.uniforms.tDiffuse.value = bloomRT_B.texture;
      blurMat.uniforms.uDirection.value.set(0, 1 / bh);
      renderer.setRenderTarget(bloomRT_A);
      renderer.render(blurScene, postCam);

      // 4. Project sun to screen UV for subtle atmospheric glare
      camera.getWorldDirection(camForward);
      const sunFacing = camForward.dot(sunDir);
      if (sunFacing > 0.15 && config.sunGlareStrength > 0.001) {
        sunProjected.copy(camera.position).addScaledVector(sunDir, 300).project(camera);
        compositeMat.uniforms.uSunScreenPos.value.set(
          sunProjected.x * 0.5 + 0.5,
          sunProjected.y * 0.5 + 0.5,
        );
        const facingFade = THREE.MathUtils.smoothstep(sunFacing, 0.15, 0.75);
        compositeMat.uniforms.uSunGlare.value = config.sunGlareStrength * facingFade;
      } else {
        compositeMat.uniforms.uSunGlare.value = 0;
      }

      // 5. Final composite + ACES Filmic + Color Grading + Vignette -> Screen
      compositeMat.uniforms.tScene.value = sceneRT.texture;
      compositeMat.uniforms.tBloom.value = bloomRT_A.texture;
      compositeMat.uniforms.uAspect.value = rtWidth / rtHeight;
      renderer.setRenderTarget(null);
      renderer.render(compositeScene, postCam);

      renderer.autoClear = prevAutoClear;
      renderer.toneMapping = prevToneMapping;
    },
    dispose() {
      disposeTargets();
      envRT?.dispose();
      envRT = null;
      scene.environment = null;
      pmrem.dispose();
      skyDome.removeFromParent();
      skyGeo.dispose();
      skyMat.dispose();
      envSkyMat.dispose();
      quadGeo.dispose();
      extractMat.dispose();
      blurMat.dispose();
      compositeMat.dispose();
    },
  };
}
