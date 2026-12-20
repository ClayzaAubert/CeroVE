use std::time::Duration;

use cero_core::backup::{run_due_pbs_jobs, run_due_schedules};
use cero_core::cluster::{load_cluster, run_ha_watchdog, sync_cluster_configs};
use cero_core::sdn::run_due_replications;

#[tokio::main]
async fn main() {
    println!(
        "cero-ha v{} started (HA Watchdog 15s + Backup, Replication & Cluster Auto-Sync 60s)",
        env!("CARGO_PKG_VERSION")
    );
    tokio::spawn(async {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            run_due_schedules().await;
            run_due_pbs_jobs().await;
            run_due_replications().await;
            if let Some(cl) = load_cluster() {
                if cl.nodes.len() > 1 {
                    let _ = sync_cluster_configs().await;
                }
            }
        }
    });
    run_ha_watchdog().await;
}
