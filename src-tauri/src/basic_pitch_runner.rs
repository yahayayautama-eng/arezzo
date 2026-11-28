use crate::audio_io::{decode_and_resample, ensure_path_allowed};
use crate::model_manager::{init_ort_env, resolve_model_path};
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribedNote {
    pub midi: u8,
    pub start_seconds: f64,
    pub duration_seconds: f64,
    pub velocity: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionResult {
    pub notes: Vec<TranscribedNote>,
    pub estimated_bpm: f64,
    pub engine_used: String,
    pub duration_seconds: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptionProgress {
    stage: String,
    percent: f64,
}

const BASIC_PITCH_SAMPLE_RATE: usize = 22_050;
const BASIC_PITCH_WINDOW: usize = 43_844; // Official Basic Pitch ONNX input frame length (~1.988s)
const BASIC_PITCH_HOP_FRAMES: usize = 256; // FFT hop in samples at 22.05 kHz (~11.6ms/frame)

fn emit_progress(app: &AppHandle, stage: &str, percent: f64) {
    let _ = app.emit(
        "transcription-progress",
        TranscriptionProgress {
            stage: stage.to_string(),
            percent: percent.clamp(0.0, 100.0),
        },
    );
}

/// Transcribes an isolated vocal or instrument audio file into quantized MIDI notes.
/// Uses Spotify Basic Pitch ONNX (22.05 kHz mono) when installed, or falls back to
/// local monophonic YIN transcription when no ONNX pack is installed.
#[tauri::command]
pub async fn transcribe_audio_to_notes(
    audio_path: String,
    app: AppHandle,
) -> Result<TranscriptionResult, String> {
    ensure_path_allowed(&app, &audio_path)?;
    let model_path = resolve_model_path(&app, "basic_pitch.onnx");
    let used_onnx = model_path.is_some();
    tauri::async_runtime::spawn_blocking(move || {
        emit_progress(&app, "Decoding & resampling to 22.05 kHz mono…", 10.0);
        let mono = decode_and_resample(&audio_path, BASIC_PITCH_SAMPLE_RATE, 1)?;
        let samples = &mono[0];
        let duration_seconds = samples.len() as f64 / BASIC_PITCH_SAMPLE_RATE as f64;

        let raw_notes = if let Some(onnx) = model_path {
            run_basic_pitch_onnx(samples, &onnx, &app)?
        } else {
            emit_progress(&app, "Running monophonic YIN melody transcription…", 45.0);
            run_yin_monophonic_transcription(samples, BASIC_PITCH_SAMPLE_RATE)
        };

        emit_progress(&app, "Quantizing rhythm & estimating tempo…", 92.0);
        let estimated_bpm = estimate_bpm(&raw_notes);
        let quantized = quantize_notes(raw_notes, estimated_bpm);
        emit_progress(&app, "Transcription complete", 100.0);

        Ok(TranscriptionResult {
            notes: quantized,
            estimated_bpm,
            engine_used: if used_onnx {
                "basic-pitch-onnx".into()
            } else {
                "yin-monophonic-fallback".into()
            },
            duration_seconds,
        })
    })
    .await
    .map_err(|e| format!("Transcription worker failed: {e}"))?
}

fn run_basic_pitch_onnx(
    samples: &[f32],
    model_path: &std::path::Path,
    app: &AppHandle,
) -> Result<Vec<TranscribedNote>, String> {
    emit_progress(app, "Loading Basic Pitch ONNX model…", 20.0);
    let env = init_ort_env(app, "arezzo-basic-pitch")?;
    let mut session = Session::builder(&env)
        .map_err(|e| format!("ORT session builder error: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("Failed loading basic_pitch.onnx: {e}"))?;

    let input_name = session
        .inputs()
        .first()
        .map(|i| i.name().to_string())
        .ok_or_else(|| "basic_pitch.onnx has no input tensor".to_string())?;

    let step = BASIC_PITCH_WINDOW - 2048;
    let total_windows = ((samples.len().saturating_sub(1)) / step) + 1;
    let mut active_midi: [Option<(f64, f32)>; 88] = [None; 88];
    let mut prev_onset = [0.0f32; 88];
    let mut notes = Vec::new();

    for w in 0..total_windows {
        let start_sample = w * step;
        let valid = (samples.len() - start_sample).min(BASIC_PITCH_WINDOW);
        let mut window_buf = vec![0.0f32; BASIC_PITCH_WINDOW];
        window_buf[..valid].copy_from_slice(&samples[start_sample..start_sample + valid]);

        let tensor = Tensor::from_array(([1usize, BASIC_PITCH_WINDOW, 1], window_buf))
            .map_err(|e| format!("Basic Pitch input tensor error: {e}"))?;

        let outputs = session
            .run(ort::inputs![input_name.as_str() => tensor])
            .map_err(|e| format!("Basic Pitch ONNX inference error: {e}"))?;

        // Named output extraction: Basic Pitch exports multiple [1, T, 88] tensors (note & onset).
        let mut named_88: Vec<(String, usize, Vec<f32>)> = Vec::new();
        for (out_name, val) in outputs.iter() {
            if let Ok((shape, data)) = val.try_extract_tensor::<f32>() {
                let dims: Vec<usize> = shape.iter().map(|&d| d as usize).collect();
                if dims.len() == 3 && dims[2] == 88 {
                    named_88.push((out_name.to_string(), dims[1], data.to_vec()));
                }
            }
        }

        if let Some((frames, note_probs, onset_probs)) = select_basic_pitch_tensors(&named_88) {
            let valid_frames = ((valid as f64 / BASIC_PITCH_WINDOW as f64) * frames as f64)
                .ceil() as usize;
            let frame_dur = BASIC_PITCH_HOP_FRAMES as f64 / BASIC_PITCH_SAMPLE_RATE as f64;
            let win_start_time = start_sample as f64 / BASIC_PITCH_SAMPLE_RATE as f64;

            decode_posterior_frames(
                note_probs,
                onset_probs,
                valid_frames.min(frames),
                win_start_time,
                frame_dur,
                &mut active_midi,
                &mut prev_onset,
                &mut notes,
            );
        }

        let pct = 25.0 + ((w + 1) as f64 / total_windows as f64) * 65.0;
        emit_progress(app, &format!("Transcribing window {}/{}…", w + 1, total_windows), pct);
    }

    let end_time = samples.len() as f64 / BASIC_PITCH_SAMPLE_RATE as f64;
    for (k, entry) in active_midi.into_iter().enumerate() {
        if let Some((s_time, peak_p)) = entry {
            let dur = end_time - s_time;
            if dur >= 0.06 {
                notes.push(TranscribedNote {
                    midi: (21 + k) as u8,
                    start_seconds: s_time,
                    duration_seconds: dur,
                    velocity: peak_p.clamp(0.2, 1.0),
                });
            }
        }
    }

    drop(session);
    notes.sort_by(|a, b| a.start_seconds.partial_cmp(&b.start_seconds).unwrap_or(std::cmp::Ordering::Equal));
    Ok(notes)
}

fn select_basic_pitch_tensors<'a>(
    named_88: &'a [(String, usize, Vec<f32>)],
) -> Option<(usize, &'a [f32], Option<&'a [f32]>)> {
    if named_88.is_empty() {
        return None;
    }
    // Spotify Basic Pitch (`nmp.onnx`) exports TF names: `StatefulPartitionedCall:1` (note)
    // and `StatefulPartitionedCall:2` (onset). Match explicit names or TF suffixes first.
    let is_note = |name: &str| {
        let lower = name.to_ascii_lowercase();
        lower.contains("note") || lower.ends_with(":1")
    };
    let is_onset = |name: &str| {
        let lower = name.to_ascii_lowercase();
        lower.contains("onset") || lower.ends_with(":2")
    };

    let note_entry = named_88
        .iter()
        .find(|(name, _, _)| is_note(name))
        .or_else(|| named_88.iter().find(|(name, _, _)| !is_onset(name)))
        .or_else(|| named_88.first())?;

    let onset_entry = named_88
        .iter()
        .find(|(name, frames, _)| is_onset(name) && *frames == note_entry.1 && name != &note_entry.0);

    Some((
        note_entry.1,
        &note_entry.2,
        onset_entry.map(|(_, _, data)| data.as_slice()),
    ))
}

#[allow(clippy::too_many_arguments)]
fn decode_posterior_frames(
    note_probs: &[f32],
    onset_probs: Option<&[f32]>,
    frame_count: usize,
    win_start_time: f64,
    frame_dur: f64,
    active_midi: &mut [Option<(f64, f32)>; 88],
    prev_onset: &mut [f32; 88],
    notes: &mut Vec<TranscribedNote>,
) {
    for t in 0..frame_count {
        let abs_time = win_start_time + t as f64 * frame_dur;
        for k in 0..88 {
            let idx = t * 88 + k;
            let p = note_probs[idx];
            let onset_p = onset_probs.map(|o| o[idx]).unwrap_or(0.0);
            let is_onset_peak = onset_p >= 0.45 && prev_onset[k] < 0.45;
            prev_onset[k] = onset_p;

            if p >= 0.45 {
                if let Some((s_time, peak_p)) = active_midi[k] {
                    if is_onset_peak && abs_time - s_time >= 0.08 {
                        notes.push(TranscribedNote {
                            midi: (21 + k) as u8,
                            start_seconds: s_time,
                            duration_seconds: abs_time - s_time,
                            velocity: peak_p.clamp(0.2, 1.0),
                        });
                        active_midi[k] = Some((abs_time, p.max(onset_p)));
                    } else if p > peak_p {
                        active_midi[k] = Some((s_time, p));
                    }
                } else {
                    active_midi[k] = Some((abs_time, p));
                }
            } else if let Some((s_time, peak_p)) = active_midi[k].take() {
                let dur = abs_time - s_time;
                if dur >= 0.06 {
                    notes.push(TranscribedNote {
                        midi: (21 + k) as u8,
                        start_seconds: s_time,
                        duration_seconds: dur,
                        velocity: peak_p.clamp(0.2, 1.0),
                    });
                }
            }
        }
    }
}

/// Pure-Rust YIN monophonic melody extractor for instant offline transcription without ONNX packs.
fn run_yin_monophonic_transcription(samples: &[f32], sample_rate: usize) -> Vec<TranscribedNote> {
    let win_size = 1024usize;
    let hop = 512usize;
    let frame_dur = hop as f64 / sample_rate as f64;
    let mut notes = Vec::new();
    let mut current: Option<(u8, f64, f64)> = None; // (midi, start, last_seen)

    let mut pos = 0usize;
    while pos + win_size <= samples.len() {
        let frame = &samples[pos..pos + win_size];
        let time = pos as f64 / sample_rate as f64;
        let rms = (frame.iter().map(|s| s * s).sum::<f32>() / win_size as f32).sqrt();

        let detected_midi = if rms > 0.015 {
            yin_pitch_hz(frame, sample_rate).map(|hz| {
                let midi = (69.0 + 12.0 * (hz / 440.0).log2()).round();
                midi.clamp(36.0, 96.0) as u8
            })
        } else {
            None
        };

        match (current, detected_midi) {
            (Some((cur_m, start, _)), Some(new_m)) if cur_m == new_m => {
                current = Some((cur_m, start, time + frame_dur));
            }
            (Some((cur_m, start, end)), next) => {
                if end - start >= 0.08 {
                    notes.push(TranscribedNote {
                        midi: cur_m,
                        start_seconds: start,
                        duration_seconds: end - start,
                        velocity: 0.78,
                    });
                }
                current = next.map(|m| (m, time, time + frame_dur));
            }
            (None, Some(m)) => {
                current = Some((m, time, time + frame_dur));
            }
            (None, None) => {}
        }
        pos += hop;
    }

    if let Some((cur_m, start, end)) = current {
        if end - start >= 0.08 {
            notes.push(TranscribedNote {
                midi: cur_m,
                start_seconds: start,
                duration_seconds: end - start,
                velocity: 0.78,
            });
        }
    }
    notes
}

fn yin_pitch_hz(frame: &[f32], sample_rate: usize) -> Option<f64> {
    let half = frame.len() / 2;
    let min_tau = (sample_rate / 1100).max(2);
    let max_tau = (sample_rate / 65).min(half - 1);
    if max_tau <= min_tau {
        return None;
    }

    let mut cmnd = vec![1.0f64; max_tau + 1];
    let mut running_sum = 0.0f64;

    for tau in 1..=max_tau {
        let mut diff = 0.0f64;
        for i in 0..half {
            let d = (frame[i] - frame[i + tau]) as f64;
            diff += d * d;
        }
        running_sum += diff;
        cmnd[tau] = if running_sum > 1e-9 {
            diff * tau as f64 / running_sum
        } else {
            1.0
        };
    }

    let mut best_tau = None;
    for tau in min_tau..max_tau {
        if cmnd[tau] < 0.16 {
            let mut t = tau;
            while t + 1 < max_tau && cmnd[t + 1] < cmnd[t] {
                t += 1;
            }
            best_tau = Some(t);
            break;
        }
    }

    best_tau.map(|tau| sample_rate as f64 / tau as f64)
}

fn estimate_bpm(notes: &[TranscribedNote]) -> f64 {
    if notes.len() < 4 {
        return 96.0;
    }
    let mut iois = Vec::new();
    for pair in notes.windows(2) {
        let dt = pair[1].start_seconds - pair[0].start_seconds;
        if dt > 0.12 && dt < 1.5 {
            iois.push(dt);
        }
    }
    if iois.is_empty() {
        return 96.0;
    }
    iois.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let median_beat = iois[iois.len() / 2];
    let mut bpm = 60.0 / median_beat;
    while bpm < 65.0 {
        bpm *= 2.0;
    }
    while bpm > 150.0 {
        bpm /= 2.0;
    }
    bpm.round()
}

fn quantize_notes(notes: Vec<TranscribedNote>, bpm: f64) -> Vec<TranscribedNote> {
    let sixteenth = (60.0 / bpm) / 4.0;
    notes
        .into_iter()
        .map(|mut n| {
            n.start_seconds = (n.start_seconds / sixteenth).round() * sixteenth;
            let q_dur = (n.duration_seconds / sixteenth).round().max(1.0) * sixteenth;
            n.duration_seconds = q_dur;
            n
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_note_tensor_over_onset_even_when_onset_is_first() {
        let onset = vec![0.1f32; 2 * 88];
        let mut note = vec![0.0f32; 2 * 88];
        note[39] = 0.9; // MIDI 60
        let named = vec![
            ("onset".to_string(), 2usize, onset.clone()),
            ("note".to_string(), 2usize, note.clone()),
        ];
        let (_, selected_note, selected_onset) =
            select_basic_pitch_tensors(&named).expect("note tensor should be found");
        assert!((selected_note[39] - 0.9).abs() < 1e-6);
        assert!(selected_onset.is_some());

        // Also verify TF SavedModel names used by AEmotionStudio/basic-pitch-onnx-models (`nmp.onnx`)
        let tf_named = vec![
            ("StatefulPartitionedCall:2".to_string(), 2usize, onset),
            ("StatefulPartitionedCall:1".to_string(), 2usize, note),
        ];
        let (_, tf_note, tf_onset) =
            select_basic_pitch_tensors(&tf_named).expect("TF note tensor (:1) should be selected");
        assert!((tf_note[39] - 0.9).abs() < 1e-6);
        assert!(tf_onset.is_some());
    }

    #[test]
    #[ignore = "requires downloaded onnxruntime.dll and basic_pitch.onnx in %APPDATA%/app.arezzo.studio/models"]
    fn live_onnx_transcribes_a4_and_c5_melody() {
        let appdata = std::env::var("APPDATA").expect("APPDATA env missing");
        let models = std::path::PathBuf::from(appdata).join("app.arezzo.studio").join("models");
        let dll = models.join("onnxruntime.dll");
        let model = models.join("basic_pitch.onnx");
        assert!(dll.is_file(), "onnxruntime.dll missing");
        assert!(model.is_file(), "basic_pitch.onnx missing");

        let env = ort::init_from(&dll).unwrap().with_name("test-bp").build().unwrap();
        let mut session = Session::builder(&env).unwrap().commit_from_file(&model).unwrap();
        let input_name = session.inputs().first().unwrap().name().to_string();

        // 1.988s at 22.05 kHz: A4 (0.15s..0.95s) then C5 (1.05s..1.85s)
        let mut buf = vec![0.0f32; BASIC_PITCH_WINDOW];
        for (i, sample) in buf.iter_mut().enumerate() {
            let t = i as f32 / BASIC_PITCH_SAMPLE_RATE as f32;
            if (0.15..0.95).contains(&t) {
                *sample = 0.5 * (2.0 * std::f32::consts::PI * 440.0 * t).sin();
            } else if (1.05..1.85).contains(&t) {
                *sample = 0.5 * (2.0 * std::f32::consts::PI * 523.25 * t).sin();
            }
        }
        let tensor = Tensor::from_array(([1usize, BASIC_PITCH_WINDOW, 1], buf)).unwrap();
        let outputs = session.run(ort::inputs![input_name.as_str() => tensor]).unwrap();
        let mut named_88 = Vec::new();
        for (n, v) in outputs.iter() {
            if let Ok((shape, data)) = v.try_extract_tensor::<f32>() {
                let dims: Vec<usize> = shape.iter().map(|&d| d as usize).collect();
                if dims.len() == 3 && dims[2] == 88 {
                    named_88.push((n.to_string(), dims[1], data.to_vec()));
                }
            }
        }
        let (frames, note_probs, onset_probs) = select_basic_pitch_tensors(&named_88).unwrap();
        let mut active = [None; 88];
        let mut prev_onset = [0.0f32; 88];
        let mut notes = Vec::new();
        decode_posterior_frames(
            note_probs,
            onset_probs,
            frames,
            0.0,
            BASIC_PITCH_HOP_FRAMES as f64 / BASIC_PITCH_SAMPLE_RATE as f64,
            &mut active,
            &mut prev_onset,
            &mut notes,
        );
        let midis: Vec<u8> = notes.iter().map(|n| n.midi).collect();
        assert!(midis.contains(&69), "expected A4 (69), got {:?}", midis);
        assert!(midis.contains(&72), "expected C5 (72), got {:?}", midis);
    }

    #[test]
    fn onset_peak_splits_repeated_notes_of_same_pitch() {
        let frames = 12usize;
        let mut note = vec![0.0f32; frames * 88];
        let mut onset = vec![0.0f32; frames * 88];
        let k = 39usize; // C4 (MIDI 60)
        for t in 0..10 {
            note[t * 88 + k] = 0.85;
        }
        onset[0 * 88 + k] = 0.8;
        onset[5 * 88 + k] = 0.8;

        let mut active = [None; 88];
        let mut prev_onset = [0.0f32; 88];
        let mut out = Vec::new();
        decode_posterior_frames(&note, Some(&onset), frames, 0.0, 0.02, &mut active, &mut prev_onset, &mut out);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].midi, 60);
        assert_eq!(out[1].midi, 60);
        assert!((out[1].start_seconds - 0.10).abs() < 1e-6);
    }
}
