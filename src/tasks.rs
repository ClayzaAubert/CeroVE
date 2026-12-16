use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;
use tokio::task::AbortHandle;

static TASK_SEQ: AtomicU64 = AtomicU64::new(1);

const TASKS_DIR: &str = "/var/log/cero-ve/tasks";
const TASKS_INDEX: &str = "/var/log/cero-ve/tasks/index.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskEntry {
    pub id: String,
    pub action: String,
    pub target: String,
    pub status: String,
    pub started_at: u64,
    pub finished_at: Option<u64>,
    pub output: String,
    #[serde(default)]
    pub node: String,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub pid: Option<u32>,
}

#[derive(Clone)]
pub struct TaskStore {
    entries: Arc<RwLock<VecDeque<TaskEntry>>>,
    handles: Arc<RwLock<HashMap<String, AbortHandle>>>,
    persist_enabled: bool,
}

impl TaskStore {
    pub fn new() -> Self {
        let persist_enabled = cfg!(target_os = "linux") && !cfg!(test);
        let initial: VecDeque<TaskEntry> = if persist_enabled {
            let _ = fs::create_dir_all(TASKS_DIR);
            fs::read_to_string(TASKS_INDEX)
                .ok()
                .and_then(|s| serde_json::from_str::<Vec<TaskEntry>>(&s).ok())
                .map(|mut v| {
                    for e in &mut v {
                        if e.status == "running" {
                            e.status = "interrupted".into();
                        }
                    }
                    VecDeque::from(v)
                })
                .unwrap_or_else(|| VecDeque::with_capacity(200))
        } else {
            VecDeque::with_capacity(100)
        };
        Self {
            entries: Arc::new(RwLock::new(initial)),
            handles: Arc::new(RwLock::new(HashMap::new())),
            persist_enabled,
        }
    }

    fn persist_snapshot(&self, guard: &VecDeque<TaskEntry>) {
        if !self.persist_enabled {
            return;
        }
        let _ = fs::create_dir_all(TASKS_DIR);
        let vec: Vec<&TaskEntry> = guard.iter().collect();
        if let Ok(json) = serde_json::to_string(&vec) {
            let _ = fs::write(TASKS_INDEX, json);
        }
    }

    fn log_path(id: &str) -> PathBuf {
        let safe: String = id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') { c } else { '_' })
            .collect();
        Path::new(TASKS_DIR).join(format!("{safe}.log"))
    }

    pub async fn start(&self, action: &str, target: &str) -> String {
        self.start_as(action, target, "root").await
    }

    pub async fn start_as(&self, action: &str, target: &str, user: &str) -> String {
        let now = now_secs();
        let host = fs::read_to_string("/etc/hostname")
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| "cerove".into());
        let mut guard = self.entries.write().await;
        let seq = TASK_SEQ.fetch_add(1, Ordering::Relaxed);
        let id = format!("UPID:{host}:{now:08X}:{seq:04X}:{action}:{user}");
        let entry = TaskEntry {
            id: id.clone(),
            action: action.to_string(),
            target: target.to_string(),
            status: "running".to_string(),
            started_at: now,
            finished_at: None,
            output: String::new(),
            node: host,
            user: user.to_string(),
            pid: None,
        };
        if guard.len() >= 200 {
            guard.pop_back();
        }
        guard.push_front(entry);
        self.persist_snapshot(&guard);
        drop(guard);
        self.append_log(&id, &format!("Task started: {action} on {target} by {user}"));
        id
    }

    pub fn append_log(&self, id: &str, line: &str) {
        if !self.persist_enabled {
            return;
        }
        let _ = fs::create_dir_all(TASKS_DIR);
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(Self::log_path(id)) {
            let _ = writeln!(f, "[{}] {line}", now_secs());
        }
    }

    pub async fn attach_pid(&self, id: &str, pid: u32) {
        let mut guard = self.entries.write().await;
        if let Some(e) = guard.iter_mut().find(|e| e.id == id) {
            e.pid = Some(pid);
            self.persist_snapshot(&guard);
        }
    }

    pub async fn attach_abort_handle(&self, id: &str, handle: AbortHandle) {
        self.handles.write().await.insert(id.to_string(), handle);
    }

    pub async fn finish(&self, id: &str, ok: bool, output: String) {
        self.handles.write().await.remove(id);
        self.append_log(id, &format!("Task {}: {}", if ok { "OK" } else { "ERROR" }, output));
        let mut guard = self.entries.write().await;
        if let Some(entry) = guard.iter_mut().find(|e| e.id == id) {
            if entry.status != "cancelled" {
                entry.status = if ok { "ok" } else { "error" }.to_string();
            }
            entry.finished_at = Some(now_secs());
            entry.output = output;
            entry.pid = None;
        }
        self.persist_snapshot(&guard);
    }

    pub async fn cancel(&self, id: &str) -> Result<String, String> {
        let handle = self.handles.write().await.remove(id);
        let mut guard = self.entries.write().await;
        let Some(entry) = guard.iter_mut().find(|e| e.id == id) else {
            return Err("Task not found".into());
        };
        if entry.status != "running" {
            return Err(format!("Task is already {}", entry.status));
        }
        if let Some(h) = handle {
            h.abort();
        }
        if let Some(pid) = entry.pid.take() {
            let _ = Command::new("kill").args(["-15", &pid.to_string()]).status();
        }
        entry.status = "cancelled".into();
        entry.finished_at = Some(now_secs());
        entry.output = "Task cancelled by user".into();
        self.persist_snapshot(&guard);
        drop(guard);
        self.append_log(id, "Task cancelled by user (SIGTERM)");
        Ok(format!("Cancelled {id}"))
    }

    pub async fn get_detail(&self, id: &str) -> Option<(TaskEntry, Vec<String>)> {
        let entry = self.entries.read().await.iter().find(|e| e.id == id).cloned()?;
        let mut lines: Vec<String> = fs::read_to_string(Self::log_path(id))
            .ok()
            .map(|s| s.lines().map(String::from).collect())
            .unwrap_or_default();
        if lines.is_empty() && !entry.output.is_empty() {
            lines.push(entry.output.clone());
        }
        Some((entry, lines))
    }

    pub async fn record_instant(&self, action: &str, target: &str, res: &Result<(), String>) {
        let id = self.start(action, target).await;
        match res {
            Ok(()) => self.finish(&id, true, "TASK OK".into()).await,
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
    async fn records_finishes_and_cancels_upid_tasks() {
        let store = TaskStore::new();
        let id = store.start("backup", "vm-100").await;
        assert!(id.starts_with("UPID:"));
        store.finish(&id, true, "Saved archive".into()).await;
        let list = store.list().await;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].status, "ok");
        assert_eq!(list[0].output, "Saved archive");

        let id2 = store.start("migrate", "vm-101").await;
        let jh = tokio::spawn(async {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        });
        store.attach_abort_handle(&id2, jh.abort_handle()).await;
        assert!(store.cancel(&id2).await.is_ok());
        assert!(jh.await.unwrap_err().is_cancelled());
        let (det, _) = store.get_detail(&id2).await.unwrap();
        assert_eq!(det.status, "cancelled");
    }
}
