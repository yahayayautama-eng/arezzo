import { describe, expect, it } from 'vitest';
import {
  buildMusicXml,
  createDemoScoreProject,
  midiToSolfege,
  parseMusicXmlToProject,
  transposeFifths,
} from './musicXml';

describe('musicXml & Movable-Do Solfege', () => {
  it('computes movable-do solfege relative to key signature', () => {
    expect(midiToSolfege(60, 0)).toBe('d'); // C in C major
    expect(midiToSolfege(64, 0)).toBe('m'); // E in C major
    expect(midiToSolfege(62, 2)).toBe('d'); // D in D major (2 sharps)
    expect(midiToSolfege(66, 2)).toBe('m'); // F# in D major
    expect(midiToSolfege(65, -1)).toBe('d'); // F in F major (1 flat)
    expect(midiToSolfege(70, -1)).toBe('f'); // Bb in F major
  });

  it('transposes circle-of-fifths accurately', () => {
    expect(transposeFifths(0, 2)).toBe(2); // C -> D
    expect(transposeFifths(0, -1)).toBe(5); // C -> B
    expect(transposeFifths(0, 5)).toBe(-1); // C -> F
  });

  it('builds valid MusicXML with solfege lyrics and parses back cleanly', () => {
    const demo = createDemoScoreProject();
    const xml = buildMusicXml(demo, { semitones: 2, showSolfege: true });
    expect(xml).toContain('<score-partwise version="3.1">');
    expect(xml).toContain('<fifths>2</fifths>');
    expect(xml).toContain('<text>d</text>');

    const reparsed = parseMusicXmlToProject(xml, 'demo.musicxml');
    expect(reparsed.notes.length).toBeGreaterThan(0);
    expect(reparsed.fifths).toBe(2);
  });
});
