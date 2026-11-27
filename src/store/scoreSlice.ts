import type { StateCreator } from 'zustand';
import type { ProjectState } from './projectStore';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { synthesizeScoreToTracks } from '../audio/synthEngine';
import { clampLoopBounds } from '../utils/audioMath';
import { isTauriRuntime } from '../utils/fileImport';
import {
  buildMusicXml,
  createDemoScoreProject,
  parseMusicXmlToProject,
  type ScoreProject,
} from '../utils/musicXml';
import type { MixerTrack, OmrScanResult, TranscriptionResult } from '../types/audio';
import { errorText, omrResultToProject, rebuildXmlFor, type ProgressState } from './storeUtils';

const demoScore = createDemoScoreProject();

/** Score, solfege, synth, transcription, and OMR (Milestones 3 & 5). */
export interface ScoreSlice {
  scoreProject: ScoreProject | null;
  musicXmlString: string | null;
  showSolfege: boolean;
  transcriptionProgress: ProgressState | null;
  lastTranscriptionEngine: string | null;
  lastOmrScan: OmrScanResult | null;

  toggleSolfege: () => void;
  loadDemoScore: () => void;
  importMusicXmlText: (xml: string, fileName: string) => void;
  transcribeTrackToScore: (trackId?: string) => Promise<void>;
  synthesizeScoreToMixer: () => Promise<void>;
  updateScoreNoteMidi: (noteId: string, deltaSemitones: number) => void;
  deleteScoreNote: (noteId: string) => void;
  scanSheetImagePath: (imagePath: string, title?: string) => Promise<void>;
  scanSheetBytes: (
    bytes: Uint8Array,
    width: number,
    height: number,
    title: string
  ) => Promise<void>;
}

