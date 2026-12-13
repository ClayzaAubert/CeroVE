use std::env;
use std::time::Duration;

use cero_core::firewall::apply_nftables;
use cero_core::kvm::{list_vms, qmp_shutdown, start_vm};
use cero_core::lxc::{container_action, list_containers};
use cero_core::sdn::apply_sdn;

#[tokio::main]
async fn main() {
    let mode = env::args().nth(1).unwrap_or_else(|| "start".into());
    match mode.as_str() {
        "start" => {
            println!("cero-guests: restoring persistent SDN VNets and nftables firewall...");
            let _ = apply_sdn();
            let _ = apply_nftables();
            println!("cero-guests: starting onboot VMs and containers in startup_order...");
            if let Ok(mut vms) = list_vms() {
                vms.sort_by_key(|v| (v.config.startup_order, v.config.id));
                for vm in vms.into_iter().filter(|v| v.config.onboot && v.status != "running") {
                    let _ = start_vm(vm.config.id);
                    if vm.config.startup_delay > 0 {
                        tokio::time::sleep(Duration::from_secs(vm.config.startup_delay.min(120) as u64)).await;
                    }
                }
            }
            if let Ok(mut cts) = list_containers() {
                cts.sort_by_key(|c| (c.startup_order, c.ctid));
                for ct in cts.into_iter().filter(|c| c.autostart && c.state != "running") {
                    let _ = container_action(&ct.name, "start");
                }
            }
        }
        "stop" => {
            println!("cero-guests: gracefully shutting down running VMs and containers...");
            if let Ok(mut vms) = list_vms() {
                vms.sort_by(|a, b| b.config.startup_order.cmp(&a.config.startup_order));
                for vm in vms.into_iter().filter(|v| v.status == "running") {
                    let _ = qmp_shutdown(vm.config.id).await;
                }
            }
            if let Ok(mut cts) = list_containers() {
                cts.sort_by(|a, b| b.startup_order.cmp(&a.startup_order));
                for ct in cts.into_iter().filter(|c| c.state == "running") {
                    let _ = container_action(&ct.name, "stop");
                }
            }
        }
        _ => eprintln!("Usage: cero-guests [start|stop]"),
    }
}
