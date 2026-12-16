use std::env;
use std::process::{Command, ExitCode};

use cero_core::auth::list_audit_log;
use cero_core::backup::{create_ct_backup, create_vm_backup, list_backups, restore_backup};
use cero_core::cluster::{list_ha_resources, load_cluster, migrate_ct_to_peer, migrate_vm_to_peer};
use cero_core::kvm::{
    clone_vm, create_snapshot, delete_vm, list_vms, move_vm_disk, qmp_hotplug_memory,
    qmp_hotplug_vcpu, qmp_nbd_export, qmp_nbd_stop, qmp_shutdown, qmp_simple_action, start_vm,
    start_vm_with_incoming, stop_vm,
};
use cero_core::lxc::{
    clone_container, container_action, create_ct_snapshot_named, delete_ct_snapshot,
    list_containers, list_ct_snapshots, resize_ct_disk,
};
use cero_core::raid::list_disks_detailed;
use cero_core::storage_pools::{ensure_remote_pools_mounted, list_pools};
use cero_core::telemetry::collect_telemetry;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_help();
        return ExitCode::SUCCESS;
    }

    let res: Result<(), String> = match args[0].as_str() {
        "status" => {
            let t = collect_telemetry();
            println!(
                "Cero VE v{} | host={} | kernel={} | cpu={:.1}% ({} cores) | mem={}/{} MiB | kvm={}",
                env!("CARGO_PKG_VERSION"),
                t.hostname,
                t.kernel,
                t.cpu_usage_pct,
                t.cpu_cores,
                t.mem_used_bytes / 1_048_576,
                t.mem_total_bytes / 1_048_576,
                t.kvm_available
            );
            Ok(())
        }
        "vm" => handle_vm(&args[1..]).await,
        "ct" => handle_ct(&args[1..]).await,
        "storage" => handle_storage(&args[1..]),
        "backup" => handle_backup(&args[1..]).await,
        "cluster" => {
            if args.get(1).map(String::as_str) == Some("apply-synced") {
                let mounts = ensure_remote_pools_mounted();
                if cero_core::firewall::get_fw_options().enabled {
                    let _ = cero_core::firewall::apply_nftables();
                }
                if !cero_core::sdn::list_vnets().is_empty() {
                    let _ = cero_core::sdn::apply_sdn();
                }
                println!("Applied synced cluster state ({mounts} pool(s) mounted)");
            } else {
                match load_cluster() {
                    Some(c) => {
                        let qs = cero_core::enterprise::quorum_status();
                        println!(
                            "Cluster: {} ({} nodes, quorate={}, corosync={})",
                            c.cluster_name,
                            c.nodes.len(),
                            qs.quorate,
                            qs.corosync_installed
                        );
                        for n in c.nodes {
                            println!("  - {} ({}, {})", n.name, n.role, n.endpoint);
                        }
                    }
                    None => println!("Standalone node (no cluster configured)"),
                }
            }
            Ok(())
        }
        "ha" => {
            let list = list_ha_resources();
            if list.is_empty() {
                println!("No HA resources configured");
            } else {
                println!("{:<6} {:<6} {:<16} {:<10} {:<10} {}", "ID", "TYPE", "OWNER", "STATE", "GROUP", "ENABLED");
                for r in list {
                    println!(
                        "{:<6} {:<6} {:<16} {:<10} {:<10} {}",
                        r.vmid,
                        r.resource_type,
                        if r.owner_node.is_empty() { "-" } else { &r.owner_node },
                        r.desired_state,
                        if r.group.is_empty() { "-" } else { &r.group },
                        r.enabled
                    );
                }
            }
            Ok(())
        }
        "audit" => {
            for ev in list_audit_log(30) {
                println!("{} {:<12} {:<18} {:<16} ok={} {}", ev.ts, ev.user, ev.action, ev.target, ev.ok, ev.detail);
            }
            Ok(())
        }
        other => Err(format!("Unknown command '{other}'. Run 'cero --help'.")),
    };

    match res {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

async fn handle_vm(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("list") | None => {
            println!("{:<6} {:<20} {:<10} {:<8} {:<10} {}", "VMID", "NAME", "STATUS", "CORES", "MEM(MiB)", "STORAGE");
            for v in list_vms()? {
                println!(
                    "{:<6} {:<20} {:<10} {:<8} {:<10} {}",
                    v.config.id, v.config.name, v.status, v.config.cores, v.config.memory_mb, v.config.storage
                );
            }
            Ok(())
        }
        Some("start") => {
            let id = parse_id(args.get(1))?;
            start_vm(id)?;
            println!("Started VM {id}");
            Ok(())
        }
        Some("stop") => {
            let id = parse_id(args.get(1))?;
            stop_vm(id, true)?;
            println!("Stopped VM {id}");
            Ok(())
        }
        Some("shutdown") => {
            let id = parse_id(args.get(1))?;
            qmp_shutdown(id).await?;
            println!("Sent ACPI shutdown to VM {id}");
            Ok(())
        }
        Some(act @ ("pause" | "resume" | "reset" | "hibernate")) => {
            let id = parse_id(args.get(1))?;
            println!("{}", qmp_simple_action(id, act).await?);
            Ok(())
        }
        Some("move-disk") => {
            let id = parse_id(args.get(1))?;
            let dst = args.get(2).ok_or("Usage: cero vm move-disk <vmid> <storage>")?;
            println!("{}", move_vm_disk(id, dst)?);
            Ok(())
        }
        Some("start-incoming") => {
            let id = parse_id(args.get(1))?;
            let port: u16 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(49152);
            start_vm_with_incoming(id, Some(port))?;
            println!("Started VM {id} incoming listener on TCP port {port}");
            Ok(())
        }
        Some("nbd-export") => {
            let id = parse_id(args.get(1))?;
            let port: u16 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(50152);
            let drives: Vec<String> = args.iter().skip(3).cloned().collect();
            qmp_nbd_export(id, port, &drives).await?;
            println!("Exported NBD drives on VM {id} port {port}");
            Ok(())
        }
        Some("nbd-stop") => {
            let id = parse_id(args.get(1))?;
            qmp_nbd_stop(id).await?;
            println!("Stopped NBD server on VM {id}");
            Ok(())
        }
        Some("hotplug") => {
            let id = parse_id(args.get(1))?;
            let kind = args.get(2).map(String::as_str).unwrap_or("");
            let val: u64 = args.get(3).and_then(|s| s.parse().ok()).ok_or("Usage: cero vm hotplug <vmid> <mem|vcpu> <val>")?;
            if kind == "mem" {
                println!("{}", qmp_hotplug_memory(id, val).await?);
            } else if kind == "vcpu" {
                println!("{}", qmp_hotplug_vcpu(id, val as u32).await?);
            } else {
                return Err("Usage: cero vm hotplug <vmid> <mem|vcpu> <val>".into());
            }
            Ok(())
        }
        Some("delete") => {
            let id = parse_id(args.get(1))?;
            delete_vm(id)?;
            println!("Deleted VM {id}");
            Ok(())
        }
        Some("snapshot") => {
            let id = parse_id(args.get(1))?;
            let snap = args.get(2).ok_or("Usage: cero vm snapshot <vmid> <snapname>")?;
            create_snapshot(id, snap)?;
            println!("Created snapshot '{snap}' on VM {id}");
            Ok(())
        }
        Some("clone") => {
            let id = parse_id(args.get(1))?;
            let new_name = args.get(2).ok_or("Usage: cero vm clone <vmid> <new_name> [target_vmid]")?;
            let tid = args.get(3).and_then(|s| s.parse::<u32>().ok());
            let v = clone_vm(id, new_name, tid)?;
            println!("Cloned VM {id} -> {} ({})", v.config.id, v.config.name);
            Ok(())
        }
        Some("migrate") => {
            let id = parse_id(args.get(1))?;
            let node = args.get(2).ok_or("Usage: cero vm migrate <vmid> <node> [--online]")?;
            let online = args.iter().any(|a| a == "--online");
            println!("{}", migrate_vm_to_peer(id, node, online).await?);
            Ok(())
        }
        Some("backup") => {
            let id = parse_id(args.get(1))?;
            let f = create_vm_backup(id).await?;
            println!("Created backup: {f}");
            Ok(())
        }
        _ => Err("Usage: cero vm [list|start|stop|shutdown|pause|resume|reset|hibernate|move-disk|delete|snapshot|clone|migrate|backup]".into()),
    }
}

