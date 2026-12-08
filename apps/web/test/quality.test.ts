import { afterEach, describe, expect, it } from 'vitest';
import {
  QUALITY_PROFILES,
  detectTier,
  loadQualityChoice,
  lowerTier,
  quality,
  shouldStepDown,
} from '../src/scene/quality';
import type { Hardware } from '../src/scene/quality';

const desktop: Hardware = {
  cores: 8,
  memoryGb: 16,
  devicePixelRatio: 1,
  gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
  saveData: false,
};

describe('detectTier', () => {
  it('gives a gaming desktop the high tier', () => {
    expect(detectTier(desktop)).toBe('high');
  });

  it('gives a 2016 laptop with integrated graphics the medium tier', () => {
    expect(detectTier({ ...desktop, cores: 4, gpu: 'ANGLE (Intel, Intel(R) HD Graphics 520, D3D11)' })).toBe(
      'medium',
    );
    expect(detectTier({ ...desktop, gpu: 'Apple GPU' })).toBe('medium');
  });

  it('goes low on software rendering, few cores, little memory or data saver', () => {
    expect(detectTier({ ...desktop, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' })).toBe('low');
    expect(detectTier({ ...desktop, gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)' })).toBe('low');
    expect(detectTier({ ...desktop, cores: 2 })).toBe('low');
    expect(detectTier({ ...desktop, memoryGb: 2 })).toBe('low');
    expect(detectTier({ ...desktop, saveData: true })).toBe('low');
  });

  it('plays it safe when the GPU is unknown', () => {
    expect(detectTier({ ...desktop, gpu: null })).toBe('medium');
  });
});

describe('shouldStepDown', () => {
  it('waits for a full window of frames', () => {
    expect(shouldStepDown(new Array(50).fill(30))).toBe(false);
  });

  it('steps down only when most frames miss the budget', () => {
    const slow = new Array(100).fill(20);
    const fast = new Array(100).fill(4);
    expect(shouldStepDown(slow)).toBe(true);
    expect(shouldStepDown(fast)).toBe(false);
    // One slow frame in three is a hiccup, not a slow machine.
    expect(shouldStepDown(fast.map((ms, i) => (i % 3 === 0 ? 30 : ms)))).toBe(false);
  });

  it('lowers one tier at a time', () => {
    expect(lowerTier('high')).toBe('medium');
    expect(lowerTier('medium')).toBe('low');
    expect(lowerTier('low')).toBe('low');
  });
});

describe('quality store', () => {
  afterEach(() => {
    quality.set('auto');
    quality.autoTier = null;
  });

  it('remembers a manual choice and notifies listeners', () => {
    const seen: string[] = [];
    const off = quality.onChange((p, c) => seen.push(`${c}:${p.tier}`));
    quality.set('low');
    expect(quality.profile).toBe(QUALITY_PROFILES.low);
    expect(loadQualityChoice()).toBe('low');
    expect(seen).toEqual(['low:low']);
    off();
    quality.set('high');
    expect(seen).toEqual(['low:low']);
  });

  it('steps the automatic tier down but never a manual one', () => {
    quality.autoTier = 'high';
    expect(quality.stepDown()).toBe(true);
    expect(quality.profile.tier).toBe('medium');
    expect(quality.stepDown()).toBe(true);
    expect(quality.profile.tier).toBe('low');
    expect(quality.stepDown()).toBe(false);
    quality.set('high');
    expect(quality.stepDown()).toBe(false);
    expect(quality.profile.tier).toBe('high');
  });

  it('profiles get cheaper as the tier drops', () => {
    const { low, medium, high } = QUALITY_PROFILES;
    expect(low.maxResolution).toBeLessThan(medium.maxResolution);
    expect(medium.maxResolution).toBeLessThanOrEqual(high.maxResolution);
    expect(low.particles).toBeLessThan(medium.particles);
    expect(low.idleFps).toBeLessThanOrEqual(medium.idleFps);
    expect(low.glow).toBe(false);
  });
});
