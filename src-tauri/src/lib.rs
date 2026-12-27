mod commands;
mod engine;
mod error;
mod models;
mod rpc;
mod settings;
mod store;

use engine::Engine;
use settings::SettingsStore;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use store::TaskStore;
use tauri::{Emitter, Manager, RunEvent};

pub struct AppState {
    engine: Engine,
    settings: SettingsStore,
    tasks: TaskStore,
    shutting_down: AtomicBool,
}

impl AppState {
    async fn shutdown(&self) {
        if self.shutting_down.swap(true, Ordering::SeqCst) {
            return;
        }
        self.engine.shutdown().await;
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            let settings = SettingsStore::load(config_dir.join("settings.json"))?;
            let tasks = TaskStore::load(data_dir.join("tasks.json"))?;
            let engine = tauri::async_runtime::block_on(Engine::start(
                app.handle(),
                &settings.get(),
                &data_dir,
            ))?;
            app.manage(AppState {
                engine,
                settings,
                tasks,
                shutting_down: AtomicBool::new(false),
            });

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut last_error: Option<String> = None;
                loop {
                    {
                        let state = handle.state::<AppState>();
                        if state.shutting_down.load(Ordering::SeqCst) {
                            break;
                        }
                        match commands::make_snapshot(&state).await {
                            Ok(snapshot) => {
                                last_error = None;
                                if let Err(error) = handle.emit("tasks-updated", snapshot) {
                                    log::debug!("无法发送任务状态：{error}");
                                }
                            }
                            Err(error) => {
                                let message = format!("下载引擎连接异常：{error}");
                                if last_error.as_deref() != Some(&message) {
                                    log::warn!("{message}");
                                    let _ = handle.emit("engine-error", message.clone());
                                    last_error = Some(message);
                                }
                            }
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(1000)).await;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_snapshot,
            commands::add_uri_downloads,
            commands::add_torrent_download,
            commands::pause_task,
            commands::resume_task,
            commands::pause_all,
            commands::resume_all,
            commands::remove_task,
            commands::retry_task,
            commands::reveal_task,
            commands::update_settings,
        ]);

    let app = builder
        .build(tauri::generate_context!())
        .expect("构建 SwiftDown 应用失败");
    app.run(|handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. }) {
            let state = handle.state::<AppState>();
            tauri::async_runtime::block_on(state.shutdown());
        }
    });
}
