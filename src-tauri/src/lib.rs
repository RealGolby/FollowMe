mod commands;
mod db;
mod error;
mod google;
mod models;
mod secrets;
mod store;
mod sync;

mod youtube;

#[cfg(test)]
mod sync_tests;
#[cfg(test)]
mod tests;

use std::path::PathBuf;

use db::Db;
use google::Google;
use tauri::Manager;

/// A test run keeps its data somewhere else and may talk to a stand-in for Google on this PC.
fn test_dir() -> Option<PathBuf> {
    std::env::var_os("FOLLOWME_DATA_DIR").map(PathBuf::from)
}

fn test_server() -> Option<String> {
    std::env::var("FOLLOWME_GOOGLE_URL").ok().filter(|url| test_dir().is_some() && url.starts_with("http://127.0.0.1:"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    if test_dir().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            // Documents is easy to find and back up.
            let folder = match test_dir() {
                Some(folder) => folder,
                None => app.path().document_dir()?.join("FollowMe"),
            };
            let db = Db::open(folder)?;
            if let Err(error) = db.daily_backup() {
                eprintln!("The daily backup failed: {error}");
            }
            app.manage(db);
            app.manage(Google::new(test_dir().is_some(), test_server()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_workspace,
            commands::save_project,
            commands::delete_project,
            commands::save_channel,
            commands::delete_channel,
            commands::save_video,
            commands::move_video,
            commands::delete_video,
            commands::save_script,
            commands::delete_script,
            commands::save_todo,
            commands::delete_todo,
            commands::save_post,
            commands::delete_post,
            commands::save_numbers,
            commands::delete_post_numbers,
            commands::backups_list,
            commands::backup_create,
            commands::backup_restore,
            commands::open_url,
            commands::open_folder,
            commands::open_data_folder,
            commands::choose_folder,
            commands::google_ready,
            commands::google_save_client,
            commands::google_import_client,
            commands::youtube_sign_in,
            commands::youtube_cancel,
            commands::youtube_connect,
            commands::youtube_sync,
            commands::youtube_set_project,
            commands::youtube_disconnect,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FollowMe");
}
