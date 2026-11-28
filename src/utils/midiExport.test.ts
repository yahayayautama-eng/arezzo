import { describe, expect, it } from 'vitest';
import { createDemoScoreProject } from './musicXml';
import { buildMidiBytes } from './midiExport';

describe('buildMidiBytes', () => {
  it('writes a valid SMF Format 1 header and one track per voice plus conductor', () => {
    const project = createDemoScoreProject();
    const bytes = buildMidiBytes(project, 0);
    // "MThd"
    expect(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])).toBe('MThd');
    // Format 1
    expect((bytes[8] << 8) | bytes[9]).toBe(1);
    // 1 conductor + 3 voices (Soprano, Alto, Bass) = 4 tracks
    expect((bytes[10] << 8) | bytes[11]).toBe(4);
    // "MTrk" at byte 14
    expect(String.fromCharCode(bytes[14], bytes[15], bytes[16], bytes[17])).toBe('MTrk');
  });

  it('applies semitone transposition to encoded MIDI note events', () => {
    const base = createDemoScoreProject();
    const single = { ...base, notes: [{ id: 'n1', midi: 60, voice: 'Vocal', beatStart: 0, beatDuration: 1 }] };
    const transposed = buildMidiBytes(single, 3); // C4 (60) -> Eb4 (63)
    const pairs = Array.from(transposed);
    const noteOnIdx = pairs.findIndex((b, idx) => b === 0x90 && pairs[idx + 1] === 63);
    const noteOffIdx = pairs.findIndex((b, idx) => b === 0x80 && pairs[idx + 1] === 63);
    expect(noteOnIdx).toBeGreaterThan(0);
    expect(noteOffIdx).toBeGreaterThan(noteOnIdx);
  });
});
