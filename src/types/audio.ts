export type ThemeId =
  | 'guidonian'
  | 'saville'
  | 'urtext'
  | 'darkroom'
  | 'wayfinding'
  | 'choir-folio'
  | 'daylight';

export type StudioTab = 'timeline' | 'score' | 'coach' | 'models';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  mode: 'dark' | 'light';
  swatches: [string, string, string];
}

export interface MixerTrack {
  id: string;
  name: string;
  sourceLabel: string;
  filePath?: string;
  duration: number;
  sampleRate: number;
  channels: number;
  volume: number; // 0..1.25 linear fader (1.0 = 0 dB)
  muted: boolean;
  solo: boolean;
  accentColor: string;
  peaks: number[]; // Normalized 0..1 peaks for waveform display
  isSynthetic?: boolean;
}

export interface AudioMetadata {
  sampleRate: number;
  channels: number;
  durationSeconds: number;
  codec: string;
}

export interface ModelPackInfo {
  id: string;
  name: string;
  description: string;
  fileName: string;
  approxSizeMb: number;
  license: string;
  downloadUrl: string;
  installed: boolean;
  installedBytes: number;
  localPath: string | null;
}

export interface StemOutput {
  id: string;
  name: string;
  path: string;
  durationSeconds: number;
  accentColor: string;
}

export interface TranscribedNote {
  midi: number;
  startSeconds: number;
  durationSeconds: number;
  velocity: number;
}

export interface TranscriptionResult {
  notes: TranscribedNote[];
  estimatedBpm: number;
  engineUsed: string;
  durationSeconds: number;
}

export interface ScannedNote {
  midi: number;
  voice: string;
  beatStart: number;
  beatDuration: number;
  measure: number;
  confidence: number;
}

export interface OmrScanResult {
  width: number;
  height: number;
  deskewDegrees: number;
  detectedStaves: number;
  engineUsed: string;
  notes: ScannedNote[];
  warning: string | null;
}