export const createScoreSlice: StateCreator<ProjectState, [], [], ScoreSlice> = (set, get) => ({
  scoreProject: demoScore,
  musicXmlString: buildMusicXml(demoScore, { semitones: 0, showSolfege: true }),
  showSolfege: true,
  transcriptionProgress: null,
  lastTranscriptionEngine: null,
  lastOmrScan: null,

  toggleSolfege: () => {
    const next = !get().showSolfege;
    const { scoreProject, semitones } = get();
    set({
      showSolfege: next,
      musicXmlString: rebuildXmlFor(scoreProject, semitones, next),
    });
  },

  loadDemoScore: () => {
    const proj = createDemoScoreProject();
    const { semitones, showSolfege } = get();
    set({
      scoreProject: proj,
      musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
      lastTranscriptionEngine: 'Built-in Practice Score',
    });
  },

  importMusicXmlText: (xml, fileName) => {
    const proj = parseMusicXmlToProject(xml, fileName);
    const { semitones, showSolfege } = get();
    set({
      scoreProject: proj,
      musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
      lastTranscriptionEngine: 'Imported MusicXML',
      errorMessage: null,
    });
  },

  transcribeTrackToScore: async (trackId) => {
    const tracks = get().tracks;
    const target = (trackId ? tracks.find((t) => t.id === trackId) : tracks[0]) ?? null;
    if (!target) {
      set({ errorMessage: 'Load a track or vocal stem before transcribing to sheet music.' });
      return;
    }

    // Synthetic demo stems already have an exact ground-truth SATB score
    if (target.isSynthetic) {
      get().loadDemoScore();
      set({ activeTab: 'score', lastTranscriptionEngine: 'Exact Etude Score (Demo)' });
      return;
    }

    if (!isTauriRuntime() || !target.filePath) {
      set({
        errorMessage:
          'Basic Pitch ONNX stem-to-sheet transcription runs inside the Tauri desktop app on local audio files.',
      });
      return;
    }

    set({
      errorMessage: null,
      transcriptionProgress: { stage: 'Resampling to 22.05 kHz mono…', percent: 5 },
    });

    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<TranscriptionResult>('transcribe_audio_to_notes', {
        audioPath: target.filePath,
      });
      const beatSec = 60 / Math.max(40, res.estimatedBpm);
      const notes = res.notes.map((n, idx) => ({
        id: `bp-${idx}`,
        midi: n.midi,
        voice: target.name,
        beatStart: n.startSeconds / beatSec,
        beatDuration: Math.max(0.25, n.durationSeconds / beatSec),
        confidence: n.velocity,
      }));

      const proj: ScoreProject = {
        title: `${target.name} (Transcribed)`,
        bpm: res.estimatedBpm,
        beatsPerMeasure: 4,
        beatType: 4,
        fifths: 0,
        notes,
        sourceLabel: target.name,
      };
      const { semitones, showSolfege } = get();
      set({
        scoreProject: proj,
        musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
        lastTranscriptionEngine: res.engineUsed,
        transcriptionProgress: null,
        activeTab: 'score',
      });
    } catch (err) {
      set({
        transcriptionProgress: null,
        errorMessage: errorText(err),
      });
    }
  },

  synthesizeScoreToMixer: async () => {
    const { scoreProject, semitones } = get();
    if (!scoreProject || scoreProject.notes.length === 0) return;

    set({ isLoading: true, loadingLabel: 'Synthesizing SATB practice tracks from score…', errorMessage: null });
    try {
      const ctx = rehearsalEngine.getContext();
      const parts = synthesizeScoreToTracks(scoreProject, ctx);
      rehearsalEngine.clearAllTracks();
      const nextTracks: MixerTrack[] = [];

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const t = await rehearsalEngine.addTrackFromBuffer(
          `synth-${i}-${Date.now()}`,
          part.name,
          scoreProject.title,
          part.buffer,
          part.accentColor,
          0.95,
          false
        );
        nextTracks.push(t);
      }

      const maxDuration = Math.max(...nextTracks.map((t) => t.duration), 0);
      const bounds = clampLoopBounds(0, maxDuration, maxDuration);
      await rehearsalEngine.setLoop(false, bounds.loopA, bounds.loopB);
      await rehearsalEngine.setTempoAndSemitones(get().tempo, semitones);
      rehearsalEngine.applyMixerGains(nextTracks);

      set({
        tracks: nextTracks,
        duration: maxDuration,
        currentTime: 0,
        isPlaying: false,
        loopA: bounds.loopA,
        loopB: bounds.loopB,
        isLoading: false,
        loadingLabel: null,
      });
    } catch (err) {
      set({
        isLoading: false,
        loadingLabel: null,
        errorMessage: errorText(err),
      });
    }
  },

  updateScoreNoteMidi: (noteId, deltaSemitones) => {
    const { scoreProject, semitones, showSolfege } = get();
    if (!scoreProject) return;
    const updated: ScoreProject = {
      ...scoreProject,
      notes: scoreProject.notes.map((n) =>
        n.id === noteId ? { ...n, midi: Math.max(24, Math.min(108, n.midi + deltaSemitones)) } : n
      ),
    };
    set({
      scoreProject: updated,
      musicXmlString: rebuildXmlFor(updated, semitones, showSolfege),
    });
  },

  deleteScoreNote: (noteId) => {
    const { scoreProject, semitones, showSolfege } = get();
    if (!scoreProject) return;
    const updated: ScoreProject = {
      ...scoreProject,
      notes: scoreProject.notes.filter((n) => n.id !== noteId),
    };
    set({
      scoreProject: updated,
      musicXmlString: rebuildXmlFor(updated, semitones, showSolfege),
    });
  },

  scanSheetImagePath: async (imagePath, title = 'Scanned Sheet') => {
    if (!isTauriRuntime()) {
      set({
        errorMessage: 'Image OMR scanning via Rust runs in the Tauri desktop app (`npm run tauri dev`).',
      });
      return;
    }
    set({ isLoading: true, loadingLabel: 'Scanning staff lines & noteheads (OMR)…', errorMessage: null });
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<OmrScanResult>('scan_sheet_image', { imagePath });
      const proj = omrResultToProject(result, title, 'omr');
      const { semitones, showSolfege } = get();
      set({
        lastOmrScan: result,
        scoreProject: proj,
        musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
        lastTranscriptionEngine: result.engineUsed,
        isLoading: false,
        loadingLabel: null,
        activeTab: 'score',
      });
    } catch (err) {
      set({
        isLoading: false,
        loadingLabel: null,
        errorMessage: errorText(err),
      });
    }
  },

  scanSheetBytes: async (bytes, width, height, title) => {
    if (isTauriRuntime()) {
      set({ isLoading: true, loadingLabel: 'Scanning sheet page via Rust OMR…', errorMessage: null });
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const result = await invoke<OmrScanResult>('scan_sheet_bytes', {
          imageBytes: Array.from(bytes),
        });
        const proj = omrResultToProject(result, title, 'omr-b');
        const { semitones, showSolfege } = get();
        set({
          lastOmrScan: result,
          scoreProject: proj,
          musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
          lastTranscriptionEngine: result.engineUsed,
          isLoading: false,
          loadingLabel: null,
          activeTab: 'score',
        });
        return;
      } catch (err) {
        set({
          isLoading: false,
          loadingLabel: null,
          errorMessage: errorText(err),
        });
        return;
      }
    }

    // Browser-preview fallback when Tauri backend is not attached
    const demo = createDemoScoreProject();
    const proj: ScoreProject = { ...demo, title: `${title.replace(/\.[^/.]+$/, '')} (Preview)` };
    const { semitones, showSolfege } = get();
    set({
      lastOmrScan: {
        width,
        height,
        deskewDegrees: 0,
        detectedStaves: 3,
        engineUsed: 'browser-preview-mock',
        notes: [],
        warning: 'Running in browser preview; launch `npm run tauri dev` for full Rust OMR image preprocessing.',
      },
      scoreProject: proj,
      musicXmlString: rebuildXmlFor(proj, semitones, showSolfege),
      isLoading: false,
      loadingLabel: null,
      activeTab: 'score',
    });
  },
});
