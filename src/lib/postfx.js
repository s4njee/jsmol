// postfx.js — postprocessing effects ported from ~/projects/atom3
// (src/postprocessing/{effects,fx-composer,fx-state}.ts), which themselves were
// ported from eva. Loaded as an ESM module via the reference's import map; bare
// `three` / `postprocessing` imports resolve to the SAME instances the scene
// uses. Exposes window.PostFx = { FxComposer } for the classic-script logic.
//
// No build step: keep this file dependency-free and import-map-clean.

import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  RenderPass,
} from 'postprocessing'
import { Uniform, Vector2 } from 'three'

/* ------------------------------------------------------------------ effects */

const hueSaturationFragment = /* glsl */ `
  uniform float hue;
  uniform float saturation;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec4 color = inputColor;
    float angle = hue;
    float s = sin(angle);
    float c = cos(angle);
    vec3 weights = vec3(0.2126, 0.7152, 0.0722);
    mat3 hueRotation = mat3(
      weights.x + c * (1.0 - weights.x) + s * (-weights.x),
      weights.x + c * (-weights.x) + s * 0.143,
      weights.x + c * (-weights.x) + s * (-(1.0 - weights.x)),
      weights.y + c * (-weights.y) + s * (-weights.y),
      weights.y + c * (1.0 - weights.y) + s * 0.140,
      weights.y + c * (-weights.y) + s * weights.y,
      weights.z + c * (-weights.z) + s * (1.0 - weights.z),
      weights.z + c * (-weights.z) + s * (-0.283),
      weights.z + c * (1.0 - weights.z) + s * weights.z
    );
    color.rgb = hueRotation * color.rgb;
    float luma = dot(color.rgb, weights);
    color.rgb = mix(vec3(luma), color.rgb, 1.0 + saturation);
    outputColor = color;
  }
`

const barrelBlurFragment = /* glsl */ `
  uniform float amount;
  uniform vec2 offset;
  uniform float samples;

  vec2 barrelDistort(vec2 uv, float distortion) {
    vec2 centered = uv - 0.5 - offset;
    float radius = dot(centered, centered);
    return uv + centered * radius * distortion;
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec4 color = vec4(0.0);
    float totalWeight = 0.0;

    for (int i = 0; i < 10; i += 1) {
      if (float(i) >= samples) break;
      float t = samples <= 1.0 ? 0.0 : float(i) / max(samples - 1.0, 1.0);
      float distortion = mix(0.0, amount, t);
      vec2 distortedUv = clamp(barrelDistort(uv, distortion), 0.0, 1.0);
      float weight = 1.0 - t * 0.6;
      color += texture2D(inputBuffer, distortedUv) * weight;
      totalWeight += weight;
    }

    outputColor = color / max(totalWeight, 0.0001);
  }
`

const scanlineFragment = /* glsl */ `
  uniform float time;
  uniform float density;
  uniform float opacity;
  uniform float scrollSpeed;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec4 color = texture2D(inputBuffer, uv);
    float wave = sin((uv.y + time * scrollSpeed) * density * 300.0) * 0.5 + 0.5;
    float lineMask = smoothstep(0.15, 0.85, wave);
    float shading = mix(0.45, 1.0, lineMask);
    color.rgb *= mix(1.0, shading, opacity);
    outputColor = vec4(color.rgb, inputColor.a);
  }
`

