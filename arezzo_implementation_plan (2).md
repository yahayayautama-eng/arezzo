# Offline Music Practice, Sheet Scanner & Vocal Coach — Implementation Plan

## 1. App Name Recommendations ("Famous in Music, Not in Use")

After checking the App Store, Google Play, and desktop music software directories, common terms like *Ossia*, *Tacet*, *Partita*, *Rubato*, *Volti*, and *Fugato* are already taken. These **famous musical names** are currently clear in the music-practice/notation app space:

1. **Arezzo** *(Top Pick)*
   * **Why it’s famous:** Named after **Guido of Arezzo**, the 11th-century monk who invented both **modern staff notation** and the **Do-Re-Mi (solfege)** system.
   * **Why it fits:** Your app bridges audio, staff notation, and movable-do solfege. It sounds timeless, authoritative, and works cleanly as **Arezzo** or **Arezzo Studio**.
2. **CollaVoce**
   * **Why it’s famous:** A classic Italian musical direction (*"with the voice"*) instructing the accompaniment to follow the singer’s tempo and phrasing closely.
   * **Why it fits:** Directly reflects your vocal rehearsal coach, stem muting, and flexible tempo control.
3. **Guido** *(Alternative)*
   * **Why it’s famous:** Short, friendly nod to Guido of Arezzo—easy to remember for choir directors and students.

*(This plan uses **Arezzo** as the working project name.)*

---

## 2. Product Vision & Unified Architecture

Instead of building three disconnected tools, **Arezzo** uses **two entry points** (Audio and Camera/PDF) that feed into **one shared offline rehearsal engine**:

```text
[ ENTRY A: AUDIO FILE (MP3 / WAV) ]        [ ENTRY B: PHOTO / PDF SHEET ]
                 │                                       │
     1. Demucs (ONNX) splits stems            1. OMR (oemer / SMT) scans page
        (Vocals, Bass, Drums, Piano)             into MusicXML + MIDI
                 │                                       │
     2. Basic Pitch (ONNX) transcribes        2. Local Synth renders playable
        selected stem -> MIDI/MusicXML           audio tracks per staff (SATB)
                 │                                       │
                 └───────────────────┬───────────────────┘
                                     ▼
              [ SHARED INTERACTIVE REHEARSAL ENGINE ]
   • Multi-track Stem / Part Mixer (Mute, Solo, Volume per track)
   • Time-Stretch (50%–125% speed, pitch-locked) + A-B Section Looper
   • Instant Key Transposition (semitone up/down for both audio & sheet)
   • Notation Switcher: Standard Staff ⇄ Movable-Do Solfege (d r m f s l t)
   • Live Vocal Coach: Real-time mic pitch ribbon (YIN) + accuracy score
```

---

## 3. Verified Commercial-Safe Tech Stack (100% Offline)

Every dependency below uses a permissive license (**MIT, Apache 2.0, or BSD**), allowing closed-source commercial distribution on Windows, macOS, Android, and iOS.

| Layer | Technology / Library | License | Purpose |
| :--- | :--- | :--- | :--- |
| **App Shell** | **Tauri v2** (Rust + WebView) | MIT / Apache 2.0 | Single codebase for Windows/macOS first, expandable to Android/iOS |
| **Frontend UI** | **React 19 + TypeScript + Tailwind CSS** | MIT | Mixer, waveform, A-B looper, solfege toggle, pitch canvas |
| **UI/UX Design Skill** | **`/impeccable`** (`pbakaus/impeccable`) | Apache 2.0 | Design direction, anti-slop checks, `DESIGN.md` tokens, critique & polish |
| **Sheet Renderer** | **OpenSheetMusicDisplay (`osmd`)** | BSD-3-Clause | Renders MusicXML with live scrolling playback cursor |
| **Stem Splitting** | **`demucs.onnx`** (`htdemucs` / `htdemucs_ft_vocals`) | MIT | Offline 4-stem separation on PC; fast vocal-only mode on mobile |
| **Audio-to-MIDI** | **`spotify/basic-pitch`** (ONNX) | Apache 2.0 | Converts isolated vocal/instrument stems into MIDI/notes |
| **Sheet Scanner (OMR)** | **`BreezeWhite/oemer`** or **`antoniorv6/SMT`** | MIT | Offline photo/PDF to MusicXML conversion |
| **AI Runtime** | **`ort`** (Rust ONNX Runtime bindings) | MIT / Apache 2.0 | Hardware-accelerated local inference (DirectML, CoreML, NNAPI, CPU) |
| **Audio DSP** | **Signalsmith Stretch** (C++/WASM) or **Rubato + Symphonia** | MIT / Apache 2.0 | Decoding, resampling, pitch-locked time-stretching, key shifting |
| **Live Pitch Tracking** | **YIN / pYIN** (WebAudio `AudioWorklet` or Rust) | MIT / BSD | Low-latency (<20ms) microphone pitch detection for singers |

