import { api, esc, filterTaskList, formatBytes, formatTabTitle, formatUptime, getCpuModelOptions, ico, pct, renderFwRuleForm, renderFwRuleRows, renderNotesPanel, renderObjectAclSection, renderTagPills, renderTaskFilterBar, state } from "./core.js";
import { renderSvgChart } from "./charts.js";
import { renderShellPane } from "./console.js";

export function renderVmView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
    const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
    if (!vm) {
      html = `<section class="panel"><p class="helper-text">VM not found.</p></section>`;
    } else {
      heading = `VM ${vm.id} (${vm.name}) - ${formatTabTitle(state.tab)}`;
      const pendLine = (keys) => {
        const p = vm?.pending;
        if (!p || typeof p !== "object") return "";
        const hit = keys.filter((k) => p[k] !== undefined && p[k] !== null && p[k] !== "").map((k) => `${k}=${p[k]}`);
        return hit.length ? `<div class="pending-val">Pending: ${esc(hit.join(", "))}</div>` : "";
      };
      const isRunning = vm.status === "running";
      const isPaused = vm.status === "paused";
      const isHibernated = vm.status === "hibernated";
      toolbar.innerHTML = (isRunning || isPaused)
        ? `<span class="btn-split">
             <button type="button" class="btn-primary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
             <details class="btn-menu">
               <summary class="btn-primary btn-sm btn-menu-caret" aria-label="Console options">▾</summary>
               <div class="btn-menu-pop">
                 <button type="button" class="ctx-menu-item" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">noVNC</button>
                 <button type="button" class="ctx-menu-item" data-vm-serial="${vm.id}">xterm.js (Serial0)</button>
                 <button type="button" class="ctx-menu-item" data-popout-vnc="${vm.id}">Pop-out noVNC</button>
               </div>
             </details>
           </span>
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="vm|${vm.id}">Tags</button>
           ${isPaused ? `<button type="button" class="btn-primary btn-sm" data-vm-act="resume" data-vm-id="${vm.id}">Resume</button>` : `<button type="button" class="btn-secondary btn-sm" data-vm-act="pause" data-vm-id="${vm.id}">Pause</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-act="reset" data-vm-id="${vm.id}">Reset</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="hibernate" data-vm-id="${vm.id}">Hibernate</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
        : `${vm.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${vm.id}">${isHibernated ? "Resume" : "Start"}</button>`}
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="vm|${vm.id}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-clone="${vm.id}">Clone</button>
           ${vm.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-vm-tpl="${vm.id}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
           ${vm.protection ? `<span class="tag-pill" title="Protected against removal">${ico("lock", "ico-sm")} Protected</span>` : `<button type="button" class="btn-danger btn-sm" data-vm-del="${vm.id}">Remove</button>`}`;

      if (state.tab === "summary") {
        const vmStore = vm.storage || "local";
        const running = vm.status === "running" || vm.status === "paused";
        const vh = state.vmHistory[vm.id] || { cpu: [0], mem: [0], net: [0], io: [0], cpuPct: 0 };
        const vcpuCount = (vm.sockets || 1) * vm.cores;
        const cpuPct = vm.status === "running" ? (vh.cpuPct || 0) : 0;
        const memUsedB = running ? (vm.mem_used_bytes || 0) : 0;
        const memPct = running ? Math.min(100, pct(memUsedB, vm.memory_mb * 1024 * 1024)) : 0;
        const diskTotalB = (vm.disk_gb || 1) * 1073741824;
        const diskUsedB = vm.disk_used_bytes || 0;
        const diskPct = Math.min(100, pct(diskUsedB, diskTotalB));
        const haEntry = (state.ha || []).find((h) => Number(h.vmid) === Number(vm.id));
        const haLabel = haEntry ? `${haEntry.desired_state} (enabled)` : "none";
        html = `<div class="spec-grid" style="margin-bottom:12px;">
          <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${esc(vm.status)}">${esc(vm.status[0].toUpperCase() + vm.status.slice(1))}</span></div>
            <table class="kv-table"><tbody>
              <tr><td>Status</td><td><strong>${esc(vm.status)}</strong></td></tr>
              <tr><td>HA State</td><td>${esc(haLabel)}</td></tr>
              <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
              <tr><td>Uptime</td><td>${running ? formatUptime(vm.uptime_secs || 0) : "-"}</td></tr>
              <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${vcpuCount} CPU(s) (<code>${esc(vm.cpu_type)}</code>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
              <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of <strong>${vm.memory_mb} MiB</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
              <tr><td>Bootdisk size</td><td>${diskPct}% (${formatBytes(diskUsedB)} of <strong>${vm.disk_gb} GiB</strong>) · <code>${esc(vmStore)}:${esc(vm.disk_bus)}0</code><div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div></td></tr>
              <tr><td>Network</td><td>${vm.net_mode === "none" ? `<span class="muted">None (No NIC)</span>` : vm.net_mode === "nat" ? `<code>NAT (User-mode)</code> · <code>${esc(vm.nic_model || "virtio")}</code>` : `<code>${esc(vm.bridge)}</code>${vm.vlan ? ` (VLAN ${vm.vlan})` : ""}`} · VNC <code>${vm.vnc_port}</code></td></tr>
              <tr><td>IPs (Guest Agent)</td><td><code>${esc((vm.guest_ips || []).join(", ") || (vm.agent ? "Waiting for qemu-guest-agent..." : "Agent disabled"))}</code></td></tr>
              <tr><td>Security / Features</td><td>${vm.tpm2 ? "TPM 2.0" : "No TPM"} · ${vm.secure_boot ? "Secure Boot" : "Standard EFI/BIOS"} · ${vm.agent ? "QGA On" : "QGA Off"}${vm.protection ? " · Protected" : ""}</td></tr>
            </tbody></table>
            ${running && vm.agent !== false ? `<div class="action-row" style="margin-top:8px;"><span class="muted" style="font-size:0.76rem;">QGA:</span><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|ping">Ping</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fsfreeze">FS-Freeze</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fsthaw">FS-Thaw</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fstrim">FS-Trim</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|reboot">QGA Reboot</button></div>` : ""}
          </section>
          ${renderNotesPanel()}
        </div>
        <section class="panel"><div class="panel-head"><h2>Performance Graphs</h2><span class="helper-text" style="margin:0;">Real-time per-VM telemetry (/proc/${vm.pid || "-"} &amp; tap${vm.id}i*)</span></div>
          <div class="spec-grid">
            ${renderSvgChart("CPU usage (%)", vh.cpu.length > 1 ? vh.cpu : [cpuPct, cpuPct], 100, "#007368", "%")}
            ${renderSvgChart("Memory usage (%)", vh.mem.length > 1 ? vh.mem : [memPct, memPct], 100, "#2563eb", "%")}
            ${renderSvgChart("Disk IO (KB/s)", vh.io.length > 1 ? vh.io : [0, 0], 0, "#7c3aed", " KB/s")}
            ${renderSvgChart("Network traffic (KB/s)", running && vh.net.length > 1 ? vh.net : [0, 0], 0, "#d97706", " KB/s")}
          </div>
        </section>`;
      } else if (state.tab === "console") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Console (noVNC / Serial0 xterm.js)</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-inline-vnc="${vm.id}">Connect noVNC</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-serial="${vm.id}">Serial0 (xterm.js)</button>
            <select id="inline-vnc-keys" aria-label="Send Keys" style="min-height:28px;padding:0 6px;width:auto;">
              <option value="">Send Keys...</option>
              <option value="alt-tab">Alt+Tab</option>
              <option value="ctrl-alt-f1">Ctrl+Alt+F1</option>
              <option value="ctrl-alt-f2">Ctrl+Alt+F2</option>
              <option value="ctrl-alt-bs">Ctrl+Alt+Backspace</option>
              <option value="printscreen">PrintScreen</option>
            </select>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-cad">Ctrl+Alt+Del</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-clip">Clipboard</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-scale">Scale</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-fs">Fullscreen</button>
            <button type="button" class="btn-secondary btn-sm" data-popout-vnc="${vm.id}">Pop-out Window</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Pop-out Modal</button>
            ${(vm.display === "spice" || vm.display === "qxl") ? `<button type="button" class="btn-secondary btn-sm" data-vm-spice="${vm.id}" data-vm-name="${esc(vm.name)}">SPICE (.vv)</button>` : ""}
          </div></div>
          ${state.shellTarget === `serial:${vm.id}` ? renderShellPane(`serial:${vm.id}`) : `<div id="inline-vnc-screen" class="vnc-screen" style="height:460px;"></div>`}
          <p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">${vm.status === "running" ? `Ready on VNC port ${vm.vnc_port} &amp; Serial0 socket.${vm.display === "spice" ? ` SPICE listens on 127.0.0.1:${6100 + (vm.id % 500)} (use SSH tunnel for remote virt-viewer).` : ""} Click 'Connect noVNC' or 'Serial0 (xterm.js)'.` : `Start VM ${vm.id} first to open console.`}</p></section>`;
      } else if (state.tab === "monitor") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} QEMU Monitor (HMP / QMP)</h2></div>
          <div class="shell-box" data-scroll-key="vm-monitor" style="height:260px;margin-bottom:10px;">${esc(state.monitorLog || "Type a QEMU monitor command below (e.g. info status, info block, info network, info balloon, sendkey ctrl-alt-delete)")}</div>
          <form id="vm-monitor-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>Monitor Command</label><input name="command" required placeholder="info status" /></div>
            <button type="submit" class="btn-primary">Execute</button>
          </form></section>`;
      } else if (state.tab === "options") {
        const cpuOpts = getCpuModelOptions(vm.cpu_type);
        const vmOptEditable = ["vm-opt-name", "vm-opt-os_type", "vm-opt-protection", "vm-opt-onboot", "vm-opt-startup", "vm-opt-hookscript", "vm-opt-tags", "vm-opt-boot_order", "vm-opt-tablet_rtc", "vm-opt-display", "vm-opt-cpu_type", "vm-opt-agent_rng"].includes(state.selectedHwRow);
        html = `<section class="panel"><div class="panel-head"><h2>VM Options</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-edit-selected ${vmOptEditable ? "" : "disabled"}>Edit</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-opt">Edit All</button>
          </div></div>
          ${state.openDrawer === "vm-opt" ? `<form id="vm-options-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Name</label><input name="name" value="${esc(vm.name)}" required /></div>
            <div class="field-group" style="margin:0;"><label>OS Type</label><select name="os_type"><option value="linux" ${(vm.os_type || "linux") === "linux" ? "selected" : ""}>Linux</option><option value="windows" ${vm.os_type === "windows" ? "selected" : ""}>Windows (Hyper-V)</option><option value="other" ${vm.os_type === "other" ? "selected" : ""}>Other</option></select></div>
            <div class="field-group" style="margin:0;"><label>CPU Type</label><select name="cpu_type">${cpuOpts.map((c) => `<option value="${esc(c)}" ${vm.cpu_type === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Boot Order</label><select name="boot_order"><option value="dc" ${(vm.boot_order || "dc") === "dc" ? "selected" : ""}>CD-ROM, Disk (dc)</option><option value="cd" ${vm.boot_order === "cd" ? "selected" : ""}>Disk, CD-ROM (cd)</option><option value="c" ${vm.boot_order === "c" ? "selected" : ""}>Disk only (c)</option><option value="nc" ${vm.boot_order === "nc" ? "selected" : ""}>Network PXE, Disk (nc)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Display</label><select name="display"><option value="std" ${(vm.display || "std") === "std" ? "selected" : ""}>Standard VGA</option><option value="virtio" ${vm.display === "virtio" ? "selected" : ""}>VirtIO-GPU</option><option value="virtio-gl" ${vm.display === "virtio-gl" ? "selected" : ""}>VirtIO-GPU GL (EGL)</option><option value="qxl" ${vm.display === "qxl" ? "selected" : ""}>QXL</option><option value="spice" ${vm.display === "spice" ? "selected" : ""}>QXL + SPICE (loopback)</option><option value="serial0" ${vm.display === "serial0" ? "selected" : ""}>Serial Terminal</option></select></div>
            <div class="field-group" style="margin:0;"><label>Use tablet</label><select name="tablet"><option value="1" ${vm.tablet !== false ? "selected" : ""}>Yes</option><option value="0" ${vm.tablet === false ? "selected" : ""}>No</option></select></div>
            <div class="field-group" style="margin:0;"><label>RTC localtime</label><select name="localtime"><option value="0" ${!vm.localtime ? "selected" : ""}>No (UTC)</option><option value="1" ${vm.localtime ? "selected" : ""}>Yes (Local)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Guest Agent</label><select name="agent"><option value="1" ${vm.agent !== false ? "selected" : ""}>Enabled</option><option value="0" ${vm.agent === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>VirtIO RNG</label><select name="rng"><option value="1" ${vm.rng !== false ? "selected" : ""}>Enabled (/dev/urandom)</option><option value="0" ${vm.rng === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>Secure Boot</label><select name="secure_boot"><option value="0" ${!vm.secure_boot ? "selected" : ""}>No</option><option value="1" ${vm.secure_boot ? "selected" : ""}>Yes (Pre-Enroll Keys)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Protection</label><select name="protection"><option value="0" ${!vm.protection ? "selected" : ""}>No</option><option value="1" ${vm.protection ? "selected" : ""}>Yes (Prevent Remove)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${vm.onboot ? "selected" : ""}>Yes</option><option value="0" ${!vm.onboot ? "selected" : ""}>No</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start Order</label><input name="startup_order" type="number" min="0" value="${vm.startup_order || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>Delay (s)</label><input name="startup_delay" type="number" min="0" value="${vm.startup_delay || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>Hookscript (snippet)</label><input name="hookscript" value="${esc(vm.hookscript || "")}" placeholder="local:vm-hook.sh" /></div>
            <div class="field-group" style="margin:0;"><label>Tags (comma)</label><input name="tags" value="${esc((vm.tags || []).join(","))}" placeholder="prod,linux" /></div>
            <button type="submit" class="btn-primary">Save</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr data-hw-row="vm-opt-name" data-row-edit="vm-opt|name" tabindex="0" class="${state.selectedHwRow === "vm-opt-name" ? "hw-row-selected" : ""}"><td>Name</td><td><strong>${esc(vm.name)}</strong>${pendLine(["name"])}</td></tr>
            <tr data-hw-row="vm-opt-os_type" data-row-edit="vm-opt|os_type" tabindex="0" class="${state.selectedHwRow === "vm-opt-os_type" ? "hw-row-selected" : ""}"><td>OS Type</td><td><code>${esc(vm.os_type || "linux")}</code>${pendLine(["os_type"])}</td></tr>
            <tr data-hw-row="vm-opt-protection" data-row-edit="vm-opt|protection" tabindex="0" class="${state.selectedHwRow === "vm-opt-protection" ? "hw-row-selected" : ""}"><td>Protection</td><td>${vm.protection ? "Yes (Locked)" : "No"}${pendLine(["protection"])}</td></tr>
            <tr data-hw-row="vm-opt-onboot" data-row-edit="vm-opt|onboot" tabindex="0" class="${state.selectedHwRow === "vm-opt-onboot" ? "hw-row-selected" : ""}"><td>Start at boot</td><td>${vm.onboot ? "Yes" : "No"}${pendLine(["onboot"])}</td></tr>
            <tr data-hw-row="vm-opt-startup" data-row-edit="vm-opt|startup" tabindex="0" class="${state.selectedHwRow === "vm-opt-startup" ? "hw-row-selected" : ""}"><td>Start/Shutdown order</td><td><code>order=${vm.startup_order || "any"},up=${vm.startup_delay || 0}s</code>${pendLine(["startup_order", "startup_delay"])}</td></tr>
            <tr data-hw-row="vm-opt-hookscript" data-row-edit="vm-opt|hookscript" tabindex="0" class="${state.selectedHwRow === "vm-opt-hookscript" ? "hw-row-selected" : ""}"><td>Hookscript</td><td><code>${esc(vm.hookscript || "-")}</code>${pendLine(["hookscript"])}</td></tr>
            <tr data-hw-row="vm-opt-tags" data-row-edit="vm-opt|tags" tabindex="0" class="${state.selectedHwRow === "vm-opt-tags" ? "hw-row-selected" : ""}"><td>Tags</td><td>${(vm.tags && vm.tags.length) ? renderTagPills(vm.tags) : "-"}${pendLine(["tags"])}</td></tr>
            <tr data-hw-row="vm-opt-boot_order" data-row-edit="vm-opt|boot_order" tabindex="0" class="${state.selectedHwRow === "vm-opt-boot_order" ? "hw-row-selected" : ""}"><td>Boot Order</td><td><code>${esc(vm.boot_order || "dc")}</code>${pendLine(["boot_order"])}</td></tr>
            <tr data-hw-row="vm-opt-tablet_rtc" data-row-edit="vm-opt|tablet_rtc" tabindex="0" class="${state.selectedHwRow === "vm-opt-tablet_rtc" ? "hw-row-selected" : ""}"><td>Use tablet / RTC localtime</td><td>Tablet: ${vm.tablet !== false ? "Yes" : "No"} · RTC: ${vm.localtime || vm.os_type === "windows" ? "Localtime" : "UTC"}${pendLine(["tablet", "localtime"])}</td></tr>
            <tr data-hw-row="vm-opt-display" data-row-edit="vm-opt|display" tabindex="0" class="${state.selectedHwRow === "vm-opt-display" ? "hw-row-selected" : ""}"><td>Display</td><td><code>${esc(vm.display || "std")}</code>${pendLine(["display"])}</td></tr>
            <tr data-hw-row="vm-opt-cpu_type" data-row-edit="vm-opt|cpu_type" tabindex="0" class="${state.selectedHwRow === "vm-opt-cpu_type" ? "hw-row-selected" : ""}"><td>CPU Type</td><td><code>${esc(vm.cpu_type)}</code>${pendLine(["cpu_type"])}</td></tr>
            <tr><td>Machine / BIOS</td><td><code>${esc(vm.machine)} / ${esc(vm.bios)}${vm.secure_boot ? " (Secure Boot)" : ""}</code></td></tr>
            <tr data-hw-row="vm-opt-agent_rng" data-row-edit="vm-opt|agent_rng" tabindex="0" class="${state.selectedHwRow === "vm-opt-agent_rng" ? "hw-row-selected" : ""}"><td>QEMU Guest Agent / TPM / RNG</td><td>${vm.agent !== false ? "QGA On" : "QGA Off"} · ${vm.tpm2 ? "TPM 2.0 On" : "TPM Off"} · ${vm.rng !== false ? "VirtIO RNG (/dev/urandom)" : "RNG Off"}${pendLine(["agent", "rng"])}</td></tr>
            <tr><td>Template</td><td>${vm.is_template ? "Yes (Read-Only)" : "No"}</td></tr>
          </tbody></table></div></section>`;
      } else if (state.tab === "hardware") {
        const bridges = t?.bridges || ["vmbr0"];
        const poolsList = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
        const vmHwEditable = ["mem", "cpu", "bios", "efidisk0", "iso", "disk0", "net0", "rng0"].includes(state.selectedHwRow);
        html = `<section class="panel"><div class="panel-head"><h2>Hardware</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-edit-selected ${vmHwEditable ? "" : "disabled"}>Edit</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-hw">Edit All</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-cdrom">CD/DVD ISO (Live)</button>
            ${vm.status === "running" ? `<button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-hotplug">Live Hotplug</button>` : ""}
            <button type="button" class="btn-secondary btn-sm" data-quick-modal="vm-add-disk" data-modal-title="Add Hard Disk">Add Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-quick-modal="vm-add-nic" data-modal-title="Add Network Device">Add NIC</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-resize">Resize Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-move">Move Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-import">Import Disk</button>
          </div></div>
          <template data-modal-tpl="vm-add-nic"><form id="add-vm-nic-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Model</label><select name="model"><option value="virtio">VirtIO</option><option value="e1000">Intel E1000</option><option value="vmxnet3">vmxnet3</option><option value="rtl8139">RTL8139</option></select></div>
            <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="1" max="4094" placeholder="none" /></div>
            <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac" placeholder="auto" /></div>
            <div class="field-group" style="margin:0;"><label>Rate (MB/s)</label><input name="rate" type="number" min="0" value="0" /></div>
            <button type="submit" class="btn-primary">Attach NIC</button>
          </form></template>
          ${state.openDrawer === "vm-cdrom" ? `<form id="vm-cdrom-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>CD/DVD ISO Image (${vm.status === "running" ? "live QMP swap/eject" : "offline"})</label><select name="iso"><option value="">(Eject / Empty Drive)</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)} (${formatBytes(i.size_bytes)})</option>`).join("")}</select></div>
            <button type="submit" class="btn-primary">Apply CD/DVD</button>
          </form>` : ""}
          ${state.openDrawer === "vm-hw" ? `<form id="edit-vm-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Sockets</label><input name="sockets" type="number" min="1" max="4" value="${vm.sockets || 1}" /></div>
            <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>CPU Type</label><select name="cpu_type">${getCpuModelOptions(vm.cpu_type).map((c) => `<option value="${esc(c)}" ${vm.cpu_type === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>CPU Limit (0=unlim)</label><input name="cpu_limit" type="number" min="0" max="128" step="0.5" value="${vm.cpu_limit || 0}" style="width:90px;" /></div>
            <div class="field-group" style="margin:0;"><label>CPU Units</label><input name="cpu_units" type="number" min="8" max="10000" value="${vm.cpu_units || 1024}" style="width:90px;" /></div>
            <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>Balloon Min (MiB)</label><input name="balloon_min_mb" type="number" min="0" step="128" value="${vm.balloon_min_mb || 0}" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="numa" value="1" ${vm.numa ? "checked" : ""} /> NUMA</label>
            <div class="field-group" style="margin:0;"><label>BIOS</label><select name="bios"><option value="seabios" ${vm.bios === "seabios" ? "selected" : ""}>SeaBIOS</option><option value="ovmf" ${vm.bios === "ovmf" ? "selected" : ""}>OVMF (UEFI)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Network Mode (net0)</label><select name="net_mode"><option value="bridge" ${(vm.net_mode || "bridge") === "bridge" ? "selected" : ""}>Bridge (LAN)</option><option value="nat" ${vm.net_mode === "nat" ? "selected" : ""}>NAT (User-mode)</option><option value="none" ${vm.net_mode === "none" ? "selected" : ""}>None (No NIC)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Bridge (net0)</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${vm.bridge === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>net0 NIC Model</label><select name="nic_model">${["virtio","e1000","vmxnet3","rtl8139"].map((m) => `<option value="${m}" ${(vm.nic_model || "virtio") === m ? "selected" : ""}>${m}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>net0 VLAN (0=none)</label><input name="vlan" type="number" min="0" max="4094" value="${vm.vlan || 0}" style="width:86px;" /></div>
            <div class="field-group" style="margin:0;"><label>net0 Rate (MB/s)</label><input name="net0_rate_mbps" type="number" min="0" value="${vm.net0_rate_mbps || 0}" style="width:86px;" /></div>
            <div class="field-group" style="margin:0;"><label>net0 MAC</label><input name="mac_addr" value="${esc(vm.mac_addr || "")}" placeholder="auto" /></div>
            <div class="field-group" style="margin:0;"><label>CD/DVD (ISO)</label><select name="iso"><option value="">None</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Extra NICs (comma)</label><input name="extra_nics" value="${esc((vm.extra_nics || []).join(","))}" placeholder="vmbr1,vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>PCIe BDF (comma)</label><input id="vm-pci-input" name="pci_devices" value="${esc((vm.pci_devices || []).join(","))}" placeholder="0000:01:00.0" /></div>
            ${(state.mappings || []).some((m) => m.kind === "pci") ? `<div class="field-group" style="margin:0;"><label>PCI Mapping Add</label><select id="vm-pci-map-pick"><option value="">+ Add Mapped PCI...</option>${(state.mappings || []).filter((m) => m.kind === "pci").map((m) => `<option value="${esc(m.device_id)}">${esc(m.id)} (${esc(m.device_id)})</option>`).join("")}</select></div>` : ""}
            <div class="field-group" style="margin:0;"><label>USB Passthrough (vid:pid)</label><input id="vm-usb-input" name="usb_devices" value="${esc((vm.usb_devices || []).join(","))}" placeholder="046d:c52b" /></div>
            ${(state.mappings || []).some((m) => m.kind === "usb") ? `<div class="field-group" style="margin:0;"><label>USB Mapping Add</label><select id="vm-usb-map-pick"><option value="">+ Add Mapped USB...</option>${(state.mappings || []).filter((m) => m.kind === "usb").map((m) => `<option value="${esc(m.device_id)}">${esc(m.id)} (${esc(m.device_id)})</option>`).join("")}</select></div>` : ""}
            ${state.usbDevices.length ? `<div class="field-group" style="margin:0;"><label>Host USB Add</label><select id="vm-usb-pick"><option value="">+ Add Host USB...</option>${state.usbDevices.map((u) => `<option value="${esc(u.vid_pid)}">${esc(u.vid_pid)} ${esc(u.description)}</option>`).join("")}</select></div>` : ""}
            <div class="field-group" style="margin:0;"><label>VirtIO-FS Host Paths</label><input name="virtiofs_shares" value="${esc((vm.virtiofs_shares || []).join(","))}" placeholder="/mnt/cero-disks/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>Disk TRIM/Discard</label><select name="discard"><option value="1" ${vm.discard !== false ? "selected" : ""}>Enabled (unmap)</option><option value="0" ${vm.discard === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="${vm.io_mbps || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>IOPS Limit (0=unlim)</label><input name="io_iops" type="number" min="0" value="${vm.io_iops || 0}" /></div>
            <button type="submit" class="btn-primary">Apply</button>
          </form>` : ""}
          ${state.openDrawer === "vm-hotplug" ? `<form id="vm-hotplug-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Live RAM (MiB Balloon)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>Live vCPU Cores</label><input name="cores" type="number" min="${vm.cores}" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>Hotplug Disk (+GiB, opt.)</label><input name="disk_gb" type="number" min="1" placeholder="leave blank" /></div>
            <div class="field-group" style="margin:0;"><label>Hotplug NIC Bridge (opt.)</label><select name="nic_bridge"><option value="">None</option>${bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>NIC VLAN (opt.)</label><input name="nic_vlan" type="number" min="1" max="4094" placeholder="none" /></div>
            <button type="submit" class="btn-primary">Apply Live (No Reboot)</button>
          </form>` : ""}
          ${state.openDrawer === "vm-move" ? `<form id="move-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Disk</label><select name="disk_idx"><option value="0">0: Boot Disk (${vm.disk_gb}G on ${esc(vm.storage || "local")})</option>${(vm.extra_disks || []).map((sz, i) => { const em = (vm.extra_disk_meta || [])[i] || {}; return `<option value="${i + 1}">${i + 1}: Extra Disk (${sz}G on ${esc(em.storage || vm.storage || "local")})</option>`; }).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Target Storage Pool</label><select name="storage">${state.pools.map((p) => `<option value="${esc(p.id)}" ${(vm.storage || "local") === p.id ? "selected" : ""}>${esc(p.id)} (${esc(p.kind)})</option>`).join("")}</select></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="delete_source" value="1" checked /> Delete source</label>
            <button type="submit" class="btn-primary">${vm.status === "running" ? "Live Move Disk (QMP)" : "Move Disk"}</button>
          </form>` : ""}
          <template data-modal-tpl="vm-add-disk"><form id="add-disk-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Storage Pool</label><select name="storage">${poolsList.map((p) => `<option value="${esc(p.id)}" ${(vm.storage || "local") === p.id ? "selected" : ""}>${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Bus / Device</label><select name="bus"><option value="scsi">VirtIO SCSI</option><option value="virtio" selected>VirtIO Block</option><option value="sata">SATA / IDE</option></select></div>
            <div class="field-group" style="margin:0;"><label>Extra Disk Size (GiB)</label><input name="size_gb" type="number" min="1" value="20" /></div>
            <button type="submit" class="btn-primary">Attach Disk</button>
          </form></template>
          ${state.openDrawer === "vm-resize" ? `<form id="resize-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Target Disk</label><select name="disk_idx"><option value="0">0: Boot Disk (${vm.disk_gb}G)</option>${(vm.extra_disks || []).map((sz, i) => `<option value="${i + 1}">${i + 1}: Extra Disk (${sz}G)</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Increment (+GiB)</label><input name="size_gb" type="number" min="1" value="10" /></div>
            <button type="submit" class="btn-primary">Resize</button>
          </form>` : ""}
          ${state.openDrawer === "vm-import" ? `<form id="import-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source Disk Path (.vmdk / .vdi / .vhdx / .raw / .img)</label><input name="source_path" required placeholder="/mnt/cero-disks/nas/vm.vmdk" /></div>
            <button type="submit" class="btn-primary">Convert &amp; Attach</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr data-hw-row="mem" data-row-edit="vm-hw|mem" tabindex="0" class="${state.selectedHwRow === "mem" ? "hw-row-selected" : ""}"><td>Memory</td><td><strong>${vm.memory_mb} MiB</strong>${vm.balloon_min_mb ? ` (balloon min ${vm.balloon_min_mb} MiB)` : ""}${vm.numa ? " · NUMA" : ""}${pendLine(["memory_mb", "balloon_min_mb", "numa"])}</td></tr>
            <tr data-hw-row="cpu" data-row-edit="vm-hw|cpu" tabindex="0" class="${state.selectedHwRow === "cpu" ? "hw-row-selected" : ""}"><td>Processors</td><td>${(vm.sockets || 1) * vm.cores} (${vm.sockets || 1} sockets, ${vm.cores} cores) [<code>${esc(vm.cpu_type)}</code>]${vm.cpu_limit ? ` · limit=${vm.cpu_limit}` : ""}${pendLine(["sockets", "cores", "cpu_type", "cpu_limit", "cpu_units"])}</td></tr>
            <tr data-hw-row="bios" data-row-edit="vm-hw|bios" tabindex="0" class="${state.selectedHwRow === "bios" ? "hw-row-selected" : ""}"><td>BIOS / Machine</td><td>${vm.bios === "ovmf" ? `OVMF (UEFI${vm.secure_boot ? " + Secure Boot" : ""})` : "Default (SeaBIOS)"} · <code>${esc(vm.machine)}</code>${pendLine(["bios", "secure_boot"])}</td></tr>
            ${vm.bios === "ovmf" ? `<tr data-hw-row="efidisk0" data-row-edit="vm-hw|bios" tabindex="0" class="${state.selectedHwRow === "efidisk0" ? "hw-row-selected" : ""}"><td>EFI Disk (efidisk0)</td><td><code>${esc(vm.storage || "local")}:vm-${vm.id}-efivars.qcow2,efitype=4m${vm.secure_boot ? ",pre-enrolled-keys=1" : ""}</code></td></tr>` : ""}
            <tr data-hw-row="iso" data-row-edit="vm-hw|iso" tabindex="0" class="${state.selectedHwRow === "iso" ? "hw-row-selected" : ""}"><td>CD/DVD Drive (ide2)</td><td><code>${esc(vm.iso || "none")}</code>${pendLine(["iso"])}</td></tr>
            ${vm.cloudinit ? `<tr data-hw-row="ci"><td>Cloud-Init Drive (ide0)</td><td><code>${esc(vm.storage || "local")}:vm-${vm.id}-cloudinit.iso</code> (user=${esc(vm.cloudinit.user || "ubuntu")}) <button type="button" class="btn-danger btn-xs" data-vm-rm-ci="${vm.id}">Remove</button></td></tr>` : ""}
            <tr data-hw-row="disk0" data-row-edit="vm-hw|disk0" tabindex="0" class="${state.selectedHwRow === "disk0" ? "hw-row-selected" : ""}"><td>Hard Disk (${esc(vm.disk_bus)}0)</td><td><code>${esc(vm.volume_uri || `${vm.storage || "local"}:vm-${vm.id}.qcow2`)},size=${vm.disk_gb}G${vm.disk_cache ? `,cache=${esc(vm.disk_cache)}` : ""}${vm.iothread ? ",iothread=1" : ""}${vm.discard !== false ? ",discard=on" : ""}${vm.io_mbps ? `,mbps=${vm.io_mbps}` : ""}</code>${pendLine(["discard", "io_mbps", "io_iops"])}</td></tr>
            ${(vm.extra_disks || []).map((sz, i) => { const em = (vm.extra_disk_meta || [])[i] || {}; const est = em.storage || vm.storage || "local"; const ebus = em.bus || "virtio"; return `<tr data-hw-row="disk${i + 1}" class="${state.selectedHwRow === `disk${i + 1}` ? "hw-row-selected" : ""}"><td>Hard Disk (${esc(ebus)}${i + 1})</td><td><code>${esc(est)}:vm-${vm.id}-disk-${i + 1}.qcow2,size=${sz}G</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-disk="${i}">Detach</button></td></tr>`; }).join("")}
            <tr data-hw-row="net0" data-row-edit="vm-hw|net0" tabindex="0" class="${state.selectedHwRow === "net0" ? "hw-row-selected" : ""}"><td>Network Device (net0)</td><td><code>${vm.net_mode === "none" ? "none (No NIC)" : vm.net_mode === "nat" ? `${esc(vm.nic_model || "virtio")}=${esc(vm.mac_addr || "auto")},mode=nat (user)` : `${esc(vm.nic_model || "virtio")}=${esc(vm.mac_addr || "auto")},bridge=${esc(vm.bridge)}${vm.vlan ? `,tag=${vm.vlan}` : ""}${vm.net0_rate_mbps ? `,rate=${vm.net0_rate_mbps}` : ""}`}</code>${pendLine(["net_mode", "bridge", "nic_model", "vlan", "net0_rate_mbps", "mac_addr"])}</td></tr>
            ${(vm.extra_nics || []).map((spec, i) => `<tr data-hw-row="net${i + 1}"><td>Network Device (net${i + 1})</td><td><code>${esc(spec.includes("=") ? spec : `${vm.nic_model || "virtio"},bridge=${spec}`)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-nic="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.pci_devices || []).map((bdf, i) => `<tr data-hw-row="pci${i}"><td>PCI Device (hostpci${i})</td><td><code>vfio-pci,host=${esc(bdf)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-pci="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.usb_devices || []).map((usb, i) => `<tr data-hw-row="usb${i}"><td>USB Device (usb${i})</td><td><code>usb-host,${esc(usb)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-usb="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.virtiofs_shares || []).map((fs, i) => `<tr data-hw-row="fs${i}"><td>VirtIO-FS (share${i})</td><td><code>${esc(fs)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-fs="${i}">Detach</button></td></tr>`).join("")}
            <tr data-hw-row="rng0" data-row-edit="vm-hw|rng0" tabindex="0" class="${state.selectedHwRow === "rng0" ? "hw-row-selected" : ""}"><td>VirtIO RNG (rng0)</td><td><code>${vm.rng !== false ? "/dev/urandom,max_bytes=1024,period=1000" : "Disabled"}</code>${pendLine(["rng"])}</td></tr>
          </tbody></table></div>
          ${vm.pending && Object.keys(vm.pending).length ? `<div class="pending-box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><strong>Pending Hardware Changes (applied on next Cold Stop -> Start):</strong><div class="action-row"><button type="button" class="btn-secondary btn-xs" id="revert-vm-pending-btn">Revert Pending</button><button type="button" class="btn-secondary btn-xs" id="clear-vm-pending-btn">Acknowledge / Clear</button></div></div><div style="margin-top:4px;font-family:var(--font-mono);">${Object.entries(vm.pending).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(" | ")}</div></div>` : ""}
          </section>`;
      } else if (state.tab === "cloudinit") {
        const ci = vm.cloudinit || {};
        html = `<section class="panel"><div class="panel-head"><h2>Cloud-Init Configuration (NoCloud ISO)</h2><button type="button" class="btn-secondary btn-sm" id="dump-ci-btn">Dump Config</button></div>
          <form id="cloudinit-form">
            <div class="field-row">
              <div class="field-group"><label>User</label><input name="user" value="${esc(ci.user || "ubuntu")}" placeholder="ubuntu" /></div>
              <div class="field-group"><label>Password</label><input name="password" type="password" value="${esc(ci.password || "")}" placeholder="Optional" /></div>
            </div>
            <div class="field-row">
              <div class="field-group"><label>IPv4 / CIDR</label><input name="ip_cidr" value="${esc(ci.ip_cidr || "")}" placeholder="192.168.1.50/24 (blank = DHCP)" /></div>
              <div class="field-group"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(ci.gateway || "")}" placeholder="192.168.1.1" /></div>
              <div class="field-group"><label>DNS Servers</label><input name="dns" value="${esc(ci.dns || "")}" placeholder="1.1.1.1, 8.8.8.8" /></div>
            </div>
            <div class="field-row">
              <div class="field-group"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ci.ipv6_cidr || "")}" placeholder="fd00::50/64" /></div>
              <div class="field-group"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(ci.ipv6_gateway || "")}" placeholder="fd00::1" /></div>
              <div class="field-group"><label>DNS Search Domain</label><input name="searchdomain" value="${esc(ci.searchdomain || "")}" placeholder="corp.local" /></div>
            </div>
            <div class="field-row">
              <div class="field-group" style="flex:1;"><label>SSH Public Key</label><input name="ssh_key" value="${esc(ci.ssh_key || "")}" placeholder="ssh-ed25519 AAAA..." /></div>
              <div class="field-group"><label>Custom Snippet (cicustom)</label><input name="cicustom" value="${esc(ci.cicustom || "")}" placeholder="local:snippets/user-data.yml" /></div>
              <label class="check-row" style="align-self:end;margin-bottom:10px;"><input type="checkbox" name="ciupgrade" value="1" ${ci.ciupgrade ? "checked" : ""} /> Upgrade Packages</label>
            </div>
            <div class="field-group"><label>Custom User-Data YAML Snippet (opt.)</label><textarea name="custom_user_data" rows="3" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="packages:&#10;  - qemu-guest-agent">${esc(ci.custom_user_data || "")}</textarea></div>
            <button type="submit" class="btn-primary">Regenerate &amp; Reload Cloud-Init</button>
          </form></section>`;
      } else if (state.tab === "tasks") {
        const vmTasks = filterTaskList(state.tasks.filter((tk) => tk.target === `vm-${vm.id}` || tk.target === String(vm.id) || (tk.output || tk.message || "").includes(`VM ${vm.id}`)));
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Task History (Click row to inspect UPID log)</h2>${renderTaskFilterBar()}</div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
            ${vmTasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for VM ${vm.id}.</td></tr>`}
          </tbody></table></div></section>`;
      } else if (state.tab === "firewall") {
        const fwScope = `vm:${vm.id}`;
        const tapIf = `tap${vm.id}i*`;
        const vmRules = state.firewall.filter((r) => r.scope === fwScope);
        const gopt = state.guestFwOptions[fwScope] || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", dhcp: true, macfilter: true };
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Firewall (nftables · <code>${esc(tapIf)}</code>)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
          <form id="guest-fw-opts-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
            <input type="hidden" name="scope" value="${fwScope}" />
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${gopt.enabled !== false ? "checked" : ""} /> Firewall</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${gopt.dhcp !== false ? "checked" : ""} /> DHCP</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="macfilter" value="1" ${gopt.macfilter !== false ? "checked" : ""} /> MAC Filter</label>
            <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${gopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${gopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <button type="submit" class="btn-secondary btn-sm">Save VM Options</button>
          </form>
          ${renderFwRuleForm(fwScope, "10.0.2.50, alias, or +ipset", "btn-secondary")}
          <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody>${renderFwRuleRows(vmRules, "No VM-specific firewall rules yet.")}</tbody></table></div></section>`;
      } else if (state.tab === "snapshots") {
        html = `<section class="panel"><div class="panel-head"><h2>Snapshot Hierarchy Tree</h2>
          <form id="snap-form" class="action-row">
            <input name="name" required placeholder="Snapshot name" style="min-height:30px;padding:0 8px;width:auto;" />
            <input name="description" placeholder="Description (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
            <label class="check-row"><input type="checkbox" name="include_ram" value="1" checked /> Include RAM</label>
            <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
          </form></div>
          <div class="table-wrap"><table><thead><tr><th>Snapshot Tree</th><th>RAM</th><th>Date</th><th>Description</th><th>Actions</th></tr></thead>
          <tbody>
            ${state.snapshots.map((s, idx) => `<tr><td style="padding-left:${12 + idx * 18}px;">${idx > 0 ? "|- " : ""}<strong>${esc(s.tag)}</strong></td><td>${s.include_ram ? "Yes" : "Disk only"}</td><td>${esc(s.date)}</td><td>${esc(s.description || "-")}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-snap-rb="${esc(s.tag)}">Rollback</button><button type="button" class="btn-danger btn-xs" data-snap-del="${esc(s.tag)}">Remove</button></div></td></tr>`).join("")}
            <tr><td style="padding-left:${12 + state.snapshots.length * 18}px;">${state.snapshots.length ? "|- " : ""}<span class="status-tag status-running">NOW (You are here!)</span></td><td>-</td><td>current</td><td>Running/current state</td><td>-</td></tr>
          </tbody></table></div></section>`;
      } else if (state.tab === "replication") {
        const guestReps = (state.replications || []).filter((r) => String(r.dataset || "").includes(String(vm.id)));
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} ZFS Replication Jobs</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="vm-rep-add" data-modal-title="Add Replication Job">Add Job</button></div>
          <template data-modal-tpl="vm-rep-add"><form id="rep-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required value="rpool/data/vm-${vm.id}-disk-0" /></div>
            <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
            <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required value="rpool/replica/vm-${vm.id}-disk-0" /></div>
            <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
            <button type="submit" class="btn-primary">Add Job</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${guestReps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs for VM ${vm.id}.</td></tr>`}</tbody></table></div></section>`;
      } else if (state.tab === "permissions") {
        html = renderObjectAclSection(`/vms/${vm.id}`, `VM ${vm.id} Permissions`);
      } else {
        const bakPools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
        const curSt = state.vmBakStorage || "local";
        const vmBakList = state.backups.filter((b) => b.name.startsWith(`vzdump-qemu-${vm.id}-`) || b.name.includes(`vm-${vm.id}-`));
        html = `<section class="panel"><div class="panel-head"><h2>VM Backups (Live QMP Fleecing / Suspend / Stop)</h2>
          <div class="action-row">
            <select id="vm-bak-storage" style="min-height:30px;padding:0 8px;width:auto;">${bakPools.map((p) => `<option value="${esc(p.id)}" ${p.id === curSt ? "selected" : ""}>Storage: ${esc(p.id)}</option>`).join("")}</select>
            <select id="vm-bak-mode" style="min-height:30px;padding:0 8px;width:auto;"><option value="snapshot">Mode: Snapshot (Live QMP drive-backup)</option><option value="suspend">Mode: Suspend</option><option value="stop">Mode: Stop</option></select>
            <button type="button" class="btn-primary btn-sm" data-vm-backup="${vm.id}">Backup Now</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Actions</th></tr></thead>
          <tbody>${vmBakList.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download?storage=${encodeURIComponent(curSt)}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button></div></td></tr>`).join("") || `<tr><td colspan="4">No backups for VM ${vm.id} on '${esc(curSt)}'.</td></tr>`}</tbody></table></div></section>`;
      }
    }

  return { html, heading };
}
