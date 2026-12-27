use crate::error::{AppError, AppResult};
use crate::rpc::RpcClient;
use crate::settings::Settings;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::Mutex;

pub struct Engine {
    pub rpc: RpcClient,
    child: Arc<Mutex<Option<CommandChild>>>,
}

impl Engine {
    pub async fn start(app: &AppHandle, settings: &Settings, data_dir: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(data_dir)?;
        let port = reserve_local_port()?;
        let secret = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let session_path = data_dir.join("aria2.session");
        let log_path = data_dir.join("aria2.log");

        let mut args = vec![
            "--enable-rpc=true".into(),
            "--rpc-listen-all=false".into(),
            "--rpc-allow-origin-all=false".into(),
            format!("--rpc-listen-port={port}"),
            format!("--rpc-secret={secret}"),
            "--rpc-max-request-size=96M".into(),
            "--continue=true".into(),
            "--auto-file-renaming=true".into(),
            "--allow-overwrite=false".into(),
            "--file-allocation=none".into(),
            "--min-split-size=1M".into(),
            "--disk-cache=64M".into(),
            "--max-tries=5".into(),
            "--retry-wait=3".into(),
            "--check-certificate=true".into(),
            "--remote-time=true".into(),
            "--bt-save-metadata=true".into(),
            "--bt-load-saved-metadata=true".into(),
            "--enable-peer-exchange=true".into(),
            "--bt-detach-seed-only=true".into(),
            "--summary-interval=0".into(),
            "--show-console-readout=false".into(),
            "--console-log-level=warn".into(),
            format!("--log={}", log_path.to_string_lossy()),
            "--log-level=warn".into(),
            format!("--save-session={}", session_path.to_string_lossy()),
            "--save-session-interval=5".into(),
            "--force-save=true".into(),
            format!(
                "--dht-file-path={}",
                data_dir.join("dht.dat").to_string_lossy()
            ),
            format!(
                "--dht-file-path6={}",
                data_dir.join("dht6.dat").to_string_lossy()
            ),
            format!(
                "--max-concurrent-downloads={}",
                settings.max_concurrent_downloads
            ),
            format!(
                "--max-connection-per-server={}",
                settings.max_connection_per_server
            ),
            format!("--split={}", settings.max_connection_per_server),
            format!(
                "--max-overall-download-limit={}",
                settings.global_download_limit
            ),
            format!(
                "--max-overall-upload-limit={}",
                settings.global_upload_limit
            ),
            format!("--seed-time={}", settings.seed_time),
            format!("--enable-dht={}", settings.enable_dht),
            format!("--stop-with-process={}", std::process::id()),
        ];
        if session_path.exists() {
            args.push(format!("--input-file={}", session_path.to_string_lossy()));
        }

        let command = app.shell().sidecar("aria2c").map_err(|error| {
            AppError::Engine(format!(
                "找不到内置 aria2c，请运行 npm run engine:fetch：{error}"
            ))
        })?;
        let (mut events, child) = command
            .args(&args)
            .spawn()
            .map_err(|error| AppError::Engine(format!("无法启动 aria2c：{error}")))?;
        let child = Arc::new(Mutex::new(Some(child)));
        tauri::async_runtime::spawn(async move {
            while let Some(event) = events.recv().await {
                match event {
                    CommandEvent::Stdout(line) => {
                        log::debug!("aria2: {}", String::from_utf8_lossy(line.as_ref()))
                    }
                    CommandEvent::Stderr(line) => {
                        log::warn!("aria2: {}", String::from_utf8_lossy(line.as_ref()))
                    }
                    CommandEvent::Error(error) => log::warn!("aria2 process: {error}"),
                    CommandEvent::Terminated(payload) => {
                        log::info!("aria2 exited with code {:?}", payload.code);
                        break;
                    }
                    _ => {}
                }
            }
        });

        let rpc = RpcClient::new(port, secret)?;
        let mut last_error = None;
        for _ in 0..80 {
            match rpc.call::<Value>("aria2.getVersion", json!([])).await {
                Ok(_) => return Ok(Self { rpc, child }),
                Err(error) => {
                    last_error = Some(error);
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
        if let Some(child) = child.lock().await.take() {
            let _ = child.kill();
        }
        Err(AppError::Engine(format!(
            "aria2c 健康检查超时：{}",
            last_error
                .map(|error| error.to_string())
                .unwrap_or_else(|| "未知错误".into())
        )))
    }

    pub async fn apply_settings(&self, settings: &Settings) -> AppResult<()> {
        self.rpc
            .call::<String>(
                "aria2.changeGlobalOption",
                json!([{
                    "max-concurrent-downloads": settings.max_concurrent_downloads.to_string(),
                    "max-overall-download-limit": settings.global_download_limit.to_string(),
                    "max-overall-upload-limit": settings.global_upload_limit.to_string()
                }]),
            )
            .await?;
        Ok(())
    }

    pub async fn shutdown(&self) {
        let _ = tokio::time::timeout(
            Duration::from_secs(3),
            self.rpc.call::<String>("aria2.saveSession", json!([])),
        )
        .await;
        let _ = tokio::time::timeout(
            Duration::from_secs(3),
            self.rpc.call::<String>("aria2.shutdown", json!([])),
        )
        .await;
        tokio::time::sleep(Duration::from_millis(700)).await;
        if let Some(child) = self.child.lock().await.take() {
            let _ = child.kill();
        }
    }
}

fn reserve_local_port() -> AppResult<u16> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}
