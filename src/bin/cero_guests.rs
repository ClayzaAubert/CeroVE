use std::env;

use cero_core::kvm::{list_vms, qmp_shutdown, start_vm};
use cero_core::lxc::{container_action, list_containers};

#[tokio::main]
async fn main() {
    let mode = env::args().nth(1).unwrap_or_else(|| "start".into());
    match mode.as_str() {
        "start" => {
            println!("cero-guests: starting onboot VMs and containers...");
            if let Ok(vms) = list_vms() {
                for vm in vms.into_iter().filter(|v| v.config.onboot && v.status != "running") {
                    let _ = start_vm(vm.config.id);
                }
            }
            if let Ok(cts) = list_containers() {
                for ct in cts.into_iter().filter(|c| c.autostart && c.state != "running") {
                    let _ = container_action(&ct.name, "start");
                }
            }
        }
        "stop" => {
            println!("cero-guests: gracefully shutting down running VMs and containers...");
            if let Ok(vms) = list_vms() {
                for vm in vms.into_iter().filter(|v| v.status == "running") {
                    let _ = qmp_shutdown(vm.config.id).await;
                }
            }
            if let Ok(cts) = list_containers() {
                for ct in cts.into_iter().filter(|c| c.state == "running") {
                    let _ = container_action(&ct.name, "stop");
                }
            }
        }
        _ => eprintln!("Usage: cero-guests [start|stop]"),
    }
}
