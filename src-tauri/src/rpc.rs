use crate::error::{AppError, AppResult};
use crate::models::{AriaDownload, GlobalStats};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Deserialize)]
struct RpcError {
    code: i64,
    message: String,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    result: Option<Value>,
    error: Option<RpcError>,
}

#[derive(Clone)]
pub struct RpcClient {
    client: reqwest::Client,
    endpoint: String,
    secret: Arc<str>,
    request_id: Arc<AtomicU64>,
}

impl RpcClient {
    pub fn new(port: u16, secret: String) -> AppResult<Self> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(20))
            .build()?;
        Ok(Self {
            client,
            endpoint: format!("http://127.0.0.1:{port}/jsonrpc"),
            secret: Arc::from(secret),
            request_id: Arc::new(AtomicU64::new(1)),
        })
    }

    pub async fn call<T: DeserializeOwned>(&self, method: &str, params: Value) -> AppResult<T> {
        let mut params = params
            .as_array()
            .cloned()
            .ok_or_else(|| AppError::InvalidInput("RPC 参数必须是数组".into()))?;
        params.insert(0, Value::String(format!("token:{}", self.secret)));
        self.request(method, Value::Array(params)).await
    }

    async fn request<T: DeserializeOwned>(&self, method: &str, params: Value) -> AppResult<T> {
        let id = self.request_id.fetch_add(1, Ordering::Relaxed);
        let response = self
            .client
            .post(&self.endpoint)
            .json(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .send()
            .await?
            .error_for_status()?
            .json::<RpcResponse>()
            .await?;
        if let Some(error) = response.error {
            return Err(AppError::Rpc {
                code: error.code,
                message: error.message,
            });
        }
        serde_json::from_value(response.result.unwrap_or(Value::Null)).map_err(AppError::from)
    }

    pub async fn multicall(&self, calls: Vec<RpcCall>) -> AppResult<Vec<Value>> {
        let calls: Vec<Value> = calls
            .into_iter()
            .map(|call| {
                let mut params = call.params.as_array().cloned().unwrap_or_default();
                params.insert(0, Value::String(format!("token:{}", self.secret)));
                json!({ "methodName": call.method, "params": params })
            })
            .collect();
        self.request("system.multicall", json!([calls])).await
    }

    pub async fn downloads_and_stats(&self) -> AppResult<(Vec<AriaDownload>, GlobalStats)> {
        let results = self
            .multicall(vec![
                RpcCall::new("aria2.tellActive", json!([])),
                RpcCall::new("aria2.tellWaiting", json!([0, 1000])),
                RpcCall::new("aria2.tellStopped", json!([0, 1000])),
                RpcCall::new("aria2.getGlobalStat", json!([])),
            ])
            .await?;
        if results.len() != 4 {
            return Err(AppError::Engine("任务查询返回了不完整的数据".into()));
        }
        let mut downloads = Vec::new();
        downloads.extend(decode_multicall_entry::<Vec<AriaDownload>>(&results[0])?);
        downloads.extend(decode_multicall_entry::<Vec<AriaDownload>>(&results[1])?);
        downloads.extend(decode_multicall_entry::<Vec<AriaDownload>>(&results[2])?);
        let stats = decode_multicall_entry::<GlobalStats>(&results[3])?;
        Ok((downloads, stats))
    }
}

pub struct RpcCall {
    method: &'static str,
    params: Value,
}

impl RpcCall {
    fn new(method: &'static str, params: Value) -> Self {
        Self { method, params }
    }
}

fn decode_multicall_entry<T: DeserializeOwned>(value: &Value) -> AppResult<T> {
    match serde_json::from_value(value.clone()) {
        Ok(decoded) => Ok(decoded),
        Err(first_error) => {
            if let Some(inner) = value.as_array().and_then(|items| items.first()) {
                return serde_json::from_value(inner.clone()).map_err(AppError::from);
            }
            Err(AppError::Json(first_error))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_wrapped_multicall_values() {
        let stats: GlobalStats = decode_multicall_entry(&json!([{
            "downloadSpeed": "1024", "uploadSpeed": "20", "numActive": "1",
            "numWaiting": "2", "numStopped": "3"
        }]))
        .unwrap();
        assert_eq!(stats.download_speed, 1024);
        assert_eq!(stats.num_stopped, 3);
        let empty: Vec<AriaDownload> = decode_multicall_entry(&json!([[]])).unwrap();
        assert!(empty.is_empty());
    }
}
