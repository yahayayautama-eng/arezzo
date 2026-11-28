# Arezzo Studio

**The Offline All-in-One Rehearsal Studio — Split Songs, Scan Sheets, Master Your Part.**

Arezzo is a commercial-safe, 100% offline music practice desktop workstation built with **Tauri v2**, **React 19**, **TypeScript**, and **Rust ONNX Runtime (`ort`)**. It unifies audio practice, stem separation, sheet music engraving with movable-do solfege, and live vocal pitch coaching into a single local workspace.

---

## Core Capabilities

- **Audio Rehearsal & Multi-Track Mixer**
  - Import local `.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`, or `.aac` tracks via native dialog or OS drag-and-drop (plus a built-in **4-Stem Practice Etude**).
  - Pitch-locked tempo stretching (**50%–125%**) and semitone transposition (**-6 to +6 st**) via `signalsmith-stretch` WebAudio worklet with formant compensation.
  - Interactive waveform scrubbing, draggable **A-B section loop** markers, and per-channel **Volume / Mute / Solo / Metering**.
- **Offline AI Stem Separation (`htdemucs` ONNX)**
  - Runs HTDemucs (`44.1 kHz` stereo) on a dedicated Rust background worker with cached `.wav` stems and real-time progress events (**2-Stem** Vocals/Instrumental or **4-Stem** Vocals/Piano-Other/Bass/Drums).
- **Stem-to-Sheet & Movable-Do Solfege**
  - Transcribes audio stems using Spotify **Basic Pitch ONNX** (`22.05 kHz` mono, note + onset decoding) or built-in monophonic YIN fallback.
  - Engraved score rendering via **OpenSheetMusicDisplay** with synced playhead cursor, transposed key signatures, **Movable-Do Solfege** (`d r m f s l t`), and **SATB rehearsal synth** (`Play Score SATB` / `+ Mix Guide`).
  - Export edited or transcribed scores directly to **MusicXML (`.musicxml`)** and **Standard MIDI (`.mid`)**.
- **Live Vocal & Choir Coach (`<20 ms` YIN AudioWorklet)**
  - Real-time microphone pitch detection plotted against the target vocal part, showing cents deviation (`In Tune / Flat / Sharp`), noise gate control, headphone raw mode, and end-of-take accuracy score.
- **Sheet Scanner (OMR) + Tap-to-Fix Editor**
  - Opens `.musicxml`, `.xml`, `.pdf` (multi-page via `pdfjs-dist`), and sheet images (`.png`, `.jpg`, `.webp`) with contrast normalization, Otsu thresholding, skew estimation, and staff-projection extraction paired with the **Tap-to-Fix** note, BPM, and key signature editor.
- **7 Studio Themes & Integrity-Verified Model Packs**
  - Includes **Guidonian Rubric** (default), **Saville Pulsar**, **Urtext Daylight**, **Darkroom Zone**, **Stage Wayfinding**, **Choir Folio**, and **Studio Daylight**.
  - On-demand model downloads verify pinned **SHA-256** (Hugging Face LFS) and **SHA-512** (NuGet `Microsoft.ML.OnnxRuntime`) digests before installation.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `L` | Toggle A-B Loop |
| `[` | Set Loop Start `A` at playhead |
| `]` | Set Loop End `B` at playhead |
| `←` / `→` | Seek `-2s` / `+2s` |

---

## Development & Build

### Prerequisites
- **Node.js** 20+
- **Rust** stable toolchain (`cargo`, `rustc`) & Tauri v2 Windows prerequisites (WebView2 / MSVC Build Tools)

### Commands
```bash
npm install
npm test              # Vitest unit tests
npm run build         # TypeScript check + Vite production bundle
cd src-tauri && cargo test
npm run tauri dev     # Live desktop development window
npm run tauri build   # Release .exe + .msi / NSIS setup installers
```

---

## Permissive Licensing (Commercial-Safe)
Every runtime and UI dependency uses **MIT**, **Apache 2.0**, or **BSD** licenses (no GPL/AGPL dependencies).

- **App Shell & Inference:** Tauri v2, `ort` (MIT / Apache 2.0), `symphonia` (MPL-2.0), `rubato` (MIT), `hound` (Apache 2.0), `rustfft` (MIT / Apache 2.0)
- **Frontend & DSP:** React 19, TypeScript, Tailwind CSS v4, Zustand, `motion`, `lucide-react`, `signalsmith-stretch` (MIT), `opensheetmusicdisplay` (BSD-3-Clause), `pdfjs-dist` (Apache 2.0)
- **AI Weights (Downloaded On-Demand):** HTDemucs ONNX (MIT), Spotify Basic Pitch ONNX (Apache 2.0), Microsoft ONNX Runtime (MIT)
