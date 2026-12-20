use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::auth::{random_hex, write_secret_file};
use crate::kvm::{create_vm, delete_vm, get_vm_config, guest_id_in_use, list_vms, next_vm_id, vm_disk_path_for, CreateVmRequest};

const ESXI_SOURCES_FILE: &str = "/etc/cero-ve/esxi-sources.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EsxiSource {
    pub name: String,
    pub host: String,
    #[serde(default = "default_esxi_port")]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default = "default_true")]
    pub insecure_tls: bool,
    #[serde(default)]
    pub ca_cert_path: String,
    #[serde(default)]
    pub datastore_path: String,
}

fn default_esxi_port() -> u16 { 443 }
fn default_true() -> bool { true }

#[derive(Debug, Clone, Serialize)]
pub struct EsxiSourceView {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub has_password: bool,
    pub insecure_tls: bool,
    pub ca_cert_path: String,
    pub datastore_path: String,
}

#[derive(Debug, Deserialize)]
pub struct UpsertEsxiSourceRequest {
    pub name: String,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub insecure_tls: Option<bool>,
    pub ca_cert_path: Option<String>,
    pub datastore_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EsxiVmSummary {
    pub name: String,
    pub vcpus: u32,
    pub memory_mb: u64,
    pub guest_os: String,
    pub vmx_path: String,
    pub disks: Vec<String>,
    pub source_mode: String, // "local" | "soap"
}

#[derive(Debug, Deserialize)]
pub struct ImportEsxiVmRequest {
    pub vmx_path: String,
    pub disk_path: Option<String>,
    pub name: Option<String>,
    pub vmid: Option<u32>,
    pub storage: Option<String>,
    pub cores: Option<u32>,
    pub memory_mb: Option<u64>,
}

fn sanitize_id(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 64 || !s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) || s.starts_with('-') || s.starts_with('.') {
        return Err("Invalid ESXi source name (use letters, digits, -, _, .)".into());
    }
    Ok(s.to_string())
}

fn validate_host(raw: &str) -> Result<String, String> {
    let h = raw.trim();
    if h.is_empty() || h.starts_with('-') || h.contains('/') || h.contains("://") || h.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid ESXi host (use IP or hostname without scheme)".into());
    }
    Ok(h.to_string())
}

