// Proxmox-style single-property / per-row editor modal

import { $, api, esc, flash, formatBytes, getCpuModelOptions, state, syncCtNetModeFields, syncVmNetModeFields } from "./core.js";

const NIC_MODELS = ["virtio", "e1000", "vmxnet3", "rtl8139"];

const opt = (val, label, cur) => `<option value="${esc(val)}" ${String(val) === String(cur) ? "selected" : ""}>${esc(label)}</option>`;
const fg = (lbl, ctrl, wide = false) => `<div class="field-group" style="margin:0;${wide ? "grid-column:1 / -1;" : ""}"><label>${esc(lbl)}</label>${ctrl}</div>`;
const ynSel = (name, cur, yLbl = "Yes", nLbl = "No") => `<select name="${name}">${opt("1", yLbl, cur ? "1" : "0")}${opt("0", nLbl, cur ? "1" : "0")}</select>`;

function buildVmHwEditor(vm, key) {
  const bridges = state.telemetry?.bridges || ["vmbr0"];
  const cpus = getCpuModelOptions(vm.cpu_type);
  if (key === "mem") {
    return ["Edit: Memory", [
      fg("Memory (MiB)", `<input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" required />`),
      fg("Minimum Memory / Balloon (MiB)", `<input name="balloon_min_mb" type="number" min="0" step="128" value="${vm.balloon_min_mb || 0}" />`),
      fg("NUMA", ynSel("numa", vm.numa, "Enabled", "Disabled")),
    ].join("")];
  }
  if (key === "cpu") {
    return ["Edit: Processors", [
      fg("Sockets", `<input name="sockets" type="number" min="1" max="4" value="${vm.sockets || 1}" required />`),
      fg("Cores", `<input name="cores" type="number" min="1" max="128" value="${vm.cores}" required />`),
      fg("CPU Type", `<select name="cpu_type">${cpus.map((c) => opt(c, c, vm.cpu_type)).join("")}</select>`),
      fg("CPU Limit (0=unlimited)", `<input name="cpu_limit" type="number" min="0" max="128" step="0.5" value="${vm.cpu_limit || 0}" />`),
      fg("CPU Units", `<input name="cpu_units" type="number" min="8" max="10000" value="${vm.cpu_units || 1024}" />`),
    ].join("")];
  }
  if (key === "bios") {
    const mtypes = Array.isArray(state.machineTypes) && state.machineTypes.length
      ? state.machineTypes
      : ["q35", "pc", "pc-q35-9.2", "pc-i440fx-9.2"];
    const merged = vm.machine && !mtypes.includes(vm.machine) ? [vm.machine, ...mtypes] : mtypes;
    return ["Edit: BIOS / Machine", [
      fg("BIOS", `<select name="bios">${opt("seabios", "SeaBIOS", vm.bios)}${opt("ovmf", "OVMF (UEFI)", vm.bios)}</select>`),
      fg("Machine Type / Version", `<select name="machine">${merged.map((m) => opt(m, m, vm.machine || "q35")).join("")}</select>`),
      fg("Secure Boot (Pre-Enroll Keys)", ynSel("secure_boot", vm.secure_boot)),
    ].join("")];
  }
  if (key === "iso") {
    const isoOpts = opt("", "(Eject / Empty Drive)", vm.iso || "")
      + (state.isos || []).map((i) => opt(i.name, `${i.name} (${formatBytes(i.size_bytes)})`, vm.iso || "")).join("");
    return ["Edit: CD/DVD Drive (ide2)", fg("ISO Image", `<select name="iso">${isoOpts}</select>`, true)];
  }
  if (key === "disk0") {
    return ["Edit: Hard Disk (0)", [
      fg("Discard / TRIM", ynSel("discard", vm.discard !== false, "Enabled (unmap)", "Disabled")),
      fg("IO Limit (MB/s, 0=unlimited)", `<input name="io_mbps" type="number" min="0" value="${vm.io_mbps || 0}" />`),
      fg("IOPS Limit (0=unlimited)", `<input name="io_iops" type="number" min="0" value="${vm.io_iops || 0}" />`),
    ].join("")];
  }
  if (key === "net0") {
    const mode = vm.net_mode || "bridge";
    return ["Edit: Network Device (net0)", [
      fg("Network Mode", `<select name="net_mode">${opt("bridge", "Bridge (LAN)", mode)}${opt("nat", "NAT (User-mode)", mode)}${opt("none", "None (No NIC)", mode)}</select>`),
      fg("Bridge", `<select name="bridge">${bridges.map((b) => opt(b, b, vm.bridge || "vmbr0")).join("")}</select>`),
      fg("Model", `<select name="nic_model">${NIC_MODELS.map((m) => opt(m, m, vm.nic_model || "virtio")).join("")}</select>`),
      fg("VLAN Tag (0=none)", `<input name="vlan" type="number" min="0" max="4094" value="${vm.vlan || 0}" />`),
      fg("Rate Limit (MB/s)", `<input name="net0_rate_mbps" type="number" min="0" value="${vm.net0_rate_mbps || 0}" />`),
      fg("MAC Address", `<input name="mac_addr" value="${esc(vm.mac_addr || "")}" placeholder="auto" />`),
    ].join("")];
  }
  if (key === "rng0") {
    return ["Edit: VirtIO RNG", fg("Random Number Generator", ynSel("rng", vm.rng !== false, "Enabled (/dev/urandom)", "Disabled"), true)];
  }
  return null;
}

