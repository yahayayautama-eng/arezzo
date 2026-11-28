mod audio_io;
mod basic_pitch_runner;
mod demucs_runner;
mod model_manager;
mod omr_runner;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            use tauri::Manager;
            use tauri_plugin_fs::FsExt;
            // Stems written by demucs_runner live here and are read back by the frontend.
            let stems = app.path().app_cache_dir()?.join("stems");
            std::fs::create_dir_all(&stems)?;
            app.fs_scope().allow_directory(&stems, true)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                use tauri_plugin_fs::FsExt;
                let scope = window.fs_scope();
                for path in paths {
                    let allowed_ext = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.to_ascii_lowercase())
                        .is_some_and(|e| {
                            matches!(
                                e.as_str(),
                                "mp3" | "wav" | "flac" | "ogg" | "m4a" | "aac" | "musicxml" | "xml" | "png" | "jpg" | "jpeg" | "webp" | "pdf"
                            )
                        });
                    if allowed_ext && path.is_file() {
                        let _ = scope.allow_file(path);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            audio_io::probe_audio_metadata,
            audio_io::read_audio_file_bytes,
            model_manager::list_model_packs,
            model_manager::download_model_pack,
            model_manager::import_local_model_pack,
            model_manager::delete_model_pack,
            demucs_runner::split_stems,
            basic_pitch_runner::transcribe_audio_to_notes,
            omr_runner::scan_sheet_image,
            omr_runner::scan_sheet_bytes
        ])
        .run(tauri::generate_context!())
        .expect("error while running Arezzo");
}
