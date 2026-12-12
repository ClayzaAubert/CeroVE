use std::fs;
use std::time::Duration;

use cero_core::kvm::RUN_ROOT;
use cero_core::telemetry::{collect_telemetry, TELEMETRY_CACHE_PATH};

#[tokio::main]
async fn main() {
    let _ = fs::create_dir_all(RUN_ROOT);
    println!("cero-statd v{} started (sampling /proc every 2s)", env!("CARGO_PKG_VERSION"));

    let mut interval = tokio::time::interval(Duration::from_secs(2));
    loop {
        interval.tick().await;
        let snap = collect_telemetry();
        if let Ok(json) = serde_json::to_string(&snap) {
            let tmp = format!("{TELEMETRY_CACHE_PATH}.tmp");
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, TELEMETRY_CACHE_PATH);
            }
        }
    }
}
