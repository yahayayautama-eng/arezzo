import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Plus, Trash2, Volume2, VolumeX } from 'lucide-react';
import { rehearsalEngine } from '../audio/rehearsalEngine';
import { useProjectStore } from '../store/projectStore';
import { formatGainDb } from '../utils/audioMath';
import { pickAudioFiles } from '../utils/fileImport';

export function AudioMixer() {
  const tracks = useProjectStore((s) => s.tracks);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const setTrackVolume = useProjectStore((s) => s.setTrackVolume);
  const toggleTrackMute = useProjectStore((s) => s.toggleTrackMute);
  const toggleTrackSolo = useProjectStore((s) => s.toggleTrackSolo);
  const removeTrack = useProjectStore((s) => s.removeTrack);
  const importAudioFiles = useProjectStore((s) => s.importAudioFiles);

  const [levels, setLevels] = useState<Record<string, number>>({});

  // Poll live RMS levels at 30fps while playing for tactile studio metering
  useEffect(() => {
    if (!isPlaying || tracks.length === 0) {
      setLevels({});
      return;
    }
    let rafId = 0;
    let lastUpdate = 0;
    const tick = (ts: number) => {
      if (ts - lastUpdate >= 33) {
        lastUpdate = ts;
        setLevels(rehearsalEngine.getTrackLevels());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, tracks.length]);

  const anySolo = tracks.some((t) => t.solo);

  const handleAddTrack = async () => {
    const picked = await pickAudioFiles();
    if (picked.length > 0) {
      await importAudioFiles(picked, false);
    }
  };

  return (
    <section
      aria-label="Multi-Track Rehearsal Mixer"
      className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-recessed)] px-4 lg:px-6 py-3 flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Multi-Track Rehearsal Mixer
          </h2>
          <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
            {tracks.length} {tracks.length === 1 ? 'channel' : 'channels'}
            {anySolo ? ' · Solo active' : ''}
          </span>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={() => void handleAddTrack()}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Track / Stem</span>
        </motion.button>
      </div>

      {tracks.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-4 py-6 text-center text-xs text-[var(--text-muted)]">
          Mixer channels appear here once you import MP3/WAV tracks or load the 4-stem practice etude.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <AnimatePresence initial={false}>
            {tracks.map((track) => {
              const effectiveAudible = !track.muted && (!anySolo || track.solo);
              const level = effectiveAudible ? levels[track.id] ?? 0 : 0;

              return (
                <motion.div
                  key={track.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className={`rounded-[var(--radius-md)] border bg-[var(--bg-surface)] p-3.5 flex flex-col gap-3 transition-opacity ${
                    effectiveAudible
                      ? 'border-[var(--border-subtle)] opacity-100'
                      : 'border-[var(--border-subtle)] opacity-60'
                  }`}
                >
                  {/* Top Row: Channel Name & Mute / Solo */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: track.accentColor }}
                        />
                        <span className="text-sm font-semibold text-[var(--text-primary)] truncate" title={track.name}>
                          {track.name}
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] truncate block pl-4">
                        {track.isSynthetic ? 'Synthetic Etude' : `${track.channels}ch · ${Math.round(track.sampleRate / 1000)} kHz`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.92 }}
                        onClick={() => toggleTrackMute(track.id)}
                        aria-pressed={track.muted}
                        title="Mute channel"
                        className="w-7 h-6 rounded-[var(--radius-sm)] border text-[11px] font-bold transition-colors cursor-pointer"
                        style={
                          track.muted
                            ? {
                                backgroundColor: 'var(--rubric-a)',
                                borderColor: 'var(--rubric-a)',
                                color: 'var(--accent-secondary-fg)',
                              }
                            : {
                                backgroundColor: 'var(--bg-recessed)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        M
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.92 }}
                        onClick={() => toggleTrackSolo(track.id)}
                        aria-pressed={track.solo}
                        title="Solo channel"
                        className="w-7 h-6 rounded-[var(--radius-sm)] border text-[11px] font-bold transition-colors cursor-pointer"
                        style={
                          track.solo
                            ? {
                                backgroundColor: 'var(--rubric-b)',
                                borderColor: 'var(--rubric-b)',
                                color: 'var(--accent-primary-fg)',
                              }
                            : {
                                backgroundColor: 'var(--bg-recessed)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        S
                      </motion.button>
                    </div>
                  </div>

                  {/* Live Level Meter Bar */}
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-recessed)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-75"
                      style={{
                        width: `${Math.round(level * 100)}%`,
                        backgroundColor:
                          level > 0.85
                            ? 'var(--meter-hot)'
                            : level > 0.6
                            ? 'var(--meter-mid)'
                            : 'var(--meter-low)',
                      }}
                    />
                  </div>

                  {/* Bottom Row: Fader + dB Readout + Isolated Remove Button */}
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      {track.muted || track.volume <= 0.001 ? (
                        <VolumeX className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                      )}
                      <input
                        type="range"
                        aria-label={`${track.name} volume`}
                        min={0}
                        max={125}
                        step={1}
                        value={Math.round(track.volume * 100)}
                        onChange={(e) => setTrackVolume(track.id, Number(e.target.value) / 100)}
                        className="studio-slider flex-1 min-w-0"
                      />
                    </div>

                    <span className="text-xs font-mono-tabular text-[var(--text-secondary)] w-16 text-right shrink-0">
                      {track.muted ? '-∞ dB' : formatGainDb(track.volume)}
                    </span>

                    <button
                      type="button"
                      onClick={() => removeTrack(track.id)}
                      title={`Remove ${track.name}`}
                      aria-label={`Remove ${track.name}`}
                      className="ml-2 p-1 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--rubric-a)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}
