use cero_core::cluster::run_ha_watchdog;

#[tokio::main]
async fn main() {
    println!("cero-ha v{} started (HA Watchdog active every 15s)", env!("CARGO_PKG_VERSION"));
    run_ha_watchdog().await;
}