const databendFragment = /* glsl */ `
  uniform float time;
  uniform float intensity;
  uniform float threshold;
  uniform float sliceCount;
  uniform float colorDrift;
  uniform float staticAmount;

  float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
  }

  float luma(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
  }

  void mainImage(const in vec4 inputColor, const in vec2 vUv, out vec4 outputColor) {
    vec2 uv = vUv;
    float bandY = uv.y * sliceCount;
    float slice = floor(bandY);
    float bandBlend = smoothstep(0.15, 0.85, fract(bandY));
    float timeCoarse = floor(time * 5.0);
    float timeFine = floor(time * 8.0);
    float coarseShift = rand(vec2(floor(uv.y * 18.0), timeCoarse)) - 0.5;
    float fineShift = rand(vec2(slice, timeFine)) - 0.5;
    float sliceShift = mix(coarseShift, fineShift, 0.35 + 0.25 * bandBlend) * 0.14 * intensity;
    uv.x = fract(uv.x + sliceShift);

    float bendNoise = rand(vec2(floor(uv.x * 24.0), slice + floor(time * 4.0))) - 0.5;
    uv.y += bendNoise * 0.022 * intensity;
    uv = clamp(uv, 0.001, 0.999);

    vec4 base = texture2D(inputBuffer, uv);
    float brightness = luma(base.rgb);
    float sortMask = smoothstep(threshold, 1.0, brightness);
    float smearNoise = rand(vec2(slice * 1.73, floor(time * 6.0)));
    float smear = sortMask * intensity * (0.012 + 0.022 * smearNoise);

    vec2 sortUv = clamp(vec2(fract(uv.x + smear), uv.y), 0.001, 0.999);
    vec4 sorted = texture2D(inputBuffer, sortUv);

    float blockNoise = rand(vec2(floor(uv.x * 14.0) + slice, floor(time * 7.0)));
    vec2 blockUv = uv;
    if (blockNoise > 0.915) {
      blockUv.x = fract(blockUv.x + (blockNoise - 0.5) * 0.14 * intensity);
      blockUv.y = clamp(blockUv.y + (rand(vec2(slice * 0.37, floor(time * 9.0))) - 0.5) * 0.032 * intensity, 0.001, 0.999);
    }
    vec4 blocky = texture2D(inputBuffer, blockUv);

    float channelJitter = (rand(vec2(slice + 4.0, floor(time * 6.0))) - 0.5) * colorDrift * intensity * 5.5;
    float red = texture2D(inputBuffer, clamp(uv + vec2(channelJitter, 0.0), 0.001, 0.999)).r;
    float green = sorted.g;
    float blue = texture2D(inputBuffer, clamp(uv - vec2(channelJitter * 1.5, 0.0), 0.001, 0.999)).b;

    vec3 databent = vec3(red, green, blue);
    databent = mix(databent, sorted.rgb, sortMask * 0.34);
    databent = mix(databent, blocky.rgb, 0.2 * intensity);

    float posterize = 9.0 + floor(intensity * 4.0);
    databent = floor(databent * posterize) / posterize;

    float scanFlicker = 1.0 - 0.035 * intensity * step(0.965, rand(vec2(slice, floor(time * 14.0))));
    databent *= scanFlicker;

    float staticNoise = rand(vec2(floor(vUv.x * 420.0) + floor(time * 48.0), floor(vUv.y * 320.0)));
    float staticFlicker = rand(vec2(floor(vUv.y * 180.0), floor(time * 36.0))) - 0.5;
    vec3 staticLayer = vec3(0.84 + staticNoise * 0.32 + staticFlicker * 0.18);
    vec3 tvMix = mix(base.rgb, databent, 0.74);
    tvMix = mix(tvMix, tvMix * staticLayer, staticAmount);

    outputColor = vec4(tvMix, inputColor.a);
  }
`

const glitchBurstFragment = /* glsl */ `
  uniform float time;
  uniform float amount;
  uniform float seed;
  uniform float columns;

  float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void mainImage(const in vec4 inputColor, const in vec2 vUv, out vec4 outputColor) {
    vec2 uv = vUv;
    float blockY = floor(uv.y * (10.0 + seed * 20.0)) / 10.0;
    float noise = rand(vec2(blockY, seed + time));
    float glitchLine = step(1.0 - amount * 0.3, noise);
    uv.x += glitchLine * (rand(vec2(blockY, time)) - 0.5) * amount * 0.15;

    float shift = amount * 0.015 * (rand(vec2(time, seed)) - 0.5);
    vec4 cr = texture2D(inputBuffer, clamp(vec2(uv.x + shift, uv.y), 0.0, 1.0));
    vec4 cg = texture2D(inputBuffer, uv);
    vec4 cb = texture2D(inputBuffer, clamp(vec2(uv.x - shift, uv.y), 0.0, 1.0));
    vec4 color = vec4(cr.r, cg.g, cb.b, cg.a);

    float columnMask = step(0.001, columns);
    float columnsNoise = columnMask * step(0.5, fract(floor(vUv.x / max(columns, 0.001)) * 0.5));
    color.rgb = mix(color.rgb, color.rgb * 0.92, columnsNoise * amount * 0.08);

    float flicker = rand(vec2(time * 100.0, uv.y * 50.0));
    color.rgb *= 1.0 - amount * 0.08 * step(0.97, flicker);
    outputColor = color;
  }
`