function buildVmOptEditor(vm, key) {
  const cpus = getCpuModelOptions(vm.cpu_type);
  if (key === "name") return ["Edit: Name", fg("VM Name", `<input name="name" value="${esc(vm.name)}" required />`, true)];
  if (key === "os_type") return ["Edit: OS Type", fg("OS Type", `<select name="os_type">${opt("linux", "Linux", vm.os_type || "linux")}${opt("windows", "Windows (Hyper-V)", vm.os_type)}${opt("other", "Other", vm.os_type)}</select>`, true)];
  if (key === "protection") return ["Edit: Protection", fg("Protection", ynSel("protection", vm.protection, "Yes (Locked)", "No"), true)];
  if (key === "onboot") return ["Edit: Start at Boot", fg("Start at boot", ynSel("onboot", vm.onboot), true)];
  if (key === "startup") {
    return ["Edit: Start/Shutdown Order", [
      fg("Start Order", `<input name="startup_order" type="number" min="0" value="${vm.startup_order || 0}" />`),
      fg("Startup Delay (s)", `<input name="startup_delay" type="number" min="0" value="${vm.startup_delay || 0}" />`),
    ].join("")];
  }
  if (key === "hookscript") return ["Edit: Hookscript", fg("Hookscript Snippet", `<input name="hookscript" value="${esc(vm.hookscript || "")}" placeholder="local:vm-hook.sh" />`, true)];
  if (key === "tags") return ["Edit: Tags", fg("Tags (comma-separated)", `<input name="tags" value="${esc((vm.tags || []).join(","))}" placeholder="prod,linux" />`, true)];
  if (key === "boot_order") return ["Edit: Boot Order", fg("Boot Order", `<select name="boot_order">${opt("dc", "CD-ROM, Disk (dc)", vm.boot_order || "dc")}${opt("cd", "Disk, CD-ROM (cd)", vm.boot_order)}${opt("c", "Disk only (c)", vm.boot_order)}${opt("nc", "Network PXE, Disk (nc)", vm.boot_order)}</select>`, true)];
  if (key === "tablet_rtc") {
    return ["Edit: Tablet & RTC", [
      fg("Use Tablet for Pointer", ynSel("tablet", vm.tablet !== false)),
      fg("RTC Localtime", ynSel("localtime", vm.localtime, "Yes (Local)", "No (UTC)")),
    ].join("")];
  }
  if (key === "display") return ["Edit: Display", fg("Display", `<select name="display">${opt("std", "Standard VGA", vm.display || "std")}${opt("virtio", "VirtIO-GPU", vm.display)}${opt("virtio-gl", "VirtIO-GPU GL (EGL)", vm.display)}${opt("qxl", "QXL", vm.display)}${opt("spice", "QXL + SPICE (loopback)", vm.display)}${opt("serial0", "Serial Terminal", vm.display)}</select>`, true)];
  if (key === "cpu_type") return ["Edit: CPU Type", fg("CPU Type", `<select name="cpu_type">${cpus.map((c) => opt(c, c, vm.cpu_type)).join("")}</select>`, true)];
  if (key === "agent_rng") {
    return ["Edit: Guest Agent & RNG", [
      fg("QEMU Guest Agent", ynSel("agent", vm.agent !== false, "Enabled", "Disabled")),
      fg("VirtIO RNG", ynSel("rng", vm.rng !== false, "Enabled (/dev/urandom)", "Disabled")),
    ].join("")];
  }
  return null;
}

