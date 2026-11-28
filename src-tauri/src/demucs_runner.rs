use crate::audio_io::{decode_and_resample, ensure_path_allowed, write_wav_stereo};
use crate::model_manager::{init_ort_env, resolve_model_path};
use ort::session::Session;
use ort::value::Tensor;
use rustfft::{num_complex::Complex, FftPlanner};
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemOutput {
    pub id: String,
    pub name: String,
    pub path: String,
    pub duration_seconds: f64,
    pub accent_color: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemProgressEvent {
    pub stage: String,
    pub percent: f64,
}

const DEMUCS_SAMPLE_RATE: usize = 44_100;
const DEMUCS_SEGMENT_SAMPLES: usize = 343_980; // ~7.8s HTDemucs standard segment

fn emit_progress(app: &AppHandle, stage: &str, percent: f64) {
    let _ = app.emit(
        "stem-progress",
        StemProgressEvent {
            stage: stage.to_string(),
            percent: percent.clamp(0.0, 100.0),
        },
    );
}

fn cache_dir_for(app: &AppHandle, audio_path: &str, mode: &str) -> Result<PathBuf, String> {
    let meta = std::fs::metadata(audio_path)
        .map_err(|e| format!("Cannot read audio metadata for caching: {e}"))?;
    let mut hasher = DefaultHasher::new();
    audio_path.hash(&mut hasher);
    meta.len().hash(&mut hasher);
    mode.hash(&mut hasher);
    let key = format!("{:016x}", hasher.finish());

    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Cannot resolve app cache dir: {e}"))?;
    Ok(base.join("stems").join(key))
}

#[tauri::command]
pub async fn split_stems(
    audio_path: String,
    mode: String,
    app: AppHandle,
) -> Result<Vec<StemOutput>, String> {
    ensure_path_allowed(&app, &audio_path)?;
    let model_path = resolve_model_path(&app, "htdemucs.onnx")
        .or_else(|| resolve_model_path(&app, "htdemucs_fp16weights.onnx"))
        .ok_or_else(|| {
            "MODEL_MISSING:quick-vocal — Download the Quick Vocal or Full 4-Stem ONNX pack in Model Packs first."
                .to_string()
        })?;

    tauri::async_runtime::spawn_blocking(move || {
        run_demucs_sync(&audio_path, &mode, &model_path, &app)
    })
    .await
    .map_err(|e| format!("Stem separation worker crashed: {e}"))?
}

fn run_demucs_sync(
    audio_path: &str,
    mode: &str,
    model_path: &Path,
    app: &AppHandle,
) -> Result<Vec<StemOutput>, String> {
    let cache_dir = cache_dir_for(app, audio_path, mode)?;
    let two_stem = mode == "2stem";

    // Return cached .wav stems immediately if already computed
    if two_stem {
        let vocals = cache_dir.join("vocals.wav");
        let inst = cache_dir.join("instrumental.wav");
        if vocals.is_file() && inst.is_file() {
            emit_progress(app, "Loaded cached stems", 100.0);
            let dur = read_wav_duration(&vocals);
            return Ok(vec![
                StemOutput {
                    id: "vocals".into(),
                    name: "Vocals".into(),
                    path: vocals.to_string_lossy().into(),
                    duration_seconds: dur,
                    accent_color: "#E05A47".into(),
                },
                StemOutput {
                    id: "instrumental".into(),
                    name: "Instrumental".into(),
                    path: inst.to_string_lossy().into(),
                    duration_seconds: dur,
                    accent_color: "#38BDF8".into(),
                },
            ]);
        }
    } else {
        let names = ["vocals.wav", "drums.wav", "bass.wav", "other.wav"];
        if names.iter().all(|n| cache_dir.join(n).is_file()) {
            emit_progress(app, "Loaded cached 4-stem split", 100.0);
            let dur = read_wav_duration(&cache_dir.join("vocals.wav"));
            return Ok(build_four_stem_outputs(&cache_dir, dur));
        }
    }

    emit_progress(app, "Decoding & resampling to 44.1 kHz stereo…", 8.0);
    let stereo = decode_and_resample(audio_path, DEMUCS_SAMPLE_RATE, 2)?;
    let total_samples = stereo[0].len();
    let duration_seconds = total_samples as f64 / DEMUCS_SAMPLE_RATE as f64;

    emit_progress(app, "Initializing ONNX Runtime session…", 16.0);
    let env = init_ort_env(app, "arezzo-demucs")?;
    let mut session = Session::builder(&env)
        .map_err(|e| format!("ORT session builder error: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("Failed loading Demucs ONNX model: {e}"))?;

    // Inspect model inputs: standard Demucs ONNX takes [1, 2, N] waveform; some exports also take STFT [1, 4, F, T]
    let input_names: Vec<String> = session.inputs().iter().map(|i| i.name().to_string()).collect();
    let uses_stft_input = input_names.len() >= 2;

    // 4 stems: [drums, bass, other, vocals] (standard HTDemucs ordering)
    let mut out_stems: Vec<[Vec<f32>; 2]> = vec![
        [vec![0.0; total_samples], vec![0.0; total_samples]],
        [vec![0.0; total_samples], vec![0.0; total_samples]],
        [vec![0.0; total_samples], vec![0.0; total_samples]],
        [vec![0.0; total_samples], vec![0.0; total_samples]],
    ];
    let mut weight_sum = vec![0.0f32; total_samples];

    let hop = (DEMUCS_SEGMENT_SAMPLES * 3) / 4;
    let total_chunks = ((total_samples.saturating_sub(1)) / hop) + 1;

    for chunk_idx in 0..total_chunks {
        let start = chunk_idx * hop;
        let valid = (total_samples - start).min(DEMUCS_SEGMENT_SAMPLES);

        let mut seg_l = vec![0.0f32; DEMUCS_SEGMENT_SAMPLES];
        let mut seg_r = vec![0.0f32; DEMUCS_SEGMENT_SAMPLES];
        seg_l[..valid].copy_from_slice(&stereo[0][start..start + valid]);
        seg_r[..valid].copy_from_slice(&stereo[1][start..start + valid]);

        let mut mix_flat = Vec::with_capacity(2 * DEMUCS_SEGMENT_SAMPLES);
        mix_flat.extend_from_slice(&seg_l);
        mix_flat.extend_from_slice(&seg_r);

        let mix_tensor = Tensor::from_array(([1usize, 2, DEMUCS_SEGMENT_SAMPLES], mix_flat))
            .map_err(|e| format!("Tensor creation error: {e}"))?;

        let outputs = if uses_stft_input {
            let (stft_data, freq_bins, frames) = compute_demucs_stft(&seg_l, &seg_r);
            let stft_tensor = Tensor::from_array(([1usize, 4, freq_bins, frames], stft_data))
                .map_err(|e| format!("STFT tensor error: {e}"))?;
            session
                .run(ort::inputs![
                    input_names[0].as_str() => mix_tensor,
                    input_names[1].as_str() => stft_tensor
                ])
                .map_err(|e| format!("Demucs ONNX inference failed: {e}"))?
        } else {
            session
                .run(ort::inputs![input_names[0].as_str() => mix_tensor])
                .map_err(|e| format!("Demucs ONNX inference failed: {e}"))?
        };

        // Prefer waveform output [1, 4, 2, N] (last or matching 4D tensor)
        let mut extracted: Option<(Vec<usize>, Vec<f32>)> = None;
        for (_, val) in outputs.iter() {
            if let Ok((shape, data)) = val.try_extract_tensor::<f32>() {
                let dims: Vec<usize> = shape.iter().map(|&d| d as usize).collect();
                if dims.len() == 4 && dims[1] == 4 && dims[2] == 2 {
                    extracted = Some((dims, data.to_vec()));
                }
            }
        }
        let (dims, stem_data) = extracted
            .ok_or_else(|| "Demucs ONNX output did not contain a [1, 4, 2, N] stem waveform tensor.".to_string())?;
        let n_out = dims[3].min(valid);

        for i in 0..n_out {
            // Triangular overlap-add window for seamless chunk crossfading
            let fade_in = if chunk_idx == 0 {
                1.0
            } else {
                (i as f32 / (DEMUCS_SEGMENT_SAMPLES / 4) as f32).min(1.0)
            };
            let fade_out = if chunk_idx + 1 == total_chunks {
                1.0
            } else {
                ((n_out - i) as f32 / (DEMUCS_SEGMENT_SAMPLES / 4) as f32).min(1.0)
            };
            let w = fade_in.min(fade_out).max(0.01);
            weight_sum[start + i] += w;

            for s in 0..4 {
                let l_idx = (s * 2) * dims[3] + i;
                let r_idx = (s * 2 + 1) * dims[3] + i;
                out_stems[s][0][start + i] += stem_data[l_idx] * w;
                out_stems[s][1][start + i] += stem_data[r_idx] * w;
            }
        }

        let pct = 20.0 + ((chunk_idx + 1) as f64 / total_chunks as f64) * 70.0;
        emit_progress(
            app,
            &format!("Separating segment {}/{}…", chunk_idx + 1, total_chunks),
            pct,
        );
    }

    // Release ONNX session & runtime memory immediately after inference
    drop(session);

    for i in 0..total_samples {
        let inv = if weight_sum[i] > 0.0001 { 1.0 / weight_sum[i] } else { 1.0 };
        for s in 0..4 {
            out_stems[s][0][i] *= inv;
            out_stems[s][1][i] *= inv;
        }
    }

    emit_progress(app, "Writing cached .wav stems…", 94.0);
    std::fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("Failed creating stem cache dir: {e}"))?;

    if two_stem {
        let vocals_path = cache_dir.join("vocals.wav");
        let inst_path = cache_dir.join("instrumental.wav");
        write_wav_stereo(&vocals_path, &out_stems[3][0], &out_stems[3][1], DEMUCS_SAMPLE_RATE as u32)?;

        let mut inst_l = vec![0.0f32; total_samples];
        let mut inst_r = vec![0.0f32; total_samples];
        for i in 0..total_samples {
            inst_l[i] = out_stems[0][0][i] + out_stems[1][0][i] + out_stems[2][0][i];
            inst_r[i] = out_stems[0][1][i] + out_stems[1][1][i] + out_stems[2][1][i];
        }
        write_wav_stereo(&inst_path, &inst_l, &inst_r, DEMUCS_SAMPLE_RATE as u32)?;
        emit_progress(app, "Stem separation complete", 100.0);

        Ok(vec![
            StemOutput {
                id: "vocals".into(),
                name: "Vocals".into(),
                path: vocals_path.to_string_lossy().into(),
                duration_seconds,
                accent_color: "#E05A47".into(),
            },
            StemOutput {
                id: "instrumental".into(),
                name: "Instrumental".into(),
                path: inst_path.to_string_lossy().into(),
                duration_seconds,
                accent_color: "#38BDF8".into(),
            },
        ])
    } else {
        write_wav_stereo(&cache_dir.join("drums.wav"), &out_stems[0][0], &out_stems[0][1], DEMUCS_SAMPLE_RATE as u32)?;
        write_wav_stereo(&cache_dir.join("bass.wav"), &out_stems[1][0], &out_stems[1][1], DEMUCS_SAMPLE_RATE as u32)?;
        write_wav_stereo(&cache_dir.join("other.wav"), &out_stems[2][0], &out_stems[2][1], DEMUCS_SAMPLE_RATE as u32)?;
        write_wav_stereo(&cache_dir.join("vocals.wav"), &out_stems[3][0], &out_stems[3][1], DEMUCS_SAMPLE_RATE as u32)?;
        emit_progress(app, "4-stem separation complete", 100.0);
        Ok(build_four_stem_outputs(&cache_dir, duration_seconds))
    }
}

fn build_four_stem_outputs(cache_dir: &Path, duration_seconds: f64) -> Vec<StemOutput> {
    vec![
        StemOutput {
            id: "vocals".into(),
            name: "Vocals".into(),
            path: cache_dir.join("vocals.wav").to_string_lossy().into(),
            duration_seconds,
            accent_color: "#E05A47".into(),
        },
        StemOutput {
            id: "other".into(),
            name: "Piano / Other".into(),
            path: cache_dir.join("other.wav").to_string_lossy().into(),
            duration_seconds,
            accent_color: "#E5A93B".into(),
        },
        StemOutput {
            id: "bass".into(),
            name: "Bass".into(),
            path: cache_dir.join("bass.wav").to_string_lossy().into(),
            duration_seconds,
            accent_color: "#38BDF8".into(),
        },
        StemOutput {
            id: "drums".into(),
            name: "Drums".into(),
            path: cache_dir.join("drums.wav").to_string_lossy().into(),
            duration_seconds,
            accent_color: "#34D399".into(),
        },
    ]
}

fn read_wav_duration(path: &Path) -> f64 {
    hound::WavReader::open(path)
        .map(|r| r.duration() as f64 / r.spec().sample_rate.max(1) as f64)
        .unwrap_or(0.0)
}

/// Computes complex STFT [1, 4, 2048, T] (L_re, L_im, R_re, R_im) with n_fft=4096, hop=1024 for STFT-input Demucs ONNX models.
fn compute_demucs_stft(left: &[f32], right: &[f32]) -> (Vec<f32>, usize, usize) {
    let n_fft = 4096usize;
    let hop = 1024usize;
    let freq_bins = n_fft / 2; // 2048 (Nyquist dropped per HTDemucs)
    let frames = (left.len().saturating_sub(n_fft)) / hop + 1;

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(n_fft);

    let hann: Vec<f32> = (0..n_fft)
        .map(|i| 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / n_fft as f32).cos()))
        .collect();
    let norm = 1.0 / (n_fft as f32).sqrt();

    let mut out = vec![0.0f32; 4 * freq_bins * frames];
    let mut buf = vec![Complex::new(0.0f32, 0.0f32); n_fft];

    for (ch_idx, sig) in [left, right].iter().enumerate() {
        for t in 0..frames {
            let start = t * hop;
            for i in 0..n_fft {
                let s = sig.get(start + i).copied().unwrap_or(0.0);
                buf[i] = Complex::new(s * hann[i], 0.0);
            }
            fft.process(&mut buf);
            for f in 0..freq_bins {
                let c = buf[f] * norm;
                let re_base = (ch_idx * 2) * freq_bins * frames + f * frames + t;
                let im_base = (ch_idx * 2 + 1) * freq_bins * frames + f * frames + t;
                out[re_base] = c.re;
                out[im_base] = c.im;
            }
        }
    }
    (out, freq_bins, frames)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires downloaded onnxruntime.dll and htdemucs_fp16weights.onnx in %APPDATA%/app.arezzo.studio/models"]
    fn live_onnx_demucs_separates_segment_without_shape_mismatch() {
        let appdata = std::env::var("APPDATA").expect("APPDATA env missing");
        let models = std::path::PathBuf::from(appdata).join("app.arezzo.studio").join("models");
        let dll = models.join("onnxruntime.dll");
        let model = models.join("htdemucs_fp16weights.onnx");
        assert!(dll.is_file(), "onnxruntime.dll missing");
        assert!(model.is_file(), "htdemucs_fp16weights.onnx missing");

        let env = ort::init_from(&dll).unwrap().with_name("test-demucs").build().unwrap();
        let mut session = Session::builder(&env).unwrap().commit_from_file(&model).unwrap();
        let input_names: Vec<String> = session.inputs().iter().map(|i| i.name().to_string()).collect();
        assert!(!input_names.is_empty());

        let seg_l: Vec<f32> = (0..DEMUCS_SEGMENT_SAMPLES)
            .map(|i| 0.2 * (2.0 * std::f32::consts::PI * 440.0 * (i as f32 / DEMUCS_SAMPLE_RATE as f32)).sin())
            .collect();
        let seg_r = seg_l.clone();
        let mut mix_flat = Vec::with_capacity(2 * DEMUCS_SEGMENT_SAMPLES);
        mix_flat.extend_from_slice(&seg_l);
        mix_flat.extend_from_slice(&seg_r);

        let mix_tensor = Tensor::from_array(([1usize, 2, DEMUCS_SEGMENT_SAMPLES], mix_flat)).unwrap();
        let outputs = if input_names.len() >= 2 {
            let (stft_data, freq_bins, frames) = compute_demucs_stft(&seg_l, &seg_r);
            let stft_tensor = Tensor::from_array(([1usize, 4, freq_bins, frames], stft_data)).unwrap();
            session.run(ort::inputs![
                input_names[0].as_str() => mix_tensor,
                input_names[1].as_str() => stft_tensor
            ]).unwrap()
        } else {
            session.run(ort::inputs![input_names[0].as_str() => mix_tensor]).unwrap()
        };

        let mut found_4_stems = false;
        for (_, val) in outputs.iter() {
            if let Ok((shape, _)) = val.try_extract_tensor::<f32>() {
                let dims: Vec<usize> = shape.iter().map(|&d| d as usize).collect();
                if dims == [1, 4, 2, DEMUCS_SEGMENT_SAMPLES] {
                    found_4_stems = true;
                }
            }
        }
        assert!(found_4_stems, "expected [1, 4, 2, {}] stems tensor", DEMUCS_SEGMENT_SAMPLES);
    }
}
