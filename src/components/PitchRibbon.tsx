import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Award, Headphones, Mic, MicOff, RotateCcw } from 'lucide-react';
import {
  computeCentsDeviation,
  computeTakeAccuracy,
  MicPitchTracker,
  type LivePitchFrame,
  type PitchRibbonSample,
} from '../audio/yinPitch';
import { useProjectStore } from '../store/projectStore';
import { midiToNoteLabel, midiToSolfege, transposeFifths } from '../utils/musicXml';

export interface TakeHistoryItem {
  id: string;
  title: string;
  voice: string;
  accuracy: number;
  frames: number;
  timestamp: string;
}

const TAKE_HISTORY_KEY = 'arezzo.studio.takeHistory';

function loadTakeHistory(): TakeHistoryItem[] {
  try {
    const raw = localStorage.getItem(TAKE_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TakeHistoryItem[];
      if (Array.isArray(parsed)) return parsed.slice(0, 6);
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function PitchRibbon() {
  const scoreProject = useProjectStore((s) => s.scoreProject);
  const semitones = useProjectStore((s) => s.semitones);
  const currentTime = useProjectStore((s) => s.currentTime);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const theme = useProjectStore((s) => s.theme);

  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [noiseGate, setNoiseGate] = useState(0.012);
  const [echoCancellation, setEchoCancellation] = useState(false); // Headphones default: raw pitch fidelity
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [liveFrame, setLiveFrame] = useState<LivePitchFrame | null>(null);
  const [samples, setSamples] = useState<PitchRibbonSample[]>([]);
  const [takeHistory, setTakeHistory] = useState<TakeHistoryItem[]>(() => loadTakeHistory());

  const trackerRef = useRef<MicPitchTracker | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const voices = useMemo(() => {
    const list: string[] = [];
    for (const n of scoreProject?.notes ?? []) {
      if (!list.includes(n.voice)) list.push(n.voice);
    }
    return list;
  }, [scoreProject]);

  const activeVoice = selectedVoice && voices.includes(selectedVoice) ? selectedVoice : voices[0] ?? 'Soprano';

  const activeFifths = useMemo(
    () => transposeFifths(scoreProject?.fifths ?? 0, semitones),
    [scoreProject?.fifths, semitones]
  );

  const findTargetMidiAt = useCallback(
    (timeSec: number): number | null => {
      if (!scoreProject) return null;
      const beatSec = 60 / Math.max(30, scoreProject.bpm);
      const beat = timeSec / beatSec;
      const match = scoreProject.notes.find(
        (n) => n.voice === activeVoice && beat >= n.beatStart && beat < n.beatStart + n.beatDuration
      );
      return match ? match.midi + semitones : null;
    },
    [scoreProject, activeVoice, semitones]
  );

  // Clean up mic stream on unmount
  useEffect(() => {
    return () => {
      void trackerRef.current?.stop();
    };
  }, []);

  const takeAccuracy = useMemo(() => computeTakeAccuracy(samples), [samples]);

  const recordCompletedTake = useCallback(() => {
    const scoredCount = samples.filter((s) => s.targetMidi !== null && s.detectedMidi !== null).length;
    if (takeAccuracy === null || scoredCount < 5) return;
    const item: TakeHistoryItem = {
      id: `take-${Date.now()}`,
      title: scoreProject?.title ?? 'Practice Phrase',
      voice: activeVoice,
      accuracy: takeAccuracy,
      frames: scoredCount,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setTakeHistory((prev) => {
      const next = [item, ...prev].slice(0, 6);
      try {
        localStorage.setItem(TAKE_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [samples, takeAccuracy, scoreProject?.title, activeVoice]);

  const toggleMic = async () => {
    if (listening) {
      await trackerRef.current?.stop();
      setListening(false);
      recordCompletedTake();
      return;
    }
    setMicError(null);
    if (!trackerRef.current) trackerRef.current = new MicPitchTracker();
    try {
      await trackerRef.current.start(
        { noiseGateRms: noiseGate, echoCancellation },
        (frame) => {
          setLiveFrame(frame);
          const nowTime = useProjectStore.getState().isPlaying
            ? useProjectStore.getState().currentTime
            : performance.now() / 1000;
          const targetMidi = findTargetMidiAt(useProjectStore.getState().currentTime);
          const dev =
            frame.midiFloat !== null
              ? computeCentsDeviation(frame.midiFloat, targetMidi)
              : { referenceMidi: 0, centsOff: 0 };

          setSamples((prev) => {
            const next = [
              ...prev.slice(-160),
              {
                time: nowTime,
                detectedMidi: frame.midiFloat,
                targetMidi,
                centsOff: dev.centsOff,
                inTune: frame.midiFloat !== null && Math.abs(dev.centsOff) <= 35,
              },
            ];
            return next;
          });
        }
      );
      setListening(true);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Unable to access microphone.');
      setListening(false);
    }
  };

  useEffect(() => {
    trackerRef.current?.setNoiseGate(noiseGate);
  }, [noiseGate]);

  // Draw scrolling YIN pitch ribbon against target vocal note lanes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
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
    const borderSubtle = styles.getPropertyValue('--border-subtle').trim() || '#262b38';
    const textMuted = styles.getPropertyValue('--text-muted').trim() || '#7c8394';
    const rubricA = styles.getPropertyValue('--rubric-a').trim() || '#e05a47';
    const rubricB = styles.getPropertyValue('--rubric-b').trim() || '#e5a93b';
    const meterLow = styles.getPropertyValue('--meter-low').trim() || '#34d399';

    const minMidi = 48; // C3
    const maxMidi = 84; // C6
    const midiToY = (m: number) =>
      height - 16 - ((m - minMidi) / (maxMidi - minMidi)) * (height - 32);

    // Draw horizontal octave & fifth staff guidelines
    ctx.font = '10px JetBrains Mono, monospace';
    for (let m = minMidi; m <= maxMidi; m += 4) {
      const y = midiToY(m);
      ctx.strokeStyle = borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(42, y);
      ctx.lineTo(width, y);
      ctx.stroke();

      if (m % 12 === 0 || m === 67) {
        ctx.fillStyle = textMuted;
        ctx.fillText(midiToNoteLabel(m), 8, y + 3);
      }
    }

    // Draw upcoming/active target note blocks from ScoreProject
    if (scoreProject) {
      const beatSec = 60 / Math.max(30, scoreProject.bpm);
      const windowSec = 6.0;
      const playX = width * 0.35;
      const pxPerSec = (width - 52) / windowSec;

      for (const note of scoreProject.notes) {
        if (note.voice !== activeVoice) continue;
        const nStart = note.beatStart * beatSec;
        const nDur = note.beatDuration * beatSec;
        const x1 = playX + (nStart - currentTime) * pxPerSec;
        const w = Math.max(8, nDur * pxPerSec);
        if (x1 + w < 44 || x1 > width) continue;

        const y = midiToY(note.midi + semitones);
        ctx.fillStyle = `${rubricB}33`;
        ctx.strokeStyle = rubricB;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(Math.max(44, x1), y - 7, w, 14, 3);
        ctx.fill();
        ctx.stroke();
      }

      // Playhead line
      ctx.strokeStyle = styles.getPropertyValue('--text-primary').trim() || '#f2ede4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, height);
      ctx.stroke();
    }

    // Draw live singer YIN pitch ribbon trace
    const ribbonStartX = 48;
    const ribbonW = width - ribbonStartX - 16;
    const count = samples.length;
    if (count > 1) {
      ctx.lineWidth = 2.5;
      for (let i = 1; i < count; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        if (prev.detectedMidi === null || curr.detectedMidi === null) continue;
        if (Math.abs(curr.detectedMidi - prev.detectedMidi) > 6) continue;

        const x1 = ribbonStartX + ((i - 1) / Math.max(1, count - 1)) * ribbonW;
        const x2 = ribbonStartX + (i / Math.max(1, count - 1)) * ribbonW;
        const y1 = midiToY(prev.detectedMidi);
        const y2 = midiToY(curr.detectedMidi);

        ctx.strokeStyle = curr.inTune ? meterLow : Math.abs(curr.centsOff) > 50 ? rubricA : rubricB;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    ctx.restore();
  }, [samples, scoreProject, activeVoice, currentTime, semitones, theme, isPlaying]);

  const targetNow = findTargetMidiAt(currentTime);
  const activeDev =
    liveFrame?.midiFloat !== null && liveFrame?.midiFloat !== undefined
      ? computeCentsDeviation(liveFrame.midiFloat, targetNow)
      : null;

  return (
    <section className="flex flex-col gap-3 flex-1 min-h-0">
      {/* Coach Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Live Vocal Coach (YIN Pitch Ribbon)
          </h1>
          <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
            &lt;20 ms AudioWorklet
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {voices.length > 0 && (
            <select
              aria-label="Target vocal part"
              value={activeVoice}
              onChange={(e) => setSelectedVoice(e.target.value)}
              className="px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] cursor-pointer"
            >
              {voices.map((v) => (
                <option key={v} value={v}>
                  Target: {v}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setEchoCancellation((v) => !v)}
            aria-pressed={!echoCancellation}
            title="Toggle headphone mode (disables browser AGC/echo cancellation for pure pitch tracking)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] cursor-pointer"
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>{echoCancellation ? 'Speaker Echo Cancel' : 'Headphones Raw'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSamples([])}
            title="Clear pitch take history"
            className="p-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => void toggleMic()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-[var(--radius-md)] text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: listening ? 'var(--rubric-a)' : 'var(--accent-primary)',
              color: listening ? 'var(--accent-secondary-fg)' : 'var(--accent-primary-fg)',
            }}
          >
            {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            <span>{listening ? 'Stop Mic' : 'Start Vocal Coach'}</span>
          </motion.button>
        </div>
      </div>

      {micError && (
        <div className="px-3.5 py-2 rounded-[var(--radius-md)] border border-[var(--rubric-a)] bg-[var(--bg-surface)] text-xs text-[var(--rubric-a)]">
          {micError}
        </div>
      )}

      {/* Live Pitch Readout Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] block">Detected Note</span>
          <span className="text-lg font-bold font-mono-tabular text-[var(--text-primary)]">
            {liveFrame?.nearestMidi ? (
              <>
                {midiToNoteLabel(liveFrame.nearestMidi)}{' '}
                <span className="text-sm text-[var(--rubric-b)]">
                  ({midiToSolfege(liveFrame.nearestMidi, activeFifths)})
                </span>
              </>
            ) : (
              '—'
            )}
          </span>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] block">Deviation</span>
          <span
            className="text-lg font-bold font-mono-tabular"
            style={{
              color: !activeDev
                ? 'var(--text-muted)'
                : Math.abs(activeDev.centsOff) <= 20
                ? 'var(--meter-low)'
                : Math.abs(activeDev.centsOff) <= 45
                ? 'var(--rubric-b)'
                : 'var(--rubric-a)',
            }}
          >
            {activeDev
              ? `${activeDev.centsOff > 0 ? '+' : ''}${activeDev.centsOff}¢ ${
                  Math.abs(activeDev.centsOff) <= 15
                    ? 'In Tune'
                    : activeDev.centsOff < 0
                    ? 'Flat'
                    : 'Sharp'
                }`
              : 'Waiting…'}
          </span>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] block">
            Noise Gate ({Math.round(noiseGate * 1000)} mV)
          </span>
          <input
            type="range"
            aria-label="Microphone noise gate threshold"
            min={3}
            max={50}
            value={Math.round(noiseGate * 1000)}
            onChange={(e) => setNoiseGate(Number(e.target.value) / 1000)}
            className="studio-slider w-full mt-1"
          />
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] block">Take Score</span>
            <span className="text-lg font-bold font-mono-tabular" style={{ color: 'var(--rubric-b)' }}>
              {takeAccuracy !== null ? `${takeAccuracy}%` : '—'}
            </span>
          </div>
          <Award className="w-5 h-5 text-[var(--rubric-b)]" />
        </div>
      </div>

      {/* Scrolling Pitch Ribbon Canvas */}
      <div className="relative flex-1 min-h-[210px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
        {!listening && samples.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none px-4 text-center">
            <p className="text-xs text-[var(--text-muted)] max-w-md">
              Click <strong>Start Vocal Coach</strong> and sing along with the target phrase. Green trace = within ±35 cents; amber/vermilion = flat or sharp.
            </p>
          </div>
        )}
      </div>

      {takeHistory.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
          <span className="uppercase tracking-wider text-[var(--text-muted)]">Recent Takes:</span>
          {takeHistory.map((item) => (
            <span
              key={item.id}
              className="px-2 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            >
              {item.voice} · <strong className="text-[var(--text-primary)]">{item.accuracy}%</strong> ({item.timestamp})
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
