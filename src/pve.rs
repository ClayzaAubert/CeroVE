use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClusterResource {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub node: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vmid: Option<u32>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maxcpu: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mem: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maxmem: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disk: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maxdisk: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uptime: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugintype: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DemoActionRequest {
    pub id: String,
    pub action: String,
}

#[derive(Debug, Deserialize)]
pub struct DemoCreateRequest {
    #[serde(rename = "type")]
    pub kind: String,
    pub node: String,
    pub vmid: u32,
    pub name: String,
    pub cores: u32,
    pub memory_mb: u64,
    pub disk_gb: u64,
}

const GIB: u64 = 1024 * 1024 * 1024;
const MIB: u64 = 1024 * 1024;

pub fn seed_demo_resources() -> Vec<ClusterResource> {
    vec![
        ClusterResource {
            id: "node/cero-node-01".into(),
            kind: "node".into(),
            node: "cero-node-01".into(),
            name: None,
            vmid: None,
            status: "online".into(),
            cpu: Some(0.16),
            maxcpu: Some(16),
            mem: Some(14 * GIB),
            maxmem: Some(64 * GIB),
            disk: Some(160 * GIB),
            maxdisk: Some(1000 * GIB),
            uptime: Some(412800),
            storage: None,
            plugintype: None,
            content: None,
        },
        ClusterResource {
            id: "qemu/100".into(),
            kind: "qemu".into(),
            node: "cero-node-01".into(),
            name: Some("app-backend".into()),
            vmid: Some(100),
            status: "running".into(),
            cpu: Some(0.22),
            maxcpu: Some(4),
            mem: Some(5 * GIB),
            maxmem: Some(8 * GIB),
            disk: Some(32 * GIB),
            maxdisk: Some(80 * GIB),
            uptime: Some(215400),
            storage: None,
            plugintype: None,
            content: None,
        },
        ClusterResource {
            id: "qemu/101".into(),
            kind: "qemu".into(),
            node: "cero-node-01".into(),
            name: Some("db-postgres".into()),
            vmid: Some(101),
            status: "running".into(),
            cpu: Some(0.11),
            maxcpu: Some(4),
            mem: Some(6 * GIB),
            maxmem: Some(16 * GIB),
            disk: Some(64 * GIB),
            maxdisk: Some(200 * GIB),
            uptime: Some(215300),
            storage: None,
            plugintype: None,
            content: None,
        },
        ClusterResource {
            id: "lxc/200".into(),
            kind: "lxc".into(),
            node: "cero-node-01".into(),
            name: Some("web-proxy".into()),
            vmid: Some(200),
            status: "running".into(),
            cpu: Some(0.03),
            maxcpu: Some(2),
            mem: Some(420 * MIB),
            maxmem: Some(2 * GIB),
            disk: Some(4 * GIB),
            maxdisk: Some(20 * GIB),
            uptime: Some(412000),
            storage: None,
            plugintype: None,
            content: None,
        },
        ClusterResource {
            id: "lxc/201".into(),
            kind: "lxc".into(),
            node: "cero-node-01".into(),
            name: Some("staging-worker".into()),
            vmid: Some(201),
            status: "stopped".into(),
            cpu: Some(0.0),
            maxcpu: Some(2),
            mem: Some(0),
            maxmem: Some(4 * GIB),
            disk: Some(6 * GIB),
            maxdisk: Some(40 * GIB),
            uptime: Some(0),
            storage: None,
            plugintype: None,
            content: None,
        },
        ClusterResource {
            id: "storage/cero-node-01/local-lvm".into(),
            kind: "storage".into(),
            node: "cero-node-01".into(),
            name: None,
            vmid: None,
            status: "available".into(),
            cpu: None,
            maxcpu: None,
            mem: None,
            maxmem: None,
            disk: Some(106 * GIB),
            maxdisk: Some(800 * GIB),
            uptime: None,
            storage: Some("local-lvm".into()),
            plugintype: Some("lvmthin".into()),
            content: Some("images,rootdir".into()),
        },
        ClusterResource {
            id: "storage/cero-node-01/local".into(),
            kind: "storage".into(),
            node: "cero-node-01".into(),
            name: None,
            vmid: None,
            status: "available".into(),
            cpu: None,
            maxcpu: None,
            mem: None,
            maxmem: None,
            disk: Some(28 * GIB),
            maxdisk: Some(100 * GIB),
            uptime: None,
            storage: Some("local".into()),
            plugintype: Some("dir".into()),
            content: Some("iso,vztmpl,backup".into()),
        },
    ]
}

pub fn apply_demo_action(resources: &mut [ClusterResource], id: &str, action: &str) -> Result<(), &'static str> {
    let item = resources
        .iter_mut()
        .find(|r| r.id == id)
        .ok_or("Resource tidak ditemukan")?;

    match action {
        "start" | "reboot" => {
            item.status = "running".into();
            item.cpu = Some(0.08);
            item.mem = Some(item.maxmem.unwrap_or(2 * GIB) / 4);
            item.uptime = Some(60);
            Ok(())
        }
        "shutdown" | "stop" => {
            item.status = "stopped".into();
            item.cpu = Some(0.0);
            item.mem = Some(0);
            item.uptime = Some(0);
            Ok(())
        }
        _ => Err("Aksi tidak valid"),
    }
}

pub fn create_demo_workload(
    resources: &mut Vec<ClusterResource>,
    req: DemoCreateRequest,
) -> Result<ClusterResource, &'static str> {
    if req.name.trim().is_empty() {
        return Err("Nama VM/Container wajib diisi");
    }
    if req.kind != "qemu" && req.kind != "lxc" {
        return Err("Jenis harus qemu atau lxc");
    }
    if resources.iter().any(|r| r.vmid == Some(req.vmid)) {
        return Err("VMID sudah digunakan");
    }

    let created = ClusterResource {
        id: format!("{}/{}", req.kind, req.vmid),
        kind: req.kind,
        node: req.node,
        name: Some(req.name.trim().to_string()),
        vmid: Some(req.vmid),
        status: "running".into(),
        cpu: Some(0.05),
        maxcpu: Some(req.cores),
        mem: Some((req.memory_mb * MIB) / 4),
        maxmem: Some(req.memory_mb * MIB),
        disk: Some(2 * GIB),
        maxdisk: Some(req.disk_gb * GIB),
        uptime: Some(5),
        storage: None,
        plugintype: None,
        content: None,
    };
    resources.push(created.clone());
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_power_actions_update_state() {
        let mut res = seed_demo_resources();
        apply_demo_action(&mut res, "lxc/201", "start").unwrap();
        let item = res.iter().find(|r| r.id == "lxc/201").unwrap();
        assert_eq!(item.status, "running");

        apply_demo_action(&mut res, "lxc/201", "stop").unwrap();
        let item = res.iter().find(|r| r.id == "lxc/201").unwrap();
        assert_eq!(item.status, "stopped");
    }

    #[test]
    fn demo_create_rejects_duplicate_vmid() {
        let mut res = seed_demo_resources();
        let err = create_demo_workload(
            &mut res,
            DemoCreateRequest {
                kind: "qemu".into(),
                node: "cero-node-01".into(),
                vmid: 100,
                name: "dup".into(),
                cores: 2,
                memory_mb: 2048,
                disk_gb: 20,
            },
        );
        assert!(err.is_err());
    }
}
