use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub download_dir: String,
    pub max_concurrent_downloads: u16,
    pub max_connection_per_server: u8,
    pub global_download_limit: u64,
    pub global_upload_limit: u64,
    pub seed_time: u32,
    pub enable_dht: bool,
}

impl Default for Settings {
    fn default() -> Self {
        let download_dir = dirs::download_dir()
            .or_else(|| dirs::home_dir().map(|path| path.join("Downloads")))
            .unwrap_or_else(|| std::env::temp_dir().join("SwiftDown Downloads"));
        Self {
            download_dir: download_dir.to_string_lossy().into_owned(),
            max_concurrent_downloads: 5,
            max_connection_per_server: 16,
            global_download_limit: 0,
            global_upload_limit: 0,
            seed_time: 0,
            enable_dht: true,
        }
    }
}

impl Settings {
    pub fn validate(&self) -> AppResult<()> {
        validate_download_dir(&self.download_dir)?;
        if !(1..=20).contains(&self.max_concurrent_downloads) {
            return Err(AppError::InvalidInput(
                "最大并发任务数必须在 1–20 之间".into(),
            ));
        }
        if !(1..=16).contains(&self.max_connection_per_server) {
            return Err(AppError::InvalidInput(
                "单服务器连接数必须在 1–16 之间".into(),
            ));
        }
        if self.seed_time > 1_000_000 {
            return Err(AppError::InvalidInput("做种时间超出允许范围".into()));
        }
        Ok(())
    }
}

pub struct SettingsStore {
    path: PathBuf,
    settings: RwLock<Settings>,
    startup_warning: Option<String>,
}

impl SettingsStore {
    pub fn load(path: PathBuf) -> AppResult<Self> {
        let settings = if path.exists() {
            let text = fs::read_to_string(&path).map_err(|error| {
                AppError::InvalidInput(format!("无法读取设置 {}：{error}", path.display()))
            })?;
            serde_json::from_str::<Settings>(&text)
                .map_err(|error| AppError::InvalidInput(format!("设置文件已损坏：{error}")))?
        } else {
            Settings::default()
        };
        let mut settings = settings;
        let mut startup_warning = None;
        if let Err(error) = settings.validate() {
            startup_warning = Some(format!("原下载目录不可用，已恢复系统默认目录：{error}"));
            settings.download_dir = Settings::default().download_dir;
            settings.validate()?;
        }
        let store = Self {
            path,
            settings: RwLock::new(settings),
            startup_warning,
        };
        store.save(&store.get())?;
        Ok(store)
    }

    pub fn get(&self) -> Settings {
        self.settings
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub fn startup_warning(&self) -> Option<String> {
        self.startup_warning.clone()
    }

    pub fn update(&self, settings: Settings) -> AppResult<Settings> {
        settings.validate()?;
        self.save(&settings)?;
        *self
            .settings
            .write()
            .unwrap_or_else(|error| error.into_inner()) = settings.clone();
        Ok(settings)
    }

    fn save(&self, settings: &Settings) -> AppResult<()> {
        atomic_write(&self.path, &serde_json::to_vec_pretty(settings)?)
    }
}

pub fn validate_download_dir(value: &str) -> AppResult<PathBuf> {
    let path = PathBuf::from(value);
    if value.trim().is_empty() || !path.is_absolute() {
        return Err(AppError::InvalidInput(
            "下载目录必须是有效的绝对路径".into(),
        ));
    }
    if path.exists() && !path.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "{} 不是目录",
            path.display()
        )));
    }
    fs::create_dir_all(&path).map_err(|error| {
        AppError::InvalidInput(format!("无法创建下载目录 {}：{error}", path.display()))
    })?;
    Ok(path)
}

pub fn validate_file_name(value: &str) -> AppResult<String> {
    let name = value.trim();
    let stem = name
        .split('.')
        .next()
        .unwrap_or(name)
        .trim_end_matches([' ', '.']);
    let reserved = ["CON", "PRN", "AUX", "NUL"]
        .into_iter()
        .any(|reserved| stem.eq_ignore_ascii_case(reserved))
        || (1..=9).any(|number| {
            stem.eq_ignore_ascii_case(&format!("COM{number}"))
                || stem.eq_ignore_ascii_case(&format!("LPT{number}"))
        });
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.len() > 255
        || name.chars().any(|character| {
            character.is_control()
                || matches!(
                    character,
                    '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*'
                )
        })
        || name.ends_with([' ', '.'])
        || reserved
    {
        return Err(AppError::InvalidInput(
            "文件名无效，请勿包含路径分隔符或系统保留字符".into(),
        ));
    }
    Ok(name.to_owned())
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::InvalidInput("配置路径无效".into()))?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)
        .map_err(|error| AppError::Io(error.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config/settings.json");
        let settings = Settings {
            download_dir: directory.path().to_string_lossy().into_owned(),
            ..Settings::default()
        };
        let store = SettingsStore::load(path.clone()).unwrap();
        store.update(settings.clone()).unwrap();
        let loaded = SettingsStore::load(path).unwrap().get();
        assert_eq!(loaded.max_connection_per_server, 16);
        assert_eq!(loaded.download_dir, settings.download_dir);
    }

    #[test]
    fn rejects_unsafe_file_names() {
        for name in ["../secret", "a/b", "a\\b", "CON", "name.", ""] {
            assert!(validate_file_name(name).is_err(), "accepted {name}");
        }
        assert_eq!(
            validate_file_name("报告 2026.zip").unwrap(),
            "报告 2026.zip"
        );
    }
}
