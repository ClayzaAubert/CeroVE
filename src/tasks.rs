use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskEntry {
    pub id: String,
    pub action: String,
    pub target: String,
    pub status: String,
    pub started_at: u64,
    pub finished_at: Option<u64>,
    pub output: String,
}

#[derive(Clone)]
pub struct TaskStore {
    entries: Arc<RwLock<VecDeque<TaskEntry>>>,
}

impl TaskStore {
    pub fn new() -> Self {
        Self {
            entries: Arc::new(RwLock::new(VecDeque::with_capacity(100))),
        }
    }

    pub async fn start(&self, action: &str, target: &str) -> String {
        let now = now_secs();
        let id = format!("task-{now}-{:x}", self.entries.read().await.len() + 1);
        let entry = TaskEntry {
            id: id.clone(),
            action: action.to_string(),
            target: target.to_string(),
            status: "running".to_string(),
            started_at: now,
            finished_at: None,
            output: String::new(),
        };
        let mut guard = self.entries.write().await;
        if guard.len() >= 100 {
            guard.pop_back();
        }
        guard.push_front(entry);
        id
    }

    pub async fn finish(&self, id: &str, ok: bool, output: String) {
        let mut guard = self.entries.write().await;
        if let Some(entry) = guard.iter_mut().find(|e| e.id == id) {
            entry.status = if ok { "ok" } else { "error" }.to_string();
            entry.finished_at = Some(now_secs());
            entry.output = output;
        }
    }

    pub async fn record_instant(&self, action: &str, target: &str, res: &Result<(), String>) {
        let id = self.start(action, target).await;
        match res {
            Ok(()) => self.finish(&id, true, "Completed".into()).await,
            Err(e) => self.finish(&id, false, e.clone()).await,
        }
    }

    pub async fn list(&self) -> Vec<TaskEntry> {
        self.entries.read().await.iter().cloned().collect()
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn records_and_finishes_tasks() {
        let store = TaskStore::new();
        let id = store.start("backup", "vm-100").await;
        store.finish(&id, true, "Saved archive".into()).await;
        let list = store.list().await;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].status, "ok");
        assert_eq!(list[0].output, "Saved archive");
    }
}