function buildCtEditor(ct, kind, key) {
  const bridges = state.telemetry?.bridges || ["vmbr0"];
  if (kind === "ct-res") {
    if (key === "ct-mem") return ["Edit: CT Memory", fg("Memory (MiB)", `<input name="memory_mb" type="number" min="128" step="128" value="${ct?.memory_max_mb || 512}" required />`, true)];
    if (key === "ct-swap") return ["Edit: CT Swap", fg("Swap (MiB)", `<input name="swap_mb" type="number" min="0" step="128" value="${ct?.swap_max_mb || 0}" required />`, true)];
    if (key === "ct-cores") {
      return ["Edit: CT Cores", [
        fg("Cores", `<input name="cores" type="number" min="1" max="64" value="${ct?.cores || 1}" required />`),
        fg("CPU Limit (0=unlim)", `<input name="cpu_limit" type="number" min="0" max="64" step="0.5" value="${ct?.cpu_limit || 0}" />`),
        fg("CPU Units", `<input name="cpu_units" type="number" min="8" max="10000" value="${ct?.cpu_units || 1024}" />`),
      ].join("")];
    }
    if (key === "ct-rootfs") return ["Edit: CT Root Disk IO Limit", fg("IO Limit (MB/s, 0=unlim)", `<input name="io_mbps" type="number" min="0" value="${ct?.io_mbps || 0}" />`, true)];
  }
  if (kind === "ct-net" && key === "ct-net0") {
    const mode = ct?.net_mode || "bridge";
    const ip4 = ct?.config_ipv4 || (ct?.ipv4 && ct.ipv4 !== "-" ? ct.ipv4 : "");
    const ip6 = ct?.config_ipv6 || (ct?.ipv6 && ct.ipv6 !== "-" ? ct.ipv6 : "");
    return ["Edit: CT Network (net0)", [
      fg("Network Mode", `<select name="net_mode">${opt("bridge", "Bridge (LAN)", mode)}${opt("nat", "NAT (ceronat0)", mode)}${opt("none", "None (No NIC)", mode)}</select>`),
      fg("Bridge", `<select name="bridge">${bridges.map((b) => opt(b, b, ct?.bridge || "vmbr0")).join("")}</select>`),
      fg("IPv4 / CIDR (blank = DHCP)", `<input name="ip_cidr" value="${esc(ip4)}" placeholder="192.168.100.50/24" />`),
      fg("Gateway (IPv4)", `<input name="gateway" value="${esc(ct?.gw4 || "")}" placeholder="192.168.100.1" />`),
      fg("IPv6 / CIDR (opt.)", `<input name="ipv6_cidr" value="${esc(ip6)}" placeholder="fd00::50/64" />`),
      fg("Gateway (IPv6)", `<input name="ipv6_gateway" value="${esc(ct?.gw6 || "")}" placeholder="fd00::1" />`),
      fg("VLAN Tag", `<input name="vlan" type="number" min="0" max="4094" value="${ct?.vlan || ""}" placeholder="none" />`),
      fg("Rate Limit (MB/s)", `<input name="rate_mbps" type="number" min="0" value="${ct?.rate_mbps || 0}" />`),
      fg("MAC Address", `<input name="mac_addr" value="${esc(ct?.mac_addr || "")}" placeholder="auto" />`),
    ].join("")];
  }
  if (kind === "ct-dns") {
    if (key === "ct-dns-host") return ["Edit: Hostname", fg("Hostname", `<input name="hostname" value="${esc(ct?.hostname || ct?.name || state.scopeId)}" required />`, true)];
    if (key === "ct-dns-domain") return ["Edit: DNS Domain", fg("DNS Search Domain", `<input name="searchdomain" value="${esc(ct?.searchdomain || "")}" placeholder="home.arpa" />`, true)];
    if (key === "ct-dns-servers") return ["Edit: DNS Servers", fg("DNS Servers (comma-separated)", `<input name="dns" value="${esc(ct?.dns === "use host settings" ? "" : (ct?.dns || ""))}" placeholder="1.1.1.1, 8.8.8.8" />`, true)];
  }
  if (kind === "ct-opt") {
    if (key === "ct-opt-protection") return ["Edit: CT Protection", fg("Protection", ynSel("protection", ct?.protection, "Yes (Locked)", "No"), true)];
    if (key === "ct-opt-onboot") {
      return ["Edit: CT Start at Boot", [
        fg("Start at boot", ynSel("onboot", ct?.autostart)),
        fg("Start Order", `<input name="startup_order" type="number" min="0" value="${ct?.startup_order || 0}" />`),
      ].join("")];
    }
    if (key === "ct-opt-hookscript") return ["Edit: CT Hookscript", fg("Hookscript Snippet", `<input name="hookscript" value="${esc(ct?.hookscript || "")}" placeholder="local:ct-hook.sh" />`, true)];
    if (key === "ct-opt-tags") return ["Edit: CT Tags", fg("Tags (comma)", `<input name="tags" value="${esc((ct?.tags || []).join(","))}" placeholder="prod,docker" />`, true)];
    if (key === "ct-opt-features") {
      return ["Edit: CT Features", [
        fg("Nesting (Docker)", ynSel("nesting", ct?.nesting, "Enabled", "Disabled")),
        fg("Keyctl", ynSel("features_keyctl", ct?.features_keyctl, "Enabled", "Disabled")),
        fg("FUSE", ynSel("features_fuse", ct?.features_fuse, "Enabled", "Disabled")),
        fg("mknod", ynSel("features_mknod", ct?.features_mknod, "Enabled", "Disabled")),
        fg("Mount FS", `<input name="features_mount" value="${esc(ct?.features_mount || "")}" placeholder="nfs;cifs" />`),
      ].join("")];
    }
    if (key === "ct-opt-console") {
      return ["Edit: Console / TTYs", [
        fg("Console Mode", `<select name="console_mode">${opt("tty", "/bin/login (TTY)", ct?.console_mode || "tty")}${opt("shell", "/bin/bash (Shell)", ct?.console_mode)}</select>`),
        fg("TTY Count", `<input name="tty" type="number" min="0" max="6" value="${ct?.tty ?? 2}" />`),
      ].join("")];
    }
    if (key === "ct-opt-entry") {
      return ["Edit: Entrypoint / Env", [
        fg("Entrypoint", `<input name="entrypoint" value="${esc(ct?.entrypoint || "/sbin/init")}" />`, true),
        fg("Environment (KEY=VAL, comma)", `<input name="env_vars" value="${esc((ct?.env_vars || []).join(", "))}" placeholder="TZ=UTC,APP_ENV=prod" />`, true),
      ].join("")];
    }
  }
  return null;
}

