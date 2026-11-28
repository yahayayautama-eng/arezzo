use futures_util::StreamExt;
use sha2::{Digest, Sha256, Sha512};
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
    /// Pinned hash of the exact bytes served by `download_url`. Downloads that don't match are discarded.
    expected: ExpectedHash,
}

#[derive(Clone, Copy)]
enum ExpectedHash {
    /// Hex SHA-256 (Hugging Face LFS `X-Linked-ETag`).
    Sha256(&'static str),
    /// Hex SHA-512 (NuGet catalog `packageHash`, converted from base64).
    Sha512(&'static str),
}

enum Hasher {
    Sha256(Sha256),
    Sha512(Sha512),
}

impl Hasher {
    fn new(expected: ExpectedHash) -> Self {
        match expected {
            ExpectedHash::Sha256(_) => Hasher::Sha256(Sha256::new()),
            ExpectedHash::Sha512(_) => Hasher::Sha512(Sha512::new()),
        }
    }
    fn update(&mut self, chunk: &[u8]) {
        match self {
            Hasher::Sha256(h) => h.update(chunk),
            Hasher::Sha512(h) => h.update(chunk),
        }
    }
    fn finish_hex(self) -> String {
        let bytes: Vec<u8> = match self {
            Hasher::Sha256(h) => h.finalize().to_vec(),
            Hasher::Sha512(h) => h.finalize().to_vec(),
        };
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}

fn expected_hex(expected: ExpectedHash) -> &'static str {
    match expected {
        ExpectedHash::Sha256(h) | ExpectedHash::Sha512(h) => h,
    }
}

const MODEL_PACKS: &[PackDefinition] = &[
    PackDefinition {
        id: "ort-runtime",
        name: "ONNX Runtime Engine",
        description: "Microsoft ONNX Runtime shared library (MIT) required once to execute local Demucs and Basic Pitch models.",
        file_name: "onnxruntime.dll",
        approx_size_mb: 14,
        license: "MIT",
        download_url: "https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime/1.20.1",
        expected: ExpectedHash::Sha512("fc867bb4ee317aaa613460079fa754f80b5ee649ae826b102b0269976a89040ab8aed9768f68505a5527f8aa3161cc12e13a08c382b35d57731ee84c6b0d478d"),
    },
    PackDefinition {
        id: "quick-vocal",
        name: "Quick Vocal & Stem Pack (FP16)",
        description: "HTDemucs FP16 ONNX (44.1 kHz stereo) for fast offline Vocals/Instrumental & 4-stem splitting.",
        file_name: "htdemucs_fp16weights.onnx",
        approx_size_mb: 166,
        license: "MIT",
        download_url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx",
        expected: ExpectedHash::Sha256("d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"),
    },
    PackDefinition {
        id: "full-band",
        name: "Full 4-Stem Studio Pack (FP32)",
        description: "Full-precision HTDemucs ONNX for maximum Vocal, Bass, Drums, and Other separation clarity.",
        file_name: "htdemucs.onnx",
        approx_size_mb: 316,
        license: "MIT",
        download_url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs.onnx",
        expected: ExpectedHash::Sha256("68d0bf16428ef66e692cdff8a9ccf28f1ef3f69440d57e58605a4cc55fcc5e74"),
    },
    PackDefinition {
        id: "basic-pitch",
        name: "Stem-to-Sheet Pack (Basic Pitch)",
        description: "Spotify Basic Pitch ONNX (22.05 kHz mono) for polyphonic & vocal audio-to-MIDI/MusicXML transcription.",
        file_name: "basic_pitch.onnx",
        approx_size_mb: 1,
        license: "Apache-2.0",
        download_url: "https://huggingface.co/AEmotionStudio/basic-pitch-onnx-models/resolve/main/nmp.onnx",
        expected: ExpectedHash::Sha256("2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"),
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

fn ort_dylib_filename() -> &'static str {
    if cfg!(target_os = "windows") {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    }
}

fn pack_file_name(def: &PackDefinition) -> &'static str {
    if def.id == "ort-runtime" {
        ort_dylib_filename()
    } else {
        def.file_name
    }
}

/// Initializes an ONNX Runtime environment using dynamic loading (`onnxruntime.dll` / `.dylib` / `.so`
/// in `models/`, next to the executable, or system PATH). Keeps the base Tauri installer lightweight.
pub fn init_ort_env(app: &AppHandle, name: &str) -> Result<ort::environment::Environment, String> {
    let dylib_name = ort_dylib_filename();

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
                if name == target_entry || name.ends_with(&format!("/{}", ort_dylib_filename())) {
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
            let file_name = pack_file_name(def);
            let resolved = resolve_model_path(&app, file_name);
            let installed_bytes = resolved
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .map(|m| m.len())
                .unwrap_or(0);
            ModelPackInfo {
                id: def.id.to_string(),
                name: def.name.to_string(),
                description: def.description.to_string(),
                file_name: file_name.to_string(),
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

    let dir = models_dir(&app)?;
    let file_name = pack_file_name(def);
    let target_path = dir.join(file_name);
    let temp_path = dir.join(format!("{file_name}.part"));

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
    let mut hasher = Hasher::new(def.expected);

    use std::io::Write;
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Download stream interrupted: {e}"))?;
        hasher.update(&chunk);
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

    let actual = hasher.finish_hex();
    if actual != expected_hex(def.expected) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(format!(
            "Integrity check failed for {}: downloaded file does not match the pinned hash. The download was discarded.",
            def.file_name
        ));
    }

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
        file_name: file_name.to_string(),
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

    if def.id == "ort-runtime" {
        // The runtime is native code loaded into the process; only the hash-verified download may install it.
        return Err("ONNX Runtime can only be installed through the verified download.".to_string());
    }
    crate::audio_io::ensure_path_allowed(&app, &source_path)?;
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err(format!("Model file does not exist: {source_path}"));
    }
    let is_onnx = src
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("onnx"));
    if !is_onnx {
        return Err("Only .onnx model files can be imported.".to_string());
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
    let target = dir.join(pack_file_name(def));
    if target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("Failed deleting model file: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hasher_matches_known_vectors() {
        let mut h = Hasher::new(ExpectedHash::Sha256(""));
        h.update(b"ab");
        h.update(b"c");
        assert_eq!(
            h.finish_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h = Hasher::new(ExpectedHash::Sha512(""));
        h.update(b"abc");
        assert!(h.finish_hex().starts_with("ddaf35a193617aba"));
    }

    #[test]
    fn every_pack_pins_a_well_formed_hash() {
        for def in MODEL_PACKS {
            let (hex, len) = match def.expected {
                ExpectedHash::Sha256(h) => (h, 64),
                ExpectedHash::Sha512(h) => (h, 128),
            };
            assert_eq!(hex.len(), len, "{}", def.id);
            assert!(
                hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
                "{} hash must be lowercase hex to match finish_hex()",
                def.id
            );
            assert!(!def.download_url.is_empty(), "{}", def.id);
        }
    }
}
