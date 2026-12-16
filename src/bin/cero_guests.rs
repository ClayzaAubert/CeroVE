use std::env;
use std::time::Duration;

use cero_core::firewall::apply_nftables;
use cero_core::kvm::{list_vms, qmp_shutdown, start_vm};
use cero_core::lxc::{container_action, list_containers};
use cero_core::raid::apply_saved_spindown;
use cero_core::sdn::apply_sdn;
use cero_core::storage_pools::ensure_remote_pools_mounted;
use cero_core::system::apply_saved_ksm;

enum AutoGuest {
    Vm { id: u32, order: u32, delay: u32 },
    Ct { ctid: u32, name: String, order: u32 },
}

#[tokio::main]
async fn main() {
    let mode = env::args().nth(1).unwrap_or_else(|| "start".into());
    match mode.as_str() {
        "start" => {
            println!("cero-guests: mounting remote storage pools, spindown & KSM...");
            let _ = ensure_remote_pools_mounted();
            let _ = apply_saved_spindown();
            apply_saved_ksm();
            println!("cero-guests: restoring persistent SDN VNets and nftables firewall...");
            let _ = apply_sdn();
            let _ = apply_nftables();
            println!("cero-guests: starting onboot VMs and containers in startup_order...");
            let mut guests: Vec<AutoGuest> = Vec::new();
            if let Ok(vms) = list_vms() {
                for vm in vms.into_iter().filter(|v| v.config.onboot && v.status != "running") {
                    let order = if vm.config.startup_order == 0 { u32::MAX } else { vm.config.startup_order };
                    guests.push(AutoGuest::Vm {
                        id: vm.config.id,
                        order,
                        delay: vm.config.startup_delay,
                    });
                }
            }
            if let Ok(cts) = list_containers() {
                for ct in cts.into_iter().filter(|c| c.autostart && c.state != "running") {
                    let order = if ct.startup_order == 0 { u32::MAX } else { ct.startup_order };
                    guests.push(AutoGuest::Ct {
                        ctid: ct.ctid,
                        name: ct.name,
                        order,
                    });
                }
            }
            guests.sort_by_key(|g| match g {
                AutoGuest::Vm { id, order, .. } => (*order, *id),
                AutoGuest::Ct { ctid, order, .. } => (*order, *ctid),
            });
            for g in guests {
                match g {
                    AutoGuest::Vm { id, delay, .. } => {
                        let _ = start_vm(id);
                        if delay > 0 {
                            tokio::time::sleep(Duration::from_secs(delay.min(120) as u64)).await;
                        }
                    }
                    AutoGuest::Ct { name, .. } => {
                        let _ = container_action(&name, "start");
                    }
                }
            }
        }
        "stop" => {
            println!("cero-guests: gracefully shutting down running VMs and containers...");
            let mut guests: Vec<AutoGuest> = Vec::new();
            if let Ok(vms) = list_vms() {
                for vm in vms.into_iter().filter(|v| v.status == "running") {
                    let order = if vm.config.startup_order == 0 { u32::MAX } else { vm.config.startup_order };
                    guests.push(AutoGuest::Vm { id: vm.config.id, order, delay: 0 });
                }
            }
            if let Ok(cts) = list_containers() {
                for ct in cts.into_iter().filter(|c| c.state == "running") {
                    let order = if ct.startup_order == 0 { u32::MAX } else { ct.startup_order };
                    guests.push(AutoGuest::Ct { ctid: ct.ctid, name: ct.name, order });
                }
            }
            guests.sort_by(|a, b| {
                let ka = match a {
                    AutoGuest::Vm { id, order, .. } => (*order, *id),
                    AutoGuest::Ct { ctid, order, .. } => (*order, *ctid),
                };
                let kb = match b {
                    AutoGuest::Vm { id, order, .. } => (*order, *id),
                    AutoGuest::Ct { ctid, order, .. } => (*order, *ctid),
                };
                kb.cmp(&ka)
            });
            for g in guests {
                match g {
                    AutoGuest::Vm { id, .. } => {
                        let _ = qmp_shutdown(id).await;
                    }
                    AutoGuest::Ct { name, .. } => {
                        let _ = container_action(&name, "stop");
                    }
                }
            }
            for _ in 0..30 {
                let any_vm = list_vms().unwrap_or_default().iter().any(|v| v.status == "running");
                if !any_vm {
                    break;
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
        _ => eprintln!("Usage: cero-guests [start|stop]"),
    }
}
