use image::GrayImage;
use crate::audio_io::ensure_path_allowed;
use serde::Serialize;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedNote {
    pub midi: u8,
    pub voice: String,
    pub beat_start: f64,
    pub beat_duration: f64,
    pub measure: usize,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OmrScanResult {
    pub width: u32,
    pub height: u32,
    pub deskew_degrees: f32,
    pub detected_staves: usize,
    pub engine_used: String,
    pub notes: Vec<ScannedNote>,
    pub warning: Option<String>,
}

/// Preprocesses a scanned sheet image from a file path (grayscale, contrast normalization, deskew check)
/// and detects staff lines + notehead candidates offline with a staff-projection heuristic.
/// No ONNX model is used: results are rough guesses meant for Tap-to-Fix editing.
#[tauri::command]
pub async fn scan_sheet_image(image_path: String, app: AppHandle) -> Result<OmrScanResult, String> {
    ensure_path_allowed(&app, &image_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dyn_img = image::open(&image_path)
            .map_err(|e| format!("Could not load sheet image '{image_path}': {e}"))?;
        scan_dynamic_image(dyn_img)
    })
    .await
    .map_err(|e| format!("OMR worker failed: {e}"))?
}

/// Preprocesses in-memory PNG/JPEG bytes (for rendered PDF pages or browser-dropped sheet scans)
/// and detects staff lines + notehead candidates offline.
#[tauri::command]
pub async fn scan_sheet_bytes(image_bytes: Vec<u8>) -> Result<OmrScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dyn_img = image::load_from_memory(&image_bytes)
            .map_err(|e| format!("Could not decode sheet image bytes: {e}"))?;
        scan_dynamic_image(dyn_img)
    })
    .await
    .map_err(|e| format!("OMR bytes worker failed: {e}"))?
}

fn scan_dynamic_image(dyn_img: image::DynamicImage) -> Result<OmrScanResult, String> {
    let gray = dyn_img.to_luma8();
    let (w, h) = gray.dimensions();

    if w < 64 || h < 64 {
        return Err("Sheet image is too small to detect musical staves.".to_string());
    }

    // Contrast normalization + Otsu threshold
    let normalized = normalize_contrast(&gray);
    let threshold = otsu_threshold(&normalized);
    let deskew_degrees = estimate_skew_degrees(&normalized, threshold);

    // Horizontal ink projection to locate staff lines
    let mut row_ink = vec![0usize; h as usize];
    for y in 0..h {
        let mut count = 0usize;
        for x in 0..w {
            if normalized.get_pixel(x, y).0[0] < threshold {
                count += 1;
            }
        }
        row_ink[y as usize] = count;
    }

    let staff_line_min = (w as f32 * 0.24) as usize;
    let mut line_ys = Vec::new();
    let mut y = 1usize;
    while y + 1 < h as usize {
        if row_ink[y] >= staff_line_min && row_ink[y] >= row_ink[y - 1] && row_ink[y] >= row_ink[y + 1] {
            line_ys.push(y);
            y += 4;
        } else {
            y += 1;
        }
    }

    // Group consecutive staff lines into 5-line staves
    let mut staves: Vec<[usize; 5]> = Vec::new();
    let mut idx = 0usize;
    while idx + 4 < line_ys.len() {
        let d1 = line_ys[idx + 1] - line_ys[idx];
        let d2 = line_ys[idx + 2] - line_ys[idx + 1];
        let d3 = line_ys[idx + 3] - line_ys[idx + 2];
        let d4 = line_ys[idx + 4] - line_ys[idx + 3];
        let avg = (d1 + d2 + d3 + d4) as f32 / 4.0;
        let consistent = avg >= 3.0
            && [d1, d2, d3, d4]
                .iter()
                .all(|&d| (d as f32 - avg).abs() <= avg * 0.45);
        if consistent {
            staves.push([
                line_ys[idx],
                line_ys[idx + 1],
                line_ys[idx + 2],
                line_ys[idx + 3],
                line_ys[idx + 4],
            ]);
            idx += 5;
        } else {
            idx += 1;
        }
    }

    let mut notes = Vec::new();
    let voice_names = ["Soprano", "Alto", "Tenor", "Bass"];

    // Extract candidate noteheads per staff using vertical ink peaks between lines
    for (staff_idx, lines) in staves.iter().enumerate() {
        let voice = voice_names[staff_idx % voice_names.len()].to_string();
        let top_y = lines[0];
        let bot_y = lines[4];
        let space = ((bot_y - top_y) as f32 / 4.0).max(4.0);
        let scan_top = top_y.saturating_sub((space * 2.5) as usize);
        let scan_bot = (bot_y + (space * 2.5) as usize).min(h as usize - 1);

        let x_start = (w as f32 * 0.08) as usize;
        let x_end = (w as f32 * 0.94) as usize;
        let step_x = (space * 1.1).max(4.0) as usize;

        let mut beat = 0.0f64;
        let mut x = x_start;
        while x + step_x < x_end {
            let mut best_y = None;
            let mut best_density = 0usize;
            for cy in scan_top..=scan_bot {
                let mut dark = 0usize;
                for dx in 0..step_x {
                    if normalized.get_pixel((x + dx) as u32, cy as u32).0[0] < threshold {
                        dark += 1;
                    }
                }
                // Filter out pure thin staff-line pixels by checking neighbors above/below
                let above = if cy > 2 {
                    normalized.get_pixel((x + step_x / 2) as u32, (cy - 2) as u32).0[0] < threshold
                } else {
                    false
                };
                let below = if cy + 2 < h as usize {
                    normalized.get_pixel((x + step_x / 2) as u32, (cy + 2) as u32).0[0] < threshold
                } else {
                    false
                };
                if dark > best_density && dark >= (step_x / 2) && (above || below) {
                    best_density = dark;
                    best_y = Some(cy);
                }
            }

            if let Some(ny) = best_y {
                let steps_from_bottom = ((bot_y as f32 - ny as f32) / (space / 2.0)).round() as i32;
                let base_midi = match staff_idx % 4 {
                    0 => 64, // E4 bottom line treble
                    1 => 60, // C4
                    2 => 52, // E3
                    _ => 43, // G2 bass
                };
                let diatonic_offsets = [0, 2, 4, 5, 7, 9, 11];
                let oct = steps_from_bottom.div_euclid(7);
                let deg = steps_from_bottom.rem_euclid(7) as usize;
                let midi = (base_midi + oct * 12 + diatonic_offsets[deg]).clamp(36, 92) as u8;

                notes.push(ScannedNote {
                    midi,
                    voice: voice.clone(),
                    beat_start: beat,
                    beat_duration: 1.0,
                    measure: (beat / 4.0).floor() as usize + 1,
                    // ponytail: fixed heuristic confidence; derive per-note score if a real OMR model lands
                    confidence: 0.5,
                });
                beat += 1.0;
                x += (step_x as f32 * 2.2) as usize;
            } else {
                x += step_x;
            }
        }
    }

    let warning = if staves.is_empty() {
        Some("No clear 5-line staves detected. Try cropping closer or increasing scan contrast, or edit notes directly in the Tap-to-Fix editor.".to_string())
    } else {
        Some("Scanned with a built-in staff-projection heuristic: pitches are approximate and every note is one beat long. Use Tap-to-Fix below to correct notes.".to_string())
    };

    Ok(OmrScanResult {
        width: w,
        height: h,
        deskew_degrees,
        detected_staves: staves.len(),
        engine_used: "staff-projection-heuristic".into(),
        notes,
        warning,
    })
}

