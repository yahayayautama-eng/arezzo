import { useEffect } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Cpu, Download, FolderUp, Trash2 } from 'lucide-react';
import { useProjectStore } from '../store/projectStore';
import { isTauriRuntime, pickLocalOnnxPath } from '../utils/fileImport';

export function ModelManager() {
  const modelPacks = useProjectStore((s) => s.modelPacks);
  const downloadProgress = useProjectStore((s) => s.downloadProgress);
  const refreshModelPacks = useProjectStore((s) => s.refreshModelPacks);
  const downloadModelPack = useProjectStore((s) => s.downloadModelPack);
  const importLocalModelPack = useProjectStore((s) => s.importLocalModelPack);
  const deleteModelPack = useProjectStore((s) => s.deleteModelPack);

  useEffect(() => {
    void refreshModelPacks();
  }, [refreshModelPacks]);

  const handleImportLocal = async (packId: string) => {
    const path = await pickLocalOnnxPath();
    if (path) {
      await importLocalModelPack(packId, path);
    }
  };

  return (
    <section className="flex flex-col gap-4 max-w-5xl w-full mx-auto py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold text-[var(--text-primary)]">
            On-Demand Offline AI Model Packs
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Models download once into local app storage and execute 100% offline via Rust ONNX Runtime (<code>ort</code>). Every model uses MIT or Apache 2.0 weights.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-mono-tabular text-[var(--text-muted)]">
          {isTauriRuntime() ? 'Tauri Desktop Runtime Active' : 'Web Preview (Desktop required for ORT)'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {modelPacks.map((pack) => {
          const progress = downloadProgress[pack.id];
          const isDownloading = Boolean(progress);

          return (
            <div
              key={pack.id}
              className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">{pack.name}</h2>
                  </div>
                  <span className="px-2 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] text-[11px] font-mono-tabular text-[var(--text-secondary)] shrink-0">
                    {pack.license} · ~{pack.approxSizeMb} MB
                  </span>
                </div>

                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {pack.description}
                </p>

                <div className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  Target file: {pack.fileName}
                </div>
              </div>

              {isDownloading && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-[11px] font-mono-tabular text-[var(--text-secondary)]">
                    <span>{progress.stage}</span>
                    <span>{progress.percent.toFixed(0)}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-recessed)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-150"
                      style={{
                        width: `${progress.percent}%`,
                        backgroundColor: 'var(--accent-primary)',
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
                {pack.installed ? (
                  <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--meter-low)' }}>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Installed ({(pack.installedBytes / 1048576).toFixed(1)} MB)
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">Not installed</span>
                )}

                <div className="flex items-center gap-2">
                  {isTauriRuntime() && pack.id !== 'ort-runtime' && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      disabled={isDownloading}
                      onClick={() => void handleImportLocal(pack.id)}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-recessed)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                    >
                      <FolderUp className="w-3.5 h-3.5" />
                      <span>Import .onnx</span>
                    </motion.button>
                  )}

                  {!pack.installed && !pack.downloadUrl && !isTauriRuntime() && (
                    <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                      Import .onnx in Desktop
                    </span>
                  )}

                  {!pack.installed && pack.downloadUrl && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      disabled={isDownloading}
                      onClick={() => void downloadModelPack(pack.id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-primary)',
                        color: 'var(--accent-primary-fg)',
                      }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isDownloading ? 'Downloading…' : 'Download'}</span>
                    </motion.button>
                  )}

                  {pack.installed && (
                    <button
                      type="button"
                      onClick={() => void deleteModelPack(pack.id)}
                      title="Remove downloaded ONNX model"
                      className="p-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--rubric-a)] hover:border-[var(--rubric-a)] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
