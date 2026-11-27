import { motion } from 'motion/react';
import { Gauge, Minus, Music, Plus, RotateCcw } from 'lucide-react';
import { useProjectStore } from '../store/projectStore';

const TEMPO_PRESETS = [0.6, 0.75, 0.85, 1.0, 1.15];

export function PracticeControls() {
  const tempo = useProjectStore((s) => s.tempo);
  const semitones = useProjectStore((s) => s.semitones);
  const setTempo = useProjectStore((s) => s.setTempo);
  const setSemitones = useProjectStore((s) => s.setSemitones);

  const tempoPercent = Math.round(tempo * 100);

  return (
    <section
      aria-label="Tempo and Transposition Controls"
      className="grid grid-cols-1 md:grid-cols-2 gap-3 shrink-0"
    >
      {/* Tempo (Pitch-Locked 50% - 125%) */}
      <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[var(--rubric-b)]" strokeWidth={1.8} />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Tempo (Pitch-Locked)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold font-mono-tabular" style={{ color: 'var(--rubric-b)' }}>
              {tempoPercent}%
            </span>
            {tempoPercent !== 100 && (
              <button
                type="button"
                onClick={() => void setTempo(1.0)}
                title="Reset tempo to 100%"
                className="p-1 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">50%</span>
          <input
            type="range"
            aria-label="Playback Tempo Percentage"
            min={50}
            max={125}
            step={1}
            value={tempoPercent}
            onChange={(e) => void setTempo(Number(e.target.value) / 100)}
            className="studio-slider flex-1"
          />
          <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">125%</span>
        </div>

        <div className="flex items-center gap-1.5">
          {TEMPO_PRESETS.map((preset) => {
            const active = Math.abs(tempo - preset) < 0.015;
            return (
              <motion.button
                key={preset}
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={() => void setTempo(preset)}
                className={`relative px-2 py-0.5 rounded-[var(--radius-sm)] text-[11px] font-mono-tabular transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--accent-primary-fg)] font-semibold'
                    : 'bg-[var(--bg-recessed)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="tempo-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-[var(--radius-sm)]"
                    style={{ backgroundColor: 'var(--rubric-b)' }}
                  />
                )}
                <span className="relative z-10">{Math.round(preset * 100)}%</span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Semitone Transposition (-6 to +6) */}
      <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Music className="w-4 h-4 text-[var(--rubric-a)]" strokeWidth={1.8} />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Key Transposition
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="text-sm font-bold font-mono-tabular"
              style={{ color: semitones === 0 ? 'var(--text-primary)' : 'var(--rubric-a)' }}
            >
              {semitones > 0 ? `+${semitones}` : semitones} semitones
            </span>
            {semitones !== 0 && (
              <button
                type="button"
                onClick={() => void setSemitones(0)}
                title="Reset key to original (0 st)"
                className="p-1 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            disabled={semitones <= -6}
            onClick={() => void setSemitones(semitones - 1)}
            aria-label="Transpose down 1 semitone"
            className="p-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </motion.button>

          <input
            type="range"
            aria-label="Semitone Transposition"
            min={-6}
            max={6}
            step={1}
            value={semitones}
            onChange={(e) => void setSemitones(Number(e.target.value))}
            className="studio-slider flex-1"
          />

          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            disabled={semitones >= 6}
            onClick={() => void setSemitones(semitones + 1)}
            aria-label="Transpose up 1 semitone"
            className="p-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </motion.button>
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--text-muted)]">
          <span>-6 st <span className="hidden sm:inline">(Tritone down)</span></span>
          <span>0 st <span className="hidden sm:inline">(Original)</span></span>
          <span>+6 st <span className="hidden sm:inline">(Tritone up)</span></span>
        </div>
      </div>
    </section>
  );
}
