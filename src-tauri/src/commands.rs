use crate::error::{AppError, AppResult};
use crate::models::{AriaDownload, DownloadTask, TaskFile, TaskOrigin, TaskSource, TasksSnapshot};
use crate::settings::{validate_download_dir, validate_file_name, Settings};
use crate::AppState;
use base64::Engine as _;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;
use url::Url;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    settings: Settings,
    snapshot: TasksSnapshot,
    startup_warning: Option<String>,
}

pub async fn make_snapshot(state: &AppState) -> AppResult<TasksSnapshot> {
    let (downloads, stats) = state.engine.rpc.downloads_and_stats().await?;
    let origins = state.tasks.all();
    let mut parent_by_child = HashMap::new();
    for download in &downloads {
        for child in &download.followed_by {
            parent_by_child.insert(child.as_str(), download.gid.as_str());
        }
    }

    let mut tasks: Vec<DownloadTask> = downloads
        .iter()
        .filter(|download| download.followed_by.is_empty())
        .map(|download| {
            let origin = origins.get(&download.gid).or_else(|| {
                parent_by_child
                    .get(download.gid.as_str())
                    .and_then(|parent| origins.get(*parent))
            });
            to_task(download, origin)
        })
        .collect();
    tasks.sort_by(|left, right| {
        right
            .created_at
            .cmp(&left.created_at)
            .then_with(|| left.gid.cmp(&right.gid))
    });
    Ok(TasksSnapshot { tasks, stats })
}

#[tauri::command]
pub async fn get_bootstrap(state: State<'_, AppState>) -> AppResult<Bootstrap> {
    Ok(Bootstrap {
        settings: state.settings.get(),
        snapshot: make_snapshot(&state).await?,
        startup_warning: state.settings.startup_warning(),
    })
}

#[tauri::command]
pub async fn get_snapshot(state: State<'_, AppState>) -> AppResult<TasksSnapshot> {
    make_snapshot(&state).await
}