> **License Guardrail (DO NOT USE):** Never let your coding agent install `Audiveris`, `homr`, `Essentia`, or `Rubber Band` (GPL/AGPL) unless you intend to open-source the entire app.

---

## 4. UI/UX Design Workflow (`/impeccable` Skill)

To avoid generic "AI slop" dashboards and give Arezzo the tactile precision of a real studio instrument, run **`/impeccable`** alongside Gemini 4 Hydrogen for all frontend work:

* **Setup:** Install from your project root (`npx impeccable install` or `npx skills add pbakaus/impeccable`), then run **`/impeccable init`** once before building Milestone 1.
* **Core Context Files:** Keep `PRODUCT.md` (musician/choir user goals) and `DESIGN.md` (color strategy, OKLCH palette, typography, spacing, and component tokens) at the project root so every UI pass stays consistent.
* **Surface Modes:**
  * Use **`Operate`** mode for the main studio workspace (mixer, transport bar, A-B looper, pitch ribbon) so controls stay scannable and distraction-free during live practice.
  * Use **`Read`** mode for the sheet music / solfege viewer so notation contrast and spacing remain crisp under stage or rehearsal-room lighting.
* **Milestone Loop:** Plan new screens with **`/impeccable shape`**, review built screens with **`/impeccable critique`** and **`/impeccable audit`**, and finish with **`/impeccable polish`** (plus `/impeccable harden` for responsive/edge states).

---

## 5. Recommended Repository Structure

```text
arezzo/
├── PRODUCT.md                    # Impeccable product brief & target personas
├── DESIGN.md                     # Impeccable design system, tokens & visual rules
├── src/                          # React + TypeScript Frontend
│   ├── components/
│   │   ├── AudioMixer.tsx        # Multi-track stem/part volume, mute, solo
│   │   ├── WaveformLooper.tsx    # Waveform scrubbing + A-B loop handles
│   │   ├── SheetViewer.tsx       # OpenSheetMusicDisplay + Solfege overlay
│   │   ├── PitchRibbon.tsx       # Real-time mic pitch canvas vs. target notes
│   │   └── ModelManager.tsx      # On-demand AI model pack downloader
│   ├── audio/
│   │   ├── worklets/
│   │   │   └── yin-pitch.worklet.ts  # Real-time mic pitch tracker
│   │   └── synthEngine.ts        # MIDI/MusicXML playback synth
│   └── store/
│       └── projectStore.ts       # Zustand state for tracks, tempo, key, loop
├── src-tauri/                    # Rust Backend (DSP + ONNX Inference)
│   ├── src/
│   │   ├── main.rs
│   │   ├── audio_io.rs           # Symphonia decoding + resampling
│   │   ├── demucs_runner.rs      # ONNX stem separation (44.1 kHz stereo)
│   │   ├── basic_pitch_runner.rs # ONNX note transcription (22.05 kHz mono)
│   │   └── omr_runner.rs         # ONNX sheet music scanner (Milestone 5)
│   └── Cargo.toml
└── models/                       # Downloaded on-demand (not bundled in installer)
    ├── htdemucs_ft_vocals.onnx
    ├── htdemucs.onnx
    └── basic_pitch.onnx
```

---

## 6. Critical Audio & AI Pipeline Rules

Keep these technical constraints enforced so the app stays fast and bug-free:

1. **Sample Rate Discipline:**
   * `Demucs` requires **44.1 kHz stereo** float32 tensors.
   * `Basic Pitch` requires **22.05 kHz mono** float32 tensors.
   * Always resample cleanly in Rust (`rubato`) before passing buffers to ONNX.
2. **Never Block the UI Thread:**
   * Run all ONNX inference (`Demucs`, `Basic Pitch`, `OMR`) on a dedicated Rust background worker thread and stream progress events (`0%–100%`) back to React.
3. **On-Demand Model Packs:**
   * Keep the base installer lightweight (<40 MB). Let users download AI packs inside the app:
     * *Quick Vocal Pack* (~80 MB)
     * *Full 4-Stem Band Pack* (~160 MB)
     * *Sheet Scanner Pack* (~120 MB)

---

## 7. Phased Build Roadmap (For Gemini 4 Hydrogen in Antigravity)

