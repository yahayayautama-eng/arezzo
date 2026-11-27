import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Palette, Sun, Moon } from 'lucide-react';
import { STUDIO_THEMES, useProjectStore } from '../store/projectStore';

export function ThemeSwitcher() {
  const theme = useProjectStore((s) => s.theme);
  const setTheme = useProjectStore((s) => s.setTheme);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const activeTheme = STUDIO_THEMES.find((t) => t.id === theme) ?? STUDIO_THEMES[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        title="Switch Studio Theme"
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors text-xs font-medium cursor-pointer"
      >
        <Palette className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.8} />
        <span className="hidden xl:inline">{activeTheme.label}</span>
        <span className="flex items-center gap-0.5" aria-hidden="true">
          {activeTheme.swatches.map((hex, i) => (
            <span
              key={i}
              className="w-2 h-2 rounded-full border border-white/15"
              style={{ backgroundColor: hex }}
            />
          ))}
        </span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            role="listbox"
            aria-label="Studio Themes"
            className="absolute right-0 top-full mt-2 w-64 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-50"
          >
            <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)] mb-1">
              Studio Skins
            </div>
            <div className="flex flex-col gap-0.5">
              {STUDIO_THEMES.map((item) => {
                const selected = item.id === theme;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setTheme(item.id);
                      setOpen(false);
                    }}
                    className={`relative flex items-center justify-between w-full px-2.5 py-2 rounded-[var(--radius-md)] text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/60 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="flex items-center -space-x-1" aria-hidden="true">
                        {item.swatches.map((hex, idx) => (
                          <span
                            key={idx}
                            className="w-3 h-3 rounded-full border border-[var(--border-strong)]"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      {item.mode === 'light' ? (
                        <Sun className="w-3 h-3 text-[var(--text-muted)]" />
                      ) : (
                        <Moon className="w-3 h-3 text-[var(--text-muted)]" />
                      )}
                      {selected && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