#[tauri::command]
pub async fn add_uri_downloads(
    uris: Vec<String>,
    download_dir: String,
    file_name: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<String>> {
    if uris.is_empty() || uris.len() > 100 {
        return Err(AppError::InvalidInput("每次可添加 1–100 个链接".into()));
    }
    if file_name.is_some() && uris.len() != 1 {
        return Err(AppError::InvalidInput(
            "只有单个直链可以指定另存为文件名".into(),
        ));
    }
    let directory = validate_download_dir(&download_dir)?;
    let file_name = file_name.as_deref().map(validate_file_name).transpose()?;
    let normalized: Vec<String> = uris
        .iter()
        .map(|uri| validate_uri(uri))
        .collect::<AppResult<_>>()?;
    let mut gids = Vec::with_capacity(normalized.len());
    for uri in normalized {
        let gid = add_uri(&state, uri, &directory, file_name.clone()).await?;
        gids.push(gid);
    }
    Ok(gids)
}

async fn add_uri(
    state: &AppState,
    uri: String,
    directory: &Path,
    file_name: Option<String>,
) -> AppResult<String> {
    let kind_is_http = !uri.starts_with("magnet:");
    if file_name.is_some() && !kind_is_http {
        return Err(AppError::InvalidInput(
            "磁力链接不能指定单一输出文件名".into(),
        ));
    }
    let settings = state.settings.get();
    let mut options = task_options(&settings, directory);
    if let Some(name) = &file_name {
        options.insert("out".into(), Value::String(name.clone()));
    }
    let gid = state
        .engine
        .rpc
        .call::<String>("aria2.addUri", json!([[uri.clone()], options]))
        .await?;
    state.tasks.put(
        gid.clone(),
        TaskOrigin {
            source: TaskSource::Uri { uri },
            directory: directory.to_string_lossy().into_owned(),
            file_name,
            created_at: now(),
        },
    )?;
    Ok(gid)
}

#[tauri::command]
pub async fn add_torrent_download(
    torrent_path: String,
    download_dir: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let path = validate_torrent_path(&torrent_path)?;
    let directory = validate_download_dir(&download_dir)?;
    add_torrent(&state, &path, &directory).await
}

async fn add_torrent(state: &AppState, path: &Path, directory: &Path) -> AppResult<String> {
    let metadata = tokio::fs::metadata(path).await?;
    if metadata.len() > 64 * 1024 * 1024 {
        return Err(AppError::InvalidInput("Torrent 文件不能超过 64 MB".into()));
    }
    let bytes = tokio::fs::read(path).await?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    let options = task_options(&state.settings.get(), directory);
    let gid = state
        .engine
        .rpc
        .call::<String>(
            "aria2.addTorrent",
            json!([encoded, Vec::<String>::new(), options]),
        )
        .await?;
    state.tasks.put(
        gid.clone(),
        TaskOrigin {
            source: TaskSource::Torrent {
                torrent_path: path.to_string_lossy().into_owned(),
            },
            directory: directory.to_string_lossy().into_owned(),
            file_name: None,
            created_at: now(),
        },
    )?;
    Ok(gid)
}

fn task_options(settings: &Settings, directory: &Path) -> Map<String, Value> {
    let mut options = Map::new();
    options.insert(
        "dir".into(),
        Value::String(directory.to_string_lossy().into_owned()),
    );
    options.insert("continue".into(), Value::String("true".into()));
    options.insert("allow-overwrite".into(), Value::String("false".into()));
    options.insert("auto-file-renaming".into(), Value::String("true".into()));
    options.insert(
        "max-connection-per-server".into(),
        Value::String(settings.max_connection_per_server.to_string()),
    );
    options.insert(
        "split".into(),
        Value::String(settings.max_connection_per_server.to_string()),
    );
    options.insert("min-split-size".into(), Value::String("1M".into()));
    options.insert(
        "seed-time".into(),
        Value::String(settings.seed_time.to_string()),
    );
    options
}

#[tauri::command]
pub async fn pause_task(gid: String, state: State<'_, AppState>) -> AppResult<()> {
    validate_gid(&gid)?;
    state
        .engine
        .rpc
        .call::<String>("aria2.pause", json!([gid]))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn resume_task(gid: String, state: State<'_, AppState>) -> AppResult<()> {
    validate_gid(&gid)?;
    state
        .engine
        .rpc
        .call::<String>("aria2.unpause", json!([gid]))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn pause_all(state: State<'_, AppState>) -> AppResult<()> {
    state
        .engine
        .rpc
        .call::<String>("aria2.pauseAll", json!([]))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn resume_all(state: State<'_, AppState>) -> AppResult<()> {
    state
        .engine
        .rpc
        .call::<String>("aria2.unpauseAll", json!([]))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn remove_task(
    gid: String,
    delete_files: bool,
    state: State<'_, AppState>,
) -> AppResult<()> {
    validate_gid(&gid)?;
    let download = state
        .engine
        .rpc
        .call::<AriaDownload>("aria2.tellStatus", json!([gid.clone()]))
        .await?;
    let parent_gid = if state.tasks.get(&gid).is_none() {
        let (downloads, _) = state.engine.rpc.downloads_and_stats().await?;
        downloads
            .iter()
            .find(|candidate| candidate.followed_by.contains(&gid))
            .map(|candidate| candidate.gid.clone())
    } else {
        None
    };
    remove_engine_download(&state, &download.gid, &download.status).await?;
    state.tasks.remove(&gid)?;
    if let Some(parent_gid) = parent_gid {
        match state
            .engine
            .rpc
            .call::<AriaDownload>("aria2.tellStatus", json!([parent_gid.clone()]))
            .await
        {
            Ok(parent) => remove_engine_download(&state, &parent.gid, &parent.status).await?,
            Err(error) => log::debug!("磁力元数据任务已不存在：{error}"),
        }
        state.tasks.remove(&parent_gid)?;
    }
    if delete_files {
        delete_task_files(&download).await?;
    }
    Ok(())
}

async fn remove_engine_download(state: &AppState, gid: &str, status: &str) -> AppResult<()> {
    if matches!(status, "complete" | "error" | "removed") {
        state
            .engine
            .rpc
            .call::<String>("aria2.removeDownloadResult", json!([gid]))
            .await?;
    } else {
        state
            .engine
            .rpc
            .call::<String>("aria2.forceRemove", json!([gid]))
            .await?;
    }
    Ok(())
}

async fn delete_task_files(download: &AriaDownload) -> AppResult<()> {
    let mut failures = Vec::new();
    let base = PathBuf::from(&download.dir);
    for file in &download.files {
        if file.path.is_empty() {
            continue;
        }
        let path = PathBuf::from(&file.path);
        if !is_safe_task_file(&path, &base) {
            failures.push(format!("拒绝删除任务目录之外的路径：{}", file.path));
            continue;
        }
        remove_one_file(&path, &mut failures);
        let mut control_name = path.as_os_str().to_os_string();
        control_name.push(".aria2");
        remove_one_file(&PathBuf::from(control_name), &mut failures);
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(AppError::Io(std::io::Error::other(failures.join("；"))))
    }
}

fn is_safe_task_file(path: &Path, base: &Path) -> bool {
    path.is_absolute()
        && path.starts_with(base)
        && !path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
}

fn remove_one_file(path: &Path, failures: &mut Vec<String>) {
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => failures.push(format!("跳过目录：{}", path.display())),
        Ok(_) => {
            if let Err(error) = std::fs::remove_file(path) {
                failures.push(format!("{}：{error}", path.display()));
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => failures.push(format!("{}：{error}", path.display())),
    }
}

#[tauri::command]
pub async fn retry_task(gid: String, state: State<'_, AppState>) -> AppResult<String> {
    validate_gid(&gid)?;
    let mut old_gids = vec![gid.clone()];
    let mut origin = state.tasks.get(&gid);
    if origin.is_none() {
        let (downloads, _) = state.engine.rpc.downloads_and_stats().await?;
        if let Some(parent) = downloads
            .iter()
            .find(|download| download.followed_by.contains(&gid))
        {
            origin = state.tasks.get(&parent.gid);
            old_gids.push(parent.gid.clone());
        }
    }
    let origin = origin.ok_or_else(|| AppError::NotFound("找不到原始下载信息，无法重试".into()))?;
    let directory = validate_download_dir(&origin.directory)?;
    let new_gid = match &origin.source {
        TaskSource::Uri { uri } => {
            add_uri(
                &state,
                validate_uri(uri)?,
                &directory,
                origin.file_name.clone(),
            )
            .await?
        }
        TaskSource::Torrent { torrent_path } => {
            let path = validate_torrent_path(torrent_path)?;
            add_torrent(&state, &path, &directory).await?
        }
    };
    for old_gid in old_gids {
        let _ = state
            .engine
            .rpc
            .call::<String>("aria2.removeDownloadResult", json!([old_gid.clone()]))
            .await;
        let _ = state.tasks.remove(&old_gid);
    }
    Ok(new_gid)
}

#[tauri::command]
pub async fn reveal_task(gid: String, state: State<'_, AppState>) -> AppResult<()> {
    validate_gid(&gid)?;
    let download = state
        .engine
        .rpc
        .call::<AriaDownload>("aria2.tellStatus", json!([gid]))
        .await?;
    let file = download
        .files
        .iter()
        .map(|file| PathBuf::from(&file.path))
        .find(|path| !path.as_os_str().is_empty() && path.exists());
    if let Some(path) = file {
        reveal_in_file_manager(&path)?;
    } else {
        let directory = PathBuf::from(&download.dir);
        if !directory.is_dir() {
            return Err(AppError::NotFound("下载文件或目录尚不存在".into()));
        }
        open_directory(&directory)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn update_settings(
    settings: Settings,
    state: State<'_, AppState>,
) -> AppResult<Settings> {
    settings.validate()?;
    state.engine.apply_settings(&settings).await?;
    state.settings.update(settings)
}

fn to_task(download: &AriaDownload, origin: Option<&TaskOrigin>) -> DownloadTask {
    let kind = origin
        .map(|origin| origin.source.kind())
        .unwrap_or_else(|| {
            if download.bittorrent.is_some() {
                "torrent"
            } else {
                "http"
            }
        })
        .to_owned();
    let torrent_name = download
        .bittorrent
        .as_ref()
        .and_then(|bittorrent| bittorrent.info.as_ref())
        .map(|info| info.name.trim())
        .filter(|name| !name.is_empty());
    let file_name = download
        .files
        .first()
        .and_then(|file| file.path.split(['/', '\\']).rfind(|part| !part.is_empty()));
    let source_name = origin.and_then(|origin| source_display_name(&origin.source));
    let name = torrent_name
        .or(file_name)
        .or(source_name.as_deref())
        .unwrap_or("正在获取下载信息")
        .to_owned();
    DownloadTask {
        gid: download.gid.clone(),
        name,
        kind,
        status: download.status.clone(),
        total_length: download.total_length,
        completed_length: download.completed_length,
        upload_length: download.upload_length,
        download_speed: download.download_speed,
        upload_speed: download.upload_speed,
        connections: download.connections,
        num_seeders: download.num_seeders,
        directory: download.dir.clone(),
        files: download
            .files
            .iter()
            .map(|file| TaskFile {
                path: file.path.clone(),
                length: file.length,
                completed_length: file.completed_length,
            })
            .collect(),
        info_hash: download.info_hash.clone(),
        error_code: download.error_code.clone(),
        error_message: download.error_message.clone(),
        created_at: origin.map(|origin| origin.created_at).unwrap_or(0),
        can_retry: origin.is_some(),
    }
}

fn source_display_name(source: &TaskSource) -> Option<String> {
    match source {
        TaskSource::Torrent { torrent_path } => PathBuf::from(torrent_path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned()),
        TaskSource::Uri { uri } => {
            let url = Url::parse(uri).ok()?;
            if url.scheme() == "magnet" {
                return url
                    .query_pairs()
                    .find(|(key, _)| key == "dn")
                    .map(|(_, value)| value.into_owned());
            }
            url.path_segments()?
                .rfind(|part| !part.is_empty())
                .map(|part| percent_decode_str(part).decode_utf8_lossy().into_owned())
        }
    }
}

fn validate_uri(uri: &str) -> AppResult<String> {
    let uri = uri.trim();
    if uri.is_empty() || uri.len() > 16_384 {
        return Err(AppError::InvalidInput("链接为空或长度超过限制".into()));
    }
    if uri
        .get(..7)
        .map(|scheme| scheme.eq_ignore_ascii_case("magnet:"))
        == Some(true)
    {
        let normalized = format!("magnet:{}", &uri[7..]);
        let url = Url::parse(&normalized)
            .map_err(|_| AppError::InvalidInput("磁力链接格式无效".into()))?;
        let valid = url.query_pairs().any(|(key, value)| {
            key == "xt"
                && value
                    .get(..9)
                    .map(|prefix| prefix.eq_ignore_ascii_case("urn:btih:"))
                    == Some(true)
                && value.get(9..).map(valid_info_hash) == Some(true)
        });
        if !valid {
            return Err(AppError::InvalidInput(
                "磁力链接缺少有效的 BTIH 信息哈希".into(),
            ));
        }
        return Ok(normalized);
    }
    let url = Url::parse(uri).map_err(|_| AppError::InvalidInput("链接格式无效".into()))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(AppError::InvalidInput(
            "仅支持 HTTP、HTTPS 和磁力链接".into(),
        ));
    }
    Ok(uri.to_owned())
}

fn valid_info_hash(hash: &str) -> bool {
    (hash.len() == 40 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
        || (hash.len() == 32
            && hash
                .bytes()
                .all(|byte| byte.is_ascii_alphabetic() || (b'2'..=b'7').contains(&byte)))
}

fn validate_torrent_path(value: &str) -> AppResult<PathBuf> {
    let path = PathBuf::from(value);
    if !path.is_absolute() || !path.is_file() {
        return Err(AppError::InvalidInput("请选择有效的 Torrent 文件".into()));
    }
    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("torrent"))
        != Some(true)
    {
        return Err(AppError::InvalidInput("文件扩展名必须是 .torrent".into()));
    }
    Ok(path)
}

fn validate_gid(gid: &str) -> AppResult<()> {
    if gid.len() != 16 || !gid.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::InvalidInput("任务 ID 无效".into()));
    }
    Ok(())
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(target_os = "macos")]
fn reveal_in_file_manager(path: &Path) -> AppResult<()> {
    std::process::Command::new("open")
        .arg("-R")
        .arg(path)
        .spawn()?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn reveal_in_file_manager(path: &Path) -> AppResult<()> {
    std::process::Command::new("explorer.exe")
        .arg(format!("/select,{}", path.display()))
        .spawn()?;
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn reveal_in_file_manager(path: &Path) -> AppResult<()> {
    open_directory(path.parent().unwrap_or(path))
}

#[cfg(target_os = "windows")]
fn open_directory(path: &Path) -> AppResult<()> {
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_directory(path: &Path) -> AppResult<()> {
    std::process::Command::new("open").arg(path).spawn()?;
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn open_directory(path: &Path) -> AppResult<()> {
    std::process::Command::new("xdg-open").arg(path).spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_supported_links() {
        assert!(validate_uri("https://example.com/a.zip?x=1").is_ok());
        assert!(
            validate_uri("MAGNET:?xt=urn:btih:0123456789012345678901234567890123456789").is_ok()
        );
        assert!(validate_uri("file:///etc/passwd").is_err());
        assert!(validate_uri("magnet:?xt=urn:btih:bad").is_err());
    }

    #[test]
    fn extracts_source_names() {
        let source = TaskSource::Uri {
            uri: "https://example.com/files/%E6%8A%A5%E5%91%8A.zip".into(),
        };
        assert_eq!(source_display_name(&source).unwrap(), "报告.zip");
        let magnet = TaskSource::Uri {
            uri: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=Example".into(),
        };
        assert_eq!(source_display_name(&magnet).unwrap(), "Example");
    }

    #[test]
    fn restricts_deletion_to_task_directory() {
        let base = std::env::temp_dir().join("download");
        assert!(is_safe_task_file(&base.join("file.zip"), &base));
        assert!(!is_safe_task_file(
            &base.join("nested").join("..").join("secret"),
            &base
        ));
        assert!(!is_safe_task_file(
            &std::env::temp_dir().join("other/file.zip"),
            &base
        ));
        assert!(!is_safe_task_file(Path::new("relative.zip"), &base));
    }

    #[test]
    fn validates_gid() {
        assert!(validate_gid("0123456789abcdef").is_ok());
        assert!(validate_gid("../../etc").is_err());
    }
}