const pixelMosaicFragment = /* glsl */ `
  uniform vec2 resolution;
  uniform float pixelSize;
  uniform float time;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float animatedSize = pixelSize + 0.5 * sin(time * 0.6);
    float ps = max(animatedSize, 2.0);

    vec2 pixelCount = resolution / ps;
    vec2 cell = floor(uv * pixelCount);
    vec2 cellCenter = (cell + 0.5) / pixelCount;

    vec4 color = texture2D(inputBuffer, cellCenter);

    vec2 cellUv = fract(uv * pixelCount);
    float gridX = smoothstep(0.0, 0.06, cellUv.x) * smoothstep(0.0, 0.06, 1.0 - cellUv.x);
    float gridY = smoothstep(0.0, 0.06, cellUv.y) * smoothstep(0.0, 0.06, 1.0 - cellUv.y);
    float grid = gridX * gridY;
    color.rgb *= mix(0.82, 1.0, grid);

    float levels = 24.0;
    color.rgb = floor(color.rgb * levels + 0.5) / levels;

    outputColor = color;
  }
`

const thermalVisionFragment = /* glsl */ `
  uniform float time;
  uniform vec2 resolution;

  float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
  }

  vec3 thermalRamp(float t) {
    vec3 c0 = vec3(0.0, 0.0, 0.12);
    vec3 c1 = vec3(0.08, 0.02, 0.58);
    vec3 c2 = vec3(0.52, 0.0, 0.72);
    vec3 c3 = vec3(0.90, 0.05, 0.15);
    vec3 c4 = vec3(1.0, 0.55, 0.0);
    vec3 c5 = vec3(1.0, 0.92, 0.2);
    vec3 c6 = vec3(1.0, 1.0, 1.0);

    if (t < 0.15) return mix(c0, c1, t / 0.15);
    if (t < 0.30) return mix(c1, c2, (t - 0.15) / 0.15);
    if (t < 0.50) return mix(c2, c3, (t - 0.30) / 0.20);
    if (t < 0.70) return mix(c3, c4, (t - 0.50) / 0.20);
    if (t < 0.88) return mix(c4, c5, (t - 0.70) / 0.18);
    return mix(c5, c6, (t - 0.88) / 0.12);
  }

  void mainImage(const in vec4 inputColor, const in vec2 vUv, out vec4 outputColor) {
    vec4 baseSrc = texture2D(inputBuffer, vUv);
    float baseLuma = dot(baseSrc.rgb, vec3(0.2126, 0.7152, 0.0722));
    float heat = clamp(baseLuma * 1.8, 0.0, 1.0);

    float shimmerIntensity = 0.0005 + (pow(heat, 2.0) * 0.006);
    vec2 shimmer = vec2(
      sin(vUv.y * 40.0 + time * 3.0) * shimmerIntensity,
      cos(vUv.x * 35.0 + time * 2.5) * (shimmerIntensity * 0.8)
    );

    vec2 uv = vUv + shimmer;
    vec4 src = texture2D(inputBuffer, uv);
    float distortedLuma = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
    float finalHeat = clamp(distortedLuma * 1.8, 0.0, 1.0);

    vec3 thermal = thermalRamp(finalHeat);
    float noise = (rand(vUv * resolution + time * 100.0) - 0.5) * 0.06;
    thermal += noise;

    outputColor = vec4(thermal, inputColor.a);
  }
`

