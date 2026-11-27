use hound::{SampleFormat, WavSpec, WavWriter};
use rubato::{audioadapter_buffers::direct::SequentialSliceOfVecs, Fft, FixedSync, Resampler};
use serde::Serialize;
use std::fs::File;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use tauri::AppHandle;
use tauri_plugin_fs::FsExt;

/// Rejects paths outside the fs scope. The scope holds files the user picked in the
/// native dialog plus the app's stem cache, so a compromised webview can't read arbitrary files.
pub fn ensure_path_allowed(app: &AppHandle, path: &str) -> Result<(), String> {
    if app.fs_scope().is_allowed(path) {
        Ok(())
    } else {
        Err(format!("Access denied: '{path}' was not selected through the file dialog."))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioMetadata {
    pub sample_rate: u32,
    pub channels: usize,
    pub duration_seconds: f64,
    pub codec: String,
}

/// Probes an MP3 or WAV file header off the UI thread using Symphonia.
#[tauri::command]
pub async fn probe_audio_metadata(path: String, app: AppHandle) -> Result<AudioMetadata, String> {
    ensure_path_allowed(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || probe_sync(&path))
        .await
        .map_err(|e| format!("Audio probe task failed: {e}"))?
}

/// Reads raw bytes of a local or cached audio file (WAV/MP3) for WebAudio decoding.
#[tauri::command]
pub async fn read_audio_file_bytes(path: String, app: AppHandle) -> Result<Vec<u8>, String> {
    ensure_path_allowed(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(&path).map_err(|e| format!("Could not read audio file '{path}': {e}"))
    })
    .await
    .map_err(|e| format!("Read task failed: {e}"))?
}

fn probe_sync(path: &str) -> Result<AudioMetadata, String> {
    let file = File::open(path).map_err(|e| format!("Could not open audio file: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Unsupported or unreadable audio container: {e}"))?;

    let track = probed
        .format
        .default_track()
        .ok_or_else(|| "No playable audio track found in file".to_string())?;

    let params = &track.codec_params;
    let sample_rate = params.sample_rate.unwrap_or(44_100);
    let channels = params.channels.map(|c| c.count()).unwrap_or(2);
    let duration_seconds = match (params.n_frames, params.time_base) {
        (Some(frames), Some(tb)) => {
            let t = tb.calc_time(frames);
            t.seconds as f64 + t.frac
        }
        (Some(frames), None) if sample_rate > 0 => frames as f64 / sample_rate as f64,
        _ => 0.0,
    };

    Ok(AudioMetadata {
        sample_rate,
        channels,
        duration_seconds,
        codec: format!("{:?}", params.codec),
    })
}

/// Decodes any Symphonia-supported audio file into planar f32 buffers at the exact target sample rate & channel count.
pub fn decode_and_resample(
    path: &str,
    target_sample_rate: usize,
    target_channels: usize,
) -> Result<Vec<Vec<f32>>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open '{path}': {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let mut probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Failed to probe audio format: {e}"))?;

    let track = probed
        .format
        .default_track()
        .ok_or_else(|| "No default audio track found".to_string())?;

    let track_id = track.id;
    let src_sample_rate = track.codec_params.sample_rate.unwrap_or(44_100) as usize;
    let src_channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(2);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Failed to initialize decoder: {e}"))?;

    let mut planar: Vec<Vec<f32>> = vec![Vec::new(); src_channels.max(1)];
    let mut sample_buf: Option<SampleBuffer<f32>> = None;

    loop {
        let packet = match probed.format.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(err) => return Err(format!("Error reading audio packet: {err}")),
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let ch_count = spec.channels.count().max(1);
                if planar.len() != ch_count {
                    planar.resize_with(ch_count, Vec::new);
                }

                let buf = sample_buf.get_or_insert_with(|| {
                    SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                });
                buf.copy_interleaved_ref(decoded);

                let samples = buf.samples();
                for frame in samples.chunks_exact(ch_count) {
                    for (c, &val) in frame.iter().enumerate() {
                        planar[c].push(val);
                    }
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(SymphoniaError::IoError(_)) => break,
            Err(err) => return Err(format!("Decode error: {err}")),
        }
    }

    if planar.is_empty() || planar[0].is_empty() {
        return Err("Audio file contained zero decodable samples".to_string());
    }

    // Channel conversion before resampling (faster for mono downmix)
    let mut channel_adjusted = adjust_channels(planar, target_channels);

    // Resample cleanly with Rubato FFT resampler if sample rates differ
    if src_sample_rate != target_sample_rate {
        channel_adjusted = resample_planar(
            channel_adjusted,
            src_sample_rate,
            target_sample_rate,
            target_channels,
        )?;
    }

    Ok(channel_adjusted)
}

fn adjust_channels(mut planar: Vec<Vec<f32>>, target_channels: usize) -> Vec<Vec<f32>> {
    if planar.len() == target_channels {
        return planar;
    }
    let frames = planar[0].len();
    if target_channels == 1 {
        let ch_count = planar.len() as f32;
        let mut mono = vec![0.0f32; frames];
        for ch in &planar {
            for (i, &s) in ch.iter().enumerate() {
                mono[i] += s / ch_count;
            }
        }
        return vec![mono];
    }
    if target_channels == 2 {
        if planar.len() == 1 {
            let dup = planar[0].clone();
            planar.push(dup);
            return planar;
        }
        return vec![planar[0].clone(), planar[1].clone()];
    }
    planar.truncate(target_channels);
    planar
}

fn resample_planar(
    input: Vec<Vec<f32>>,
    src_rate: usize,
    dst_rate: usize,
    channels: usize,
) -> Result<Vec<Vec<f32>>, String> {
    let total_in_frames = input[0].len();
    let chunk_size = 2048usize;
    let mut resampler = Fft::<f32>::new(src_rate, dst_rate, chunk_size, channels, FixedSync::Input)
        .map_err(|e| format!("Failed to construct Rubato resampler: {e}"))?;

    let mut out_planar = vec![Vec::with_capacity((total_in_frames * dst_rate) / src_rate + 4096); channels];
    let mut offset = 0usize;

    while offset < total_in_frames {
        let remaining = total_in_frames - offset;
        let frames_this = remaining.min(chunk_size);
        let mut chunk_in: Vec<Vec<f32>> = vec![vec![0.0f32; chunk_size]; channels];
        for c in 0..channels {
            chunk_in[c][..frames_this].copy_from_slice(&input[c][offset..offset + frames_this]);
        }

        let out_max = resampler.output_frames_max();
        let mut chunk_out: Vec<Vec<f32>> = vec![vec![0.0f32; out_max]; channels];

        let in_adapter = SequentialSliceOfVecs::new(&chunk_in, channels, chunk_size)
            .map_err(|e| format!("Rubato input adapter error: {e}"))?;
        let mut out_adapter = SequentialSliceOfVecs::new_mut(&mut chunk_out, channels, out_max)
            .map_err(|e| format!("Rubato output adapter error: {e}"))?;

        let (_, written) = resampler
            .process_into_buffer(&in_adapter, &mut out_adapter, None)
            .map_err(|e| format!("Rubato resampling error: {e}"))?;

        let valid_out = if frames_this < chunk_size {
            ((frames_this as f64 * dst_rate as f64) / src_rate as f64).ceil() as usize
        } else {
            written
        }
        .min(written);

        for c in 0..channels {
            out_planar[c].extend_from_slice(&chunk_out[c][..valid_out]);
        }
        offset += frames_this;
    }

    Ok(out_planar)
}

/// Writes a stereo f32 buffer to a 16-bit PCM WAV file for cached stem playback.
pub fn write_wav_stereo(path: &Path, left: &[f32], right: &[f32], sample_rate: u32) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create stem directory: {e}"))?;
    }
    let spec = WavSpec {
        channels: 2,
        sample_rate,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut writer = WavWriter::create(path, spec)
        .map_err(|e| format!("Failed to create WAV file '{}': {e}", path.display()))?;
    let frames = left.len().min(right.len());
    for i in 0..frames {
        let l = (left[i].clamp(-1.0, 1.0) * 32767.0) as i16;
        let r = (right[i].clamp(-1.0, 1.0) * 32767.0) as i16;
        writer
            .write_sample(l)
            .and_then(|_| writer.write_sample(r))
            .map_err(|e| format!("Failed writing WAV sample: {e}"))?;
    }
    writer
        .finalize()
        .map_err(|e| format!("Failed finalizing WAV file: {e}"))
}
