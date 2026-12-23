mod commands;
mod db;
mod error;
mod files;
mod google;
mod http;
mod instagram;
mod models;
mod platform;
mod secrets;
mod signin;
mod store;
mod sync;
mod tiktok;
mod youtube;

#[cfg(test)]
mod file_tests;
#[cfg(test)]
mod sync_tests;
#[cfg(test)]
mod tests;

use std::path::PathBuf;

use db::Db;
use google::Google;
use instagram::Instagram;
use tauri::Manager;
use tiktok::TikTok;

/// A test run keeps its data somewhere else and may talk to stand-ins for the platforms on this PC.
fn test_dir() -> Option<PathBuf> {
    std::env::var_os("FOLLOWME_DATA_DIR").map(PathBuf::from)
}

fn test_server(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|url| test_dir().is_some() && url.starts_with("http://127.0.0.1:"))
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
            let test = test_dir().is_some();
            app.manage(Google::new(test, test_server("FOLLOWME_GOOGLE_URL")));
            app.manage(Instagram::new(test, test_server("FOLLOWME_META_URL")));
            app.manage(TikTok::new(test, test_server("FOLLOWME_TIKTOK_URL")));
            app.manage(commands::Syncing::default());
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
            commands::library,
            commands::add_folder,
            commands::remove_folder,
            commands::link_files,
            commands::rename_file,
            commands::trash_file,
            commands::play_file,
            commands::show_file,
            commands::google_ready,
            commands::google_save_client,
            commands::google_import_client,
            commands::youtube_sign_in,
            commands::youtube_cancel,
            commands::youtube_connect,
            commands::instagram_sign_in,
            commands::instagram_cancel,
            commands::instagram_connect,
            commands::tiktok_ready,
            commands::tiktok_save_client,
            commands::tiktok_sign_in,
            commands::tiktok_cancel,
            commands::tiktok_connect,
            commands::sync_channel,
            commands::set_link_project,
            commands::disconnect_channel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FollowMe");
}
