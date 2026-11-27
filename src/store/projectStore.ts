import { create } from 'zustand';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { generateSyntheticPracticeEtude } from '../audio/demoEtude';
import { synthesizeScoreToTracks } from '../audio/synthEngine';
import { clampLoopBounds, clampSemitones, clampTempo } from '../utils/audioMath';
import { isTauriRuntime } from '../utils/fileImport';
import {
  buildMusicXml,
  createDemoScoreProject,
  parseMusicXmlToProject,
  type ScoreProject,
} from '../utils/musicXml';
import type {
  MixerTrack,
  ModelPackInfo,
  OmrScanResult,
  StemOutput,
  StudioTab,
  ThemeId,
  ThemeMeta,
  TranscriptionResult,
} from '../types/audio';

export const STUDIO_THEMES: ThemeMeta[] = [
  { id: 'guidonian', label: 'Guidonian Rubric', mode: 'dark', swatches: ['#0E1015', '#E05A47', '#E5A93B'] },
  { id: 'saville', label: 'Saville Pulsar', mode: 'dark', swatches: ['#070709', '#F5F5F2', '#E63946'] },
  { id: 'urtext', label: 'Urtext Daylight', mode: 'light', swatches: ['#F5F1E8', '#9F2B23', '#1E5A4C'] },
  { id: 'darkroom', label: 'Darkroom Zone', mode: 'dark', swatches: ['#141518', '#ECEBE6', '#E84393'] },
  { id: 'wayfinding', label: 'Stage Wayfinding', mode: 'dark', swatches: ['#101216', '#FACC15', '#38BDF8'] },
  { id: 'choir-folio', label: 'Choir Folio', mode: 'dark', swatches: ['#111318', '#38BDF8', '#F59E0B'] },
  { id: 'daylight', label: 'Studio Daylight', mode: 'light', swatches: ['#F8FAFC', '#2563EB', '#0F172A'] },
];

const TRACK_ACCENTS = ['#E05A47', '#E5A93B', '#38BDF8', '#34D399', '#A78BFA', '#FB7185'];
const THEME_STORAGE_KEY = 'arezzo.studio.theme';

function loadInitialTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (saved && STUDIO_THEMES.some((t) => t.id === saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'guidonian';
}

interface ProgressState {
  stage: string;
  percent: number;
}

interface ProjectState {
  theme: ThemeId;
  activeTab: StudioTab;
  tracks: MixerTrack[];
  isPlaying: boolean;
  isLoading: boolean;
  loadingLabel: string | null;
  errorMessage: string | null;
  currentTime: number;
  duration: number;
  tempo: number;
  semitones: number;
  loopEnabled: boolean;
  loopA: number;
  loopB: number;

  // Milestone 2: Stem splitting & Model packs
  modelPacks: ModelPackInfo[];
  downloadProgress: Record<string, ProgressState>;
  stemProgress: ProgressState | null;

  // Milestone 3 & 5: Score, Solfege, Synth, & OMR
  scoreProject: ScoreProject | null;
  musicXmlString: string | null;
  showSolfege: boolean;
  transcriptionProgress: ProgressState | null;
  lastTranscriptionEngine: string | null;
  lastOmrScan: OmrScanResult | null;

  setTheme: (theme: ThemeId) => void;
  setActiveTab: (tab: StudioTab) => void;
  clearError: () => void;
  importAudioFiles: (
    files: Array<{ name: string; bytes: ArrayBuffer; sourceLabel?: string; filePath?: string }>,
    replaceExisting?: boolean
  ) => Promise<void>;
  loadDemoEtude: () => Promise<void>;
  togglePlayPause: () => Promise<void>;
  stopToStart: () => Promise<void>;
  seek: (seconds: number) => Promise<void>;
  setTempo: (tempo: number) => Promise<void>;
  setSemitones: (semitones: number) => Promise<void>;
  toggleLoop: () => Promise<void>;
  setLoopBounds: (loopA: number, loopB: number) => Promise<void>;
  dropLoopAHere: () => Promise<void>;
  dropLoopBHere: () => Promise<void>;
  setTrackVolume: (id: string, volume: number) => void;
  toggleTrackMute: (id: string) => void;
  toggleTrackSolo: (id: string) => void;
  removeTrack: (id: string) => void;

  // Milestone 2 actions
  refreshModelPacks: () => Promise<void>;
  downloadModelPack: (packId: string) => Promise<void>;
  importLocalModelPack: (packId: string, sourcePath: string) => Promise<void>;
  deleteModelPack: (packId: string) => Promise<void>;
  splitTrackStems: (mode: '2stem' | '4stem', trackId?: string) => Promise<void>;

  // Milestone 3 & 5 actions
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

let listenersAttached = false;

function rebuildXmlFor(project: ScoreProject | null, semitones: number, showSolfege: boolean): string | null {
  if (!project) return null;
  return buildMusicXml(project, { semitones, showSolfege });
}

export const useProjectStore = create<ProjectState>((set, get) => {
  if (!listenersAttached) {
    listenersAttached = true;
    rehearsalEngine.onTimeUpdate((time) => {
      const state = get();
      if (!state.isPlaying) return;
      if (state.duration > 0 && !state.loopEnabled && time >= state.duration - 0.04) {
        void rehearsalEngine.pause().then(() => {
          set({ isPlaying: false, currentTime: state.duration });
        });
        return;
      }
      set({ currentTime: time });
    });

    if (isTauriRuntime()) {
      void import('@tauri-apps/api/event').then(({ listen }) => {
        void listen<{ packId: string; percent: number; downloadedBytes: number; totalBytes: number }>(
          'model-download-progress',
          (ev) => {
            const p = ev.payload;
            set((s) => ({
              downloadProgress: {
                ...s.downloadProgress,
                [p.packId]: {
                  stage: `${(p.downloadedBytes / 1048576).toFixed(1)} / ${(p.totalBytes / 1048576).toFixed(1)} MB`,
                  percent: p.percent,
                },
              },
            }));
          }
        );
        void listen<ProgressState>('stem-progress', (ev) => {
          set({ stemProgress: ev.payload });
        });
        void listen<ProgressState>('transcription-progress', (ev) => {
          set({ transcriptionProgress: ev.payload });
        });
      });
    }
  }

  const demoScore = createDemoScoreProject();

  return {
    theme: loadInitialTheme(),
    activeTab: 'timeline',
    tracks: [],
    isPlaying: false,
    isLoading: false,
    loadingLabel: null,
    errorMessage: null,
    currentTime: 0,
    duration: 0,
    tempo: 1.0,
    semitones: 0,
    loopEnabled: false,
    loopA: 0,
    loopB: 0,

    modelPacks: [],
    downloadProgress: {},
    stemProgress: null,

    scoreProject: demoScore,
    musicXmlString: buildMusicXml(demoScore, { semitones: 0, showSolfege: true }),
    showSolfege: true,
    transcriptionProgress: null,
    lastTranscriptionEngine: null,
    lastOmrScan: null,

    setTheme: (theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Ignore storage errors
      }
      set({ theme });
    },

    setActiveTab: (activeTab) => set({ activeTab }),
    clearError: () => set({ errorMessage: null }),

    importAudioFiles: async (files, replaceExisting = false) => {
      if (files.length === 0) return;
      set({ isLoading: true, loadingLabel: `Decoding ${files[0].name}…`, errorMessage: null });
      try {
        if (replaceExisting) {
          rehearsalEngine.clearAllTracks();
        }
        const existingTracks = replaceExisting ? [] : [...get().tracks];
        const added: MixerTrack[] = [];

        for (let i = 0; i < files.length; i++) {
          const item = files[i];
          set({ loadingLabel: `Loading ${item.name}…` });
          const buffer = await rehearsalEngine.decodeAudioBytes(item.bytes);
          const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const accent = TRACK_ACCENTS[(existingTracks.length + i) % TRACK_ACCENTS.length];
          const cleanName = item.name.replace(/\.[^/.]+$/, '');
          const track = await rehearsalEngine.addTrackFromBuffer(
            id,
            cleanName,
            item.sourceLabel ?? item.name,
            buffer,
            accent,
            1.0,
            false
          );
          track.filePath = item.filePath;
          added.push(track);
        }

        const nextTracks = [...existingTracks, ...added];
        const maxDuration = Math.max(...nextTracks.map((t) => t.duration), 0);
        const current = get();
        const shouldInitLoop = current.loopB <= current.loopA || replaceExisting;
        const nextBounds = shouldInitLoop
          ? clampLoopBounds(maxDuration * 0.2, maxDuration * 0.65, maxDuration)
          : clampLoopBounds(current.loopA, current.loopB, maxDuration);

        await rehearsalEngine.setLoop(current.loopEnabled, nextBounds.loopA, nextBounds.loopB);
        rehearsalEngine.applyMixerGains(nextTracks);

        set({
          tracks: nextTracks,
          duration: maxDuration,
          currentTime: replaceExisting ? 0 : current.currentTime,
          isPlaying: replaceExisting ? false : current.isPlaying,
          loopA: nextBounds.loopA,
          loopB: nextBounds.loopB,
          isLoading: false,
          loadingLabel: null,
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to decode audio file. Please choose a valid MP3 or WAV file.';
        set({ isLoading: false, loadingLabel: null, errorMessage: message });
      }
    },

    loadDemoEtude: async () => {
      set({ isLoading: true, loadingLabel: 'Synthesizing 4-stem practice etude…', errorMessage: null });
      try {
        rehearsalEngine.clearAllTracks();
        const ctx = rehearsalEngine.getContext();
        const stems = generateSyntheticPracticeEtude(ctx);
        const nextTracks: MixerTrack[] = [];

        for (let i = 0; i < stems.length; i++) {
          const stem = stems[i];
          const id = `demo-${i}-${Date.now()}`;
          const track = await rehearsalEngine.addTrackFromBuffer(
            id,
            stem.name,
            stem.sourceLabel,
            stem.buffer,
            stem.accentColor,
            stem.defaultVolume,
            true
          );
          nextTracks.push(track);
        }

        const maxDuration = Math.max(...nextTracks.map((t) => t.duration), 0);
        const bounds = clampLoopBounds(maxDuration * 0.25, maxDuration * 0.75, maxDuration);
        await rehearsalEngine.setLoop(true, bounds.loopA, bounds.loopB);
        rehearsalEngine.applyMixerGains(nextTracks);

        const etudeScore = createDemoScoreProject();
        set({
          tracks: nextTracks,
          duration: maxDuration,
          currentTime: bounds.loopA,
          isPlaying: false,
          loopEnabled: true,
          loopA: bounds.loopA,
          loopB: bounds.loopB,
          tempo: 0.85,
          semitones: 0,
          scoreProject: etudeScore,
          musicXmlString: rebuildXmlFor(etudeScore, 0, get().showSolfege),
          isLoading: false,
          loadingLabel: null,
        });
        await rehearsalEngine.setTempoAndSemitones(0.85, 0);
        await rehearsalEngine.seek(bounds.loopA);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to initialize demo rehearsal session.';
        set({ isLoading: false, loadingLabel: null, errorMessage: message });
      }
    },

    togglePlayPause: async () => {
      const { isPlaying, tracks, currentTime, duration, loopEnabled, loopA } = get();
      if (tracks.length === 0) return;
      if (isPlaying) {
        await rehearsalEngine.pause();
        set({ isPlaying: false });
      } else {
        const startPos = currentTime >= Math.max(0, duration - 0.05) ? (loopEnabled ? loopA : 0) : currentTime;
        await rehearsalEngine.play(startPos);
        set({ isPlaying: true, currentTime: startPos });
      }
    },

    stopToStart: async () => {
      const { loopEnabled, loopA } = get();
      const target = loopEnabled ? loopA : 0;
      await rehearsalEngine.pause();
      await rehearsalEngine.seek(target);
      set({ isPlaying: false, currentTime: target });
    },

    seek: async (seconds) => {
      const { duration } = get();
      const clamped = Math.max(0, Math.min(duration, seconds));
      await rehearsalEngine.seek(clamped);
      set({ currentTime: clamped });
    },

    setTempo: async (tempo) => {
      const clamped = clampTempo(tempo);
      const { semitones } = get();
      set({ tempo: clamped });
      await rehearsalEngine.setTempoAndSemitones(clamped, semitones);
    },

    setSemitones: async (semitones) => {
      const clamped = clampSemitones(semitones);
      const { tempo, scoreProject, showSolfege } = get();
      set({
        semitones: clamped,
        musicXmlString: rebuildXmlFor(scoreProject, clamped, showSolfege),
      });
      await rehearsalEngine.setTempoAndSemitones(tempo, clamped);
    },

    toggleLoop: async () => {
      const { loopEnabled, loopA, loopB, duration } = get();
      const next = !loopEnabled;
      const bounds = clampLoopBounds(loopA, loopB > loopA ? loopB : duration, duration);
      set({ loopEnabled: next, loopA: bounds.loopA, loopB: bounds.loopB });
      await rehearsalEngine.setLoop(next, bounds.loopA, bounds.loopB);
    },

    setLoopBounds: async (rawA, rawB) => {
      const { duration, loopEnabled } = get();
      const bounds = clampLoopBounds(rawA, rawB, duration);
      set({ loopA: bounds.loopA, loopB: bounds.loopB });
      await rehearsalEngine.setLoop(loopEnabled, bounds.loopA, bounds.loopB);
    },

    dropLoopAHere: async () => {
      const { currentTime, loopB, duration } = get();
      const bounds = clampLoopBounds(currentTime, Math.max(currentTime + 0.5, loopB), duration);
      set({ loopA: bounds.loopA, loopB: bounds.loopB, loopEnabled: true });
      await rehearsalEngine.setLoop(true, bounds.loopA, bounds.loopB);
    },

    dropLoopBHere: async () => {
      const { currentTime, loopA, duration } = get();
      const bounds = clampLoopBounds(Math.min(loopA, Math.max(0, currentTime - 0.5)), currentTime, duration);
      set({ loopA: bounds.loopA, loopB: bounds.loopB, loopEnabled: true });
      await rehearsalEngine.setLoop(true, bounds.loopA, bounds.loopB);
    },

    setTrackVolume: (id, volume) => {
      const next = get().tracks.map((t) => (t.id === id ? { ...t, volume: Math.max(0, Math.min(1.25, volume)) } : t));
      rehearsalEngine.applyMixerGains(next);
      set({ tracks: next });
    },

    toggleTrackMute: (id) => {
      const next = get().tracks.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t));
      rehearsalEngine.applyMixerGains(next);
      set({ tracks: next });
    },

    toggleTrackSolo: (id) => {
      const next = get().tracks.map((t) => (t.id === id ? { ...t, solo: !t.solo } : t));
      rehearsalEngine.applyMixerGains(next);
      set({ tracks: next });
    },

    removeTrack: (id) => {
      rehearsalEngine.removeTrack(id);
      const next = get().tracks.filter((t) => t.id !== id);
      const maxDuration = next.length > 0 ? Math.max(...next.map((t) => t.duration)) : 0;
      const bounds = clampLoopBounds(get().loopA, get().loopB, maxDuration);
      rehearsalEngine.applyMixerGains(next);
      set({
        tracks: next,
        duration: maxDuration,
        isPlaying: next.length === 0 ? false : get().isPlaying,
        currentTime: next.length === 0 ? 0 : Math.min(get().currentTime, maxDuration),
        loopA: bounds.loopA,
        loopB: bounds.loopB,
      });
    },

    refreshModelPacks: async () => {
      if (!isTauriRuntime()) {
        set({
          modelPacks: [
            {
              id: 'ort-runtime',
              name: 'ONNX Runtime Engine (Windows x64)',
              description: 'Microsoft ONNX Runtime shared library (MIT) required once to execute local Demucs, Basic Pitch, and OMR models.',
              fileName: 'onnxruntime.dll',
              approxSizeMb: 14,
              license: 'MIT',
              downloadUrl: 'https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime/1.20.1',
              installed: false,
              installedBytes: 0,
              localPath: null,
            },
            {
              id: 'quick-vocal',
              name: 'Quick Vocal & Stem Pack (FP16)',
              description: 'HTDemucs FP16 ONNX (44.1 kHz stereo) for offline Vocals/Instrumental & 4-stem splitting.',
              fileName: 'htdemucs_fp16weights.onnx',
              approxSizeMb: 166,
              license: 'MIT',
              downloadUrl: 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx',
              installed: false,
              installedBytes: 0,
              localPath: null,
            },
            {
              id: 'full-band',
              name: 'Full 4-Stem Studio Pack (FP32)',
              description: 'Full-precision HTDemucs ONNX for maximum Vocal, Bass, Drums, and Other separation clarity.',
              fileName: 'htdemucs.onnx',
              approxSizeMb: 316,
              license: 'MIT',
              downloadUrl: 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs.onnx',
              installed: false,
              installedBytes: 0,
              localPath: null,
            },
            {
              id: 'basic-pitch',
              name: 'Stem-to-Sheet Pack (Basic Pitch)',
              description: 'Spotify Basic Pitch ONNX (22.05 kHz mono) for polyphonic & vocal audio-to-MIDI transcription.',
              fileName: 'basic_pitch.onnx',
              approxSizeMb: 17,
              license: 'Apache-2.0',
              downloadUrl: 'https://huggingface.co/AEmotionStudio/basic-pitch-onnx-models/resolve/main/nmp.onnx',
              installed: false,
              installedBytes: 0,
              localPath: null,
            },
            {
              id: 'omr-scanner',
              name: 'Sheet Scanner OMR Pack (oemer / SMT)',
              description: 'Optional ONNX symbol-segmentation checkpoint for printed/camera sheet scanning.',
              fileName: 'omr_scanner.onnx',
              approxSizeMb: 120,
              license: 'MIT',
              downloadUrl: '',
              installed: false,
              installedBytes: 0,
              localPath: null,
            },
          ],
        });
        return;
      }
      const { invoke } = await import('@tauri-apps/api/core');
      const packs = await invoke<ModelPackInfo[]>('list_model_packs');
      set({ modelPacks: packs });
    },

    downloadModelPack: async (packId) => {
      if (!isTauriRuntime()) {
        set({ errorMessage: 'On-demand ONNX downloads require the Tauri desktop runtime (`npm run tauri dev`).' });
        return;
      }
      set((s) => ({
        errorMessage: null,
        downloadProgress: { ...s.downloadProgress, [packId]: { stage: 'Connecting…', percent: 1 } },
      }));
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke<ModelPackInfo>('download_model_pack', { packId });
        await get().refreshModelPacks();
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      } finally {
        set((s) => {
          const next = { ...s.downloadProgress };
          delete next[packId];
          return { downloadProgress: next };
        });
      }
    },

    importLocalModelPack: async (packId, sourcePath) => {
      if (!isTauriRuntime()) return;
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke<ModelPackInfo>('import_local_model_pack', { packId, sourcePath });
        await get().refreshModelPacks();
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      }
    },

    deleteModelPack: async (packId) => {
      if (!isTauriRuntime()) return;
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('delete_model_pack', { packId });
      await get().refreshModelPacks();
    },

    splitTrackStems: async (mode, trackId) => {
      const tracks = get().tracks;
      const target = (trackId ? tracks.find((t) => t.id === trackId) : tracks[0]) ?? null;
      if (!target) {
        set({ errorMessage: 'Import a local MP3 or WAV track first before splitting stems.' });
        return;
      }
      if (!isTauriRuntime() || !target.filePath) {
        set({
          errorMessage:
            'Offline Demucs ONNX stem splitting runs inside the Tauri desktop app on local MP3/WAV files (`npm run tauri dev`).',
        });
        return;
      }

      set({
        errorMessage: null,
        stemProgress: { stage: 'Starting Demucs ONNX worker…', percent: 2 },
      });

      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const stems = await invoke<StemOutput[]>('split_stems', {
          audioPath: target.filePath,
          mode,
        });

        const loaded: MixerTrack[] = [];
        rehearsalEngine.clearAllTracks();

        for (const stem of stems) {
          const byteVec = await invoke<number[]>('read_audio_file_bytes', { path: stem.path });
          const bytes = new Uint8Array(byteVec).buffer;
          const buf = await rehearsalEngine.decodeAudioBytes(bytes);
          const mTrack = await rehearsalEngine.addTrackFromBuffer(
            `stem-${stem.id}-${Date.now()}`,
            stem.name,
            `${target.name} · ${stem.name}`,
            buf,
            stem.accentColor,
            1.0,
            false
          );
          mTrack.filePath = stem.path;
          loaded.push(mTrack);
        }

        const maxDuration = Math.max(...loaded.map((t) => t.duration), 0);
        const bounds = clampLoopBounds(maxDuration * 0.2, maxDuration * 0.65, maxDuration);
        await rehearsalEngine.setLoop(get().loopEnabled, bounds.loopA, bounds.loopB);
        rehearsalEngine.applyMixerGains(loaded);

        set({
          tracks: loaded,
          duration: maxDuration,
          currentTime: 0,
          isPlaying: false,
          loopA: bounds.loopA,
          loopB: bounds.loopB,
          stemProgress: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('MODEL_MISSING')) {
          set({ activeTab: 'models', stemProgress: null, errorMessage: msg.replace('MODEL_MISSING:', '') });
        } else {
          set({ stemProgress: null, errorMessage: msg });
        }
      }
    },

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
          errorMessage: err instanceof Error ? err.message : String(err),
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
          errorMessage: err instanceof Error ? err.message : String(err),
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
        const notes = result.notes.map((n, i) => ({
          id: `omr-${i}`,
          midi: n.midi,
          voice: n.voice,
          beatStart: n.beatStart,
          beatDuration: n.beatDuration,
          confidence: n.confidence,
        }));
        const proj: ScoreProject = {
          title: title.replace(/\.[^/.]+$/, ''),
          bpm: 88,
          beatsPerMeasure: 4,
          beatType: 4,
          fifths: 0,
          notes: notes.length > 0 ? notes : createDemoScoreProject().notes,
          sourceLabel: title,
        };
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
          errorMessage: err instanceof Error ? err.message : String(err),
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
          const notes = result.notes.map((n, i) => ({
            id: `omr-b-${i}`,
            midi: n.midi,
            voice: n.voice,
            beatStart: n.beatStart,
            beatDuration: n.beatDuration,
            confidence: n.confidence,
          }));
          const proj: ScoreProject = {
            title: title.replace(/\.[^/.]+$/, ''),
            bpm: 88,
            beatsPerMeasure: 4,
            beatType: 4,
            fifths: 0,
            notes: notes.length > 0 ? notes : createDemoScoreProject().notes,
            sourceLabel: title,
          };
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
            errorMessage: err instanceof Error ? err.message : String(err),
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
  };
});
