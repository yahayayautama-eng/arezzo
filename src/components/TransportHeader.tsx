import { motion } from 'motion/react';
import {
  Activity,
  AudioWaveform,
  Cpu,
  FolderOpen,
  Music,
  Pause,
  Play,
  Repeat,
  RotateCcw,
} from 'lucide-react';
import { useProjectStore } from '../store/projectStore';
import type { StudioTab } from '../types/audio';
import { formatTimestamp } from '../utils/audioMath';
import { pickAudioFiles } from '../utils/fileImport';
import { ThemeSwitcher } from './ThemeSwitcher';

const MODE_TABS: Array<{ id: StudioTab; label: string; icon: typeof AudioWaveform }> = [
  { id: 'timeline', label: 'Timeline', icon: AudioWaveform },
  { id: 'score', label: 'Score', icon: Music },
  { id: 'coach', label: 'Coach', icon: Activity },
  { id: 'models', label: 'Models', icon: Cpu },
];

export function TransportHeader() {
  const tracks = useProjectStore((s) => s.tracks);
  const activeTab = useProjectStore((s) => s.activeTab);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const currentTime = useProjectStore((s) => s.currentTime);
  const duration = useProjectStore((s) => s.duration);
  const tempo = useProjectStore((s) => s.tempo);
  const semitones = useProjectStore((s) => s.semitones);
  const loopEnabled = useProjectStore((s) => s.loopEnabled);
  const loopA = useProjectStore((s) => s.loopA);
  const loopB = useProjectStore((s) => s.loopB);

  const importAudioFiles = useProjectStore((s) => s.importAudioFiles);
  const togglePlayPause = useProjectStore((s) => s.togglePlayPause);
  const stopToStart = useProjectStore((s) => s.stopToStart);
  const toggleLoop = useProjectStore((s) => s.toggleLoop);

  const hasAudio = tracks.length > 0;
  const activeTitle =
    tracks.length === 0
      ? 'No audio loaded'
      : tracks.length === 1
      ? tracks[0].sourceLabel
      : `${tracks.length} tracks active`;

  const handleImport = async () => {
    const picked = await pickAudioFiles();
    if (picked.length > 0) {
      await importAudioFiles(picked, tracks.length === 0);
    }
  };

  return (
    <header
      className="min-h-14 shrink-0 px-3 sm:px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-[var(--header-border,var(--border-subtle))] bg-[var(--bg-header)]"
      style={{ color: 'var(--header-fg, var(--text-primary))' }}
    >
      {/* Left: Guidonian Rubric Brand + Mode Tabs */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <span
            aria-hidden="true"
            className="w-1 h-5 sm:h-6 rounded-[1px]"
            style={{
              background:
                'linear-gradient(to bottom, var(--rubric-a) 0%, var(--rubric-a) 48%, var(--rubric-b) 52%, var(--rubric-b) 100%)',
            }}
          />
          <span className="font-display font-semibold text-base tracking-tight">Arezzo</span>
        </div>

        <nav
          aria-label="Workspace views"
          className="flex items-center rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] p-0.5"
        >
          {MODE_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  selected
                    ? 'text-[var(--accent-primary-fg)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="studio-nav-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-[var(--radius-sm)]"
                    style={{ backgroundColor: 'var(--accent-primary)' }}
                  />
                )}
                <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                <span className="relative z-10 hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <span
          className="hidden 2xl:inline-block text-xs truncate max-w-[180px] opacity-75"
          title={activeTitle}
        >
          {activeTitle}
        </span>
      </div>

      {/* Center: Transport Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={handleImport}
          title="Import Audio (MP3 / WAV)"
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-medium whitespace-nowrap transition-colors cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
          <span className="hidden md:inline">Import</span>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.95 }}
          disabled={!hasAudio}
          onClick={() => void stopToStart()}
          title="Return to loop start or 00:00"
          aria-label="Return to start"
          className="p-1.5 sm:p-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.8} />
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.95 }}
          disabled={!hasAudio}
          onClick={() => void togglePlayPause()}
          title="Play / Pause (Space)"
          className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-1.5 rounded-[var(--radius-md)] font-semibold text-xs whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--accent-primary-fg)',
          }}
        >
          {isPlaying ? (
            <>
              <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>Play</span>
            </>
          )}
        </motion.button>

        <div className="hidden lg:flex items-center px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[var(--text-primary)] text-xs font-mono-tabular whitespace-nowrap">
          <span>{formatTimestamp(currentTime)}</span>
          <span className="mx-1 text-[var(--text-muted)]">/</span>
          <span className="text-[var(--text-secondary)]">{formatTimestamp(duration)}</span>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          disabled={!hasAudio}
          onClick={() => void toggleLoop()}
          aria-pressed={loopEnabled}
          title="Toggle A-B Loop (L)"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-md)] border text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
            loopEnabled
              ? 'border-[var(--rubric-b)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
          }`}
        >
          <Repeat
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: loopEnabled ? 'var(--rubric-b)' : undefined }}
          />
          <span className="hidden md:inline">Loop {loopEnabled ? 'On' : 'Off'}</span>
        </motion.button>
      </div>

      {/* Right: Hairline-Ruled Tabular Parameter Cells + Theme Switcher */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden xl:flex border border-[var(--border-subtle)] rounded-[var(--radius-md)] overflow-hidden bg-[var(--bg-recessed)] text-[var(--text-primary)]">
          <div className="px-2 py-1 border-r border-[var(--border-subtle)] flex flex-col">
            <span className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">Tempo</span>
            <span className="text-xs font-semibold font-mono-tabular" style={{ color: 'var(--rubric-b)' }}>
              {Math.round(tempo * 100)}%
            </span>
          </div>
          <div className="px-2 py-1 border-r border-[var(--border-subtle)] flex flex-col">
            <span className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">Key</span>
            <span className="text-xs font-semibold font-mono-tabular">
              {semitones > 0 ? `+${semitones}` : semitones} st
            </span>
          </div>
          <div className="px-2 py-1 border-r border-[var(--border-subtle)] flex flex-col">
            <span className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">Loop A</span>
            <span className="text-xs font-semibold font-mono-tabular" style={{ color: 'var(--rubric-a)' }}>
              {hasAudio ? formatTimestamp(loopA) : '--:--.-'}
            </span>
          </div>
          <div className="px-2 py-1 flex flex-col">
            <span className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">Loop B</span>
            <span className="text-xs font-semibold font-mono-tabular" style={{ color: 'var(--rubric-b)' }}>
              {hasAudio ? formatTimestamp(loopB) : '--:--.-'}
            </span>
          </div>
        </div>

        <ThemeSwitcher />
      </div>
    </header>
  );
}
