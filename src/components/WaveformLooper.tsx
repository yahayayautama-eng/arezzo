import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { FolderOpen, Layers, Music2, Sparkles, Wand2 } from 'lucide-react';
import { useProjectStore } from '../store/projectStore';
import { formatTimestamp, mergeTrackPeaks } from '../utils/audioMath';
import { pickAudioFiles } from '../utils/fileImport';

type DragTarget = 'playhead' | 'loopA' | 'loopB' | null;

export function WaveformLooper() {
  const tracks = useProjectStore((s) => s.tracks);
  const theme = useProjectStore((s) => s.theme);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const currentTime = useProjectStore((s) => s.currentTime);
  const duration = useProjectStore((s) => s.duration);
  const loopEnabled = useProjectStore((s) => s.loopEnabled);
  const loopA = useProjectStore((s) => s.loopA);
  const loopB = useProjectStore((s) => s.loopB);

  const seek = useProjectStore((s) => s.seek);
  const setLoopBounds = useProjectStore((s) => s.setLoopBounds);
  const dropLoopAHere = useProjectStore((s) => s.dropLoopAHere);
  const dropLoopBHere = useProjectStore((s) => s.dropLoopBHere);
  const importAudioFiles = useProjectStore((s) => s.importAudioFiles);
  const loadDemoEtude = useProjectStore((s) => s.loadDemoEtude);
  const splitTrackStems = useProjectStore((s) => s.splitTrackStems);
  const transcribeTrackToScore = useProjectStore((s) => s.transcribeTrackToScore);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  const mergedPeaks = useMemo(() => mergeTrackPeaks(tracks), [tracks]);
  const hasAudio = tracks.length > 0 && duration > 0;

  // Draw crisp HiDPI waveform bars onto canvas whenever peaks, theme, or loop bounds change
  const drawWaveform = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(document.documentElement);
    const idleColor = styles.getPropertyValue('--wave-idle').trim() || '#363d4e';
    const activeColor = styles.getPropertyValue('--wave-active').trim() || '#c9c2b5';
    const borderSubtle = styles.getPropertyValue('--border-subtle').trim() || '#262b38';

    if (mergedPeaks.length === 0 || duration <= 0) {
      ctx.restore();
      return;
    }

    // Subtle center Guidonian horizon line
    const midY = height / 2;
    ctx.strokeStyle = borderSubtle;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    const padX = 16;
    const usableW = Math.max(1, width - padX * 2);
    const count = mergedPeaks.length;
    const step = usableW / count;
    const barW = Math.max(2, step * 0.68);
    const maxBarH = Math.max(20, height - 56);

    const aFrac = loopA / duration;
    const bFrac = loopB / duration;

    for (let i = 0; i < count; i++) {
      const frac = i / count;
      const inLoop = loopEnabled && frac >= aFrac && frac <= bFrac;
      const amp = Math.max(0.06, mergedPeaks[i]);
      const barH = amp * maxBarH;
      const x = padX + i * step;
      const y = midY - barH / 2;

      ctx.fillStyle = inLoop ? activeColor : idleColor;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 1.5);
      ctx.fill();
    }

    ctx.restore();
  }, [mergedPeaks, duration, loopA, loopB, loopEnabled, theme]);

  useEffect(() => {
    drawWaveform();
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => drawWaveform());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [drawWaveform]);

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const stage = stageRef.current;
      if (!stage || duration <= 0) return 0;
      const rect = stage.getBoundingClientRect();
      const padX = 16;
      const usableW = Math.max(1, rect.width - padX * 2);
      const rel = Math.max(0, Math.min(1, (clientX - rect.left - padX) / usableW));
      return rel * duration;
    },
    [duration]
  );

  useEffect(() => {
    if (!dragTarget) return;
    const onPointerMove = (e: PointerEvent) => {
      const t = clientXToTime(e.clientX);
      if (dragTarget === 'loopA') {
        void setLoopBounds(Math.min(t, loopB - 0.25), loopB);
      } else if (dragTarget === 'loopB') {
        void setLoopBounds(loopA, Math.max(t, loopA + 0.25));
      } else if (dragTarget === 'playhead') {
        void seek(t);
      }
    };
    const onPointerUp = () => setDragTarget(null);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragTarget, clientXToTime, loopA, loopB, setLoopBounds, seek]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasAudio) return;
    const t = clientXToTime(e.clientX);
    setDragTarget('playhead');
    void seek(t);
  };

  const handleBrowse = async () => {
    const picked = await pickAudioFiles();
    if (picked.length > 0) {
      await importAudioFiles(picked, true);
    }
  };

  const timeToPercent = (t: number) => {
    if (duration <= 0) return 0;
    return Math.max(0, Math.min(100, (t / duration) * 100));
  };

  const aPct = timeToPercent(loopA);
  const bPct = timeToPercent(loopB);
  const playPct = timeToPercent(currentTime);

  return (
    <section className="flex flex-col gap-2 flex-1 min-h-[160px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)]">
            Phrase Rehearsal Timeline
          </h1>
          {hasAudio && (
            <span className="text-xs text-[var(--text-muted)] font-mono-tabular">
              Signalsmith Stretch · {tracks[0].sampleRate / 1000} kHz
            </span>
          )}
        </div>

        {hasAudio && (
          <div className="flex flex-wrap items-center gap-1.5">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void splitTrackStems('2stem')}
              title="Separate Vocals & Instrumental offline via Demucs ONNX"
              className="flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)] text-xs font-medium transition-colors cursor-pointer"
            >
              <Layers className="w-3 h-3 text-[var(--rubric-b)]" />
              <span>Split 2-Stem</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void splitTrackStems('4stem')}
              title="Separate Vocals, Bass, Drums & Other offline via Demucs ONNX"
              className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)] text-xs font-medium transition-colors cursor-pointer"
            >
              <Layers className="w-3 h-3 text-[var(--rubric-a)]" />
              <span>4-Stem</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void transcribeTrackToScore()}
              title="Transcribe stem to MusicXML sheet notation & Solfege"
              className="flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)] text-xs font-medium transition-colors cursor-pointer"
            >
              <Wand2 className="w-3 h-3 text-[var(--accent-primary)]" />
              <span>To Sheet</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void dropLoopAHere()}
              title="Set Loop A at playhead ([)"
              className="px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--rubric-a)] text-xs font-mono-tabular transition-colors cursor-pointer"
            >
              Set <span style={{ color: 'var(--rubric-a)' }} className="font-semibold">A</span> [
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void dropLoopBHere()}
              title="Set Loop B at playhead (])"
              className="px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--rubric-b)] text-xs font-mono-tabular transition-colors cursor-pointer"
            >
              Set <span style={{ color: 'var(--rubric-b)' }} className="font-semibold">B</span> ]
            </motion.button>
            {hoverTime !== null && (
              <span className="ml-1 text-xs font-mono-tabular text-[var(--text-muted)]">
                @{formatTimestamp(hoverTime)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Main Waveform Stage */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={(e) => {
          if (hasAudio) setHoverTime(clientXToTime(e.clientX));
        }}
        onPointerLeave={() => setHoverTime(null)}
        className={`relative flex-1 min-h-[130px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden select-none ${
          hasAudio ? 'cursor-crosshair' : ''
        }`}
      >
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />

        {/* Ambient playback pulse edge along top hairline when playing */}
        {hasAudio && isPlaying && (
          <motion.div
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[2px] pointer-events-none"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, var(--rubric-a) 35%, var(--rubric-b) 65%, transparent 100%)',
            }}
            animate={{ opacity: [0.35, 0.9, 0.35] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}

        {/* Active A-B Loop Overlay & Draggable Rubric Handles */}
        {hasAudio && (
          <div className="absolute inset-y-0 left-4 right-4 pointer-events-none">
            {loopEnabled && (
              <div
                className="absolute inset-y-0 transition-opacity duration-150"
                style={{
                  left: `${aPct}%`,
                  width: `${Math.max(0, bPct - aPct)}%`,
                  backgroundColor: 'var(--loop-fill)',
                }}
              />
            )}

            {/* Rubric A Marker */}
            <div
              className="absolute inset-y-0 pointer-events-auto"
              style={{ left: `${aPct}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragTarget('loopA');
              }}
            >
              <div
                className="absolute inset-y-0 w-[2px] -translate-x-1/2 cursor-ew-resize"
                style={{
                  backgroundColor: 'var(--rubric-a)',
                  opacity: loopEnabled ? 1 : 0.45,
                }}
              />
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                aria-label="Drag Loop Start A"
                className="absolute top-2 -translate-x-1/2 px-2 py-0.5 rounded-[var(--radius-sm)] text-[11px] font-bold font-mono-tabular whitespace-nowrap cursor-ew-resize shadow-sm"
                style={{
                  backgroundColor: 'var(--rubric-a)',
                  color: 'var(--accent-secondary-fg)',
                  opacity: loopEnabled ? 1 : 0.65,
                }}
              >
                A {formatTimestamp(loopA)}
              </motion.button>
            </div>

            {/* Rubric B Marker */}
            <div
              className="absolute inset-y-0 pointer-events-auto"
              style={{ left: `${bPct}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragTarget('loopB');
              }}
            >
              <div
                className="absolute inset-y-0 w-[2px] -translate-x-1/2 cursor-ew-resize"
                style={{
                  backgroundColor: 'var(--rubric-b)',
                  opacity: loopEnabled ? 1 : 0.45,
                }}
              />
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                aria-label="Drag Loop End B"
                className="absolute top-2 -translate-x-1/2 px-2 py-0.5 rounded-[var(--radius-sm)] text-[11px] font-bold font-mono-tabular whitespace-nowrap cursor-ew-resize shadow-sm"
                style={{
                  backgroundColor: 'var(--rubric-b)',
                  color: 'var(--accent-primary-fg)',
                  opacity: loopEnabled ? 1 : 0.65,
                }}
              >
                B {formatTimestamp(loopB)}
              </motion.button>
            </div>

            {/* Playhead Needle */}
            <div
              className="absolute inset-y-0 w-[2px] -translate-x-1/2 pointer-events-none"
              style={{
                left: `${playPct}%`,
                backgroundColor: 'var(--playhead)',
              }}
            >
              <span
                className="absolute bottom-2 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rotate-45 rounded-[1px]"
                style={{ backgroundColor: 'var(--playhead)' }}
              />
            </div>
          </div>
        )}

        {/* Empty State (First-run teaching + quick actions) */}
        {!hasAudio && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-4">
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col items-center gap-3 max-w-md"
            >
              <div className="w-11 h-11 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] flex items-center justify-center">
                <Music2 className="w-5 h-5 text-[var(--accent-primary)]" strokeWidth={1.7} />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  Drop an MP3 or WAV file to begin rehearsing
                </p>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  100% offline processing. Loop any phrase between A and B, slow down to 50%, or transpose ±6 semitones without leaving this workspace.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleBrowse();
                  }}
                  className="flex items-center gap-2 px-4 py-2 rounded-[var(--radius-md)] text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--accent-primary-fg)',
                  }}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Choose Local Audio…</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void loadDemoEtude();
                  }}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--rubric-b)]" />
                  <span>Load 4-Stem Practice Etude (Demo)</span>
                </motion.button>
              </div>
            </motion.div>
          </div>
        )}
      </div>
    </section>
  );
}
