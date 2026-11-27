import { buildMusicXml, createDemoScoreProject, type ScoreProject } from '../utils/musicXml';
import type { OmrScanResult } from '../types/audio';

export interface ProgressState {
  stage: string;
  percent: number;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function rebuildXmlFor(project: ScoreProject | null, semitones: number, showSolfege: boolean): string | null {
  if (!project) return null;
  return buildMusicXml(project, { semitones, showSolfege });
}

export function omrResultToProject(result: OmrScanResult, title: string, idPrefix: string): ScoreProject {
  const notes = result.notes.map((n, i) => ({
    id: `${idPrefix}-${i}`,
    midi: n.midi,
    voice: n.voice,
    beatStart: n.beatStart,
    beatDuration: n.beatDuration,
    confidence: n.confidence,
  }));
  return {
    title: title.replace(/\.[^/.]+$/, ''),
    bpm: 88,
    beatsPerMeasure: 4,
    beatType: 4,
    fifths: 0,
    notes: notes.length > 0 ? notes : createDemoScoreProject().notes,
    sourceLabel: title,
  };
}