function buildNodeOptEditor(key) {
  if (key === "host-time") return ["Edit: System Timezone", fg("Timezone (e.g. Asia/Jakarta, UTC)", `<input name="timezone" placeholder="Asia/Jakarta" />`, true)];
  if (key === "host-dns") return ["Edit: DNS (/etc/resolv.conf)", fg("DNS (/etc/resolv.conf)", `<textarea name="dns" rows="6" style="width:100%;font-family:var(--font-mono);font-size:0.8rem;">${esc(state.sysInfo?.dns || "")}</textarea>`, true)];
  if (key === "host-hosts") return ["Edit: Hosts (/etc/hosts)", fg("Hosts (/etc/hosts)", `<textarea name="hosts" rows="6" style="width:100%;font-family:var(--font-mono);font-size:0.8rem;">${esc(state.sysInfo?.hosts || "")}</textarea>`, true)];
  return null;
}

export function openRowEditor(kind, key) {
  const modal = $("#row-edit-modal");
  const form = $("#row-edit-form");
  const titleEl = $("#rem-title");
  const fieldsEl = $("#rem-fields");
  if (!modal || !form || !fieldsEl) return;

  let spec = null;
  if (kind === "vm-hw" || kind === "vm-opt") {
    const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
    if (!vm) return;
    spec = kind === "vm-hw" ? buildVmHwEditor(vm, key) : buildVmOptEditor(vm, key);
  } else if (kind.startsWith("ct-")) {
    const ct = state.containers.find((c) => c.name === state.scopeId);
    spec = buildCtEditor(ct, kind, key);
  } else if (kind === "node-opt") {
    spec = buildNodeOptEditor(key);
  }
  if (!spec) return;

  const [title, html] = spec;
  if (titleEl) titleEl.textContent = title;
  form.dataset.rowKind = kind;
  form.dataset.rowKey = key;
  fieldsEl.innerHTML = html;
  if (kind === "vm-hw" && key === "net0") syncVmNetModeFields(form);
  if (kind === "ct-net" && key === "ct-net0") syncCtNetModeFields(form);
  modal.showModal();
  const firstInput = fieldsEl.querySelector("input:not([disabled]),select:not([disabled]),textarea");
  firstInput?.focus();
}

