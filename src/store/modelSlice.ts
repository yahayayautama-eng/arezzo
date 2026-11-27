import type { StateCreator } from 'zustand';
import type { ProjectState } from './projectStore';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { clampLoopBounds } from '../utils/audioMath';
import { isTauriRuntime } from '../utils/fileImport';
import type { MixerTrack, ModelPackInfo, StemOutput } from '../types/audio';
import { errorText, type ProgressState } from './storeUtils';

/** ONNX model packs and Demucs stem splitting (Milestone 2). */
export interface ModelSlice {
  modelPacks: ModelPackInfo[];
  downloadProgress: Record<string, ProgressState>;
  stemProgress: ProgressState | null;

  refreshModelPacks: () => Promise<void>;
  downloadModelPack: (packId: string) => Promise<void>;
  importLocalModelPack: (packId: string, sourcePath: string) => Promise<void>;
  deleteModelPack: (packId: string) => Promise<void>;
  splitTrackStems: (mode: '2stem' | '4stem', trackId?: string) => Promise<void>;
}

export const createModelSlice: StateCreator<ProjectState, [], [], ModelSlice> = (set, get) => ({
  modelPacks: [],
  downloadProgress: {},
  stemProgress: null,

  refreshModelPacks: async () => {
    if (!isTauriRuntime()) {
      set({
        modelPacks: [
          {
            id: 'ort-runtime',
            name: 'ONNX Runtime Engine (Windows x64)',
            description: 'Microsoft ONNX Runtime shared library (MIT) required once to execute local Demucs and Basic Pitch models.',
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
            approxSizeMb: 1,
            license: 'Apache-2.0',
            downloadUrl: 'https://huggingface.co/AEmotionStudio/basic-pitch-onnx-models/resolve/main/nmp.onnx',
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
      set({ errorMessage: errorText(err) });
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
      set({ errorMessage: errorText(err) });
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
      const msg = errorText(err);
      if (msg.includes('MODEL_MISSING')) {
        set({ activeTab: 'models', stemProgress: null, errorMessage: msg.replace('MODEL_MISSING:', '') });
      } else {
        set({ stemProgress: null, errorMessage: msg });
      }
    }
  },
});
