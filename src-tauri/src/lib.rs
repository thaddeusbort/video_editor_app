use tauri::Manager;

pub mod commands;
mod devices;
mod extensions;
mod hashing;
mod menu;
mod metadata;
mod migrations;
mod models;
pub mod preview;
mod recent;
mod scanner;
mod thumbnails;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(recent::RecentProjects::default())
        .manage(preview::MediaAccess::default())
        .manage(preview::PreviewLocks::default())
        .setup(|app| {
            let list = recent::load(app.handle());
            *app.state::<recent::RecentProjects>().0.lock().unwrap() = list.clone();
            menu::install(app.handle(), &list)?;
            Ok(())
        })
        .on_menu_event(menu::handle_event)
        .invoke_handler(tauri::generate_handler![
            commands::import_folder,
            commands::save_project,
            commands::load_project,
            commands::get_supported_extensions,
            commands::get_recent_projects,
            commands::add_recent_project,
            commands::remove_recent_project,
            commands::clear_recent_projects,
            commands::prepare_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
