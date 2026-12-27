use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

fn deserialize_u64<'de, D>(deserializer: D) -> Result<u64, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    match value {
        None | Some(Value::Null) => Ok(0),
        Some(Value::String(value)) => value.parse().map_err(serde::de::Error::custom),
        Some(Value::Number(value)) => value
            .as_u64()
            .ok_or_else(|| serde::de::Error::custom("预期为非负整数")),
        _ => Err(serde::de::Error::custom("预期为数字字符串")),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AriaFile {
    #[serde(default)]
    pub path: String,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub length: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub completed_length: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AriaTorrentInfo {
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AriaBitTorrent {
    #[serde(default)]
    pub info: Option<AriaTorrentInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AriaDownload {
    pub gid: String,
    pub status: String,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub total_length: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub completed_length: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub upload_length: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub download_speed: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub upload_speed: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub connections: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub num_seeders: u64,
    #[serde(default)]
    pub dir: String,
    #[serde(default)]
    pub files: Vec<AriaFile>,
    #[serde(default)]
    pub bittorrent: Option<AriaBitTorrent>,
    #[serde(default)]
    pub info_hash: Option<String>,
    #[serde(default)]
    pub error_code: Option<String>,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub followed_by: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalStats {
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub download_speed: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub upload_speed: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub num_active: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub num_waiting: u64,
    #[serde(default, deserialize_with = "deserialize_u64")]
    pub num_stopped: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFile {
    pub path: String,
    pub length: u64,
    pub completed_length: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTask {
    pub gid: String,
    pub name: String,
    pub kind: String,
    pub status: String,
    pub total_length: u64,
    pub completed_length: u64,
    pub upload_length: u64,
    pub download_speed: u64,
    pub upload_speed: u64,
    pub connections: u64,
    pub num_seeders: u64,
    pub directory: String,
    pub files: Vec<TaskFile>,
    pub info_hash: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub created_at: u64,
    pub can_retry: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksSnapshot {
    pub tasks: Vec<DownloadTask>,
    pub stats: GlobalStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TaskSource {
    Uri { uri: String },
    Torrent { torrent_path: String },
}

impl TaskSource {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Uri { uri } if uri.starts_with("magnet:") => "magnet",
            Self::Uri { .. } => "http",
            Self::Torrent { .. } => "torrent",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskOrigin {
    pub source: TaskSource,
    pub directory: String,
    pub file_name: Option<String>,
    pub created_at: u64,
}
