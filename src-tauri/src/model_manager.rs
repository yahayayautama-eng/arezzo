use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelPackInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub file_name: String,
    pub approx_size_mb: u32,
    pub license: String,
    pub download_url: String,
    pub installed: bool,
    pub installed_bytes: u64,
    pub local_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub pack_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
}

struct PackDefinition {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    file_name: &'static str,
    approx_size_mb: u32,
    license: &'static str,
    download_url: &'static str,
}

const MODEL_PACKS: &[PackDefinition] = &[
    PackDefinition {
        id: "ort-runtime",
        name: "ONNX Runtime Engine (Windows x64)",
        description: "Microsoft ONNX Runtime shared library (MIT) required once to execute local Demucs, Basic Pitch, and OMR models.",
        file_name: "onnxruntime.dll",
        approx_size_mb: 14,
        license: "MIT",
        download_url: "https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime/1.20.1",
    },
    PackDefinition {
        id: "quick-vocal",
        name: "Quick Vocal & Stem Pack (FP16)",
        description: "HTDemucs FP16 ONNX (44.1 kHz stereo) for fast offline Vocals/Instrumental & 4-stem splitting.",
        file_name: "htdemucs_fp16weights.onnx",
        approx_size_mb: 166,
        license: "MIT",
        download_url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx",
    },
    PackDefinition {
        id: "full-band",
        name: "Full 4-Stem Studio Pack (FP32)",
        description: "Full-precision HTDemucs ONNX for maximum Vocal, Bass, Drums, and Other separation clarity.",
        file_name: "htdemucs.onnx",
        approx_size_mb: 316,
        license: "MIT",
        download_url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs.onnx",
    },
    PackDefinition {
        id: "basic-pitch",
        name: "Stem-to-Sheet Pack (Basic Pitch)",
        description: "Spotify Basic Pitch ONNX (22.05 kHz mono) for polyphonic & vocal audio-to-MIDI/MusicXML transcription.",
        file_name: "basic_pitch.onnx",
        approx_size_mb: 17,
        license: "Apache-2.0",
        download_url: "https://huggingface.co/AEmotionStudio/basic-pitch-onnx-models/resolve/main/nmp.onnx",
    },
    PackDefinition {
        id: "omr-scanner",
        name: "Sheet Scanner OMR Pack (oemer / SMT)",
        description: "Optional ONNX symbol-segmentation checkpoint for printed/camera sheet scanning (or import local .onnx).",
        file_name: "omr_scanner.onnx",
        approx_size_mb: 120,
        license: "MIT",
        download_url: "",
    },
];

pub fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Unable to resolve app data directory: {e}"))?;
    let dir = base.join("models");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Unable to create models directory: {e}"))?;
    Ok(dir)
}

pub fn resolve_model_path(app: &AppHandle, file_name: &str) -> Option<PathBuf> {
    if let Ok(dir) = models_dir(app) {
        let p = dir.join(file_name);
        if p.is_file() {
            return Some(p);
        }
    }
    let dev_local = PathBuf::from("models").join(file_name);
    if dev_local.is_file() {
        return Some(dev_local);
    }
    let parent_local = PathBuf::from("..").join("models").join(file_name);
    if parent_local.is_file() {
        return Some(parent_local);
    }
    None
}

