import { describe, expect, it } from 'vitest';
import { computeCentsDeviation, computeTakeAccuracy, hzToMidiFloat } from './yinPitch';

describe('yinPitch helpers', () => {
  it('converts concert A4 (440 Hz) to MIDI 69.0', () => {
    expect(hzToMidiFloat(440)).toBeCloseTo(69, 4);
    expect(hzToMidiFloat(261.625565)).toBeCloseTo(60, 2);
  });

  it('computes flat/sharp cents deviation against target MIDI', () => {
    const dev = computeCentsDeviation(69.25, 69);
    expect(dev.centsOff).toBe(25);
    const flat = computeCentsDeviation(68.7, 69);
    expect(flat.centsOff).toBe(-30);
  });

  it('computes end-of-take accuracy score', () => {
    const acc = computeTakeAccuracy([
      { time: 0.1, detectedMidi: 60.05, targetMidi: 60, centsOff: 5, inTune: true },
      { time: 0.2, detectedMidi: 60.15, targetMidi: 60, centsOff: 15, inTune: true },
      { time: 0.3, detectedMidi: 61.0, targetMidi: 60, centsOff: 100, inTune: false },
    ]);
    expect(acc).toBe(67);
  });
});
