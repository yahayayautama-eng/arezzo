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
            engine_used: if resolve_model_path(&app, "basic_pitch.onnx").is_some() {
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

        // Locate 88-key note posterior tensor [1, T, 88]
        let mut note_probs: Option<(usize, Vec<f32>)> = None;
        for (_, val) in outputs.iter() {
            if let Ok((shape, data)) = val.try_extract_tensor::<f32>() {
                let dims: Vec<usize> = shape.iter().map(|&d| d as usize).collect();
                if dims.len() == 3 && dims[2] == 88 {
                    note_probs = Some((dims[1], data.to_vec()));
                    break;
                }
            }
        }

        if let Some((frames, probs)) = note_probs {
            let valid_frames = ((valid as f64 / BASIC_PITCH_WINDOW as f64) * frames as f64)
                .ceil() as usize;
            let frame_dur = BASIC_PITCH_HOP_FRAMES as f64 / BASIC_PITCH_SAMPLE_RATE as f64;
            let win_start_time = start_sample as f64 / BASIC_PITCH_SAMPLE_RATE as f64;

            for t in 0..valid_frames.min(frames) {
                let abs_time = win_start_time + t as f64 * frame_dur;
                for k in 0..88 {
                    let p = probs[t * 88 + k];
                    if p >= 0.45 {
                        if active_midi[k].is_none() {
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