const screenXrayFragment = /* glsl */ `
  uniform float time;
  uniform vec2 resolution;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec2 texel = 1.0 / resolution;
    vec3 weights = vec3(0.2126, 0.7152, 0.0722);

    float center = dot(inputColor.rgb, weights);
    float north = dot(texture2D(inputBuffer, clamp(uv + vec2(0.0, texel.y), 0.0, 1.0)).rgb, weights);
    float south = dot(texture2D(inputBuffer, clamp(uv - vec2(0.0, texel.y), 0.0, 1.0)).rgb, weights);
    float east = dot(texture2D(inputBuffer, clamp(uv + vec2(texel.x, 0.0), 0.0, 1.0)).rgb, weights);
    float west = dot(texture2D(inputBuffer, clamp(uv - vec2(texel.x, 0.0), 0.0, 1.0)).rgb, weights);

    float edge = abs(center - north) + abs(center - south) + abs(center - east) + abs(center - west);
    float pulse = 0.78 + 0.22 * sin(time * 7.5);
    float scanline = 0.82 + 0.18 * sin((uv.y * resolution.y * 0.22) - (time * 14.0));

    vec3 base = mix(vec3(0.03, 0.07, 0.12), vec3(0.05, 0.42, 0.58), smoothstep(0.02, 0.55, center));
    vec3 highlight = vec3(0.72, 1.0, 1.0) * smoothstep(0.08, 0.55, center + edge * 0.8) * pulse;
    vec3 color = (base + highlight) * scanline;

    outputColor = vec4(color, inputColor.a);
  }
`

class SharedHueSaturationEffect extends Effect {
  constructor({ hue = 0, saturation = 0 } = {}) {
    const hueUniform = new Uniform(hue)
    const saturationUniform = new Uniform(saturation)
    super('SharedHueSaturationEffect', hueSaturationFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['hue', hueUniform],
        ['saturation', saturationUniform],
      ]),
    })
    this.hueUniform = hueUniform
    this.saturationUniform = saturationUniform
  }
  setHue(value) { this.hueUniform.value = value }
  setSaturation(value) { this.saturationUniform.value = value }
}

class SharedBarrelBlurEffect extends Effect {
  constructor({ amount = 0.12, offset = new Vector2(0, 0), samples = 10 } = {}) {
    const amountUniform = new Uniform(amount)
    const offsetUniform = new Uniform(offset)
    const samplesUniform = new Uniform(samples)
    super('SharedBarrelBlurEffect', barrelBlurFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['amount', amountUniform],
        ['offset', offsetUniform],
        ['samples', samplesUniform],
      ]),
    })
    this.amountUniform = amountUniform
    this.offsetUniform = offsetUniform
    this.samplesUniform = samplesUniform
  }
  setAmount(value) { this.amountUniform.value = value }
  setOffset(value) { this.offsetUniform.value.copy(value) }
  setSamples(value) { this.samplesUniform.value = value }
}

class SharedScanlineEffect extends Effect {
  constructor() {
    const densityUniform = new Uniform(4)
    const opacityUniform = new Uniform(1)
    const scrollSpeedUniform = new Uniform(0.08)
    const timeUniform = new Uniform(0)
    super('SharedScanlineEffect', scanlineFragment, {
      attributes: EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['density', densityUniform],
        ['opacity', opacityUniform],
        ['scrollSpeed', scrollSpeedUniform],
        ['time', timeUniform],
      ]),
    })
    this.densityUniform = densityUniform
    this.opacityUniform = opacityUniform
    this.scrollSpeedUniform = scrollSpeedUniform
    this.timeUniform = timeUniform
  }
  setDensity(value) { this.densityUniform.value = value }
  setOpacity(value) { this.opacityUniform.value = value }
  setScrollSpeed(value) { this.scrollSpeedUniform.value = value }
  update(_renderer, _inputBuffer, deltaTime) { this.timeUniform.value += deltaTime ?? 0 }
}