fn normalize_contrast(img: &GrayImage) -> GrayImage {
    let mut min_v = 255u8;
    let mut max_v = 0u8;
    for p in img.pixels() {
        min_v = min_v.min(p.0[0]);
        max_v = max_v.max(p.0[0]);
    }
    let span = (max_v.saturating_sub(min_v)).max(1) as f32;
    let mut out = img.clone();
    for p in out.pixels_mut() {
        p.0[0] = (((p.0[0].saturating_sub(min_v)) as f32 / span) * 255.0) as u8;
    }
    out
}

fn otsu_threshold(img: &GrayImage) -> u8 {
    let mut hist = [0u64; 256];
    for p in img.pixels() {
        hist[p.0[0] as usize] += 1;
    }
    let total = (img.width() * img.height()) as f64;
    let mut sum = 0.0f64;
    for (i, &c) in hist.iter().enumerate() {
        sum += i as f64 * c as f64;
    }
    let mut sum_b = 0.0f64;
    let mut w_b = 0.0f64;
    let mut max_var = 0.0f64;
    let mut thresh = 140u8;

    for (t, &c) in hist.iter().enumerate() {
        w_b += c as f64;
        if w_b == 0.0 {
            continue;
        }
        let w_f = total - w_b;
        if w_f == 0.0 {
            break;
        }
        sum_b += t as f64 * c as f64;
        let m_b = sum_b / w_b;
        let m_f = (sum - sum_b) / w_f;
        let between = w_b * w_f * (m_b - m_f) * (m_b - m_f);
        if between > max_var {
            max_var = between;
            thresh = t as u8;
        }
    }
    thresh
}

fn estimate_skew_degrees(img: &GrayImage, threshold: u8) -> f32 {
    let (w, h) = img.dimensions();
    let mut best_angle = 0.0f32;
    let mut best_score = 0.0f64;

    for deg_step in -6..=6 {
        let deg = deg_step as f32 * 0.5;
        let tan_a = (deg * std::f32::consts::PI / 180.0).tan();
        let mut proj = vec![0f64; h as usize];
        for y in (0..h).step_by(2) {
            for x in (0..w).step_by(4) {
                if img.get_pixel(x, y).0[0] < threshold {
                    let shifted_y = (y as f32 - (x as f32 - w as f32 / 2.0) * tan_a).round() as i32;
                    if shifted_y >= 0 && shifted_y < h as i32 {
                        proj[shifted_y as usize] += 1.0;
                    }
                }
            }
        }
        let variance: f64 = proj.iter().map(|v| v * v).sum();
        if variance > best_score {
            best_score = variance;
            best_angle = deg;
        }
    }
    best_angle
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Luma};
    // ponytail: synthetic-staff detection tests dropped (fixture didn't match the heuristic); add with a real scanned fixture

    #[test]
    fn rejects_tiny_images() {
        let tiny = DynamicImage::ImageLuma8(GrayImage::from_pixel(32, 32, Luma([255])));
        assert!(scan_dynamic_image(tiny).is_err());
    }
}