export async function handleRowEditSubmit(form, onSaved) {
  const kind = form.dataset.rowKind || "";
  const key = form.dataset.rowKey || "";
  const fd = new FormData(form);
  const modal = $("#row-edit-modal");

  if (kind === "vm-hw" || kind === "vm-opt") {
    const body = {};
    const intFields = ["memory_mb", "balloon_min_mb", "sockets", "cores", "cpu_units", "vlan", "net0_rate_mbps", "io_mbps", "io_iops", "startup_order", "startup_delay"];
    const numFields = ["cpu_limit"];
    const boolStrFields = ["numa", "secure_boot", "discard", "rng", "protection", "onboot", "tablet", "localtime", "agent"];
    const strFields = ["name", "os_type", "cpu_type", "bios", "machine", "iso", "net_mode", "nic_model", "mac_addr", "hookscript", "boot_order", "display"];
    for (const k of intFields) if (fd.has(k)) body[k] = Number(fd.get(k) || 0);
    for (const k of numFields) if (fd.has(k)) body[k] = Number(fd.get(k) || 0);
    for (const k of boolStrFields) if (fd.has(k)) body[k] = String(fd.get(k)) === "1";
    for (const k of strFields) if (fd.has(k)) body[k] = String(fd.get(k) ?? "").trim();
    if (fd.has("bridge") && fd.get("bridge")) body.bridge = String(fd.get("bridge"));
    if (fd.has("tags")) body.tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
    await api(`/vms/${state.scopeId}`, "PUT", body);
    modal?.close();
    flash(kind === "vm-hw" ? `Updated VM ${state.scopeId} hardware.` : `Updated VM ${state.scopeId} options.`);
    if (onSaved) await onSaved();
    return;
  }

  if (kind.startsWith("ct-")) {
    const body = {};
    for (const k of ["memory_mb", "swap_mb", "cores", "cpu_units", "rate_mbps", "io_mbps", "startup_order", "tty"]) {
      if (fd.has(k)) body[k] = Number(fd.get(k) || 0);
    }
    if (fd.has("cpu_limit")) body.cpu_limit = Number(fd.get("cpu_limit") || 0);
    if (fd.has("vlan")) {
      const vr = String(fd.get("vlan") || "").trim();
      body.vlan = vr ? Number(vr) : 0;
    }
    for (const k of ["onboot", "protection", "nesting", "features_keyctl", "features_fuse", "features_mknod"]) {
      if (fd.has(k)) body[k] = String(fd.get(k)) === "1";
    }
    for (const k of ["hostname", "searchdomain", "net_mode", "ip_cidr", "gateway", "ipv6_cidr", "ipv6_gateway", "mac_addr", "dns", "hookscript", "features_mount", "console_mode", "entrypoint"]) {
      if (fd.has(k)) body[k] = String(fd.get(k) ?? "").trim();
    }
    if (fd.has("bridge") && fd.get("bridge")) body.bridge = String(fd.get("bridge"));
    if (fd.has("tags")) body.tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (fd.has("env_vars")) body.env_vars = String(fd.get("env_vars") || "").split(/[\n,]+/).map((s) => s.trim()).filter((s) => s.includes("="));
    await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", body);
    modal?.close();
    flash(`Updated CT ${state.scopeId} (${key}).`);
    if (onSaved) await onSaved();
    return;
  }

  if (kind === "node-opt") {
    const body = {
      timezone: key === "host-time" ? (String(fd.get("timezone") || "").trim() || null) : null,
      dns: key === "host-dns" ? String(fd.get("dns") || "") : (state.sysInfo?.dns || ""),
      hosts: key === "host-hosts" ? String(fd.get("hosts") || "") : (state.sysInfo?.hosts || ""),
    };
    await api("/node/system-info", "POST", body);
    modal?.close();
    flash("Host system settings updated.");
    if (onSaved) await onSaved();
  }
}
