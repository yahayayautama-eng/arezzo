import { describe, expect, it } from 'vitest';
import {
  clampLoopBounds,
  clampSemitones,
  clampTempo,
  computeEffectiveTrackGains,
  formatGainDb,
  formatTimestamp,
} from './audioMath';

describe('audioMath', () => {
  it('formats timestamps with tenths precision', () => {
    expect(formatTimestamp(0)).toBe('00:00.0');
    expect(formatTimestamp(74.24)).toBe('01:14.2');
    expect(formatTimestamp(195.95)).toBe('03:15.9');
    expect(formatTimestamp(-5)).toBe('00:00.0');
  });

  it('formats gain in dB accurately', () => {
    expect(formatGainDb(0)).toBe('-∞ dB');
    expect(formatGainDb(1)).toBe('0.0 dB');
    expect(formatGainDb(0.5)).toBe('-6.0 dB');
  });

  it('clamps tempo between 50% and 125%', () => {
    expect(clampTempo(0.2)).toBe(0.5);
    expect(clampTempo(1.8)).toBe(1.25);
    expect(clampTempo(0.823)).toBe(0.82);
  });

  it('clamps semitones between -6 and +6', () => {
    expect(clampSemitones(-9)).toBe(-6);
    expect(clampSemitones(10)).toBe(6);
    expect(clampSemitones(-2.4)).toBe(-2);
  });

  it('enforces valid A-B loop ordering and minimum span', () => {
    expect(clampLoopBounds(10, 5, 60)).toEqual({ loopA: 10, loopB: 10.25 });
    expect(clampLoopBounds(-3, 80, 40)).toEqual({ loopA: 0, loopB: 40 });
  });

  it('resolves solo and mute gains properly', () => {
    const gains = computeEffectiveTrackGains([
      { id: '1', volume: 1.0, muted: false, solo: false },
      { id: '2', volume: 0.8, muted: false, solo: true },
      { id: '3', volume: 0.9, muted: true, solo: true },
    ]);
    expect(gains).toEqual({ '1': 0, '2': 0.8, '3': 0 });
  });
});
