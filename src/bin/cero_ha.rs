use std::time::Duration;

use cero_core::backup::run_due_schedules;
use cero_core::cluster::run_ha_watchdog;

#[tokio::main]
async fn main() {
    println!("cero-ha v{} started (HA Watchdog 15s + Backup Scheduler 60s)", env!("CARGO_PKG_VERSION"));
    tokio::spawn(async {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            run_due_schedules().await;
        }
    });
    run_ha_watchdog().await;
}