fn load_sources() -> Vec<EsxiSource> {
    fs::read_to_string(ESXI_SOURCES_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_sources(items: &[EsxiSource]) -> Result<(), String> {
    let data = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    write_secret_file(Path::new(ESXI_SOURCES_FILE), &data)
}

pub fn list_esxi_sources() -> Vec<EsxiSourceView> {
    load_sources()
        .into_iter()
        .map(|s| EsxiSourceView {
            name: s.name,
            host: s.host,
            port: s.port,
            username: s.username,
            has_password: !s.password.is_empty(),
            insecure_tls: s.insecure_tls,
            ca_cert_path: s.ca_cert_path,
            datastore_path: s.datastore_path,
        })
        .collect()
}

pub fn upsert_esxi_source(req: UpsertEsxiSourceRequest) -> Result<EsxiSourceView, String> {
    let name = sanitize_id(&req.name)?;
    let ds = req.datastore_path.unwrap_or_default().trim().to_string();
    let host_raw = req.host.trim();
    let host = if !ds.is_empty() && host_raw.is_empty() {
        "local".to_string()
    } else {
        validate_host(host_raw)?
    };
    if !ds.is_empty() && (!ds.starts_with('/') || ds.contains("..") || ds.starts_with('-')) {
        return Err("Local datastore_path must be an absolute path without '..'".into());
    }
    let mut items = load_sources();
    let prev_pass = items.iter().find(|s| s.name == name).map(|s| s.password.clone()).unwrap_or_default();
    let password = match req.password {
        Some(p) if !p.is_empty() => p,
        _ => prev_pass,
    };
    let ca_cert_path = crate::auth::validate_ca_cert_path(req.ca_cert_path.as_deref().unwrap_or(""))?;
    let entry = EsxiSource {
        name: name.clone(),
        host,
        port: req.port.unwrap_or(443).max(1),
        username: req.username.unwrap_or_default().trim().to_string(),
        password,
        insecure_tls: if !ca_cert_path.is_empty() { false } else { req.insecure_tls.unwrap_or(true) },
        ca_cert_path,
        datastore_path: ds,
    };
    items.retain(|s| s.name != name);
    items.push(entry.clone());
    save_sources(&items)?;
    Ok(EsxiSourceView {
        name: entry.name,
        host: entry.host,
        port: entry.port,
        username: entry.username,
        has_password: !entry.password.is_empty(),
        insecure_tls: entry.insecure_tls,
        ca_cert_path: entry.ca_cert_path,
        datastore_path: entry.datastore_path,
    })
}

pub fn delete_esxi_source(name: &str) -> Result<(), String> {
    let clean = sanitize_id(name)?;
    let mut items = load_sources();
    let before = items.len();
    items.retain(|s| s.name != clean);
    if items.len() == before {
        return Err(format!("ESXi source '{clean}' not found"));
    }
    save_sources(&items)
}

pub fn parse_vmx(content: &str, vmx_path: &str) -> EsxiVmSummary {
    let mut kv: HashMap<String, String> = HashMap::new();
    for line in content.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') { continue; }
        if let Some((k, v)) = t.split_once('=') {
            let val = v.trim().trim_matches('"').to_string();
            kv.insert(k.trim().to_ascii_lowercase(), val);
        }
    }
    let fallback_name = Path::new(vmx_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("esxi-vm")
        .to_string();
    let name = kv.get("displayname").filter(|s| !s.is_empty()).cloned().unwrap_or(fallback_name);
    let vcpus = kv.get("numvcpus").and_then(|s| s.parse::<u32>().ok()).unwrap_or(2).max(1);
    let memory_mb = kv.get("memsize").and_then(|s| s.parse::<u64>().ok()).unwrap_or(2048).max(256);
    let guest_os = kv.get("guestos").cloned().unwrap_or_default();
    let mut disk_keys: Vec<_> = kv
        .iter()
        .filter(|(k, v)| {
            k.ends_with(".filename")
                && (k.starts_with("scsi") || k.starts_with("sata") || k.starts_with("ide") || k.starts_with("nvme"))
                && v.to_ascii_lowercase().ends_with(".vmdk")
                && !v.contains("..")
        })
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    disk_keys.sort_by(|a, b| a.0.cmp(&b.0));
    let disks = disk_keys.into_iter().map(|(_, v)| v).collect();
    EsxiVmSummary {
        name,
        vcpus,
        memory_mb,
        guest_os,
        vmx_path: vmx_path.to_string(),
        disks,
        source_mode: "local".into(),
    }
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn xml_tag_text(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let open_attr = format!("<{tag} ");
    let close = format!("</{tag}>");
    let start = if let Some(p) = block.find(&open) {
        p + open.len()
    } else if let Some(p) = block.find(&open_attr) {
        p + block[p..].find('>')? + 1
    } else {
        return None;
    };
    let end = block[start..].find(&close)?;
    Some(xml_unescape(block[start..start + end].trim()))
}

pub fn parse_esxi_soap_vms(xml: &str) -> Vec<EsxiVmSummary> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(pos) = rest.find("<objects>") {
        let after = &rest[pos + 9..];
        let Some(end) = after.find("</objects>") else { break; };
        let obj = &after[..end];
        rest = &after[end + 10..];
        let mut props: HashMap<String, String> = HashMap::new();
        let mut p_rest = obj;
        while let Some(ps) = p_rest.find("<propSet>") {
            let p_after = &p_rest[ps + 9..];
            let Some(pe) = p_after.find("</propSet>") else { break; };
            let p_blk = &p_after[..pe];
            p_rest = &p_after[pe + 10..];
            if let (Some(k), Some(v)) = (xml_tag_text(p_blk, "name"), xml_tag_text(p_blk, "val")) {
                props.insert(k, v);
            }
        }
        let name = props.get("name").cloned().unwrap_or_default();
        let vmx_path = props.get("config.files.vmPathName").cloned().unwrap_or_default();
        if name.is_empty() && vmx_path.is_empty() { continue; }
        let vcpus = props.get("config.hardware.numCPU").and_then(|s| s.parse::<u32>().ok()).unwrap_or(2).max(1);
        let memory_mb = props.get("config.hardware.memoryMB").and_then(|s| s.parse::<u64>().ok()).unwrap_or(2048).max(256);
        let guest_os = props.get("config.guestFullName").cloned().unwrap_or_default();
        out.push(EsxiVmSummary {
            name: if name.is_empty() { "esxi-vm".into() } else { name },
            vcpus,
            memory_mb,
            guest_os,
            vmx_path,
            disks: Vec::new(),
            source_mode: "soap".into(),
        });
    }
    out
}

fn scan_local_vmx(root: &Path, depth: u8, out: &mut Vec<EsxiVmSummary>) {
    if depth > 2 { return; }
    let Ok(rd) = fs::read_dir(root) else { return; };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            scan_local_vmx(&p, depth + 1, out);
        } else if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("vmx")) {
            if let Ok(content) = fs::read_to_string(&p) {
                let ps = p.to_string_lossy().to_string();
                let mut vm = parse_vmx(&content, &ps);
                let dir = p.parent().unwrap_or(root);
                vm.disks = vm
                    .disks
                    .into_iter()
                    .map(|d| if d.starts_with('/') { d } else { dir.join(d).to_string_lossy().to_string() })
                    .collect();
                out.push(vm);
            }
        }
    }
}

