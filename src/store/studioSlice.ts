import type { StateCreator } from 'zustand';
import type { ProjectState } from './projectStore';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { generateSyntheticPracticeEtude } from '../audio/demoEtude';
import { clampLoopBounds, clampSemitones, clampTempo } from '../utils/audioMath';
import { createDemoScoreProject } from '../utils/musicXml';
import type { MixerTrack, StudioTab, ThemeId, ThemeMeta } from '../types/audio';
import { rebuildXmlFor } from './storeUtils';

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
const TRACK_PREFS_KEY = 'arezzo.studio.trackPrefs';

interface TrackPref {
  tempo: number;
  semitones: number;
  loopEnabled: boolean;
  loopA: number;
  loopB: number;
}

function loadTrackPref(sourceKey: string): TrackPref | null {
  try {
    const raw = localStorage.getItem(TRACK_PREFS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, TrackPref>;
    return map[sourceKey] ?? null;
  } catch {
    return null;
  }
}

function saveTrackPref(sourceKey: string | undefined, pref: TrackPref): void {
  if (!sourceKey) return;
  try {
    const raw = localStorage.getItem(TRACK_PREFS_KEY);
    const map: Record<string, TrackPref> = raw ? (JSON.parse(raw) as Record<string, TrackPref>) : {};
    map[sourceKey] = pref;
    const keys = Object.keys(map);
    if (keys.length > 24) {
      delete map[keys[0]];
    }
    localStorage.setItem(TRACK_PREFS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function persistCurrentTrackPref(state: {
  tracks: MixerTrack[];
  tempo: number;
  semitones: number;
  loopEnabled: boolean;
  loopA: number;
  loopB: number;
}): void {
  const key = state.tracks[0]?.sourceLabel;
  if (!key) return;
  saveTrackPref(key, {
    tempo: state.tempo,
    semitones: state.semitones,
    loopEnabled: state.loopEnabled,
    loopA: state.loopA,
    loopB: state.loopB,
  });
}

function loadInitialTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (saved && STUDIO_THEMES.some((t) => t.id === saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'guidonian';
}

/** Theme, tabs, errors, tracks, transport, A-B loop, and mixer. */
export interface StudioSlice {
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
}

export const createStudioSlice: StateCreator<ProjectState, [], [], StudioSlice> = (set, get) => ({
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
      const savedPref = replaceExisting ? loadTrackPref(nextTracks[0]?.sourceLabel ?? '') : null;
      const shouldInitLoop = current.loopB <= current.loopA || replaceExisting;
      const nextBounds = savedPref
        ? clampLoopBounds(savedPref.loopA, savedPref.loopB, maxDuration)
        : shouldInitLoop
        ? clampLoopBounds(maxDuration * 0.2, maxDuration * 0.65, maxDuration)
        : clampLoopBounds(current.loopA, current.loopB, maxDuration);
      const nextLoopEnabled = savedPref ? savedPref.loopEnabled : current.loopEnabled;
      const nextTempo = savedPref ? clampTempo(savedPref.tempo) : current.tempo;
      const nextSemitones = savedPref ? clampSemitones(savedPref.semitones) : current.semitones;

      await rehearsalEngine.setLoop(nextLoopEnabled, nextBounds.loopA, nextBounds.loopB);
      await rehearsalEngine.setTempoAndSemitones(nextTempo, nextSemitones);
      rehearsalEngine.applyMixerGains(nextTracks);

      set({
        tracks: nextTracks,
        duration: maxDuration,
        currentTime: replaceExisting ? 0 : current.currentTime,
        isPlaying: replaceExisting ? false : current.isPlaying,
        tempo: nextTempo,
        semitones: nextSemitones,
        loopEnabled: nextLoopEnabled,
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
    persistCurrentTrackPref({ ...get(), tempo: clamped });
    await rehearsalEngine.setTempoAndSemitones(clamped, semitones);
  },

  setSemitones: async (semitones) => {
    const clamped = clampSemitones(semitones);
    const { tempo, scoreProject, showSolfege } = get();
    set({
      semitones: clamped,
      musicXmlString: rebuildXmlFor(scoreProject, clamped, showSolfege),
    });
    persistCurrentTrackPref({ ...get(), semitones: clamped });
    await rehearsalEngine.setTempoAndSemitones(tempo, clamped);
  },

  toggleLoop: async () => {
    const { loopEnabled, loopA, loopB, duration } = get();
    const next = !loopEnabled;
    const bounds = clampLoopBounds(loopA, loopB > loopA ? loopB : duration, duration);
    set({ loopEnabled: next, loopA: bounds.loopA, loopB: bounds.loopB });
    persistCurrentTrackPref({ ...get(), loopEnabled: next, loopA: bounds.loopA, loopB: bounds.loopB });
    await rehearsalEngine.setLoop(next, bounds.loopA, bounds.loopB);
  },

  setLoopBounds: async (rawA, rawB) => {
    const { duration, loopEnabled } = get();
    const bounds = clampLoopBounds(rawA, rawB, duration);
    set({ loopA: bounds.loopA, loopB: bounds.loopB });
    persistCurrentTrackPref({ ...get(), loopA: bounds.loopA, loopB: bounds.loopB });
    await rehearsalEngine.setLoop(loopEnabled, bounds.loopA, bounds.loopB);
  },

  dropLoopAHere: async () => {
    const { currentTime, loopB, duration } = get();
    const bounds = clampLoopBounds(currentTime, Math.max(currentTime + 0.5, loopB), duration);
    set({ loopA: bounds.loopA, loopB: bounds.loopB, loopEnabled: true });
    persistCurrentTrackPref({ ...get(), loopEnabled: true, loopA: bounds.loopA, loopB: bounds.loopB });
    await rehearsalEngine.setLoop(true, bounds.loopA, bounds.loopB);
  },

  dropLoopBHere: async () => {
    const { currentTime, loopA, duration } = get();
    const bounds = clampLoopBounds(Math.min(loopA, Math.max(0, currentTime - 0.5)), currentTime, duration);
    set({ loopA: bounds.loopA, loopB: bounds.loopB, loopEnabled: true });
    persistCurrentTrackPref({ ...get(), loopEnabled: true, loopA: bounds.loopA, loopB: bounds.loopB });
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
});
