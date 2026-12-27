use crate::error::AppResult;
use crate::models::TaskOrigin;
use crate::settings::atomic_write;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub struct TaskStore {
    path: PathBuf,
    origins: Mutex<HashMap<String, TaskOrigin>>,
}

impl TaskStore {
    pub fn load(path: PathBuf) -> AppResult<Self> {
        let origins = if path.exists() {
            serde_json::from_slice(&fs::read(path.as_path())?)?
        } else {
            HashMap::new()
        };
        Ok(Self {
            path,
            origins: Mutex::new(origins),
        })
    }

    pub fn get(&self, gid: &str) -> Option<TaskOrigin> {
        self.origins
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .get(gid)
            .cloned()
    }

    pub fn all(&self) -> HashMap<String, TaskOrigin> {
        self.origins
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub fn put(&self, gid: String, origin: TaskOrigin) -> AppResult<()> {
        let mut origins = self
            .origins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        origins.insert(gid, origin);
        atomic_write(&self.path, &serde_json::to_vec_pretty(&*origins)?)
    }

    pub fn remove(&self, gid: &str) -> AppResult<()> {
        let mut origins = self
            .origins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        origins.remove(gid);
        atomic_write(&self.path, &serde_json::to_vec_pretty(&*origins)?)
    }
}