class SharedDatabendEffect extends Effect {
  constructor() {
    const timeUniform = new Uniform(0)
    super('SharedDatabendEffect', databendFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['time', timeUniform],
        ['intensity', new Uniform(0.7)],
        ['threshold', new Uniform(0.5)],
        ['sliceCount', new Uniform(44)],
        ['colorDrift', new Uniform(0.006)],
        ['staticAmount', new Uniform(0.09)],
      ]),
    })
    this.timeUniform = timeUniform
  }
  update(_renderer, _inputBuffer, deltaTime) { this.timeUniform.value += deltaTime ?? 0 }
}

class SharedGlitchBurstEffect extends Effect {
  constructor() {
    const amountUniform = new Uniform(0)
    const seedUniform = new Uniform(0)
    const timeUniform = new Uniform(0)
    super('SharedGlitchBurstEffect', glitchBurstFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['amount', amountUniform],
        ['columns', new Uniform(0.05)],
        ['seed', seedUniform],
        ['time', timeUniform],
      ]),
    })
    this.amountUniform = amountUniform
    this.seedUniform = seedUniform
    this.timeUniform = timeUniform
    this.active = false
    this.duration = 0.4
    this.elapsed = 0
    this.strength = 1
  }
  setDuration(value) { this.duration = Math.max(value, 0.01) }
  setStrength(value) { this.strength = value }
  trigger() {
    this.active = true
    this.elapsed = 0
    this.seedUniform.value = Math.random() * 100
  }
  update(_renderer, _inputBuffer, deltaTime) {
    const delta = deltaTime ?? 0
    this.timeUniform.value += delta
    if (!this.active) {
      this.amountUniform.value = 0
      return
    }
    this.elapsed += delta
    const progress = this.elapsed / this.duration
    if (progress >= 1) {
      this.active = false
      this.amountUniform.value = 0
      return
    }
    const burst = progress < 0.3 ? progress / 0.3 : 1 - (progress - 0.3) / 0.7
    this.amountUniform.value = burst * this.strength
  }
}

class SharedPixelMosaicEffect extends Effect {
  constructor() {
    const resolutionUniform = new Uniform(new Vector2(window.innerWidth, window.innerHeight))
    const timeUniform = new Uniform(0)
    super('SharedPixelMosaicEffect', pixelMosaicFragment, {
      attributes: EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['resolution', resolutionUniform],
        ['pixelSize', new Uniform(7.5)],
        ['time', timeUniform],
      ]),
    })
    this.resolutionUniform = resolutionUniform
    this.timeUniform = timeUniform
  }
  setSize(width, height) { this.resolutionUniform.value.set(width, height) }
  update(_renderer, _inputBuffer, deltaTime) { this.timeUniform.value += deltaTime ?? 0 }
}

class SharedThermalVisionEffect extends Effect {
  constructor() {
    const resolutionUniform = new Uniform(new Vector2(window.innerWidth, window.innerHeight))
    const timeUniform = new Uniform(0)
    super('SharedThermalVisionEffect', thermalVisionFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['resolution', resolutionUniform],
        ['time', timeUniform],
      ]),
    })
    this.resolutionUniform = resolutionUniform
    this.timeUniform = timeUniform
  }
  setSize(width, height) { this.resolutionUniform.value.set(width, height) }
  update(_renderer, _inputBuffer, deltaTime) { this.timeUniform.value += deltaTime ?? 0 }
}

class SharedScreenXrayEffect extends Effect {
  constructor() {
    const resolutionUniform = new Uniform(new Vector2(window.innerWidth, window.innerHeight))
    const timeUniform = new Uniform(0)
    super('SharedScreenXrayEffect', screenXrayFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['resolution', resolutionUniform],
        ['time', timeUniform],
      ]),
    })
    this.resolutionUniform = resolutionUniform
    this.timeUniform = timeUniform
  }
  setSize(width, height) { this.resolutionUniform.value.set(width, height) }
  update(_renderer, _inputBuffer, deltaTime) { this.timeUniform.value += deltaTime ?? 0 }
}

/* ------------------------------------------------------------- fx state */