async fn esxi_soap_post(src: &EsxiSource, cookie_jar: &Path, body: &str, use_cookie: bool) -> Result<String, String> {
    let url = format!("https://{}:{}/sdk", src.host, src.port);
    let mut cmd = Command::new("curl");
    cmd.args(["-fsS", "--max-time", "20", "-X", "POST", "-H", "Content-Type: text/xml; charset=utf-8", "-H", "SOAPAction: \"urn:vim25/6.5\""]);
    let ca = src.ca_cert_path.trim();
    if !ca.is_empty() {
        if !Path::new(ca).is_file() {
            return Err(format!("ESXi CA certificate file not found: {ca}"));
        }
        cmd.args(["--cacert", ca]);
    } else if src.insecure_tls {
        cmd.arg("-k");
    }
    if use_cookie {
        cmd.args(["-b", &cookie_jar.to_string_lossy()]);
    } else {
        cmd.args(["-c", &cookie_jar.to_string_lossy()]);
    }
    cmd.args(["--data-binary", "@-", &url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("curl spawn failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(body.as_bytes()).await;
    }
    let out = child.wait_with_output().await.map_err(|e| format!("ESXi SOAP failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

async fn soap_login(src: &EsxiSource, cookie_jar: &Path) -> Result<(String, String), String> {
    let sc_body = r#"<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:vim25"><soapenv:Body><urn:RetrieveServiceContent><urn:_this type="ServiceInstance">ServiceInstance</urn:_this></urn:RetrieveServiceContent></soapenv:Body></soapenv:Envelope>"#;
    let sc_xml = esxi_soap_post(src, cookie_jar, sc_body, false).await?;
    let session_mgr = xml_tag_text(&sc_xml, "sessionManager").ok_or_else(|| "ESXi SOAP missing sessionManager".to_string())?;
    let view_mgr = xml_tag_text(&sc_xml, "viewManager").ok_or_else(|| "ESXi SOAP missing viewManager".to_string())?;
    let prop_col = xml_tag_text(&sc_xml, "propertyCollector").ok_or_else(|| "ESXi SOAP missing propertyCollector".to_string())?;
    let root_folder = xml_tag_text(&sc_xml, "rootFolder").ok_or_else(|| "ESXi SOAP missing rootFolder".to_string())?;
    let login_body = format!(
        r#"<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:vim25"><soapenv:Body><urn:Login><urn:_this type="SessionManager">{}</urn:_this><urn:userName>{}</urn:userName><urn:password>{}</urn:password></urn:Login></soapenv:Body></soapenv:Envelope>"#,
        xml_escape(&session_mgr),
        xml_escape(&src.username),
        xml_escape(&src.password)
    );
    let _ = esxi_soap_post(src, cookie_jar, &login_body, false).await?;
    let cv_body = format!(
        r#"<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:vim25"><soapenv:Body><urn:CreateContainerView><urn:_this type="ViewManager">{}</urn:_this><urn:container type="Folder">{}</urn:container><urn:type>VirtualMachine</urn:type><urn:recursive>true</urn:recursive></urn:CreateContainerView></soapenv:Body></soapenv:Envelope>"#,
        xml_escape(&view_mgr),
        xml_escape(&root_folder)
    );
    let cv_xml = esxi_soap_post(src, cookie_jar, &cv_body, true).await?;
    let view_id = xml_tag_text(&cv_xml, "returnval").ok_or_else(|| "ESXi SOAP missing ContainerView".to_string())?;
    let rp_body = format!(
        r#"<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:vim25"><soapenv:Body><urn:RetrievePropertiesEx><urn:_this type="PropertyCollector">{}</urn:_this><urn:specSet><urn:propSet><urn:type>VirtualMachine</urn:type><urn:pathSet>name</urn:pathSet><urn:pathSet>config.hardware.numCPU</urn:pathSet><urn:pathSet>config.hardware.memoryMB</urn:pathSet><urn:pathSet>config.guestFullName</urn:pathSet><urn:pathSet>config.files.vmPathName</urn:pathSet></urn:propSet><urn:objectSet><urn:obj type="ContainerView">{}</urn:obj><urn:skip>true</urn:skip><urn:selectSet xsi:type="TraversalSpec" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><urn:name>t</urn:name><urn:type>ContainerView</urn:type><urn:path>view</urn:path><urn:skip>false</urn:skip></urn:selectSet></urn:objectSet></urn:specSet><urn:options/></urn:RetrievePropertiesEx></soapenv:Body></soapenv:Envelope>"#,
        xml_escape(&prop_col),
        xml_escape(&view_id)
    );
    let rp_xml = esxi_soap_post(src, cookie_jar, &rp_body, true).await?;
    let logout_body = format!(
        r#"<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:vim25"><soapenv:Body><urn:Logout><urn:_this type="SessionManager">{}</urn:_this></urn:Logout></soapenv:Body></soapenv:Envelope>"#,
        xml_escape(&session_mgr)
    );
    Ok((rp_xml, logout_body))
}

pub async fn list_esxi_vms(source_name: &str) -> Result<Vec<EsxiVmSummary>, String> {
    let clean = sanitize_id(source_name)?;
    let src = load_sources().into_iter().find(|s| s.name == clean).ok_or_else(|| format!("ESXi source '{clean}' not found"))?;
    if !src.datastore_path.is_empty() {
        let root = Path::new(&src.datastore_path);
        if !root.exists() {
            return Err(format!("Local datastore_path not found: {}", src.datastore_path));
        }
        let mut vms = Vec::new();
        scan_local_vmx(root, 0, &mut vms);
        return Ok(vms);
    }
    if src.username.is_empty() || src.password.is_empty() {
        return Err("ESXi username and password are required for SOAP discovery (or set local datastore_path)".into());
    }
    let jar = PathBuf::from(format!("/run/cero-esxi-{}.cookie", random_hex(8)));
    let _ = fs::write(&jar, "");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&jar, fs::Permissions::from_mode(0o600));
    }
    let res = soap_login(&src, &jar).await;
    if let Ok((_, ref logout_body)) = res {
        let _ = esxi_soap_post(&src, &jar, logout_body, true).await;
    }
    let _ = fs::remove_file(&jar);
    let (xml, _) = res?;
    Ok(parse_esxi_soap_vms(&xml))
}

fn infer_os_type(guest_os: &str) -> &'static str {
    let g = guest_os.to_ascii_lowercase();
    if g.contains("windows") || g.contains("win11") || g.contains("win10") || g.contains("win20") {
        "win11"
    } else {
        "l26"
    }
}

pub async fn import_esxi_vm(source_name: &str, req: ImportEsxiVmRequest) -> Result<u32, String> {
    let clean = sanitize_id(source_name)?;
    let src = load_sources().into_iter().find(|s| s.name == clean).ok_or_else(|| format!("ESXi source '{clean}' not found"))?;
    let vmx_raw = req.vmx_path.trim();
    if vmx_raw.contains("..") || vmx_raw.starts_with('-') {
        return Err("Invalid vmx_path".into());
    }
    let disk_path = if !src.datastore_path.is_empty() {
        let base = Path::new(&src.datastore_path).canonicalize().map_err(|e| format!("Invalid datastore_path: {e}"))?;
        let explicit = req.disk_path.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let picked = if let Some(dp) = explicit {
            PathBuf::from(dp)
        } else {
            let vmx_p = Path::new(vmx_raw).canonicalize().map_err(|e| format!("VMX not found: {e}"))?;
            if !vmx_p.starts_with(&base) {
                return Err("VMX path escapes configured datastore_path".into());
            }
            let content = fs::read_to_string(&vmx_p).map_err(|e| format!("Failed reading VMX: {e}"))?;
            let meta = parse_vmx(&content, vmx_raw);
            let first = meta.disks.first().ok_or_else(|| "No .vmdk disk found in .vmx".to_string())?;
            let dp = if first.starts_with('/') { PathBuf::from(first) } else { vmx_p.parent().unwrap_or(&base).join(first) };
            dp
        };
        let canon = picked.canonicalize().map_err(|e| format!("VMDK not found: {e}"))?;
        if !canon.starts_with(&base) {
            return Err("Disk path escapes configured datastore_path".into());
        }
        canon.to_string_lossy().to_string()
    } else {
        return Err("Remote ESXi streaming import requires mounting the datastore locally (NFS/SMB) or setting datastore_path with local .vmx/.vmdk access".into());
    };
    let meta = if Path::new(vmx_raw).exists() {
        fs::read_to_string(vmx_raw).ok().map(|c| parse_vmx(&c, vmx_raw))
    } else {
        None
    };
    let existing = list_vms()?;
    let new_id = req.vmid.unwrap_or_else(|| next_vm_id(&existing));
    if let Some(owner) = guest_id_in_use(new_id) {
        return Err(format!("Guest ID {new_id} is already used by {owner}"));
    }
    let vm_name = req.name.as_deref().map(str::trim).filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| meta.as_ref().map(|m| m.name.clone()))
        .unwrap_or_else(|| format!("esxi-vm-{new_id}"));
    let cores = req.cores.or_else(|| meta.as_ref().map(|m| m.vcpus)).unwrap_or(2).max(1);
    let memory_mb = req.memory_mb.or_else(|| meta.as_ref().map(|m| m.memory_mb)).unwrap_or(2048).max(256);
    let os_type = meta.as_ref().map(|m| infer_os_type(&m.guest_os)).unwrap_or("l26").to_string();
    let storage = req.storage.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("local").to_string();
    let info_out = Command::new("qemu-img")
        .args(["info", "--output=json", &disk_path])
        .output()
        .await
        .map_err(|e| format!("qemu-img info failed: {e}"))?;
    let vbytes = if info_out.status.success() {
        serde_json::from_slice::<serde_json::Value>(&info_out.stdout)
            .ok()
            .and_then(|v| v.get("virtual-size").and_then(|x| x.as_u64()))
            .unwrap_or(0)
    } else {
        0
    };
    let disk_gb = vbytes.div_ceil(1024 * 1024 * 1024).max(1);
    create_vm(CreateVmRequest {
        id: Some(new_id),
        name: vm_name,
        sockets: Some(1),
        cores,
        cpu_type: Some("host".into()),
        memory_mb,
        balloon_min_mb: None,
        numa: None,
        cpu_limit: None,
        cpu_units: None,
        disk_gb,
        storage: Some(storage.clone()),
        disk_bus: Some("scsi".into()),
        iso: None,
        bridge: Some("vmbr0".into()),
        net_mode: None,
        vlan: None,
        net0_rate_mbps: None,
        bios: Some("seabios".into()),
        display: None,
        machine: None,
        onboot: Some(false),
        tpm2: None,
        agent: None,
        disk_cache: None,
        iothread: None,
        nic_model: Some("virtio".into()),
        mac_addr: None,
        startup_order: None,
        startup_delay: None,
        tags: Some(vec!["esxi-import".into()]),
        os_type: Some(os_type),
        secure_boot: None,
        protection: None,
        rng: None,
        tablet: None,
        localtime: None,
        hookscript: None,
    })?;
    let convert_res: Result<(), String> = async {
        let cfg = get_vm_config(new_id)?;
        if !cfg.volume_uri.is_empty() {
            let out = Command::new("qemu-img")
                .args(["convert", "-n", "-f", "vmdk", "-O", "raw", &disk_path, &cfg.volume_uri])
                .output()
                .await
                .map_err(|e| format!("qemu-img convert failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
        } else {
            let dst = vm_disk_path_for(new_id, &storage);
            if let Some(parent) = dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let out = Command::new("qemu-img")
                .args(["convert", "-f", "vmdk", "-O", "qcow2", &disk_path, &dst.to_string_lossy()])
                .output()
                .await
                .map_err(|e| format!("qemu-img convert failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
        }
        Ok(())
    }.await;
    if let Err(e) = convert_res {
        let _ = delete_vm(new_id);
        return Err(e);
    }
    Ok(new_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_vmx_extracts_specs_and_vmdk() {
        let vmx = r#"
displayName = "Ubuntu-App"
numvcpus = "4"
memsize = "8192"
guestOS = "ubuntu-64"
scsi0:0.fileName = "ubuntu-app.vmdk"
ide1:0.fileName = "auto detect"
scsi0:1.fileName = "../escape.vmdk"
"#;
        let vm = parse_vmx(vmx, "/mnt/esxi/ubuntu-app/ubuntu-app.vmx");
        assert_eq!(vm.name, "Ubuntu-App");
        assert_eq!(vm.vcpus, 4);
        assert_eq!(vm.memory_mb, 8192);
        assert_eq!(vm.guest_os, "ubuntu-64");
        assert_eq!(vm.disks, vec!["ubuntu-app.vmdk".to_string()]);
    }

    #[test]
    fn parse_esxi_soap_vms_extracts_inventory() {
        let xml = r#"
<soapenv:Body><RetrievePropertiesExResponse><returnval><objects>
  <obj type="VirtualMachine">1</obj>
  <propSet><name>name</name><val>Win2022-AD</val></propSet>
  <propSet><name>config.hardware.numCPU</name><val>8</val></propSet>
  <propSet><name>config.hardware.memoryMB</name><val>16384</val></propSet>
  <propSet><name>config.guestFullName</name><val>Microsoft Windows Server 2022</val></propSet>
  <propSet><name>config.files.vmPathName</name><val>[datastore1] Win2022-AD/Win2022-AD.vmx</val></propSet>
</objects></returnval></RetrievePropertiesExResponse></soapenv:Body>"#;
        let vms = parse_esxi_soap_vms(xml);
        assert_eq!(vms.len(), 1);
        assert_eq!(vms[0].name, "Win2022-AD");
        assert_eq!(vms[0].vcpus, 8);
        assert_eq!(vms[0].memory_mb, 16384);
        assert_eq!(vms[0].source_mode, "soap");
        assert_eq!(infer_os_type(&vms[0].guest_os), "win11");
    }

    #[test]
    fn esxi_source_validation_rejects_bad_host_and_name() {
        assert!(sanitize_id("../bad").is_err());
        assert!(sanitize_id("-flag").is_err());
        assert!(sanitize_id("esxi-lab01").is_ok());
        assert!(validate_host("https://10.0.0.5").is_err());
        assert!(validate_host("--evil").is_err());
        assert!(validate_host("10.0.0.5").is_ok());
    }
}
