---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface Brief — Arezzo Operate Studio (`src/App.tsx`)

- **Scope & Mode:** Main offline rehearsal workspace (`Operate` mode).
- **Audience & Job:** Solo vocalists and choir singers practicing local audio files in dim rehearsal rooms or bright daylight/stage setups: import MP3/WAV, scrub an interactive waveform, set draggable A-B loop anchors, adjust pitch-locked tempo (50%–125%) and semitone transposition (-6 to +6), and mix tracks/stems (Volume, Mute, Solo).
- **Theme System:** Default world is **Guidonian Rubricated Studio** (`guidonian`), with a live header theme switcher offering the user's selected 6 skins (`guidonian`, `saville`, `urtext`, `darkroom`, `wayfinding`, `choir-folio`) plus one neutral light theme (`daylight`).

## Direction contract

THESIS: An obsidian rehearsal surface anchored by razor-sharp vermilion and saffron rubric lines along one shared musical timebase, rejecting generic neon-accent DAW chrome and cramped multi-modal popups.

OWN-WORLD: Matte obsidian slate (`#0E1015`) with elevated panel layers (`#14171F`, `#191D27`), warm bone typography (`#F2EDE4`), 1px hairline borders (`#262B38`), and strict Guidonian rubrication where vermilion (`#E05A47`) marks A-anchors/mute/alerts and saffron (`#E5A93B`) marks B-anchors/play/solo, paired with Instrument Sans + tabular JetBrains Mono readouts.

STORY: A singer opens a local audio file (or built-in calibration tone/demo), sees the full phrase waveform immediately, drops or drags A and B rubric anchors around a hard passage, slows tempo to 80% without pitch shift, lowers key by 2 semitones, mutes or solos tracks in the mixer, and practices effortlessly without eye strain.

FIRST VIEWPORT: Top transport and readout bar (56px) with brand mark, file import, play/pause, loop toggle, theme switcher, and hairline-ruled tabular Tempo/Transpose/Loop A/Loop B readout cells; center-stage interactive waveform canvas with draggable A/B rubric handles and playhead plus dedicated pitch-locked Tempo and Semitone Transpose controls; persistent bottom multi-track mixer deck (Master Mix + stem/cue channels with Mute, Solo, dB fader, and level meter).

FORM: Candidate #7 (Guidonian Rubricated Studio), seed:f2ff7d199c27bac3. Raised by declined challengers: hairline-ruled tabular parameter cells, invariant calm waveform layer beneath high-contrast active loop overlay, primary viewport dominance for the timeline, and strict restraint on high-saturation vermilion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