const SHARED_FX_NONE = 'none'
const SHARED_FX_CINEMATIC = 'cinematic'
const SHARED_FX_DATABEND = 'databend'
const HUE_CYCLE_SPEED = (Math.PI * 2) / 8

function createInitialSharedSpecialEffectState(overrides = {}) {
  return {
    chromaticAberrationEnabled: false,
    currentFx: SHARED_FX_NONE,
    hue: 0,
    hueCycleBaseHue: 0,
    hueCycleEnabled: false,
    hueCycleSavedEnabled: false,
    hueCycleSavedHue: 0,
    hueCycleSavedSaturation: 0,
    hueCycleStartTime: 0,
    hueSatEnabled: false,
    pixelMosaicEnabled: false,
    restoreChromaticAfterXray: false,
    saturation: 0,
    scanlinesEnabled: false,
    thermalVisionEnabled: false,
    xrayMode: false,
    ...overrides,
  }
}

function toggleSharedFxMode(currentFx, nextFx) {
  return currentFx === nextFx ? SHARED_FX_NONE : nextFx
}

function setChromaticAberrationState(state, enabled) {
  if (!enabled) {
    return { ...state, chromaticAberrationEnabled: false, restoreChromaticAfterXray: false }
  }
  if (state.xrayMode) {
    return { chromaticAberrationEnabled: true, restoreChromaticAfterXray: false, xrayMode: false }
  }
  return { ...state, chromaticAberrationEnabled: true }
}

function setXrayModeState(state, enabled) {
  if (!enabled) {
    return {
      chromaticAberrationEnabled: state.restoreChromaticAfterXray,
      restoreChromaticAfterXray: false,
      xrayMode: false,
    }
  }
  if (state.xrayMode) return state
  return {
    chromaticAberrationEnabled: false,
    restoreChromaticAfterXray: state.chromaticAberrationEnabled,
    xrayMode: true,
  }
}

function toggleHueCycleState(state, now) {
  if (!state.hueCycleEnabled) {
    return {
      ...state,
      hueCycleBaseHue: state.hue,
      hueCycleEnabled: true,
      hueCycleSavedEnabled: state.hueSatEnabled,
      hueCycleSavedHue: state.hue,
      hueCycleSavedSaturation: state.saturation,
      hueCycleStartTime: now,
      hueSatEnabled: true,
      saturation: 1,
    }
  }
  return {
    ...state,
    hue: state.hueCycleSavedHue,
    hueCycleEnabled: false,
    hueSatEnabled: state.hueCycleSavedEnabled,
    saturation: state.hueCycleSavedSaturation,
  }
}

function getHueCycleHue(baseHue, startTime, now) {
  return ((baseHue + (now - startTime) * HUE_CYCLE_SPEED + Math.PI) % (Math.PI * 2)) - Math.PI
}

function applySharedSpecialEffectAction(state, action, now) {
  switch (action) {
    case 'cinematic':
      // `4` toggles the scanline layer directly (it starts enabled when
      // scanlinesDefault is set); cinematic's barrel is no longer bound.
      return { ...state, scanlinesEnabled: !state.scanlinesEnabled }
    case 'databend':
      return { ...state, currentFx: toggleSharedFxMode(state.currentFx, SHARED_FX_DATABEND) }
    case 'chromaticAberration':
      return { ...state, ...setChromaticAberrationState(state, !state.chromaticAberrationEnabled) }
    case 'hueCycle':
      return { ...state, ...toggleHueCycleState(state, now) }
    case 'pixelMosaic':
      return { ...state, pixelMosaicEnabled: !state.pixelMosaicEnabled }
    case 'thermalVision':
      return { ...state, thermalVisionEnabled: !state.thermalVisionEnabled }
    case 'xrayMode':
      return { ...state, ...setXrayModeState(state, !state.xrayMode) }
    default:
      return state
  }
}

/* ------------------------------------------------------------ composer */

/** Toggleable effect passes, in composer order (mirrors eva's stack). */
const FX_ORDER = [
  'bloom',
  'scanline',
  'barrel',
  'chromatic',
  'glitch',
  'databend',
  'hueSat',
  'pixel',
  'thermal',
  'xray',
]

