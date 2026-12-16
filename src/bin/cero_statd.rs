use std::collections::VecDeque;
use std::fs;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use cero_core::kvm::{DATA_ROOT, RUN_ROOT};
use cero_core::telemetry::{
    collect_telemetry, read_net_totals, record_guest_rrd_samples, HistoryPoint, HISTORY_CACHE_PATH,
    PERSISTENT_HISTORY_PATH, TELEMETRY_CACHE_PATH,
};

#[tokio::main]
async fn main() {
    let _ = fs::create_dir_all(RUN_ROOT);
    let _ = fs::create_dir_all(DATA_ROOT);
    println!("cero-statd v{} started (sampling /proc + persistent disk RRD every 2s)", env!("CARGO_PKG_VERSION"));

    let mut history: VecDeque<HistoryPoint> = VecDeque::with_capacity(60);
    // Reload persistent history across reboots (1-minute granularity, up to 7 days = 10080 pts)
    let mut persistent: VecDeque<HistoryPoint> = fs::read_to_string(PERSISTENT_HISTORY_PATH)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<HistoryPoint>>(&s).ok())
        .map(VecDeque::from)
        .unwrap_or_else(|| VecDeque::with_capacity(1440));
    let mut last_persist_ts: u64 = persistent.back().map(|p| p.ts).unwrap_or(0);
    let mut last_10s_ts: u64 = 0;
    let (mut prev_rx, mut prev_tx) = read_net_totals();
    let mut interval = tokio::time::interval(Duration::from_secs(2));

    loop {
        interval.tick().await;
        let snap = collect_telemetry();
        let (rx, tx) = read_net_totals();
        let rx_kbs = (rx.saturating_sub(prev_rx) as f64) / 2048.0;
        let tx_kbs = (tx.saturating_sub(prev_tx) as f64) / 2048.0;
        prev_rx = rx;
        prev_tx = tx;

        let mem_pct = if snap.mem_total_bytes > 0 {
            ((snap.mem_used_bytes as f64 / snap.mem_total_bytes as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let pt = HistoryPoint {
            ts,
            cpu_pct: snap.cpu_usage_pct,
            mem_pct,
            net_rx_kbs: (rx_kbs * 10.0).round() / 10.0,
            net_tx_kbs: (tx_kbs * 10.0).round() / 10.0,
            iowait_pct: snap.cpu_iowait_pct,
            load1: (snap.load_avg[0] * 100.0).round() / 100.0,
            power_watts: snap.power_watts,
        };
        if history.len() >= 60 {
            history.pop_front();
        }
        history.push_back(pt.clone());

        if ts.saturating_sub(last_persist_ts) >= 60 {
            last_persist_ts = ts;
            if persistent.len() >= 10080 {
                persistent.pop_front();
            }
            persistent.push_back(pt);
            if let Ok(pjson) = serde_json::to_string(&persistent) {
                let tmp = format!("{PERSISTENT_HISTORY_PATH}.tmp");
                if fs::write(&tmp, pjson).is_ok() {
                    let _ = fs::rename(&tmp, PERSISTENT_HISTORY_PATH);
                }
            }
        }

        if let Ok(json) = serde_json::to_string(&snap) {
            let tmp = format!("{TELEMETRY_CACHE_PATH}.tmp");
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, TELEMETRY_CACHE_PATH);
            }
        }
        if let Ok(hjson) = serde_json::to_string(&history) {
            let tmp = format!("{HISTORY_CACHE_PATH}.tmp");
            if fs::write(&tmp, hjson).is_ok() {
                let _ = fs::rename(&tmp, HISTORY_CACHE_PATH);
            }
        }
        if ts.saturating_sub(last_10s_ts) >= 10 {
            last_10s_ts = ts;
            let snap_bg = snap.clone();
            tokio::task::spawn_blocking(move || {
                record_guest_rrd_samples();
                cero_core::system::push_external_metrics(&snap_bg, ts);
            });
        }
    }
}