Build **one milestone at a time**. After each milestone, bring your `package.json`, `Cargo.toml`, and core files for architecture and license vetting.

### Milestone 0: UI/UX Foundation (`/impeccable init` & `shape`)
* **Goal:** Establish `PRODUCT.md` and `DESIGN.md` with a cohesive music-studio visual identity before writing component code.
* **Commands:** Run `/impeccable init`, then `/impeccable shape` for the main rehearsal workspace (`Operate` mode) and sheet viewer (`Read` mode).

### Milestone 1: Core Audio Player, Mixer & A-B Looper
* **Goal:** Import local MP3/WAV files, display a waveform, loop any A-B region, and change playback speed (50%–125%) without changing pitch.
* **Hydrogen Thinking Level:** `medium`
* **Starter Prompt for Antigravity:**
  > Using `/impeccable` and our `DESIGN.md` tokens, scaffold a Tauri v2 + React + TypeScript + Tailwind CSS desktop app named "Arezzo". Build Milestone 1: a studio-grade music practice workspace (`Operate` mode) that lets users import local MP3/WAV files, renders an interactive waveform with draggable A-B loop markers, and includes a multi-track mixer UI (Volume, Mute, Solo) plus pitch-locked tempo controls (50%–125%) and semitone transposition (-6 to +6). Use only MIT/Apache/BSD packages.
* **UI Pass:** Run `/impeccable critique` and `/impeccable polish` on the workspace before moving to Milestone 2.

### Milestone 2: Offline Stem Splitting (`demucs.onnx`)
* **Goal:** Wire Rust `ort` (ONNX Runtime) to split an imported track into `Vocals` and `Instrumental` (and optional 4-stem mode), saving cached `.wav` stems locally and loading them into the Milestone 1 mixer.
* **Hydrogen Thinking Level:** `high` or `xhigh`
* **Vetting Checkpoint:** Verify 44.1 kHz stereo tensor shapes, memory cleanup after inference, and non-blocking progress bars.

### Milestone 3: Stem-to-Sheet (`basic-pitch`) + Solfege (`OSMD`)
* **Goal:** Run `basic-pitch` ONNX on the isolated vocal or instrument stem, quantize the MIDI output into MusicXML, and render it in `OpenSheetMusicDisplay` synced to the audio playhead—with a one-click toggle to show **Movable-Do Solfege (`d r m f s l t`)** above the notes.
* **Hydrogen Thinking Level:** `high`
* **UI & Vetting Checkpoint:** Run `/impeccable audit` on the sheet viewer (`Read` mode) for contrast/typography, and verify 22.05 kHz mono resampling, BPM/beat alignment, and key-signature transposition.

### Milestone 4: Live Vocal & Choir Coach (`YIN` Pitch Ribbon)
* **Goal:** Capture live microphone input via a WebAudio `AudioWorklet` running the YIN pitch algorithm. Render a real-time scrolling pitch ribbon overlaid against the target vocal notes, showing flat/sharp deviation and an end-of-take accuracy score.
* **Hydrogen Thinking Level:** `medium` / `high`
* **UI & Vetting Checkpoint:** Run `/impeccable polish` on the live pitch ribbon feedback states, and verify mic latency (<20ms), noise-gate threshold, and headphone echo handling.

### Milestone 5: Snap & Transpose Sheet Music Scanner (OMR)
* **Goal:** Add camera/image and PDF import powered by `oemer` or `SMT` (MIT) to convert static sheet music into playable MusicXML, complete with SATB part solo/mute, instant transposition, and a simple "tap-to-fix-note" editor.
* **Hydrogen Thinking Level:** `xhigh`
* **UI & Vetting Checkpoint:** Run `/impeccable harden` across desktop/tablet viewports, and verify image preprocessing (deskew/contrast), MusicXML validation, and fallback handling for messy scans.

---

## 8. Monetization & Launch Strategy

* **Core Positioning:** *"The Offline All-in-One Rehearsal Studio — Split Songs, Scan Sheets, Master Your Part. Pay Once, Own Forever."*
* **Pricing Tiers:**
  * **Free:** Audio player, A-B looper, live pitch tuner, MusicXML viewer, 2 stem splits/week.
  * **Pro (One-Time Purchase):** **$19.99 (Mobile)** / **$29–$39 (PC)** — Unlimited offline stems, unlimited sheet scans, MIDI/MusicXML export, and solfege mode.
  * **Choir / Band Group License (Gumroad / Direct):** 10-seat ($149) or 25-seat ($299) license packs for church music directors and school ensembles.