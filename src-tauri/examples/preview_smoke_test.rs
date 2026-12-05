//! Manual end-to-end check of preview copies: boots a real Tauri app,
//! imports a folder (which grants the player access to its videos), then
//! asks for a preview of every clip, printing progress events and results.
//!
//! Not part of the shipped app; run with:
//!   PREVIEW_SMOKE_TEST_DIR=/path/to/videos cargo run --example preview_smoke_test

use tauri::{Listener, Manager};

fn main() {
    let folder = std::env::var("PREVIEW_SMOKE_TEST_DIR").expect("set PREVIEW_SMOKE_TEST_DIR");
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(video_editor_app_lib::preview::MediaAccess::default())
        .manage(video_editor_app_lib::preview::PreviewLocks::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            handle.listen_any("preview-progress", |e| eprintln!("progress: {}", e.payload()));
            let folder = folder.clone();
            tauri::async_runtime::spawn(async move {
                let outcome = video_editor_app_lib::commands::import_folder(handle.clone(), folder)
                    .await
                    .expect("import");
                for s in &outcome.project.source_files {
                    let started = std::time::Instant::now();
                    let result = video_editor_app_lib::commands::prepare_preview(
                        handle.clone(),
                        handle.state(),
                        s.path.clone(),
                        s.hash.clone(),
                        s.duration_seconds,
                        Some(true),
                    )
                    .await;
                    println!("{} -> {:?} ({:.1}s)", s.filename, result, started.elapsed().as_secs_f32());
                }
                // A second request for the same clip comes straight from the cache.
                let s = &outcome.project.source_files[0];
                let started = std::time::Instant::now();
                let again = video_editor_app_lib::commands::prepare_preview(
                    handle.clone(), handle.state(), s.path.clone(), s.hash.clone(), s.duration_seconds, None,
                ).await;
                println!("cached again -> ok={} ({:.3}s)", again.is_ok(), started.elapsed().as_secs_f32());
                // A file outside the project is refused.
                let outside = video_editor_app_lib::commands::prepare_preview(
                    handle.clone(), handle.state(), "/etc/hostname".into(), "0123456789abcdef".into(), None, None,
                ).await;
                println!("outside project -> {outside:?}");
                handle.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