/// Initializes an ONNX Runtime environment using dynamic loading (`onnxruntime.dll` in `models/`,
/// next to the executable, or system PATH). Keeps the base Tauri installer lightweight.
pub fn init_ort_env(app: &AppHandle, name: &str) -> Result<ort::environment::Environment, String> {
    let dylib_name = if cfg!(target_os = "windows") {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    };

    if let Some(local_lib) = resolve_model_path(app, dylib_name) {
        let builder = ort::init_from(&local_lib)
            .map_err(|e| format!("Failed loading {}: {e}", local_lib.display()))?;
        return builder
            .with_name(name)
            .build()
            .map_err(|e| format!("Failed initializing ONNX Runtime: {e}"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join(dylib_name);
            if candidate.is_file() {
                let builder = ort::init_from(&candidate)
                    .map_err(|e| format!("Failed loading {}: {e}", candidate.display()))?;
                return builder
                    .with_name(name)
                    .build()
                    .map_err(|e| format!("Failed initializing ONNX Runtime: {e}"));
            }
        }
    }

    let builder = ort::init_from(dylib_name).map_err(|e| {
        format!(
            "MODEL_MISSING:ort-runtime — ONNX Runtime ({dylib_name}) not found ({e}). Download 'ONNX Runtime Engine' in the Models tab."
        )
    })?;
    builder
        .with_name(name)
        .build()
        .map_err(|e| format!("Failed initializing ONNX Runtime: {e}"))
}

fn extract_ort_dylib_from_nupkg(archive_path: &Path, target_path: &Path) -> Result<(), String> {
    let reader = std::fs::File::open(archive_path)
        .map_err(|e| format!("Failed opening ONNX Runtime package archive: {e}"))?;
    let mut zip = zip::ZipArchive::new(reader)
        .map_err(|e| format!("Invalid ONNX Runtime zip package: {e}"))?;

    let target_entry = if cfg!(target_os = "windows") {
        "runtimes/win-x64/native/onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "runtimes/osx.10.14-arm64/native/libonnxruntime.dylib"
    } else {
        "runtimes/linux-x64/native/libonnxruntime.so"
    };

    let mut found_idx = None;
    for i in 0..zip.len() {
        if let Ok(entry) = zip.by_index(i) {
            if let Ok(raw_name) = entry.name() {
                let name = raw_name.replace('\\', "/");
                if name == target_entry || name.ends_with("/onnxruntime.dll") {
                    found_idx = Some(i);
                    break;
                }
            }
        }
    }

    let idx = found_idx.ok_or_else(|| format!("Could not find {target_entry} inside ONNX Runtime archive."))?;
    let mut entry = zip.by_index(idx).map_err(|e| format!("Zip entry read error: {e}"))?;
    let mut out = std::fs::File::create(target_path)
        .map_err(|e| format!("Failed creating {}: {e}", target_path.display()))?;
    std::io::copy(&mut entry, &mut out)
        .map_err(|e| format!("Failed extracting ONNX Runtime library: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn list_model_packs(app: AppHandle) -> Result<Vec<ModelPackInfo>, String> {
    let packs = MODEL_PACKS
        .iter()
        .map(|def| {
            let resolved = resolve_model_path(&app, def.file_name);
            let installed_bytes = resolved
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .map(|m| m.len())
                .unwrap_or(0);
            ModelPackInfo {
                id: def.id.to_string(),
                name: def.name.to_string(),
                description: def.description.to_string(),
                file_name: def.file_name.to_string(),
                approx_size_mb: def.approx_size_mb,
                license: def.license.to_string(),
                download_url: def.download_url.to_string(),
                installed: resolved.is_some() && installed_bytes > 0,
                installed_bytes,
                local_path: resolved.map(|p| p.to_string_lossy().to_string()),
            }
        })
        .collect();
    Ok(packs)
}

#[tauri::command]
pub async fn download_model_pack(pack_id: String, app: AppHandle) -> Result<ModelPackInfo, String> {
    let def = MODEL_PACKS
        .iter()
        .find(|p| p.id == pack_id)
        .ok_or_else(|| format!("Unknown model pack '{pack_id}'"))?;

    if def.download_url.is_empty() {
        return Err("This pack has no remote auto-download URL configured; import a local .onnx file instead.".to_string());
    }

    let dir = models_dir(&app)?;
    let target_path = dir.join(def.file_name);
    let temp_path = dir.join(format!("{}.part", def.file_name));

    let client = reqwest::Client::builder()
        .user_agent("ArezzoStudio/0.1")
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let response = client
        .get(def.download_url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("Server returned HTTP {} for {}", response.status(), def.file_name));
    }

    let total_bytes = response
        .content_length()
        .unwrap_or(def.approx_size_mb as u64 * 1024 * 1024);

    let mut file = std::fs::File::create(&temp_path)
        .map_err(|e| format!("Failed creating temp model file: {e}"))?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: i32 = -1;

    use std::io::Write;
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Download stream interrupted: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Failed writing model chunk: {e}"))?;
        downloaded += chunk.len() as u64;

        let pct = if total_bytes > 0 {
            ((downloaded as f64 / total_bytes as f64) * 100.0).min(99.9)
        } else {
            0.0
        };
        let rounded = pct.floor() as i32;
        if rounded != last_pct {
            last_pct = rounded;
            let _ = app.emit(
                "model-download-progress",
                ModelDownloadProgress {
                    pack_id: def.id.to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: pct,
                },
            );
        }
    }
    file.flush().map_err(|e| format!("Failed flushing model file: {e}"))?;
    drop(file);

    if def.id == "ort-runtime" {
        extract_ort_dylib_from_nupkg(&temp_path, &target_path)?;
        let _ = std::fs::remove_file(&temp_path);
        downloaded = std::fs::metadata(&target_path).map(|m| m.len()).unwrap_or(downloaded);
    } else {
        if target_path.exists() {
            let _ = std::fs::remove_file(&target_path);
        }
        std::fs::rename(&temp_path, &target_path)
            .map_err(|e| format!("Failed saving downloaded model: {e}"))?;
    }

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgress {
            pack_id: def.id.to_string(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 100.0,
        },
    );

    Ok(ModelPackInfo {
        id: def.id.to_string(),
        name: def.name.to_string(),
        description: def.description.to_string(),
        file_name: def.file_name.to_string(),
        approx_size_mb: def.approx_size_mb,
        license: def.license.to_string(),
        download_url: def.download_url.to_string(),
        installed: true,
        installed_bytes: downloaded,
        local_path: Some(target_path.to_string_lossy().to_string()),
    })
}

#[tauri::command]
pub async fn import_local_model_pack(
    pack_id: String,
    source_path: String,
    app: AppHandle,
) -> Result<ModelPackInfo, String> {
    let def = MODEL_PACKS
        .iter()
        .find(|p| p.id == pack_id)
        .ok_or_else(|| format!("Unknown model pack '{pack_id}'"))?;

    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err(format!("Model file does not exist: {source_path}"));
    }
    let dir = models_dir(&app)?;
    let target = dir.join(def.file_name);
    std::fs::copy(src, &target)
        .map_err(|e| format!("Failed copying ONNX file into models/: {e}"))?;
    let bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);

    Ok(ModelPackInfo {
        id: def.id.to_string(),
        name: def.name.to_string(),
        description: def.description.to_string(),
        file_name: def.file_name.to_string(),
        approx_size_mb: def.approx_size_mb,
        license: def.license.to_string(),
        download_url: def.download_url.to_string(),
        installed: true,
        installed_bytes: bytes,
        local_path: Some(target.to_string_lossy().to_string()),
    })
}

#[tauri::command]
pub async fn delete_model_pack(pack_id: String, app: AppHandle) -> Result<(), String> {
    let def = MODEL_PACKS
        .iter()
        .find(|p| p.id == pack_id)
        .ok_or_else(|| format!("Unknown model pack '{pack_id}'"))?;
    let dir = models_dir(&app)?;
    let target = dir.join(def.file_name);
    if target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("Failed deleting model file: {e}"))?;
    }
    Ok(())
}