async fn handle_ct(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("list") | None => {
            println!("{:<20} {:<10} {:<16} {:<8} {}", "NAME", "STATE", "IPV4", "CORES", "MEM(MiB)");
            for c in list_containers()? {
                println!("{:<20} {:<10} {:<16} {:<8} {}", c.name, c.state, c.ipv4, c.cores, c.memory_max_mb);
            }
            Ok(())
        }
        Some(act @ ("start" | "stop" | "reboot" | "kill" | "destroy" | "delete")) => {
            let name = args.get(1).ok_or("Missing container name")?;
            let real_act = if act == "delete" { "destroy" } else { act };
            container_action(name, real_act)?;
            println!("CT '{name}' {real_act} ok");
            Ok(())
        }
        Some("snapshot") => {
            let name = args.get(1).ok_or("Usage: cero ct snapshot <name> [list|create <snap>|delete <snap>]")?;
            match args.get(2).map(String::as_str) {
                None | Some("list") => {
                    for s in list_ct_snapshots(name) {
                        println!("{s}");
                    }
                    Ok(())
                }
                Some("delete") => {
                    let sid = args.get(3).ok_or("Usage: cero ct snapshot <name> delete <snap>")?;
                    delete_ct_snapshot(name, sid)?;
                    println!("Deleted snapshot '{sid}' on CT '{name}'");
                    Ok(())
                }
                Some("create") => {
                    let sid = args.get(3).map(String::as_str);
                    create_ct_snapshot_named(name, sid)?;
                    println!("Created snapshot on CT '{name}'");
                    Ok(())
                }
                Some(sid) => {
                    create_ct_snapshot_named(name, Some(sid))?;
                    println!("Created snapshot '{sid}' on CT '{name}'");
                    Ok(())
                }
            }
        }
        Some("enter") => {
            let name = args.get(1).ok_or("Usage: cero ct enter <name>")?;
            let st = Command::new("lxc-attach")
                .args(["-n", name])
                .status()
                .map_err(|e| format!("lxc-attach failed: {e}"))?;
            if !st.success() {
                return Err("lxc-attach exited with error".into());
            }
            Ok(())
        }
        Some("resize") => {
            let name = args.get(1).ok_or("Usage: cero ct resize <name> <+GB>")?;
            let gb: u64 = args
                .get(2)
                .and_then(|s| s.trim_start_matches('+').parse().ok())
                .ok_or("Invalid GB value")?;
            println!("{}", resize_ct_disk(name, gb)?);
            Ok(())
        }
        Some("clone") => {
            let src = args.get(1).ok_or("Usage: cero ct clone <src> <dst>")?;
            let dst = args.get(2).ok_or("Usage: cero ct clone <src> <dst>")?;
            println!("{}", clone_container(src, dst)?);
            Ok(())
        }
        Some("migrate") => {
            let name = args.get(1).ok_or("Usage: cero ct migrate <name> <node>")?;
            let node = args.get(2).ok_or("Usage: cero ct migrate <name> <node>")?;
            println!("{}", migrate_ct_to_peer(name, node, true).await?);
            Ok(())
        }
        Some("backup") => {
            let name = args.get(1).ok_or("Missing container name")?;
            let f = create_ct_backup(name).await?;
            println!("Created CT backup: {f}");
            Ok(())
        }
        _ => Err("Usage: cero ct [list|start|stop|reboot|enter|resize|clone|backup|destroy]".into()),
    }
}

