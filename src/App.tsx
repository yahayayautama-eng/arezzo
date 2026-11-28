import { lazy, Suspense, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { AlertCircle, Loader2, Upload, X } from 'lucide-react';
import { AudioMixer } from './components/AudioMixer';
import { PracticeControls } from './components/PracticeControls';
import { TransportHeader } from './components/TransportHeader';
import { WaveformLooper } from './components/WaveformLooper';
import { useProjectStore } from './store/projectStore';
import { isTauriRuntime, readDroppedFiles, readDroppedPaths } from './utils/fileImport';

const SheetViewer = lazy(() => import('./components/SheetViewer').then((m) => ({ default: m.SheetViewer })));
const PitchRibbon = lazy(() => import('./components/PitchRibbon').then((m) => ({ default: m.PitchRibbon })));
const ModelManager = lazy(() => import('./components/ModelManager').then((m) => ({ default: m.ModelManager })));

export function App() {
  const theme = useProjectStore((s) => s.theme);
  const activeTab = useProjectStore((s) => s.activeTab);
  const isLoading = useProjectStore((s) => s.isLoading);
  const loadingLabel = useProjectStore((s) => s.loadingLabel);
  const stemProgress = useProjectStore((s) => s.stemProgress);
  const transcriptionProgress = useProjectStore((s) => s.transcriptionProgress);
  const errorMessage = useProjectStore((s) => s.errorMessage);
  const clearError = useProjectStore((s) => s.clearError);
  const importAudioFiles = useProjectStore((s) => s.importAudioFiles);
  const togglePlayPause = useProjectStore((s) => s.togglePlayPause);
  const toggleLoop = useProjectStore((s) => s.toggleLoop);
  const dropLoopAHere = useProjectStore((s) => s.dropLoopAHere);
  const dropLoopBHere = useProjectStore((s) => s.dropLoopBHere);
  const seek = useProjectStore((s) => s.seek);

  const [isDraggingFile, setIsDraggingFile] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        void togglePlayPause();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        void toggleLoop();
      } else if (e.key === '[') {
        e.preventDefault();
        void dropLoopAHere();
      } else if (e.key === ']') {
        e.preventDefault();
        void dropLoopBHere();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const cur = useProjectStore.getState().currentTime;
        void seek(cur - 2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const cur = useProjectStore.getState().currentTime;
        void seek(cur + 2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause, toggleLoop, dropLoopAHere, dropLoopBHere, seek]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/webview').then(({ getCurrentWebview }) =>
      getCurrentWebview().onDragDropEvent(async (ev) => {
        if (ev.payload.type === 'enter' || ev.payload.type === 'over') {
          setIsDraggingFile(true);
        } else if (ev.payload.type === 'leave') {
          setIsDraggingFile(false);
        } else if (ev.payload.type === 'drop') {
          setIsDraggingFile(false);
          const { audio, sheets } = await readDroppedPaths(ev.payload.paths);
          if (audio.length > 0) {
            const hasTracks = useProjectStore.getState().tracks.length > 0;
            await useProjectStore.getState().importAudioFiles(audio, !hasTracks);
          }
          const sheet = sheets[0];
          if (sheet) {
            if (sheet.kind === 'musicxml') {
              const xml = new TextDecoder().decode(sheet.bytes);
              useProjectStore.getState().importMusicXmlText(xml, sheet.name);
              useProjectStore.getState().setActiveTab('score');
            } else if (sheet.kind === 'image' && sheet.filePath) {
              await useProjectStore.getState().scanSheetImagePath(sheet.filePath, sheet.name);
            } else if (sheet.kind === 'pdf') {
              const { renderPdfPageToPng } = await import('./utils/pdfRenderer');
              const page = await renderPdfPageToPng(sheet.bytes, 1, 2.0);
              await useProjectStore.getState().scanSheetBytes(page.pngBytes, page.width, page.height, `${sheet.name} p.1`);
            }
          }
        }
      })
    ).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (isTauriRuntime()) return; // Handled natively by Tauri drag-drop listener with filesystem paths
    const files = await readDroppedFiles(e.dataTransfer.files);
    if (files.length > 0) {
      const hasTracks = useProjectStore.getState().tracks.length > 0;
      await importAudioFiles(files, !hasTracks);
    }
  };

  const activeWorkerProgress = stemProgress ?? transcriptionProgress;

  return (
    <MotionConfig reducedMotion="user">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDraggingFile) setIsDraggingFile(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDraggingFile(false);
        }}
        onDrop={(e) => void handleDrop(e)}
        className="relative h-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      >
        <TransportHeader />

        {/* Non-blocking status, ONNX worker progress, or error bar */}
        <AnimatePresence>
          {(isLoading || activeWorkerProgress || errorMessage) && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="px-6 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
            >
              <div className="py-2 flex items-center justify-between gap-3 text-xs">
                {activeWorkerProgress ? (
                  <div className="flex items-center gap-3 flex-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)] shrink-0" />
                    <span className="text-[var(--text-primary)]">{activeWorkerProgress.stage}</span>
                    <div className="flex-1 max-w-xs h-1.5 rounded-full bg-[var(--bg-recessed)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-[width] duration-150"
                        style={{
                          width: `${activeWorkerProgress.percent}%`,
                          backgroundColor: 'var(--accent-primary)',
                        }}
                      />
                    </div>
                    <span className="font-mono-tabular text-[var(--text-secondary)]">
                      {Math.round(activeWorkerProgress.percent)}%
                    </span>
                  </div>
                ) : isLoading ? (
                  <div className="flex items-center gap-2 text-[var(--text-primary)]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)]" />
                    <span>{loadingLabel ?? 'Processing audio…'}</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-[var(--rubric-a)] font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMessage}</span>
                  </div>
                )}
                {errorMessage && !isLoading && !activeWorkerProgress && (
                  <button
                    type="button"
                    onClick={clearError}
                    aria-label="Dismiss error"
                    className="p-1 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[var(--text-muted)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Studio Stage */}
        <main className="flex-1 min-h-0 px-4 lg:px-6 py-3 flex flex-col gap-3 overflow-y-auto">
          {activeTab === 'timeline' && (
            <>
              <WaveformLooper />
              <PracticeControls />
            </>
          )}
          {activeTab !== 'timeline' && (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                  <span>Loading studio module…</span>
                </div>
              }
            >
              {activeTab === 'score' && <SheetViewer />}
              {activeTab === 'coach' && <PitchRibbon />}
              {activeTab === 'models' && <ModelManager />}
            </Suspense>
          )}
        </main>

        {(activeTab === 'timeline' || activeTab === 'score') && <AudioMixer />}

        {/* Drag-and-Drop Overlay */}
        <AnimatePresence>
          {isDraggingFile && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="absolute inset-0 z-40 bg-[var(--bg-canvas)]/85 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none"
            >
              <div className="rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--accent-primary)] bg-[var(--bg-surface)] px-10 py-8 flex flex-col items-center gap-3 text-center">
                <Upload className="w-8 h-8 text-[var(--accent-primary)]" />
                <p className="text-sm font-semibold">Drop MP3 or WAV files to load into Arezzo</p>
                <p className="text-xs text-[var(--text-muted)]">Decoded offline with pitch-locked time-stretching</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

export default App;
