import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  FileUp,
  Languages,
  Music,
  ScanLine,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useProjectStore } from '../store/projectStore';
import { pickSheetOrImageFile } from '../utils/fileImport';
import { keyNameFromFifths, midiToNoteLabel, midiToSolfege, transposeFifths } from '../utils/musicXml';
import { renderPdfPageToPng } from '../utils/pdfRenderer';

export function SheetViewer() {
  const scoreProject = useProjectStore((s) => s.scoreProject);
  const musicXmlString = useProjectStore((s) => s.musicXmlString);
  const showSolfege = useProjectStore((s) => s.showSolfege);
  const semitones = useProjectStore((s) => s.semitones);
  const currentTime = useProjectStore((s) => s.currentTime);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const tracks = useProjectStore((s) => s.tracks);
  const lastTranscriptionEngine = useProjectStore((s) => s.lastTranscriptionEngine);
  const lastOmrScan = useProjectStore((s) => s.lastOmrScan);

  const toggleSolfege = useProjectStore((s) => s.toggleSolfege);
  const transcribeTrackToScore = useProjectStore((s) => s.transcribeTrackToScore);
  const synthesizeScoreToMixer = useProjectStore((s) => s.synthesizeScoreToMixer);
  const importMusicXmlText = useProjectStore((s) => s.importMusicXmlText);
  const updateScoreNoteMidi = useProjectStore((s) => s.updateScoreNoteMidi);
  const deleteScoreNote = useProjectStore((s) => s.deleteScoreNote);
  const scanSheetImagePath = useProjectStore((s) => s.scanSheetImagePath);
  const scanSheetBytes = useProjectStore((s) => s.scanSheetBytes);

  const osmdContainerRef = useRef<HTMLDivElement>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const [osmdReady, setOsmdReady] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfState, setPdfState] = useState<{ bytes: ArrayBuffer; name: string; page: number; totalPages: number } | null>(null);

  // Render crisp engraved score on high-contrast paper card (Read mode clarity)
  useEffect(() => {
    const container = osmdContainerRef.current;
    if (!container || !musicXmlString) return;

    let cancelled = false;
    setOsmdReady(false);

    const renderScore = async () => {
      if (!osmdRef.current) {
        osmdRef.current = new OpenSheetMusicDisplay(container, {
          autoResize: true,
          drawTitle: true,
          drawPartNames: true,
          drawMeasureNumbers: true,
          drawLyrics: true,
          drawingParameters: 'default',
          followCursor: true,
        });
      }
      const osmd = osmdRef.current;
      await osmd.load(musicXmlString);
      if (cancelled) return;
      osmd.render();
      if (osmd.cursor) {
        osmd.cursor.show();
        osmd.cursor.reset();
      }
      setOsmdReady(true);
    };

    void renderScore().catch((err) => {
      console.error('OSMD render error:', err);
    });

    return () => {
      cancelled = true;
    };
  }, [musicXmlString]);

  // Sync live OSMD cursor to audio playhead beat
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !osmdReady || !scoreProject || !osmd.cursor) return;
    const beatSec = 60 / Math.max(30, scoreProject.bpm);
    const targetQuarter = Math.max(0, currentTime / beatSec);

    osmd.cursor.reset();
    let safety = 0;
    while (!osmd.cursor.Iterator.EndReached && safety < 512) {
      const curQuarter = osmd.cursor.Iterator.currentTimeStamp.RealValue * 4;
      if (curQuarter >= targetQuarter - 0.12) break;
      osmd.cursor.next();
      safety++;
    }
  }, [currentTime, osmdReady, scoreProject, isPlaying]);

  const activeFifths = useMemo(
    () => transposeFifths(scoreProject?.fifths ?? 0, semitones),
    [scoreProject?.fifths, semitones]
  );

  const loadPdfPage = async (bytes: ArrayBuffer, name: string, pageNum: number) => {
    const page = await renderPdfPageToPng(bytes, pageNum, 2.0);
    setPdfPreviewUrl(page.dataUrl);
    setPdfState({ bytes, name, page: page.pageNumber, totalPages: page.totalPages });
    await scanSheetBytes(page.pngBytes, page.width, page.height, `${name} p.${page.pageNumber}`);
  };

  const handleImportSheet = async () => {
    const picked = await pickSheetOrImageFile();
    if (!picked) return;
    if (picked.kind === 'musicxml') {
      const text = new TextDecoder().decode(picked.bytes);
      importMusicXmlText(text, picked.name);
      setPdfPreviewUrl(null);
      setPdfState(null);
    } else if (picked.kind === 'pdf') {
      await loadPdfPage(picked.bytes, picked.name, 1);
    } else if (picked.filePath) {
      setPdfPreviewUrl(null);
      setPdfState(null);
      await scanSheetImagePath(picked.filePath, picked.name);
    } else {
      const blobUrl = URL.createObjectURL(new Blob([picked.bytes]));
      setPdfPreviewUrl(blobUrl);
      setPdfState(null);
      await scanSheetBytes(new Uint8Array(picked.bytes), 1200, 1600, picked.name);
    }
  };

  return (
    <section className="flex flex-col gap-3 flex-1 min-h-0">
      {/* Read Mode Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-display text-base font-semibold text-[var(--text-primary)]">
            {scoreProject?.title ?? 'Sheet Music & Solfege'}
          </h1>
          <span className="px-2 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-mono-tabular text-[var(--text-secondary)]">
            {keyNameFromFifths(activeFifths)} · {Math.round(scoreProject?.bpm ?? 90)} BPM
          </span>
          {lastTranscriptionEngine && (
            <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
              Source: {lastTranscriptionEngine}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={toggleSolfege}
            aria-pressed={showSolfege}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-md)] border text-xs font-semibold cursor-pointer transition-colors ${
              showSolfege
                ? 'border-[var(--rubric-b)] text-[var(--accent-primary-fg)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
            }`}
            style={showSolfege ? { backgroundColor: 'var(--rubric-b)' } : undefined}
          >
            <Languages className="w-3.5 h-3.5" />
            <span>Solfege {showSolfege ? 'On (d r m)' : 'Off'}</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => void handleImportSheet()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
          >
            <ScanLine className="w-3.5 h-3.5 text-[var(--rubric-a)]" />
            <span>Scan Sheet / PDF / XML</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            disabled={tracks.length === 0}
            onClick={() => void transcribeTrackToScore()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Transcribe Audio</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            disabled={!scoreProject || scoreProject.notes.length === 0}
            onClick={() => void synthesizeScoreToMixer()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-md)] text-xs font-semibold disabled:opacity-40 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-fg)',
            }}
          >
            <AudioLines className="w-3.5 h-3.5" />
            <span>Play Score SATB</span>
          </motion.button>

          <button
            type="button"
            onClick={() => setEditorOpen((v) => !v)}
            aria-expanded={editorOpen}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Music className="w-3.5 h-3.5" />
            <span>Tap-to-Fix ({scoreProject?.notes.length ?? 0})</span>
          </button>
        </div>
      </div>

      {/* OMR scan warning if heuristic fallback or low-contrast scan */}
      {lastOmrScan?.warning && (
        <div className="px-3.5 py-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] flex items-center justify-between gap-3">
          <span>
            OMR Scan: {lastOmrScan.detectedStaves} staves · skew {lastOmrScan.deskewDegrees.toFixed(1)}° — {lastOmrScan.warning}
          </span>
        </div>
      )}

      {/* Read-Mode Score Paper Surface (Always high-contrast ivory paper for stage/music-stand legibility) */}
      <div className="flex-1 min-h-[260px] grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
        <div
          className={`${
            editorOpen || pdfPreviewUrl ? 'lg:col-span-8' : 'lg:col-span-12'
          } rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[#FAF7F0] text-[#1C1917] overflow-y-auto p-4 sm:p-6 shadow-inner`}
        >
          <div ref={osmdContainerRef} className="w-full min-h-[220px]" />
        </div>

        {(editorOpen || pdfPreviewUrl) && (
          <aside className="lg:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 flex flex-col gap-3 overflow-y-auto">
            {pdfPreviewUrl && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                  <span>Scanned Sheet Preview</span>
                  {pdfState && pdfState.totalPages > 1 ? (
                    <div className="flex items-center gap-1 font-mono-tabular">
                      <button
                        type="button"
                        disabled={pdfState.page <= 1}
                        onClick={() => void loadPdfPage(pdfState.bytes, pdfState.name, pdfState.page - 1)}
                        className="px-1.5 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <span>
                        {pdfState.page}/{pdfState.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={pdfState.page >= pdfState.totalPages}
                        onClick={() => void loadPdfPage(pdfState.bytes, pdfState.name, pdfState.page + 1)}
                        className="px-1.5 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  ) : (
                    <FileUp className="w-3.5 h-3.5" />
                  )}
                </div>
                <img
                  src={pdfPreviewUrl}
                  alt="Scanned sheet page preview"
                  className="w-full max-h-48 object-contain rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-white"
                />
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Tap-to-Fix Note Editor
              </span>
              <span className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                {scoreProject?.notes.length ?? 0} notes
              </span>
            </div>

            <div className="flex flex-col gap-1.5 max-h-[340px] overflow-y-auto pr-1">
              {(scoreProject?.notes ?? []).map((note) => {
                const transposedMidi = note.midi + semitones;
                const active = selectedNoteId === note.id;
                return (
                  <div
                    key={note.id}
                    onClick={() => setSelectedNoteId(note.id)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--radius-sm)] border text-xs cursor-pointer ${
                      active
                        ? 'border-[var(--accent-primary)] bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-recessed)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono-tabular font-bold text-[var(--text-primary)] w-9">
                        {midiToNoteLabel(transposedMidi)}
                      </span>
                      <span className="font-mono-tabular text-[var(--rubric-b)] w-6">
                        {midiToSolfege(transposedMidi, activeFifths)}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] truncate">
                        {note.voice} · b{note.beatStart.toFixed(1)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateScoreNoteMidi(note.id, 1);
                        }}
                        title="Raise pitch 1 semitone"
                        className="p-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        <ChevronUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateScoreNoteMidi(note.id, -1);
                        }}
                        title="Lower pitch 1 semitone"
                        className="p-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteScoreNote(note.id);
                        }}
                        title="Delete note"
                        className="p-1 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--rubric-a)] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