fn handle_storage(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("disks") => {
            println!("{:<12} {:<8} {:<8} {:<20} {}", "DEVICE", "SIZE", "FSTYPE", "MODEL", "MOUNT");
            for d in list_disks_detailed() {
                println!("{:<12} {:<8} {:<8} {:<20} {}", d.path, d.size, d.fstype, d.model, d.mountpoint);
            }
            Ok(())
        }
        Some("sync-mounts") => {
            let n = ensure_remote_pools_mounted();
            println!("Mounted {n} remote storage pool(s)");
            Ok(())
        }
        _ => {
            println!("{:<14} {:<8} {:<28} {}", "POOL", "TYPE", "MOUNTPOINT", "USED/TOTAL(GiB)");
            for p in list_pools() {
                println!(
                    "{:<14} {:<8} {:<28} {:.1}/{:.1}",
                    p.id,
                    p.kind,
                    p.mountpoint,
                    p.used_bytes as f64 / 1073741824.0,
                    p.total_bytes as f64 / 1073741824.0
                );
            }
            Ok(())
        }
    }
}

async fn handle_backup(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("restore") => {
            let archive = args.get(1).ok_or("Usage: cero backup restore <filename>")?;
            println!("{}", restore_backup(archive).await?);
            Ok(())
        }
        _ => {
            for b in list_backups()? {
                println!("{:<52} {:.1} MiB", b.name, b.size_bytes as f64 / 1_048_576.0);
            }
            Ok(())
        }
    }
}

fn parse_id(raw: Option<&String>) -> Result<u32, String> {
    raw.and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| "Missing or invalid numeric VMID".into())
}

fn print_help() {
    println!(
        "cero v{} - Official Cero VE Administration CLI (replaces qm/pct/pvesm/pvecm)\n\n\
         Commands:\n\
         \x20 cero status\n\
         \x20 cero vm [list|start|stop|shutdown|pause|resume|reset|hibernate|move-disk|delete|snapshot|clone|migrate|backup] ...\n\
         \x20 cero ct [list|start|stop|reboot|enter|resize|clone|snapshot|migrate|backup|delete] ...\n\
         \x20 cero storage [list|disks|sync-mounts]\n\
         \x20 cero backup [list|restore <archive>]\n\
         \x20 cero cluster [status|apply-synced]\n\
         \x20 cero ha status",
        env!("CARGO_PKG_VERSION")
    );
}
