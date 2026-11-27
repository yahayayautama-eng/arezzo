import type { ScoreProject } from '../utils/musicXml';

export interface SynthesizedPart {
  name: string;
  accentColor: string;
  buffer: AudioBuffer;
}

const VOICE_COLORS = ['#E05A47', '#E5A93B', '#38BDF8', '#34D399'];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Renders each voice/part in a ScoreProject into a clean offline 44.1 kHz stereo AudioBuffer
 * so MusicXML scores (scanned via OMR, transcribed via Basic Pitch, or imported) can play
 * directly through the Milestone 1 multi-track mixer with Mute, Solo, Tempo, and Transpose.
 */
export function synthesizeScoreToTracks(
  project: ScoreProject,
  ctx: AudioContext
): SynthesizedPart[] {
  const sampleRate = ctx.sampleRate;
  const beatSec = 60 / Math.max(30, project.bpm);
  const maxBeat = project.notes.reduce(
    (max, n) => Math.max(max, n.beatStart + n.beatDuration),
    project.beatsPerMeasure
  );
  const totalSeconds = Math.max(2, maxBeat * beatSec + 0.5);
  const length = Math.ceil(totalSeconds * sampleRate);

  const voices: string[] = [];
  for (const n of project.notes) {
    if (!voices.includes(n.voice)) voices.push(n.voice);
  }

  return voices.map((voice, vIdx) => {
    const buf = ctx.createBuffer(2, length, sampleRate);
    const left = buf.getChannelData(0);
    const right = buf.getChannelData(1);
    const voiceNotes = project.notes.filter((n) => n.voice === voice);

    const isVocalLike =
      voice.toLowerCase().includes('soprano') ||
      voice.toLowerCase().includes('alto') ||
      voice.toLowerCase().includes('tenor') ||
      voice.toLowerCase().includes('vocal');

    for (const note of voiceNotes) {
      const startSec = note.beatStart * beatSec;
      const durSec = Math.max(0.08, note.beatDuration * beatSec);
      const startSample = Math.max(0, Math.floor(startSec * sampleRate));
      const endSample = Math.min(length, Math.floor((startSec + durSec) * sampleRate));
      const freq = midiToHz(note.midi);

      for (let i = startSample; i < endSample; i++) {
        const lt = (i - startSample) / sampleRate;
        const attack = Math.min(1, lt / 0.025);
        const release = Math.min(1, (endSample - i) / (0.06 * sampleRate));
        const env = attack * release;

        const vib = isVocalLike ? 1 + 0.0025 * Math.sin(2 * Math.PI * 5.0 * lt) : 1;
        const f = freq * vib;
        const sample =
          env *
          0.26 *
          (0.68 * Math.sin(2 * Math.PI * f * lt) +
            0.22 * Math.sin(2 * Math.PI * f * 2 * lt) +
            0.1 * Math.sin(2 * Math.PI * f * 3 * lt));

        left[i] += sample;
        right[i] += sample;
      }
    }

    return {
      name: `${voice} (Score Synth)`,
      accentColor: VOICE_COLORS[vIdx % VOICE_COLORS.length],
      buffer: buf,
    };
  });
}
