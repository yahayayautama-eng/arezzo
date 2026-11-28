import type { ScoreProject } from './musicXml';

function writeUint32BE(out: number[], val: number): void {
  out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
}

function writeUint16BE(out: number[], val: number): void {
  out.push((val >>> 8) & 0xff, val & 0xff);
}

function writeVarLen(out: number[], value: number): void {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  while ((v >>>= 7) > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
  }
  out.push(...bytes);
}

function encodeTrackChunk(events: Array<{ tick: number; bytes: number[] }>): number[] {
  events.sort((a, b) => a.tick - b.tick);
  const data: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    writeVarLen(data, delta);
    data.push(...ev.bytes);
  }
  // End of Track meta event
  writeVarLen(data, 0);
  data.push(0xff, 0x2f, 0x00);

  const chunk = [0x4d, 0x54, 0x72, 0x6b]; // "MTrk"
  writeUint32BE(chunk, data.length);
  chunk.push(...data);
  return chunk;
}

/**
 * Builds a Standard MIDI File (SMF Format 1) from ScoreProject with tempo, time signature,
 * and per-voice note tracks shifted by optional semitones.
 */
export function buildMidiBytes(project: ScoreProject, semitones = 0): Uint8Array {
  const ticksPerQuarter = 480;
  const voices: string[] = [];
  for (const n of project.notes) {
    if (!voices.includes(n.voice)) voices.push(n.voice);
  }
  if (voices.length === 0) voices.push('Melody');

  // Conductor track: tempo & time signature
  const usPerQuarter = Math.round(60_000_000 / Math.max(30, Math.min(240, project.bpm || 90)));
  const beatTypePow = Math.max(0, Math.min(4, Math.round(Math.log2(project.beatType || 4))));
  const conductorTrack = encodeTrackChunk([
    {
      tick: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (usPerQuarter >>> 16) & 0xff,
        (usPerQuarter >>> 8) & 0xff,
        usPerQuarter & 0xff,
      ],
    },
    {
      tick: 0,
      bytes: [0xff, 0x58, 0x04, project.beatsPerMeasure || 4, beatTypePow, 24, 8],
    },
  ]);

  const voiceTracks = voices.map((voice, idx) => {
    const channel = idx < 9 ? idx : (idx + 1) % 16; // skip GM percussion channel 9
    const events: Array<{ tick: number; bytes: number[] }> = [];
    const nameBytes = Array.from(new TextEncoder().encode(voice));
    events.push({ tick: 0, bytes: [0xff, 0x03, ...toVlq(nameBytes.length), ...nameBytes] });

    for (const note of project.notes) {
      if (note.voice !== voice) continue;
      const midi = Math.max(0, Math.min(127, Math.round(note.midi + semitones)));
      const vel = Math.max(32, Math.min(127, Math.round((note.confidence ?? 0.8) * 115)));
      const startTick = Math.max(0, Math.round(note.beatStart * ticksPerQuarter));
      const endTick = Math.max(startTick + 60, Math.round((note.beatStart + note.beatDuration) * ticksPerQuarter));
      events.push({ tick: startTick, bytes: [0x90 | channel, midi, vel] });
      events.push({ tick: endTick, bytes: [0x80 | channel, midi, 0] });
    }
    return encodeTrackChunk(events);
  });

  const allChunks = [conductorTrack, ...voiceTracks];
  const header = [0x4d, 0x54, 0x68, 0x64]; // "MThd"
  writeUint32BE(header, 6);
  writeUint16BE(header, 1); // Format 1
  writeUint16BE(header, allChunks.length);
  writeUint16BE(header, ticksPerQuarter);

  const out: number[] = [...header];
  for (const chunk of allChunks) out.push(...chunk);
  return new Uint8Array(out);
}

function toVlq(value: number): number[] {
  const buf: number[] = [];
  writeVarLen(buf, value);
  return buf;
}
