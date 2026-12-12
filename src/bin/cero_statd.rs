use std::collections::VecDeque;
use std::fs;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use cero_core::kvm::RUN_ROOT;
use cero_core::telemetry::{
    collect_telemetry, read_net_totals, HistoryPoint, HISTORY_CACHE_PATH, TELEMETRY_CACHE_PATH,
};

#[tokio::main]
async fn main() {
    let _ = fs::create_dir_all(RUN_ROOT);
    println!("cero-statd v{} started (sampling /proc & history every 2s)", env!("CARGO_PKG_VERSION"));

    let mut history: VecDeque<HistoryPoint> = VecDeque::with_capacity(60);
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

        if history.len() >= 60 {
            history.pop_front();
        }
        history.push_back(HistoryPoint {
            ts,
            cpu_pct: snap.cpu_usage_pct,
            mem_pct,
            net_rx_kbs: (rx_kbs * 10.0).round() / 10.0,
            net_tx_kbs: (tx_kbs * 10.0).round() / 10.0,
        });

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
    }
}
