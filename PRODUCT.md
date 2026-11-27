# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Tauri v2 (Rust + WebView) desktop shell with React 19, TypeScript, and Tailwind CSS. Audio decoding uses Web Audio API (`AudioContext.decodeAudioData`), and pitch-locked time-stretching (50%–125%) plus semitone transposition (-6 to +6) use `signalsmith-stretch` (MIT WASM). Only MIT, Apache 2.0, and BSD dependencies are permitted; GPL/AGPL libraries (such as Rubber Band, Audiveris, homr, or Essentia) are strictly prohibited.

## Users

Primary users are solo vocalists and choir singers practicing independently at home or in dimly lit rehearsal rooms. Secondary users include choir directors, voice students, and multi-instrumentalist learners preparing parts offline.

## Product Purpose

Arezzo is a 100% offline, all-in-one music rehearsal studio that unifies audio practice, sheet music reading/scanning, and live vocal pitch coaching into one shared interactive rehearsal engine—without subscriptions, cloud uploads, or internet dependency.

## Positioning

"The Offline All-in-One Rehearsal Studio — Split Songs, Scan Sheets, Master Your Part. Pay Once, Own Forever." Unlike disconnected single-purpose players, sheet viewers, or cloud-only stem splitters, Arezzo bridges local audio stems, standard staff notation, movable-do solfege (`d r m f s l t`), and real-time vocal pitch feedback in a single commercial-safe desktop app.

## Operating Context

- **Lighting & Room:** Primarily home studios, bedrooms, music stands, and dimly lit rehearsal rooms where glare and bright white panels cause eye strain during long practice sessions (`Operate` mode), paired with crisp high-contrast legibility when reading notation (`Read` mode).
- **Practice Ritual:** Import a local MP3/WAV backing track or vocal rehearsal file, scrub to a difficult phrase, drop A-B loop markers, slow the tempo down (e.g., 70%–85%) without altering pitch, transpose the key (-6 to +6 semitones) to fit vocal range, mute/solo tracks or stems, and repeat phrases hands-on.
- **Future Trajectory (Milestones 2–5):** Local ONNX stem splitting (`demucs.onnx`), stem-to-sheet transcription (`basic-pitch` + `OpenSheetMusicDisplay` with movable-do solfege), live YIN microphone pitch ribbon, and offline OMR sheet scanning (`oemer`/`SMT`).

## Capabilities and Constraints

- **Milestone 1 Scope:** Local MP3/WAV file import, interactive waveform display with scrubbing and draggable A-B loop markers, multi-track mixer UI (Volume, Mute, Solo, Pan/Metering readiness for stems), pitch-locked tempo control (50%–125%), and semitone transposition (-6 to +6).
- **100% Offline:** Zero network calls required during practice.
- **Commercial License Guardrail:** Every frontend and Rust dependency must use MIT, Apache 2.0, or BSD licenses.
- **Audio & UI Threading:** DSP runs in `AudioWorklet` / WASM off the React UI thread; future ONNX inference runs on dedicated Rust background threads.
- **Undecided / Deferred:** Cloud sync, online accounts, and Milestone 2–5 AI model pack downloads are out of scope for Milestone 1.

## Brand Commitments

- **App Name:** **Arezzo** — named after Guido of Arezzo, the 11th-century monk who invented modern staff notation and the Do-Re-Mi solfege system.
- **Surface Modes:** `Operate` mode for the main rehearsal studio workspace (mixer, transport, A-B looper, pitch/tempo); `Read` mode (Milestone 3+) for the sheet music / solfege viewer.

## Evidence on Hand

- Implementation plan: `arezzo_implementation_plan (2).md`
- No audio assets or pre-existing codebase are bundled yet; Milestone 1 includes synthesized or built-in sample/demo capability only if clearly labeled or via direct local file import (MP3/WAV).

## Product Principles

1. **Instrument-Grade Precision:** Every control (fader, mute/solo, A-B handle, tempo, transpose) responds immediately with musical accuracy and tactile feedback—never decorative clutter.
2. **Disappear Into the Rehearsal:** In a dim practice room, the workspace keeps focus on the active phrase, playhead, and loop boundaries without glare or modal interruptions.
3. **Offline Autonomy:** Everything runs locally on the user's machine; files stay private and rehearsal never waits on a server.
4. **One Unified Engine:** Milestone 1's mixer, transport, and A-B looper are architected so stems (Milestone 2), notation cursors (Milestone 3), and live vocal pitch overlays (Milestone 4) plug directly into the same state and timebase.