const CHROMATIC_OSCILLATION_SPEED = 3.2

export class FxComposer {
  constructor(renderer, scene, camera, options = {}) {
    this.now = options.now ?? (() => performance.now() / 1000)

    this.composer = new EffectComposer(renderer)
    this.composer.addPass(new RenderPass(scene, camera))
    this.passes = new Map()
    this.chromaticOffset = new Vector2()
    // scanlinesDefault seeds scanlinesEnabled so they start ON but stay
    // toggleable (the `4` hotkey flips the flag, which syncFromState honours).
    this.state = createInitialSharedSpecialEffectState(options.scanlinesDefault ? { scanlinesEnabled: true } : {})

    // The 8 custom effects plus the two built-ins used by the shared stack.
    this.hueSat = new SharedHueSaturationEffect()
    const barrel = new SharedBarrelBlurEffect()
    const scanline = new SharedScanlineEffect()
    const databend = new SharedDatabendEffect()
    this.glitch = new SharedGlitchBurstEffect()
    const pixel = new SharedPixelMosaicEffect()
    const thermal = new SharedThermalVisionEffect()
    const xray = new SharedScreenXrayEffect()
    const bloom = new BloomEffect({
      mipmapBlur: false,
      intensity: 0.8,
      luminanceThreshold: 0.2,
      luminanceSmoothing: 0.3,
      radius: 0.5,
    })
    const chromatic = new ChromaticAberrationEffect({
      offset: this.chromaticOffset,
      radialModulation: true,
      modulationOffset: 0.15,
    })

    this.resolutionEffects = [pixel, thermal, xray]

    const effects = [
      ['bloom', new EffectPass(camera, bloom)],
      ['scanline', new EffectPass(camera, scanline)],
      ['barrel', new EffectPass(camera, barrel)],
      ['chromatic', new EffectPass(camera, chromatic)],
      ['glitch', new EffectPass(camera, this.glitch)],
      ['databend', new EffectPass(camera, databend)],
      ['hueSat', new EffectPass(camera, this.hueSat)],
      ['pixel', new EffectPass(camera, pixel)],
      ['thermal', new EffectPass(camera, thermal)],
      ['xray', new EffectPass(camera, xray)],
    ]
    for (const [name, pass] of effects) this.passes.set(name, { pass, enabled: false })

    this.setEnabled('glitch', true) // always resident so trigger() works; idle amount is 0
    if (options.bloomEnabled) this.setEnabled('bloom', true)
    this.syncFromState()
  }

  /** Apply a shared-effects action (hotkey) and return a status description. */
  applyAction(action) {
    const next = applySharedSpecialEffectAction(this.state, action, this.now())
    Object.assign(this.state, next)
    this.syncFromState()
    return describeAction(action, this.state)
  }

  /**
   * Start/Stop toggle for the hue cycle:
   *  off → start cycling · cycling → stop and SAVE the hue it was at (pinned)
   *  saved → resume cycling from the saved hue.
   * Returns a status description.
   */
  toggleHue() {
    const now = this.now()
    const s = this.state
    if (!s.hueCycleEnabled && !s.hueSatEnabled) {
      Object.assign(this.state, toggleHueCycleState(s, now))
      this.syncFromState()
      return 'Hue cycle on — colors flow.'
    }
    if (s.hueCycleEnabled) {
      const hue = getHueCycleHue(s.hueCycleBaseHue, s.hueCycleStartTime, now)
      Object.assign(this.state, {
        hueCycleEnabled: false,
        hue,
        hueSatEnabled: true,
        saturation: 1,
      })
      this.syncFromState()
      this.hueSat.setHue(hue)
      this.hueSat.setSaturation(1)
      return `Color saved at hue ${((hue * 180) / Math.PI).toFixed(0)}° — pinned.`
    }
    Object.assign(this.state, toggleHueCycleState(s, now)) // resumes from state.hue
    this.syncFromState()
    return 'Hue cycle resumed — colors flow.'
  }

