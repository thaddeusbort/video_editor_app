//! The native application menu (File / Edit / View / Help).
//!
//! Menu clicks are forwarded to the frontend as a `menu-action` event, since
//! that's where the project and its unsaved-changes state live. The frontend
//! also handles the same keyboard shortcuts itself and ignores a repeat of
//! the same action within a moment, because depending on the platform a
//! shortcut can reach the menu, the webview, or both.

use serde::Serialize;
use tauri::menu::{
    Menu, MenuBuilder, MenuEvent, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::recent::RecentProjects;

/// Event the frontend listens to. Mirrored in `src/lib/menu.ts`.
pub const MENU_EVENT: &str = "menu-action";

/// Payload of `MENU_EVENT`. `action` is one of the ids below; `path` is set
/// only for "openRecent".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuAction {
    pub action: String,
    pub path: Option<String>,
}

const RECENT_PREFIX: &str = "recent:";

/// Builds the menu with the given recent projects.
pub fn build<R: Runtime>(app: &AppHandle<R>, recent: &[String]) -> tauri::Result<Menu<R>> {
    let item = |id: &str, text: &str, accel: Option<&str>| {
        let mut b = MenuItemBuilder::with_id(id, text);
        if let Some(a) = accel {
            b = b.accelerator(a);
        }
        b.build(app)
    };

    let mut open_recent = SubmenuBuilder::new(app, "Open Recent");
    if recent.is_empty() {
        open_recent = open_recent.item(
            &MenuItemBuilder::with_id("noRecent", "No recent projects").enabled(false).build(app)?,
        );
    } else {
        for (i, path) in recent.iter().enumerate() {
            // Numbered, as desktop apps do; full path so same-named projects
            // in different folders can be told apart.
            let label = format!("{} {}", i + 1, path);
            open_recent = open_recent.item(&item(&format!("{RECENT_PREFIX}{i}"), &label, None)?);
        }
        open_recent = open_recent.separator().item(&item("clearRecent", "Clear Recent", None)?);
    }
    let open_recent = open_recent.build()?;

    // Windows calls it Exit; macOS and Linux call it Quit (with Cmd/Ctrl+Q).
    let exit = if cfg!(target_os = "windows") {
        item("exit", "Exit", None)?
    } else {
        item("exit", "Quit", Some("CmdOrCtrl+Q"))?
    };

    let is_mac = cfg!(target_os = "macos");
    let mut file = SubmenuBuilder::new(app, "File")
        .item(&item("new", "New Project", Some("CmdOrCtrl+N"))?)
        .item(&item("open", "Open Project…", Some("CmdOrCtrl+O"))?)
        .item(&open_recent)
        .separator()
        .item(&item("save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item("saveAs", "Save As…", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item("import", "Import Folder…", Some("CmdOrCtrl+I"))?);
    if !is_mac {
        file = file.separator().item(&exit); // on macOS Quit lives in the app menu
    }
    let file = file.build()?;

    // Undo/Redo are the app's own (project edits); inside a text field the
    // frontend passes them on to the field instead. Redo is Ctrl+Y on
    // Windows/Linux and Cmd+Shift+Z on macOS; the frontend accepts both.
    let redo_accel = if is_mac { "CmdOrCtrl+Shift+Z" } else { "Ctrl+Y" };
    // Cut/copy/paste: on macOS these are also what makes Cmd+C/V work
    // inside text fields at all.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item("undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item("redo", "Redo", Some(redo_accel))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    let fullscreen_accel = if is_mac { "Ctrl+Super+F" } else { "F11" };
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("fullscreen", "Toggle Full Screen", Some(fullscreen_accel))?)
        .build()?;

    let help = SubmenuBuilder::new(app, "Help")
        .item(&item("shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))?)
        .separator()
        .item(&item("about", "About Vacation Video Importer", None)?)
        .build()?;

    if is_mac {
        // macOS always shows the first submenu as the application menu.
        let app_menu = SubmenuBuilder::new(app, "Vacation Video Importer")
            .item(&item("about", "About Vacation Video Importer", None)?)
            .separator()
            .item(&exit)
            .build()?;
        MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &help]).build()
    } else {
        MenuBuilder::new(app).items(&[&file, &edit, &view, &help]).build()
    }
}

/// Installs (or replaces) the app menu, e.g. after the recent list changed.
pub fn install<R: Runtime>(app: &AppHandle<R>, recent: &[String]) -> tauri::Result<()> {
    app.set_menu(build(app, recent)?)?;
    Ok(())
}

/// Forwards a menu click to the frontend.
pub fn handle_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id: &str = event.id().as_ref();
    let action = if let Some(index) = id.strip_prefix(RECENT_PREFIX) {
        let recent = app.state::<RecentProjects>();
        let path = index
            .parse::<usize>()
            .ok()
            .and_then(|i| recent.0.lock().ok()?.get(i).cloned());
        match path {
            Some(path) => MenuAction { action: "openRecent".into(), path: Some(path) },
            None => return,
        }
    } else {
        MenuAction { action: id.to_string(), path: None }
    };
    let _ = app.emit(MENU_EVENT, action);
}
