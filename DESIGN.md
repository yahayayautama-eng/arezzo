---
name: Arezzo Studio
description: Offline music rehearsal studio anchored by Guidonian rubrication and live-switchable Studio Skins.
colors:
  obsidian-canvas: "#0e1015"
  slate-header: "#14171f"
  slate-surface: "#161a22"
  slate-elevated: "#1c212c"
  recessed-rail: "#0b0d11"
  hairline-border: "#262b38"
  bone-ink: "#f2ede4"
  slate-secondary: "#b7b3aa"
  slate-muted: "#7c8394"
  guidonian-saffron: "#e5a93b"
  guidonian-vermilion: "#e05a47"
  urtext-vellum: "#f5f1e8"
  urtext-ink: "#1c1917"
  thumb-shadow: "rgba(0, 0, 0, 0.35)"
typography:
  display:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  urtext-serif:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.3
  signal-grotesk:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.2
  label-xs:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.2
  label-micro:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "9px"
    fontWeight: 500
    lineHeight: 1.2
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.guidonian-saffron}"
    textColor: "{colors.obsidian-canvas}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
  button-secondary:
    backgroundColor: "{colors.recessed-rail}"
    textColor: "{colors.bone-ink}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  mixer-strip:
    backgroundColor: "{colors.slate-surface}"
    textColor: "{colors.bone-ink}"
    rounded: "{rounded.md}"
    padding: "14px"
---

# Design System: Arezzo Studio

## Overview

**Creative North Star: "The Guidonian Rubricated Desk"**

Arezzo is an offline music practice workspace designed for solo vocalists and choir singers rehearsing in dimly lit rooms as well as bright daylight rehearsal spaces. Its default identity draws directly from Guido of Arezzo's 11th-century rubricated staff—pairing a calm obsidian-slate ground with razor-sharp vermilion and saffron anchor lines so phrase boundaries, playhead position, and mute/solo states read instantaneously without eye strain.

All visual tokens are CSS-variable driven (`src/styles/themes.css`), allowing musicians to switch cleanly between seven curated Studio Skins (`guidonian` default, `saville`, `urtext`, `darkroom`, `wayfinding`, `choir-folio`, and `daylight`) while keeping every control in the exact same muscle-memory position.

**Key Characteristics:**
- Dim-room obsidian default paired with true daylight paper/alabaster skins (`urtext`, `daylight`)
- Hairline 1px structural separation instead of heavy drop shadows or glowing neon borders
- Tabular monospaced figures (`JetBrains Mono`) for every timecode, tempo percentage, semitone shift, and dB readout
- Motion confined to purposeful state acknowledgment (`cubic-bezier(0.22, 1, 0.36, 1)`) and full `prefers-reduced-motion` parity

## Colors

The palette is restrained so high-saturation colors act strictly as musical signals rather than background decoration.

### Primary
- **Guidonian Saffron** (`#e5a93b`): Primary transport play action, B-loop rubric anchor, active tempo preset, and solo indicator.

### Secondary
- **Guidonian Vermilion** (`#e05a47`): A-loop rubric anchor, channel mute active state, transposition readout when shifted, and error alerts.

### Neutral
- **Obsidian Canvas** (`#0e1015`): Primary workspace ground eliminating glare in dim practice rooms.
- **Slate Surface** (`#161a22`): Timeline stage, tempo/transpose decks, and mixer channel strips.
- **Recessed Rail** (`#0b0d11`): Mixer deck well, tabular readout cells, and inactive control wells.
- **Hairline Border** (`#262b38`): 1px structural dividers across header, timeline, and channel strips.
- **Bone Ink** (`#f2ede4`): Warm high-contrast primary text and playhead needle.

### Named Rules
**The Rubric Restraint Rule.** Vermilion and saffron mark active musical anchors (Play, Loop A/B, Mute, Solo, active tempo) and never decorate idle panels or static chrome.

## Typography

**Display Font:** `Schibsted Grotesk` (system fallback; `Newsreader` italic/serif in `urtext` daylight skin, `Archivo` in `saville` & `wayfinding`)
**Body Font:** `Schibsted Grotesk` (with `system-ui` fallback)
**Label/Mono Font:** `JetBrains Mono` (`tabular-nums`)

**Character:** Workhorse European grotesque clarity paired with crisp tabular monospace numerals so shifting timestamps (`00:00.0`) and dB values (`-2.4 dB`) never jitter horizontally during playback.

### Hierarchy
- **Brand / Section Title** (`600`, `1rem`, `1.25` line-height): Workspace title and timeline heading.
- **Channel / Control Label** (`600`, `0.75rem–0.875rem`, `1.4` line-height): Mixer channel titles, Tempo/Transpose labels.
- **Tabular Telemetry** (`500`, `0.75rem–0.875rem`, `tabular-nums`): Timecodes, Loop A/B timestamps, Tempo `%`, Semitones, and dB readouts.

### Named Rules
**The Tabular Numeric Rule.** Every changing musical measurement (timecode, tempo, semitone, gain) uses `font-variant-numeric: tabular-nums` so columns stay locked while scrubbing.

## Layout

Operate-mode three-tier vertical studio grid locked to `100vh` on desktop (`min-h-14` top transport header, flexible center `Phrase Rehearsal Timeline` + `Tempo` / `Key Transposition` deck, persistent bottom `Multi-Track Rehearsal Mixer` 1–4 column responsive grid). On narrow mobile widths (`390px`), the header wraps cleanly with compact labels and mixer strips stack into a single column with zero horizontal overflow.

## Elevation & Depth

Surfaces are flat and separated by 1px hairline borders (`--border-subtle`) and slight tonal shifts (`--bg-recessed` -> `--bg-canvas` -> `--bg-surface` -> `--bg-elevated`). Floating menus (`ThemeSwitcher`) and draggable A/B flag tags are the only elevated elements carrying soft shadows.

### Named Rules
**The Hairline Plane Rule.** Panels divide with 1px seams and tonal contrast rather than drop shadows or glass blur decoration.

## Shapes

Sharp, purposeful hardware corners (`4px` small tags/M-S buttons, `6px` cards/buttons, `8px` timeline stage; `2px–4px` in `saville`, `5px–10px` in `choir-folio`).

## Components

### Buttons & Transport
- **Primary Play:** Solid `--accent-primary` with `--accent-primary-fg`, crisp `150ms` press scale (`0.95`) and disabled dimming (`40%`).
- **Mute / Solo Chips:** Compact `28px × 24px` tactile toggles encoding Mute in vermilion (`--rubric-a`) and Solo in saffron (`--rubric-b`).

### Waveform Looper Stage
- HiDPI `<canvas>` rendering downsampled track peaks beneath draggable A (`--rubric-a`) and B (`--rubric-b`) vertical rubric lines and a bone-white playhead diamond.

### Readout Strip
- Connected hairline-ruled parameter cells (`Tempo`, `Key`, `Loop A`, `Loop B`) grouped inside a recessed container.

## Do's and Don'ts

### Do:
- **Do** preserve keyboard shortcuts (`Space`, `L`, `[`, `]`, `ArrowLeft`/`ArrowRight`) across every theme.
- **Do** keep at least one high-contrast light skin (`urtext`, `daylight`) synchronized with all semantic tokens.
- **Do** isolate destructive actions (channel removal) away from frequent Mute/Solo taps.

### Don't:
- **Don't** add decorative glow halos or bouncing animations to idle studio controls.
- **Don't** hardcode theme colors inside components—always consume `--bg-*`, `--text-*`, `--rubric-*`, and `--accent-*` variables.
- **Don't** block the UI thread during audio decoding or DSP updates.
