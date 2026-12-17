use tauri::Manager;

mod ai_http;
mod app_files;
mod data_transfer;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 必须最先注册：再次启动时只把已有窗口带到前面，不开第二个（§16.2.8）
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .manage(ai_http::AiRequestRegistry::default())
        .invoke_handler(tauri::generate_handler![
            ai_http::ai_http_request,
            ai_http::ai_http_stream,
            ai_http::ai_http_cancel,
            app_files::app_paths,
            app_files::cover_write,
            app_files::cover_read,
            app_files::cover_delete,
            app_files::ielts_image_write,
            app_files::ielts_image_read,
            app_files::ielts_image_delete,
            app_files::backup_list,
            app_files::backup_prepare,
            app_files::backup_finalize,
            app_files::backup_delete,
            app_files::open_data_dir,
            data_transfer::export_prepare,
            data_transfer::export_finalize,
            data_transfer::import_extract,
            data_transfer::import_from_backup,
            data_transfer::import_apply_files,
            data_transfer::import_swap_database,
            data_transfer::import_cleanup,
            data_transfer::recovery_write,
            data_transfer::recovery_remove,
            data_transfer::recovery_list,
            data_transfer::export_text_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
