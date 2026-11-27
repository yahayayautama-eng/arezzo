export interface SyntheticStem {
  name: string;
  sourceLabel: string;
  accentColor: string;
  buffer: AudioBuffer;
  defaultVolume: number;
}

const MIDI_TO_HZ = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/**
 * Generates a clearly labeled 4-stem musical rehearsal etude (16s, 90 BPM, C Major)
 * so users can immediately test Mute, Solo, A-B Loop, Tempo (50-125%), and Transpose (-6..+6).
 */
export function generateSyntheticPracticeEtude(ctx: AudioContext): SyntheticStem[] {
  const sampleRate = ctx.sampleRate;
  const beatDur = 60 / 90; // 0.6667s per beat
  const totalBeats = 24; // 6 bars of 4/4 = 16 seconds
  const duration = totalBeats * beatDur;
  const length = Math.floor(sampleRate * duration);

  // Soprano melody (C5-D5-E5-G5-F5-E5-D5-C5 phrase)
  const sopranoNotes: Array<[number, number, number]> = [
    [0, 2, 72], [2, 1, 74], [3, 1, 76],
    [4, 2, 79], [6, 1.5, 77], [7.5, 0.5, 76],
    [8, 2, 74], [10, 2, 72],
    [12, 1.5, 76], [13.5, 0.5, 77], [14, 2, 79],
    [16, 2, 81], [18, 2, 79],
    [20, 1.5, 76], [21.5, 0.5, 74], [22, 2, 72],
  ];

  // Alto/Tenor warm choral harmony
  const harmonyNotes: Array<[number, number, number]> = [
    [0, 4, 64], [0, 4, 60],
    [4, 4, 67], [4, 4, 62],
    [8, 4, 65], [8, 4, 60],
    [12, 4, 67], [12, 4, 64],
    [16, 4, 69], [16, 4, 65],
    [20, 4, 67], [20, 4, 62],
  ];

  // Piano broken-chord accompaniment
  const chords: Array<[number, number[]]> = [
    [0, [48, 55, 60, 64]],
    [4, [43, 50, 55, 59]],
    [8, [45, 52, 57, 60]],
    [12, [48, 55, 60, 64]],
    [16, [41, 48, 53, 57]],
    [20, [43, 50, 55, 59]],
  ];

  const makeBuffer = (renderFn: (t: number) => [number, number]): AudioBuffer => {
    const buf = ctx.createBuffer(2, length, sampleRate);
    const left = buf.getChannelData(0);
    const right = buf.getChannelData(1);
    for (let i = 0; i < length; i++) {
      const [l, r] = renderFn(i / sampleRate);
      left[i] = l;
      right[i] = r;
    }
    return buf;
  };

  const envelope = (localTime: number, dur: number, attack = 0.04, release = 0.14): number => {
    if (localTime < 0 || localTime > dur) return 0;
    if (localTime < attack) return localTime / attack;
    if (localTime > dur - release) return Math.max(0, (dur - localTime) / release);
    return 1;
  };

  const sopranoBuf = makeBuffer((t) => {
    let val = 0;
    for (const [startBeat, durBeats, midi] of sopranoNotes) {
      const s = startBeat * beatDur;
      const d = durBeats * beatDur;
      if (t >= s && t <= s + d) {
        const lt = t - s;
        const vib = 1 + 0.003 * Math.sin(2 * Math.PI * 5.2 * lt) * Math.min(1, lt * 2);
        const f = MIDI_TO_HZ(midi) * vib;
        const env = envelope(lt, d, 0.06, 0.16);
        val +=
          env *
          0.32 *
          (0.65 * Math.sin(2 * Math.PI * f * lt) +
            0.25 * Math.sin(2 * Math.PI * f * 2 * lt) +
            0.1 * Math.sin(2 * Math.PI * f * 3 * lt));
      }
    }
    return [val, val];
  });

  const harmonyBuf = makeBuffer((t) => {
    let val = 0;
    for (const [startBeat, durBeats, midi] of harmonyNotes) {
      const s = startBeat * beatDur;
      const d = durBeats * beatDur;
      if (t >= s && t <= s + d) {
        const lt = t - s;
        const f = MIDI_TO_HZ(midi);
        const env = envelope(lt, d, 0.12, 0.25);
        val +=
          env *
          0.18 *
          (0.75 * Math.sin(2 * Math.PI * f * lt) + 0.25 * Math.sin(2 * Math.PI * f * 2 * lt));
      }
    }
    return [val * 0.95, val * 1.05];
  });

  const pianoBuf = makeBuffer((t) => {
    let left = 0;
    let right = 0;
    for (const [barBeat, notes] of chords) {
      for (let b = 0; b < 4; b++) {
        const noteStart = (barBeat + b) * beatDur;
        const midi = notes[b % notes.length];
        if (t >= noteStart && t < noteStart + beatDur * 1.6) {
          const lt = t - noteStart;
          const f = MIDI_TO_HZ(midi);
          const env = Math.min(1, lt / 0.008) * Math.exp(-3.4 * lt);
          const tone =
            env *
            0.22 *
            (0.7 * Math.sin(2 * Math.PI * f * lt) +
              0.22 * Math.sin(2 * Math.PI * f * 2 * lt) +
              0.08 * Math.sin(2 * Math.PI * f * 3 * lt));
          const pan = b % 2 === 0 ? 0.85 : 1.15;
          left += tone * (2 - pan);
          right += tone * pan;
        }
      }
    }
    return [left, right];
  });

  const metronomeBuf = makeBuffer((t) => {
    let val = 0;
    for (let b = 0; b < totalBeats; b++) {
      const s = b * beatDur;
      if (t >= s && t < s + 0.06) {
        const lt = t - s;
        const isDownbeat = b % 4 === 0;
        const freq = isDownbeat ? 1320 : 880;
        const amp = isDownbeat ? 0.3 : 0.16;
        val += amp * Math.exp(-65 * lt) * Math.sin(2 * Math.PI * freq * lt);
      }
    }
    return [val, val];
  });

  return [
    {
      name: 'Soprano Melody (Demo)',
      sourceLabel: 'Synthetic Practice Etude',
      accentColor: '#E05A47',
      buffer: sopranoBuf,
      defaultVolume: 1.0,
    },
    {
      name: 'Choral Harmony (Demo)',
      sourceLabel: 'Synthetic Practice Etude',
      accentColor: '#E5A93B',
      buffer: harmonyBuf,
      defaultVolume: 0.88,
    },
    {
      name: 'Piano Accompaniment',
      sourceLabel: 'Synthetic Practice Etude',
      accentColor: '#60A5FA',
      buffer: pianoBuf,
      defaultVolume: 0.9,
    },
    {
      name: 'Metronome Cue (90 BPM)',
      sourceLabel: 'Synthetic Practice Etude',
      accentColor: '#34D399',
      buffer: metronomeBuf,
      defaultVolume: 0.55,
    },
  ];
}