  /** Restart: clear any pinned color and reset the cycle back to normal. */
  restartHue() {
    Object.assign(this.state, {
      hueCycleEnabled: false,
      hueSatEnabled: false,
      hue: 0,
      saturation: 0,
      hueCycleBaseHue: 0,
      hueCycleStartTime: 0,
    })
    this.syncFromState()
    this.hueSat.setHue(0)
    this.hueSat.setSaturation(0)
    return 'Color reset — back to normal.'
  }

  /** Where the start/stop machine is: 'off' | 'cycling' | 'saved'. */
  getHueMode() {
    if (this.state.hueCycleEnabled) return 'cycling'
    if (this.state.hueSatEnabled) return 'saved'
    return 'off'
  }

  /** Fire a transient glitch burst (e.g. when the goal is found). */
  triggerGlitch() {
    this.glitch.trigger()
  }

  isEnabled(name) {
    return this.passes.get(name)?.enabled ?? false
  }

  /** Per-frame: chromatic oscillation + hue-cycle phase, then composite. */
  render(deltaTime) {
    const now = this.now()
    if (this.state.chromaticAberrationEnabled) {
      const oscillation = 0.5 - 0.5 * Math.cos(now * CHROMATIC_OSCILLATION_SPEED)
      this.chromaticOffset.set(0.004 * oscillation, 0.004 * oscillation)
    } else {
      this.chromaticOffset.set(0, 0)
    }
    if (this.state.hueCycleEnabled) {
      this.hueSat.setHue(getHueCycleHue(this.state.hueCycleBaseHue, this.state.hueCycleStartTime, now))
      this.hueSat.setSaturation(1)
    }
    this.composer.render(deltaTime)
  }

  /** Update buffers + resolution-dependent effects on viewport resize. */
  resize(width, height) {
    this.composer.setSize(width, height)
    for (const effect of this.resolutionEffects) effect.setSize(width, height)
  }

  setEnabled(name, enabled) {
    const entry = this.passes.get(name)
    if (!entry || entry.enabled === enabled) return
    if (enabled) {
      const index =
        1 +
        FX_ORDER.filter(
          (n) => n !== name && this.passes.get(n)?.enabled && FX_ORDER.indexOf(n) < FX_ORDER.indexOf(name),
        ).length
      this.composer.addPass(entry.pass, index)
    } else {
      this.composer.removePass(entry.pass)
    }
    entry.enabled = enabled
  }

  syncFromState() {
    const s = this.state
    const cinematic = s.currentFx === SHARED_FX_CINEMATIC
    const databend = s.currentFx === SHARED_FX_DATABEND
    this.setEnabled('scanline', s.scanlinesEnabled || databend)
    this.setEnabled('barrel', cinematic)
    this.setEnabled('databend', databend)
    this.setEnabled('xray', s.xrayMode)
    this.setEnabled('chromatic', s.chromaticAberrationEnabled)
    this.setEnabled('hueSat', s.hueSatEnabled || s.hueCycleEnabled)
    this.setEnabled('pixel', s.pixelMosaicEnabled)
    this.setEnabled('thermal', s.thermalVisionEnabled)
  }
}

function describeAction(action, state) {
  const on = (flag) => (flag ? 'on' : 'off')
  switch (action) {
    case 'cinematic':
      return `Scanlines ${on(state.scanlinesEnabled)}.`
    case 'databend':
      return `Databend ${on(state.currentFx === SHARED_FX_DATABEND)}.`
    case 'xrayMode':
      return `X-ray ${on(state.xrayMode)}.`
    case 'chromaticAberration':
      return `Chromatic aberration ${on(state.chromaticAberrationEnabled)}.`
    case 'hueCycle':
      return state.hueCycleEnabled ? 'Hue cycle on — colors flow.' : 'Hue cycle off.'
    case 'pixelMosaic':
      return `Pixel mosaic ${on(state.pixelMosaicEnabled)}.`
    case 'thermalVision':
      return `Thermal vision ${on(state.thermalVisionEnabled)}.`
    default:
      return ''
  }
}

/* ------------------------------------------------------------ exposure */

window.PostFx = { FxComposer }
