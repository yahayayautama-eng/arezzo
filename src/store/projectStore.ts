import { create } from 'zustand';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { isTauriRuntime } from '../utils/fileImport';
import { createModelSlice, type ModelSlice } from './modelSlice';
import { createScoreSlice, type ScoreSlice } from './scoreSlice';
import { createStudioSlice, type StudioSlice } from './studioSlice';
import type { ProgressState } from './storeUtils';

export { STUDIO_THEMES } from './studioSlice';

export type ProjectState = StudioSlice & ModelSlice & ScoreSlice;

let listenersAttached = false;

export const useProjectStore = create<ProjectState>()((set, get, api) => {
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

  return {
    ...createStudioSlice(set, get, api),
    ...createModelSlice(set, get, api),
    ...createScoreSlice(set, get, api),
  };
});
