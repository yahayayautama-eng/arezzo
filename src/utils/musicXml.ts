export interface ScoreNote {
  id: string;
  midi: number;
  voice: string;
  beatStart: number;
  beatDuration: number;
  confidence?: number;
}

export interface ScoreProject {
  title: string;
  bpm: number;
  beatsPerMeasure: number;
  beatType: number;
  fifths: number; // -6..+6 circle of fifths
  notes: ScoreNote[];
  sourceLabel: string;
}

const STEP_MAP: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

const FLAT_STEP_MAP: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

const SHARP_SOLFEGE = ['d', 'di', 'r', 'ri', 'm', 'f', 'fi', 's', 'si', 'l', 'li', 't'];
const FLAT_SOLFEGE = ['d', 'ra', 'r', 'me', 'm', 'f', 'se', 's', 'le', 'l', 'te', 't'];

const KEY_NAMES_BY_FIFTHS: Record<number, string> = {
  [-6]: 'Gb Major',
  [-5]: 'Db Major',
  [-4]: 'Ab Major',
  [-3]: 'Eb Major',
  [-2]: 'Bb Major',
  [-1]: 'F Major',
  [0]: 'C Major',
  [1]: 'G Major',
  [2]: 'D Major',
  [3]: 'A Major',
  [4]: 'E Major',
  [5]: 'B Major',
  [6]: 'F# Major',
};

export function fifthsToTonicPitchClass(fifths: number): number {
  return ((fifths * 7) % 12 + 12) % 12;
}

export function transposeFifths(baseFifths: number, semitones: number): number {
  const baseTonic = fifthsToTonicPitchClass(baseFifths);
  const newTonic = ((baseTonic + semitones) % 12 + 12) % 12;
  // Map pitch class 0..11 to canonical circle-of-fifths (-5..+6)
  const fifthsByPc: Record<number, number> = {
    0: 0,
    1: -5,
    2: 2,
    3: -3,
    4: 4,
    5: -1,
    6: 6,
    7: 1,
    8: -4,
    9: 3,
    10: -2,
    11: 5,
  };
  return fifthsByPc[newTonic] ?? 0;
}

export function keyNameFromFifths(fifths: number): string {
  return KEY_NAMES_BY_FIFTHS[fifths] ?? 'C Major';
}

/**
 * Returns Movable-Do solfege syllable (d r m f s l t) relative to the current key signature's tonic.
 */
export function midiToSolfege(midi: number, keyFifths: number): string {
  const tonicPc = fifthsToTonicPitchClass(keyFifths);
  const notePc = ((midi % 12) + 12) % 12;
  const rel = ((notePc - tonicPc) % 12 + 12) % 12;
  const table = keyFifths < 0 ? FLAT_SOLFEGE : SHARP_SOLFEGE;
  return table[rel] ?? 'd';
}

export function midiToNoteLabel(midi: number): string {
  const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const oct = Math.floor(midi / 12) - 1;
  return `${names[((midi % 12) + 12) % 12]}${oct}`;
}

export function midiToStepAlterOctave(midi: number, useFlats: boolean): { step: string; alter: number; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const entry = (useFlats ? FLAT_STEP_MAP : STEP_MAP)[pc];
  return { step: entry.step, alter: entry.alter, octave };
}

function durationToNoteType(beats: number): { type: string; dot: boolean } {
  if (beats >= 3.5) return { type: 'whole', dot: false };
  if (beats >= 2.75) return { type: 'half', dot: true };
  if (beats >= 1.75) return { type: 'half', dot: false };
  if (beats >= 1.35) return { type: 'quarter', dot: true };
  if (beats >= 0.85) return { type: 'quarter', dot: false };
  if (beats >= 0.45) return { type: 'eighth', dot: false };
  return { type: '16th', dot: false };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates clean MusicXML 3.1 (score-partwise) from ScoreProject with optional transposition
 * and Movable-Do Solfege lyric annotations.
 */
export function buildMusicXml(
  project: ScoreProject,
  options: { semitones?: number; showSolfege?: boolean } = {}
): string {
  const semitones = options.semitones ?? 0;
  const showSolfege = options.showSolfege ?? false;
  const divisions = 4; // 4 divisions per quarter note (16th-note resolution)
  const targetFifths = transposeFifths(project.fifths, semitones);
  const useFlats = targetFifths < 0;

  const voicesOrder: string[] = [];
  for (const n of project.notes) {
    if (!voicesOrder.includes(n.voice)) voicesOrder.push(n.voice);
  }
  if (voicesOrder.length === 0) voicesOrder.push('Melody');

  const maxBeat = project.notes.reduce(
    (max, n) => Math.max(max, n.beatStart + n.beatDuration),
    project.beatsPerMeasure
  );
  const measureBeats = Math.max(1, project.beatsPerMeasure);
  const measureCount = Math.max(1, Math.ceil(maxBeat / measureBeats));

  const partListXml = voicesOrder
    .map(
      (v, idx) =>
        `    <score-part id="P${idx + 1}"><part-name>${escapeXml(v)}</part-name></score-part>`
    )
    .join('\n');

  const partsXml = voicesOrder
    .map((voiceName, pIdx) => {
      const voiceNotes = project.notes
        .filter((n) => n.voice === voiceName)
        .sort((a, b) => a.beatStart - b.beatStart);

      const isBassClef =
        voiceName.toLowerCase().includes('bass') ||
        (voiceNotes.length > 0 &&
          voiceNotes.reduce((s, n) => s + n.midi, 0) / voiceNotes.length < 56);

      const measures: string[] = [];
      for (let m = 0; m < measureCount; m++) {
        const mStart = m * measureBeats;
        const mEnd = mStart + measureBeats;
        let cursor = mStart;
        const items: string[] = [];

        if (m === 0) {
          items.push(
            `      <attributes>\n` +
              `        <divisions>${divisions}</divisions>\n` +
              `        <key><fifths>${targetFifths}</fifths></key>\n` +
              `        <time><beats>${project.beatsPerMeasure}</beats><beat-type>${project.beatType}</beat-type></time>\n` +
              `        <clef><sign>${isBassClef ? 'F' : 'G'}</sign><line>${isBassClef ? 4 : 2}</line></clef>\n` +
              `      </attributes>\n` +
              `      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(project.bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(project.bpm)}"/></direction>`
          );
        }

        const inMeasure = voiceNotes.filter(
          (n) => n.beatStart >= mStart - 0.001 && n.beatStart < mEnd - 0.001
        );

        for (const note of inMeasure) {
          const nStart = Math.max(mStart, note.beatStart);
          if (nStart > cursor + 0.06) {
            const restBeats = nStart - cursor;
            const restDivs = Math.max(1, Math.round(restBeats * divisions));
            const restShape = durationToNoteType(restBeats);
            items.push(
              `      <note><rest/><duration>${restDivs}</duration><type>${restShape.type}</type></note>`
            );
            cursor = nStart;
          }

          const clippedDur = Math.max(0.25, Math.min(mEnd - cursor, note.beatDuration));
          const divs = Math.max(1, Math.round(clippedDur * divisions));
          const shape = durationToNoteType(clippedDur);
          const transposedMidi = Math.max(24, Math.min(108, note.midi + semitones));
          const pitch = midiToStepAlterOctave(transposedMidi, useFlats);
          const solfege = midiToSolfege(transposedMidi, targetFifths);

          const alterTag = pitch.alter !== 0 ? `<alter>${pitch.alter}</alter>` : '';
          const dotTag = shape.dot ? '<dot/>' : '';
          const lyricTag = showSolfege
            ? `<lyric number="1"><syllabic>single</syllabic><text>${escapeXml(solfege)}</text></lyric>`
            : '';

          items.push(
            `      <note>\n` +
              `        <pitch><step>${pitch.step}</step>${alterTag}<octave>${pitch.octave}</octave></pitch>\n` +
              `        <duration>${divs}</duration>\n` +
              `        <type>${shape.type}</type>${dotTag}\n` +
              (lyricTag ? `        ${lyricTag}\n` : '') +
              `      </note>`
          );
          cursor = Math.min(mEnd, cursor + clippedDur);
        }

        if (cursor < mEnd - 0.06) {
          const remBeats = mEnd - cursor;
          const remDivs = Math.max(1, Math.round(remBeats * divisions));
          const shape = durationToNoteType(remBeats);
          items.push(
            `      <note><rest/><duration>${remDivs}</duration><type>${shape.type}</type></note>`
          );
        }

        measures.push(`    <measure number="${m + 1}">\n${items.join('\n')}\n    </measure>`);
      }

      return `  <part id="P${pIdx + 1}">\n${measures.join('\n')}\n  </part>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>${escapeXml(project.title)}</work-title></work>
  <part-list>
${partListXml}
  </part-list>
${partsXml}
</score-partwise>`;
}

/**
 * Parses an imported MusicXML string into a ScoreProject for Solfege, transposition, Synth, and Tap-to-Fix editing.
 * Uses DOMParser in the browser/WebView and falls back to a regex MusicXML parser in Node test environments.
 */
export function parseMusicXmlToProject(xmlText: string, fileName = 'Imported Score'): ScoreProject {
  if (typeof DOMParser === 'undefined') {
    return parseMusicXmlFallback(xmlText, fileName);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const title =
    doc.querySelector('work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    fileName.replace(/\.[^/.]+$/, '');

  const partNames = new Map<string, string>();
  doc.querySelectorAll('part-list > score-part').forEach((sp) => {
    const id = sp.getAttribute('id') || '';
    const name = sp.querySelector('part-name')?.textContent?.trim() || id || 'Part';
    partNames.set(id, name);
  });

  let fifths = 0;
  let beatsPerMeasure = 4;
  let beatType = 4;
  let bpm = 96;

  const tempoSound = doc.querySelector('sound[tempo]');
  if (tempoSound) {
    const parsed = Number(tempoSound.getAttribute('tempo'));
    if (Number.isFinite(parsed) && parsed > 20) bpm = parsed;
  }

  const notes: ScoreNote[] = [];
  const stepSemitones: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  doc.querySelectorAll('score-partwise > part').forEach((partEl, pIdx) => {
    const pid = partEl.getAttribute('id') || `P${pIdx + 1}`;
    const voice = partNames.get(pid) || `Part ${pIdx + 1}`;
    let divisions = 4;
    let beatCursor = 0;

    partEl.querySelectorAll('measure').forEach((measureEl) => {
      const attr = measureEl.querySelector('attributes');
      if (attr) {
        const divText = attr.querySelector('divisions')?.textContent;
        if (divText && Number(divText) > 0) divisions = Number(divText);
        const fText = attr.querySelector('key > fifths')?.textContent;
        if (fText !== null && fText !== undefined && !Number.isNaN(Number(fText))) fifths = Number(fText);
        const bText = attr.querySelector('time > beats')?.textContent;
        const btText = attr.querySelector('time > beat-type')?.textContent;
        if (bText && Number(bText) > 0) beatsPerMeasure = Number(bText);
        if (btText && Number(btText) > 0) beatType = Number(btText);
      }

      let lastChordStart = beatCursor;
      measureEl.querySelectorAll(':scope > note').forEach((noteEl, nIdx) => {
        const isChord = noteEl.querySelector('chord') !== null;
        const durVal = Number(noteEl.querySelector('duration')?.textContent || divisions);
        const durBeats = Math.max(0.25, durVal / Math.max(1, divisions));
        const start = isChord ? lastChordStart : beatCursor;

        const pitchEl = noteEl.querySelector('pitch');
        if (pitchEl) {
          const step = pitchEl.querySelector('step')?.textContent?.trim() || 'C';
          const alter = Number(pitchEl.querySelector('alter')?.textContent || 0);
          const octave = Number(pitchEl.querySelector('octave')?.textContent || 4);
          const midi = Math.max(24, Math.min(108, (octave + 1) * 12 + (stepSemitones[step] ?? 0) + alter));
          notes.push({
            id: `${pid}-${mId(measureEl)}-${nIdx}`,
            midi,
            voice,
            beatStart: start,
            beatDuration: durBeats,
          });
        }
        if (!isChord) {
          lastChordStart = beatCursor;
          beatCursor += durBeats;
        }
      });
    });
  });

  return {
    title,
    bpm,
    beatsPerMeasure,
    beatType,
    fifths,
    notes,
    sourceLabel: fileName,
  };
}

function mId(el: Element): string {
  return el.getAttribute('number') || '1';
}

function parseMusicXmlFallback(xmlText: string, fileName: string): ScoreProject {
  const titleMatch = xmlText.match(/<work-title>([^<]+)<\/work-title>/);
  const fifthsMatch = xmlText.match(/<fifths>(-?\d+)<\/fifths>/);
  const beatsMatch = xmlText.match(/<beats>(\d+)<\/beats>/);
  const beatTypeMatch = xmlText.match(/<beat-type>(\d+)<\/beat-type>/);
  const tempoMatch = xmlText.match(/tempo="(\d+(?:\.\d+)?)"/);
  const divisionsMatch = xmlText.match(/<divisions>(\d+)<\/divisions>/);

  const divisions = divisionsMatch ? Number(divisionsMatch[1]) : 4;
  const fifths = fifthsMatch ? Number(fifthsMatch[1]) : 0;
  const beatsPerMeasure = beatsMatch ? Number(beatsMatch[1]) : 4;
  const beatType = beatTypeMatch ? Number(beatTypeMatch[1]) : 4;
  const bpm = tempoMatch ? Number(tempoMatch[1]) : 96;

  const partNameMap = new Map<string, string>();
  const spRegex = /<score-part id="([^"]+)">[\s\S]*?<part-name>([^<]+)<\/part-name>[\s\S]*?<\/score-part>/g;
  for (const m of xmlText.matchAll(spRegex)) {
    partNameMap.set(m[1], m[2].trim());
  }

  const stepSemitones: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const notes: ScoreNote[] = [];
  const partRegex = /<part id="([^"]+)">([\s\S]*?)<\/part>/g;

  for (const partMatch of xmlText.matchAll(partRegex)) {
    const pid = partMatch[1];
    const voice = partNameMap.get(pid) || pid;
    let beatCursor = 0;
    const noteRegex = /<note>([\s\S]*?)<\/note>/g;

    for (const [idx, nMatch] of Array.from(partMatch[2].matchAll(noteRegex)).entries()) {
      const body = nMatch[1];
      const durVal = Number(body.match(/<duration>(\d+)<\/duration>/)?.[1] ?? divisions);
      const durBeats = Math.max(0.25, durVal / Math.max(1, divisions));
      const isChord = /<chord\s*\/>/.test(body);
      const step = body.match(/<step>([A-G])<\/step>/)?.[1];

      if (step) {
        const alter = Number(body.match(/<alter>(-?\d+)<\/alter>/)?.[1] ?? 0);
        const octave = Number(body.match(/<octave>(\d+)<\/octave>/)?.[1] ?? 4);
        const midi = Math.max(24, Math.min(108, (octave + 1) * 12 + (stepSemitones[step] ?? 0) + alter));
        notes.push({
          id: `${pid}-fb-${idx}`,
          midi,
          voice,
          beatStart: beatCursor,
          beatDuration: durBeats,
        });
      }
      if (!isChord) beatCursor += durBeats;
    }
  }

  return {
    title: titleMatch?.[1]?.trim() || fileName,
    bpm,
    beatsPerMeasure,
    beatType,
    fifths,
    notes,
    sourceLabel: fileName,
  };
}

export function createDemoScoreProject(): ScoreProject {
  const soprano: Array<[number, number, number]> = [
    [0, 2, 72], [2, 1, 74], [3, 1, 76],
    [4, 2, 79], [6, 1.5, 77], [7.5, 0.5, 76],
    [8, 2, 74], [10, 2, 72],
    [12, 1.5, 76], [13.5, 0.5, 77], [14, 2, 79],
    [16, 2, 81], [18, 2, 79],
    [20, 1.5, 76], [21.5, 0.5, 74], [22, 2, 72],
  ];
  const alto: Array<[number, number, number]> = [
    [0, 4, 64], [4, 4, 67], [8, 4, 65], [12, 4, 67], [16, 4, 69], [20, 4, 67],
  ];
  const bass: Array<[number, number, number]> = [
    [0, 4, 48], [4, 4, 43], [8, 4, 45], [12, 4, 48], [16, 4, 41], [20, 4, 43],
  ];

  const notes: ScoreNote[] = [];
  soprano.forEach(([s, d, m], i) =>
    notes.push({ id: `sop-${i}`, midi: m, voice: 'Soprano', beatStart: s, beatDuration: d })
  );
  alto.forEach(([s, d, m], i) =>
    notes.push({ id: `alt-${i}`, midi: m, voice: 'Alto', beatStart: s, beatDuration: d })
  );
  bass.forEach(([s, d, m], i) =>
    notes.push({ id: `bas-${i}`, midi: m, voice: 'Bass', beatStart: s, beatDuration: d })
  );

  return {
    title: 'Arezzo Practice Etude (SATB)',
    bpm: 90,
    beatsPerMeasure: 4,
    beatType: 4,
    fifths: 0,
    notes,
    sourceLabel: 'Built-in Practice Score',
  };
}
