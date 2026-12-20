import { api, esc, filterTaskList, formatBytes, formatTabTitle, formatTime, formatUptime, pct, peerFallbackRow, renderFwRuleForm, renderFwRuleRows, renderNotesPanel, renderObjectAclSection, renderTableFilter, renderTagPills, renderTaskFilterBar, state } from "./core.js";
import { renderPowerCard, renderRingGauge, renderSvgChart } from "./charts.js";
import { renderShellPane } from "./console.js";

export function renderNodeView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
  if (state.scopeType === "localnet") {
    heading = `localnetwork (${host}) - ${formatTabTitle(state.tab)}`;
    if (state.tab === "permissions") {
      html = renderObjectAclSection("/sdn/zones/localnetwork", "localnetwork Permissions");
    } else {
      const bridges = (state.interfaces || []).filter((n) => ["bridge", "vlan", "bond"].includes(n.kind) || /^vmbr|^vnet/.test(n.name || ""));
      html = `<section class="panel"><div class="panel-head"><h2>Host Bridges, VLANs &amp; Bonds</h2>${renderTableFilter("tbl-localnet-if", "Filter interfaces...")}</div>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-localnet-if" data-sort-col-idx="0">Interface</th><th class="sortable-th" data-sort-tbody="tbl-localnet-if" data-sort-col-idx="1">Type</th><th class="sortable-th" data-sort-tbody="tbl-localnet-if" data-sort-col-idx="2">State</th><th>Ports / Slaves</th><th>CIDR</th></tr></thead>
        <tbody id="tbl-localnet-if">${bridges.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td><code>${esc(n.kind)}</code></td><td><span class="status-tag status-${n.state === "UP" ? "running" : "stopped"}">${esc(n.state)}</span></td><td><code>${esc(n.ports || "-")}</code></td><td><code>${esc([...(n.ipv4 || []), ...(n.ipv6 || [])].join(", ") || "-")}</code></td></tr>`).join("") || `<tr><td colspan="5">No local bridges/VLANs detected.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>SDN VNets</h2></div>
        <div class="table-wrap"><table><thead><tr><th>VNet</th><th>Zone</th><th>VNI / Tag</th><th>CIDR / DHCP</th></tr></thead>
        <tbody>${(state.sdn || []).map((v) => `<tr><td><strong>${esc(v.name)}</strong></td><td><code>${esc(v.zone_kind || v.zone)}</code></td><td><code>${v.zone_kind === "qinq" ? `S:${v.s_vlan}/C:${v.vni}` : v.vni}</code></td><td><code>${esc(v.cidr || "-")}${v.dhcp_range ? ` (DHCP ${esc(v.dhcp_range)})` : ""}</code></td></tr>`).join("") || `<tr><td colspan="4">No SDN VNets configured.</td></tr>`}</tbody></table></div></section>`;
    }
    return { html, heading };
  }
    heading = `Node '${host}' - ${formatTabTitle(state.tab)}`;
    toolbar.innerHTML = `<button type="button" class="btn-secondary btn-sm" data-open-bulk="1">Bulk Actions</button>
      <button type="button" class="btn-secondary btn-sm" data-node-shell="1">Shell</button>
      <button type="button" class="btn-secondary btn-sm" data-node-power="reboot">Reboot</button>
      <button type="button" class="btn-danger btn-sm" data-node-power="shutdown">Shutdown</button>`;
    if (state.tab === "summary") {
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      const swapPct = t?.swap_total_bytes ? pct(t?.swap_used_bytes, t?.swap_total_bytes) : 0;
      const loads = (t?.load_avg || [0, 0, 0]).map((n) => Number(n || 0).toFixed(2)).join(", ");
      html = `
        <section class="panel">
          <div class="panel-head"><h2>${esc(host)}</h2><span class="status-tag status-running">${t?.kvm_available ? "KVM Enabled" : "QEMU Mode"}</span></div>
          <div class="gauge-grid" style="margin-bottom:12px;">
            ${renderRingGauge("CPU Usage", t?.cpu_usage_pct || 0, `${t?.cpu_cores || 0} Cores · IOwait ${(t?.cpu_iowait_pct || 0).toFixed(1)}%`, "var(--accent)")}
            ${renderRingGauge("RAM Usage", memPct, `${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}`, "var(--indigo)")}
            ${renderRingGauge("HD Space", diskPct, `${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}`, "var(--accent)")}
            ${renderPowerCard(t, host)}
          </div>
          <div class="spec-grid">
            <table class="kv-table"><tbody>
              <tr><td>CPU(s)</td><td>${t?.cpu_cores || 0} x <code>${esc(t?.cpu_model || "x86_64")}</code> (${t?.cpu_sockets || 1} Socket)</td></tr>
              <tr><td>Kernel Version</td><td><code>${esc(t?.kernel || "-")}</code></td></tr>
              <tr><td>Boot Mode</td><td><code>${esc(t?.boot_mode || "BIOS/UEFI")}</code></td></tr>
              <tr><td>Cero VE Version</td><td><code>cero-ve ${esc(state.version || "1.0.0")} (100% Rust)</code></td></tr>
              <tr><td>Uptime &amp; Load</td><td>${formatUptime(t?.uptime_secs)} · Load: <code>${esc(loads)}</code></td></tr>
            </tbody></table>
            <table class="kv-table"><tbody>
              <tr><td>Virtualization</td><td>${t?.kvm_available ? "KVM Hardware Assisted" : "QEMU TCG Software"}</td></tr>
              <tr><td>SWAP Usage</td><td>${t?.swap_total_bytes ? `${swapPct}% (${formatBytes(t?.swap_used_bytes)} / ${formatBytes(t?.swap_total_bytes)})` : "None configured"}</td></tr>
              <tr><td>IO Delay</td><td><code>${(t?.cpu_iowait_pct || 0).toFixed(1)}%</code></td></tr>
              <tr><td>Linux Bridges</td><td><code>${esc((t?.bridges || ["vmbr0"]).join(", "))}</code></td></tr>
              <tr><td>KSM Sharing</td><td>${state.ksm?.available ? `${state.ksm.run ? `<strong>Active</strong> (saved ${formatBytes(state.ksm.saved_bytes)})` : "Disabled"} <button type="button" class="btn-secondary btn-xs" id="toggle-ksm-btn" style="margin-left:6px;">${state.ksm.run ? "Disable KSM" : "Enable KSM"}</button>` : "Unavailable"}</td></tr>
            </tbody></table>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Real-Time Performance (${esc((state.historyRange || "hour").toUpperCase())})</h2>
            <div class="action-row">
              <button type="button" class="${state.historyRange === "hour" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="hour">Live / Hour</button>
              <button type="button" class="${state.historyRange === "day" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="day">Day (24h)</button>
              <button type="button" class="${state.historyRange === "week" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="week">Week (7d)</button>
              <button type="button" class="${state.historyRange === "month" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="month">Month (30d)</button>
              <button type="button" class="${state.historyRange === "year" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="year">Year (365d)</button>
            </div></div>
          <div class="metric-grid">
            ${renderSvgChart("CPU Usage (%)", state.history.map((p) => p.cpu_pct), 100, "var(--accent)", "%")}
            ${renderSvgChart("Server Load (1m)", state.history.map((p) => p.load1 || 0), null, "var(--warn)", "")}
            ${renderSvgChart("IO Delay (%)", state.history.map((p) => p.iowait_pct || 0), 100, "var(--danger)", "%")}
            ${renderSvgChart("Memory Usage (%)", state.history.map((p) => p.mem_pct), 100, "var(--indigo)", "%")}
            ${renderSvgChart("Network RX (KB/s)", state.history.map((p) => p.net_rx_kbs), null, "var(--accent)", " KB/s")}
            ${renderSvgChart("Network TX (KB/s)", state.history.map((p) => p.net_tx_kbs || 0), null, "#8b5cf6", " KB/s")}
            ${state.history.some((p) => p.power_watts != null) ? renderSvgChart("Power Usage (W)", state.history.map((p) => Number(p.power_watts || 0)), null, "var(--warn)", " W") : ""}
          </div>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "network") {
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Network Interfaces &amp; Linux Bridges</h2>
            <div class="action-row">
              ${renderTableFilter("tbl-net", "Filter interfaces...")}
              <button type="button" class="btn-secondary btn-sm" data-quick-modal="net-bridge" data-modal-title="Create Linux Bridge">Create Bridge</button>
              <button type="button" class="btn-secondary btn-sm" data-quick-modal="net-bond" data-modal-title="Create Linux Bond">Create Bond</button>
              <button type="button" class="btn-secondary btn-sm" data-quick-modal="net-vlan" data-modal-title="Create Linux VLAN">Create VLAN</button>
              ${state.netPendingDiff ? `<button type="button" class="btn-secondary btn-sm" id="revert-net-btn">Revert Pending</button>` : ""}
              <button type="button" class="btn-primary btn-sm" id="apply-net-btn">Apply Configuration (ifreload)</button>
            </div>
          </div>
          ${state.netPendingDiff ? `<div class="pending-box" style="margin-bottom:12px;"><strong>Pending Network Changes (/etc/network/interfaces.new):</strong><pre style="margin:6px 0 0;font-family:var(--font-mono);font-size:0.75rem;white-space:pre-wrap;max-height:140px;overflow:auto;">${esc(state.netPendingDiff)}</pre></div>` : ""}
          <template data-modal-tpl="net-bridge"><form id="add-bridge-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Bridge Name</label><input name="name" required placeholder="vmbr1" /></div>
            <div class="field-group" style="margin:0;"><label>Bridge Ports</label><input name="ports" placeholder="none or enp0s8" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="cidr" placeholder="10.10.0.1/24" /></div>
            <div class="field-group" style="margin:0;"><label>Gateway</label><input name="gateway" placeholder="10.10.0.254" /></div>
            <label class="check-row" style="margin-bottom:6px;"><input type="checkbox" name="vlan_aware" value="1" /> VLAN aware</label>
            <button type="submit" class="btn-primary">Create Bridge</button>
          </form></template>
          <template data-modal-tpl="net-bond"><form id="add-bond-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Linux Bond</label><input name="name" required placeholder="bond0" /></div>
            <div class="field-group" style="margin:0;"><label>Slaves</label><input name="slaves" required placeholder="enp0s3 enp0s8" /></div>
            <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode"><option value="802.3ad">LACP (802.3ad)</option><option value="active-backup">Active-Backup</option><option value="balance-rr">Balance-RR</option></select></div>
            <div class="field-group" style="margin:0;"><label>Hash Policy</label><select name="xmit_hash_policy"><option value="layer2+3">layer2+3</option><option value="layer3+4">layer3+4</option><option value="layer2">layer2</option></select></div>
            <div class="field-group" style="margin:0;"><label>LACP Rate</label><select name="lacp_rate"><option value="fast">fast (1s)</option><option value="slow">slow (30s)</option></select></div>
            <button type="submit" class="btn-primary">Create Bond</button>
          </form></template>
          <template data-modal-tpl="net-vlan"><form id="add-vlan-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Linux VLAN</label><input name="name" required placeholder="vmbr0.10" /></div>
            <div class="field-group" style="margin:0;"><label>Raw Device</label><input name="raw_device" placeholder="vmbr0" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="cidr" placeholder="10.10.10.1/24" /></div>
            <button type="submit" class="btn-primary">Create VLAN</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-net" data-sort-col-idx="0">Name</th><th class="sortable-th" data-sort-tbody="tbl-net" data-sort-col-idx="1">Type</th><th class="sortable-th" data-sort-tbody="tbl-net" data-sort-col-idx="2">Active</th><th class="sortable-th" data-sort-tbody="tbl-net" data-sort-col-idx="3">Autostart</th><th>Ports / Slaves</th><th>CIDR (IPv4 / IPv6)</th><th>Gateway</th><th>MTU / Comment</th><th>Action</th></tr></thead>
          <tbody id="tbl-net">${state.interfaces.map((n) => `<tr data-net-row-edit="${esc(n.name)}"><td><strong>${esc(n.name)}</strong></td><td>${esc(n.kind)}</td><td><span class="status-tag status-${n.state === "UP" ? "running" : "stopped"}">${esc(n.state)}</span></td><td>${n.autostart ? "Yes" : "No"}${n.vlan_aware ? " · VLAN" : ""}</td><td><code>${esc(n.ports || "-")}</code></td><td><code>${esc([...(n.ipv4 || []), ...(n.ipv6 || [])].join(", ") || "-")}</code></td><td><code>${esc(n.gateway || "-")}</code></td><td>${n.mtu || "-"}${n.comment ? ` · ${esc(n.comment)}` : ""}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-net-edit="${esc(n.name)}">Edit</button>${n.name === "vmbr0" ? "" : `<button type="button" class="btn-danger btn-xs" data-net-del="${esc(n.name)}">Remove</button>`}</div></td></tr>`).join("") || `<tr><td colspan="9">No interfaces detected.</td></tr>`}</tbody></table></div>
          ${state.openDrawer === "edit-net" && state.editingNet ? `<form id="edit-net-form" class="drawer-form field-row" style="margin-top:10px;align-items:end;"><input type="hidden" name="name" value="${esc(state.editingNet.name)}" /><div class="field-group" style="margin:0;"><label>Edit ${esc(state.editingNet.name)} IPv4/CIDR</label><input name="cidr" value="${esc((state.editingNet.ipv4 || [])[0] || "")}" placeholder="192.168.100.10/24" /></div><div class="field-group" style="margin:0;"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(state.editingNet.gateway || "")}" /></div><div class="field-group" style="margin:0;"><label>IPv6/CIDR</label><input name="ipv6_cidr" value="${esc((state.editingNet.ipv6 || [])[0] || "")}" placeholder="fd00::10/64" /></div><div class="field-group" style="margin:0;"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(state.editingNet.ipv6_gateway || "")}" placeholder="fd00::1" /></div><div class="field-group" style="margin:0;"><label>Bridge Ports</label><input name="ports" value="${esc(state.editingNet.ports || "")}" /></div><div class="field-group" style="margin:0;"><label>MTU</label><input name="mtu" type="number" min="576" max="65536" value="${state.editingNet.mtu || 1500}" style="width:86px;" /></div><div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" value="${esc(state.editingNet.comment || "")}" /></div><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${state.editingNet.dhcp ? "checked" : ""} /> DHCP</label><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="autostart" value="1" ${state.editingNet.autostart !== false ? "checked" : ""} /> Autostart</label><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="vlan_aware" value="1" ${state.editingNet.vlan_aware ? "checked" : ""} /> VLAN Aware</label><button type="submit" class="btn-primary">Stage Changes</button></form>` : ""}
        </section>`;
    } else if (state.tab === "shell") {
      html = renderShellPane("host");
    } else if (state.tab === "options") {
      const nodeOptEditable = ["host-time", "host-dns", "host-hosts"].includes(state.selectedHwRow);
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' Options</h2><div class="action-row"><button type="button" class="btn-primary btn-sm" data-edit-selected ${nodeOptEditable ? "" : "disabled"}>Edit</button><button type="button" class="btn-secondary btn-xs" data-toggle-drawer="host-sys-edit">Edit DNS / Hosts / Timezone</button></div></div>
        ${state.openDrawer === "host-sys-edit" ? `<form id="host-sys-form" class="drawer-form">
          <div class="field-group"><label>Timezone (e.g. Asia/Jakarta, UTC)</label><input name="timezone" placeholder="Asia/Jakarta" /></div>
          <div class="field-row">
            <div class="field-group"><label>DNS (/etc/resolv.conf)</label><textarea name="dns" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.dns || "")}</textarea></div>
            <div class="field-group"><label>Hosts (/etc/hosts)</label><textarea name="hosts" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.hosts || "")}</textarea></div>
          </div>
          <button type="submit" class="btn-primary">Save Host Settings</button>
        </form>` : ""}
        <div class="table-wrap"><table class="kv-table"><tbody>
          <tr data-hw-row="host-time" data-row-edit="node-opt|host-time" tabindex="0" class="${state.selectedHwRow === "host-time" ? "hw-row-selected" : ""}"><td>System Time / Timezone</td><td><code>${esc(state.sysInfo?.time || "-")}</code></td></tr>
          <tr><td>Kernel Samepage Merging (KSM)</td><td>${state.ksm?.available ? `${state.ksm.run ? `<strong>Active</strong> (saved ${formatBytes(state.ksm.saved_bytes)})` : "Disabled"} <button type="button" class="btn-secondary btn-xs" id="toggle-ksm-btn" style="margin-left:6px;">${state.ksm.run ? "Disable KSM" : "Enable KSM"}</button>` : "Unavailable"}</td></tr>
          <tr><td>Datacenter Default Console</td><td><code>${esc(state.dcOptions?.console || "novnc")}</code> (configure in Datacenter &rarr; Options)</td></tr>
          <tr data-hw-row="host-dns" data-row-edit="node-opt|host-dns" tabindex="0" class="${state.selectedHwRow === "host-dns" ? "hw-row-selected" : ""}"><td>DNS Resolvers</td><td><code>${esc((state.sysInfo?.dns || "-").replace(/\s+/g, " ").trim())}</code></td></tr>
          <tr data-hw-row="host-hosts" data-row-edit="node-opt|host-hosts" tabindex="0" class="${state.selectedHwRow === "host-hosts" ? "hw-row-selected" : ""}"><td>Hosts (/etc/hosts)</td><td><code>${esc((state.sysInfo?.hosts || "-").replace(/\s+/g, " ").trim())}</code></td></tr>
        </tbody></table></div></section>`;
    } else if (state.tab === "services") {
      html = `<section class="panel"><div class="panel-head"><h2>System Services</h2>${renderTableFilter("tbl-svc", "Filter services...")}</div>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-svc" data-sort-col-idx="0">Service</th><th class="sortable-th" data-sort-tbody="tbl-svc" data-sort-col-idx="1">Status</th><th class="sortable-th" data-sort-tbody="tbl-svc" data-sort-col-idx="2">Boot</th><th>Description</th><th>Actions</th></tr></thead>
        <tbody id="tbl-svc">${state.services.map((s) => `<tr><td><code>${esc(s.name)}</code></td><td><span class="status-tag status-${s.active === "active" ? "running" : "stopped"}">${esc(s.active)}</span></td><td>${esc(s.enabled)}</td><td>${esc(s.description)}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-svc-act="restart" data-svc-name="${esc(s.name)}">Restart</button><button type="button" class="btn-secondary btn-xs" data-svc-act="start" data-svc-name="${esc(s.name)}">Start</button><button type="button" class="btn-danger btn-xs" data-svc-act="stop" data-svc-name="${esc(s.name)}">Stop</button></div></td></tr>`).join("") || `<tr><td colspan="5">No services reported.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Host Time, DNS &amp; Hosts</h2><div class="action-row"><span class="helper-text" style="margin:0;"><code>${esc(state.sysInfo?.time || "")}</code></span><button type="button" class="btn-secondary btn-xs" data-toggle-drawer="host-sys-edit">Edit DNS / Hosts / Timezone</button></div></div>
        ${state.openDrawer === "host-sys-edit" ? `<form id="host-sys-form" class="drawer-form">
          <div class="field-group"><label>Timezone (e.g. Asia/Jakarta, UTC)</label><input name="timezone" placeholder="Asia/Jakarta" /></div>
          <div class="field-row">
            <div class="field-group"><label>DNS (/etc/resolv.conf)</label><textarea name="dns" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.dns || "")}</textarea></div>
            <div class="field-group"><label>Hosts (/etc/hosts)</label><textarea name="hosts" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.hosts || "")}</textarea></div>
          </div>
          <button type="submit" class="btn-primary">Save Host Settings</button>
        </form>` : ""}
        <div class="spec-grid">
          <div class="metric-block"><div class="metric-label"><span>DNS (/etc/resolv.conf)</span></div><pre style="margin:0;font-family:var(--font-mono);font-size:0.78rem;white-space:pre-wrap;">${esc(state.sysInfo?.dns || "-")}</pre></div>
          <div class="metric-block"><div class="metric-label"><span>Hosts (/etc/hosts)</span></div><pre style="margin:0;font-family:var(--font-mono);font-size:0.78rem;white-space:pre-wrap;">${esc(state.sysInfo?.hosts || "-")}</pre></div>
        </div></section>`;
    } else if (state.tab === "certificates") {
      const tc = state.tlsCert || {};
      html = `<section class="panel"><div class="panel-head"><h2>Node TLS Certificates</h2></div>
        <table class="kv-table" style="margin-bottom:12px;"><tbody>
          <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
          <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
          <tr><td>Valid Until</td><td><code>${esc(tc.not_after || "-")}</code></td></tr>
          <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || tc.fingerprint || "-")}</code></td></tr>
        </tbody></table>
        <form id="node-cert-upload-form">
          <div class="field-row">
            <div class="field-group"><label>Certificate Chain (PEM)</label><textarea name="cert_pem" rows="4" required style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="-----BEGIN CERTIFICATE-----"></textarea></div>
            <div class="field-group"><label>Private Key (PEM)</label><textarea name="key_pem" rows="4" required style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="-----BEGIN PRIVATE KEY-----"></textarea></div>
          </div>
          <button type="submit" class="btn-primary">Upload Custom Certificate</button>
        </form></section>`;
    } else if (state.tab === "firewall") {
      const fopt = state.fwOptions || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", log_level: "nolog" };
      const nodeRules = state.firewall.filter((r) => r.scope === "node");
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' Firewall (nftables)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div>
        <form id="fw-options-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${fopt.enabled !== false ? "checked" : ""} /> Firewall Enabled</label>
          <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${fopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${fopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Log Level</label><select name="log_level">${["nolog","info","warning","err","debug"].map((lv) => `<option value="${lv}" ${(fopt.log_level || "nolog") === lv ? "selected" : ""}>${lv}</option>`).join("")}</select></div>
          <button type="submit" class="btn-secondary btn-sm">Save Host Policy</button>
        </form>
        ${renderFwRuleForm("node", "any, lan_net, +mgmt", "btn-primary")}
        <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
        <tbody>${renderFwRuleRows(nodeRules, "No node-specific firewall rules yet.")}</tbody></table></div>
        <div style="margin-top:12px;"><div class="metric-label"><span>Firewall Log (journalctl)</span></div><div class="shell-box" data-scroll-key="node-fwlog" style="height:160px;">${esc((state.fwLog || []).slice(0, 20).join("\n") || "No kernel firewall drop logs recorded.")}</div></div></section>`;
    } else if (state.tab === "replication") {
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' ZFS Replication Jobs</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="node-rep-add" data-modal-title="Add Replication Job">Add Job</button></div>
        <template data-modal-tpl="node-rep-add"><form id="rep-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required placeholder="rpool/data" /></div>
          <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
          <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required placeholder="rpool/replica" /></div>
          <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
          <button type="submit" class="btn-primary">Add Job</button>
        </form></template>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${state.replications.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs configured.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "accesslog") {
      html = `<section class="panel"><div class="panel-head"><h2>Access &amp; Security Audit Log</h2>${renderTableFilter("tbl-accesslog", "Filter user, action, target...")}</div>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-accesslog" data-sort-col-idx="0">Time</th><th class="sortable-th" data-sort-tbody="tbl-accesslog" data-sort-col-idx="1">User</th><th class="sortable-th" data-sort-tbody="tbl-accesslog" data-sort-col-idx="2">Action</th><th class="sortable-th" data-sort-tbody="tbl-accesslog" data-sort-col-idx="3">Target</th><th class="sortable-th" data-sort-tbody="tbl-accesslog" data-sort-col-idx="4">Result</th><th>Detail</th></tr></thead>
        <tbody id="tbl-accesslog">${(state.auditLog || []).map((ev) => `<tr><td>${formatTime(ev.ts)}</td><td><strong>${esc(ev.user)}</strong></td><td><code>${esc(ev.action)}</code></td><td><code>${esc(ev.target)}</code></td><td><span class="status-tag status-${ev.ok ? "running" : "stopped"}">${ev.ok ? "ok" : "denied"}</span></td><td>${esc(ev.detail || "-")}</td></tr>`).join("") || `<tr><td colspan="6">No access log entries recorded yet.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "syslog") {
      html = `<section class="panel"><div class="panel-head"><h2>System Log (journalctl)</h2><button type="button" class="btn-secondary btn-sm" id="refresh-syslog-btn">Refresh</button></div>
        <div class="shell-box" data-scroll-key="node-syslog" style="height:420px;">${esc((state.syslog || []).join("\n") || "Click Refresh to load journalctl entries.")}</div></section>`;
    } else if (state.tab === "updates") {
      const usub = state.updatesSubTab || "packages";
      html = `<div class="sub-tabs">
          <button type="button" class="sub-tab ${usub === "packages" ? "active" : ""}" data-updates-sub="packages">Packages (${state.updates.length})</button>
          <button type="button" class="sub-tab ${usub === "repos" ? "active" : ""}" data-updates-sub="repos">Repositories (${(state.aptRepos || []).length})</button>
          <button type="button" class="sub-tab ${usub === "history" ? "active" : ""}" data-updates-sub="history">History (${(state.aptHistory || []).length})</button>
        </div>
        ${usub === "packages" ? `<section class="panel"><div class="panel-head"><h2>APT Package Updates</h2>
        <div class="action-row">${renderTableFilter("tbl-apt", "Filter packages...")}${state.upgrading ? `<span class="status-tag status-running">Upgrading in background...</span>` : ""}<button type="button" class="btn-secondary btn-sm" id="refresh-apt-btn">Refresh (apt-get update)</button><button type="button" class="btn-primary btn-sm" id="upgrade-apt-btn" ${state.upgrading ? "disabled" : ""}>${state.upgrading ? "Upgrading..." : "Upgrade All"}</button></div></div>
        <p class="helper-text">Cero VE Repository: <code>deb [trusted=yes] https://cerosphere.github.io/CeroVE/apt ./</code> + Debian 13 <code>trixie-security</code> (No-Subscription, Free Forever)</p>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-apt" data-sort-col-idx="0">Upgradable Packages (${state.updates.length})</th><th>Changelog</th></tr></thead>
        <tbody id="tbl-apt">${state.updates.map((u) => { const pkgName = String(u).trim().split(/[\s/]+/)[0]; return `<tr><td><code>${esc(u)}</code></td><td><button type="button" class="btn-secondary btn-xs" data-apt-changelog="${esc(pkgName)}">Changelog</button></td></tr>`; }).join("") || `<tr><td colspan="2">System is up to date.</td></tr>`}</tbody></table></div>
        ${state.upgrading || state.upgradeLog.length ? `<div style="margin-top:12px;"><div class="metric-label"><span>Live Upgrade Log (systemd-run)</span><span>${state.upgrading ? "Running" : "Last Run"}</span></div><div class="shell-box" data-scroll-key="node-upgrade-log" data-auto-follow="1" style="height:200px;">${esc(state.upgradeLog.join("\n") || "Starting apt-get upgrade...")}</div></div>` : ""}</section>` : ""}
        ${usub === "repos" ? `<section class="panel"><div class="panel-head"><h2>APT Repositories (<code>/etc/apt/sources.list*</code>)</h2>
          <div class="action-row">
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-security">+ Security (DEB822)</button>
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-updates">+ Updates (DEB822)</button>
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-backports">+ Backports (DEB822)</button>
          </div></div>
          <form id="apt-repo-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>APT Line (deb ...)</label><input name="line" required placeholder="deb http://deb.debian.org/debian trixie main contrib non-free-firmware" /></div>
            <div class="field-group" style="margin:0;"><label>List File Name</label><input name="filename" placeholder="cero-custom" /></div>
            <button type="submit" class="btn-secondary">Add Repository</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Enabled</th><th>Type</th><th>URI</th><th>Suites</th><th>Components</th><th>File</th><th>Toggle</th></tr></thead>
          <tbody>${(state.aptRepos || []).map((r) => `<tr><td><span class="status-tag status-${r.enabled ? "running" : "stopped"}">${r.enabled ? "Enabled" : "Disabled"}</span></td><td><code>${esc(r.kind)}</code>${String(r.file || "").endsWith(".sources") ? ` <span class="tag-pill">DEB822</span>` : ""}</td><td><code>${esc(r.uri)}</code></td><td><code>${esc(r.suites)}</code></td><td><code>${esc(r.components)}</code></td><td><code>${esc(r.file)}</code></td><td><button type="button" class="btn-secondary btn-xs" data-repo-toggle="${r.index}|${esc(r.file)}|${r.enabled ? "0" : "1"}">${r.enabled ? "Disable" : "Enable"}</button></td></tr>`).join("") || `<tr><td colspan="7">No APT repositories found.</td></tr>`}</tbody></table></div></section>` : ""}
        ${usub === "history" ? `<section class="panel"><div class="panel-head"><h2>APT History (<code>/var/log/apt/history.log</code>)</h2>${renderTableFilter("tbl-apt-hist", "Filter history...")}</div>
          <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-apt-hist" data-sort-col-idx="0">Start Date</th><th>Command</th><th>Install</th><th>Upgrade</th><th>Remove</th></tr></thead>
          <tbody id="tbl-apt-hist">${(state.aptHistory || []).map((h) => `<tr><td><code>${esc(h.start_date || "-")}</code></td><td><code>${esc(h.command || "-")}</code></td><td><code>${esc(h.install || "-")}</code></td><td><code>${esc(h.upgrade || "-")}</code></td><td><code>${esc(h.remove || h.purge || "-")}</code></td></tr>`).join("") || `<tr><td colspan="5">No APT history entries found.</td></tr>`}</tbody></table></div></section>` : ""}`;
    } else if (state.tab === "tasks") {
      const filteredTasks = filterTaskList(state.tasks);
      html = `<section class="panel"><div class="panel-head"><h2>Node Task History (Click row to inspect UPID log)</h2>${renderTaskFilterBar()}</div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>UPID / Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${filteredTasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><code>${esc(tk.target || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="5">No matching tasks found.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "ceph") {
      const c = state.ceph || { installed: false, health: "UNKNOWN", summary: "Loading Ceph status..." };
      const csub = state.cephSubTab || "status";
      const osds = state.cephOsds || [];
      const pools = state.cephPools || [];
      const cd = state.cephDiag;
      const monLines = String(c.summary || "").split("\n").filter((ln) => /\b(mon|mgr|mds|quorum)\b/i.test(ln));
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${csub === "status" ? "active" : ""}" data-ceph-sub="status">Status</button>
          <button type="button" class="sub-tab ${csub === "monitors" ? "active" : ""}" data-ceph-sub="monitors">Monitors</button>
          <button type="button" class="sub-tab ${csub === "osds" ? "active" : ""}" data-ceph-sub="osds">OSDs (${osds.length})</button>
          <button type="button" class="sub-tab ${csub === "pools" ? "active" : ""}" data-ceph-sub="pools">Pools (${pools.length})</button>
          <button type="button" class="sub-tab ${csub === "cephfs" ? "active" : ""}" data-ceph-sub="cephfs">CephFS / MDS</button>
          <button type="button" class="sub-tab ${csub === "rgw" ? "active" : ""}" data-ceph-sub="rgw">Object / RGW</button>
          <button type="button" class="sub-tab ${csub === "log" ? "active" : ""}" data-ceph-sub="log">CRUSH / Logs</button>
        </div>
        ${csub === "status" ? `<section class="panel"><div class="panel-head"><h2>Ceph Distributed Storage (MON / MGR / OSD / RBD / CephFS)</h2>
          <div class="action-row"><span class="status-tag status-${c.health === "HEALTH_OK" ? "running" : "stopped"}">${esc(c.health)}</span>${c.installed ? `<button type="button" class="btn-secondary btn-sm" id="ceph-boot-btn">Bootstrap MON + MGR</button><button type="button" class="btn-secondary btn-sm" id="ceph-join-btn">Join / Sync Cluster</button>` : `<button type="button" class="btn-primary btn-sm" id="ceph-install-btn">Install Ceph</button>`}</div></div>
          <div class="shell-box" data-scroll-key="node-ceph" style="height:240px;">${esc(c.summary)}</div></section>` : ""}
        ${csub === "monitors" ? `<section class="panel"><div class="panel-head"><h2>Ceph Monitors &amp; Managers (MON / MGR)</h2>
          <div class="action-row">${c.installed ? `<button type="button" class="btn-secondary btn-sm" id="ceph-boot-btn">Bootstrap MON + MGR</button><button type="button" class="btn-secondary btn-sm" id="ceph-join-btn">Join / Sync Cluster</button>` : `<button type="button" class="btn-primary btn-sm" id="ceph-install-btn">Install Ceph</button>`}</div></div>
          <div class="shell-box" data-scroll-key="node-ceph-mon" style="height:220px;">${esc(monLines.join("\n") || (c.installed ? c.summary : "Ceph is not installed on this node."))}</div></section>` : ""}
        ${csub === "osds" ? `<section class="panel"><div class="panel-head"><h2>Ceph OSDs (Object Storage Daemons)</h2>${c.installed ? `<button type="button" class="btn-primary btn-sm" data-quick-modal="ceph-osd-add" data-modal-title="Create OSD">Create OSD</button>` : ""}</div>
          ${c.installed ? `<template data-modal-tpl="ceph-osd-add"><form id="ceph-osd-form" class="field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Create OSD on Block Device</label><input name="device" required placeholder="/dev/sdb" /></div><button type="submit" class="btn-primary">Create OSD</button></form></template>` : `<p class="helper-text">Install Ceph in the Status tab to create OSDs.</p>`}
          <div class="table-wrap"><table><thead><tr><th>OSD</th><th>Name</th><th>Status</th><th>Device Class</th><th>Weight</th><th>Actions</th></tr></thead><tbody>${osds.map((o) => `<tr><td>${esc(o.id ?? "-")}</td><td><strong>${esc(o.name || "-")}</strong></td><td><span class="status-tag status-${o.status === "up" ? "running" : "stopped"}">${esc(o.status || "-")}</span></td><td><code>${esc(o.device_class || "-")}</code></td><td>${esc(o.crush_weight ?? "-")}</td><td>${o.id !== undefined ? `<div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ceph-osd-act="${esc(o.id)}|in">In</button><button type="button" class="btn-secondary btn-xs" data-ceph-osd-act="${esc(o.id)}|out">Out</button><button type="button" class="btn-secondary btn-xs" data-ceph-osd-act="${esc(o.id)}|reweight">Reweight</button><button type="button" class="btn-danger btn-xs" data-ceph-osd-act="${esc(o.id)}|destroy">Destroy</button></div>` : "-"}</td></tr>`).join("") || `<tr><td colspan="6">No Ceph OSDs reported.</td></tr>`}</tbody></table></div></section>` : ""}
        ${csub === "pools" ? `<section class="panel"><div class="panel-head"><h2>Ceph RBD Pools</h2>${c.installed ? `<button type="button" class="btn-primary btn-sm" data-quick-modal="ceph-pool-add" data-modal-title="Create Pool">Create Pool</button>` : ""}</div>
          ${c.installed ? `<template data-modal-tpl="ceph-pool-add"><form id="ceph-pool-form" class="field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Create RBD Pool</label><input name="name" required placeholder="ceph-vm" /></div><div class="field-group" style="margin:0;"><label>PG Num</label><input name="pg_num" type="number" min="8" max="512" value="32" /></div><button type="submit" class="btn-primary">Create Pool</button></form></template>` : `<p class="helper-text">Install Ceph in the Status tab to manage RBD pools.</p>`}
          <div class="table-wrap"><table><thead><tr><th>Pool ID</th><th>Pool Name</th><th>Action</th></tr></thead><tbody>${pools.map((p) => `<tr><td>${esc(p.id)}</td><td><strong>${esc(p.name)}</strong></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ceph-pool-edit="${esc(p.name)}">Edit</button><button type="button" class="btn-danger btn-xs" data-ceph-pool-del="${esc(p.name)}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="3">No Ceph pools yet.</td></tr>`}</tbody></table></div></section>` : ""}
        ${csub === "cephfs" ? `<section class="panel"><div class="panel-head"><h2>CephFS / Metadata Servers (MDS)</h2>${c.installed ? `<button type="button" class="btn-primary btn-sm" data-quick-modal="ceph-fs-add" data-modal-title="Create CephFS">Create CephFS</button>` : ""}</div>
          ${c.installed ? `<template data-modal-tpl="ceph-fs-add"><form id="ceph-fs-form" class="field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Create CephFS (MDS + Shared Storage)</label><input name="name" required placeholder="cephfs" /></div><button type="submit" class="btn-primary">Create CephFS</button></form></template>` : `<p class="helper-text">Install Ceph in the Status tab to create CephFS.</p>`}
          <div class="shell-box" style="height:180px;">${esc(String(c.summary || "").split("\n").filter((ln) => /mds|fs:|cephfs/i.test(ln)).join("\n") || "No active CephFS / MDS entries reported.")}</div></section>` : ""}
        ${csub === "rgw" ? `<section class="panel"><div class="panel-head"><h2>Ceph Object Gateway (RGW / S3)</h2><span class="status-tag status-stopped">Not in PVE 9 / Cero VE</span></div>
          <p class="helper-text">Proxmox VE 9.3.1 does not ship a Ceph RGW module in its Web UI or API2 either. For S3 object backups, configure an external S3/MinIO/R2 endpoint under Datacenter -&gt; Backup -&gt; Remote Backup Target.</p></section>` : ""}
        ${csub === "log" ? `<section class="panel"><div class="panel-head"><h2>Ceph CRUSH Tree &amp; Cluster Logs</h2><div class="action-row"><button type="button" class="btn-secondary btn-sm" id="ceph-diag-refresh-btn">Refresh Logs</button><button type="button" class="btn-secondary btn-sm" id="ceph-diag-btn">Pop-out Modal</button></div></div>
          <div class="shell-box" data-scroll-key="node-ceph-diag" style="height:320px;">${esc(cd ? (cd.installed ? `=== ceph osd tree ===\n${cd.crush || "(empty)"}\n\n=== ceph log last 30 ===\n${cd.logs || "(empty)"}` : (cd.message || "Ceph CLI not installed on host.")) : "Click 'Refresh Logs' to load CRUSH tree and cluster log.")}</div></section>` : ""}`;
    } else if (state.tab === "pci") {
      html = `<section class="panel"><div class="panel-head"><h2>Host PCIe / GPU Devices (VFIO Passthrough)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>BDF Address</th><th>Device</th></tr></thead>
        <tbody>${state.pciDevices.map((d) => `<tr><td><code>${esc(d.bdf)}</code></td><td>${esc(d.description)}</td></tr>`).join("") || `<tr><td colspan="2">No PCI devices reported (lspci).</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>PVE 9 Hardware Resource Mappings (PCI / USB / Dir)</h2></div>
        <form id="mapping-form" class="field-row" style="margin-bottom:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Mapping ID</label><input name="id" required placeholder="gpu-rtx" /></div>
          <div class="field-group" style="margin:0;"><label>Kind</label><select name="kind"><option value="pci">PCI / GPU</option><option value="usb">USB Device</option><option value="dir">Directory Path</option></select></div>
          <div class="field-group" style="margin:0;"><label>Device ID (BDF, vid:pid, or /path)</label><input name="device_id" required placeholder="0000:01:00.0 or 046d:c52b" /></div>
          <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="GPU passthrough" /></div>
          <button type="submit" class="btn-primary">Save Mapping</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Kind</th><th>Device</th><th>Node</th><th>Comment</th><th>Action</th></tr></thead>
        <tbody>${(state.mappings || []).map((m) => `<tr><td><strong>${esc(m.id)}</strong></td><td><code>${esc(m.kind)}</code></td><td><code>${esc(m.device_id)}</code></td><td><code>${esc(m.node || host)}</code></td><td>${esc(m.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-mapping-del="${esc(m.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No resource mappings defined.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>SR-IOV Virtual Functions &amp; vGPU (mdev)</h2></div>
        <div class="table-wrap" style="margin-bottom:8px;"><table><thead><tr><th>BDF</th><th>Driver</th><th>VFs (Current / Total)</th><th>mdev Types</th><th>Configure</th></tr></thead>
        <tbody>${(state.sriov?.sriov || []).map((s) => `<tr><td><code>${esc(s.bdf)}</code></td><td><code>${esc(s.driver || "-")}</code></td><td>${s.num_vfs} / ${s.total_vfs}</td><td><code>${esc((s.mdev_types || []).join(", ") || "-")}</code></td><td>${s.total_vfs > 0 ? `<form class="sriov-form action-row" data-sriov-bdf="${esc(s.bdf)}"><input name="numvfs" type="number" min="0" max="${s.total_vfs}" value="${s.num_vfs}" style="width:68px;" /><button type="submit" class="btn-secondary btn-xs">Set VFs</button></form>` : "-"}</td></tr>`).join("") || `<tr><td colspan="5">No SR-IOV or mdev-capable PCIe devices detected on host.</td></tr>`}</tbody></table></div>
        <div class="table-wrap"><table><thead><tr><th>Active mdev UUID</th><th>Parent BDF</th><th>Type</th></tr></thead>
        <tbody>${(state.sriov?.mdev || []).map((m) => `<tr><td><code>${esc(m.uuid)}</code></td><td><code>${esc(m.parent)}</code></td><td><code>${esc(m.mdev_type)}</code></td></tr>`).join("") || `<tr><td colspan="3">No active mediated devices (vGPU/mdev).</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "smb") {
      const s = state.smb || { installed: false, active: false, shares: [], users: [] };
      const hostIp = window.location.hostname || "cerove";
      html = `<section class="panel">
        <div class="panel-head">
          <h2>NAS / SMB Shares (Samba)</h2>
          <div class="action-row">
            <span class="status-tag status-${s.active ? "running" : "stopped"}">${s.installed ? (s.active ? "Samba Active" : "Samba Stopped") : "Not Installed"}</span>
            ${s.installed ? "" : `<button type="button" class="btn-primary btn-sm" id="smb-install-btn">Install Samba</button>`}
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="smb-add">+ Add Share</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="smb-user">+ SMB User</button>
          </div>
        </div>
        <p class="helper-text">Windows / Mac / Mobile Path: <code>\\\\${esc(hostIp)}\\&lt;share-name&gt;</code> &nbsp;|&nbsp; Workgroup: <code>WORKGROUP</code></p>
        ${state.openDrawer === "smb-add" ? `<form id="smb-share-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Share Name</label><input name="name" required placeholder="media" /></div>
          <div class="field-group" style="margin:0;"><label>Directory / Mounted Disk</label><input name="path" required placeholder="/mnt/cero-disks/media" list="mounted-paths-list" /><datalist id="mounted-paths-list">${state.pools.map((p) => `<option value="${esc(p.mountpoint)}"></option>`).join("")}</datalist></div>
          <div class="field-group" style="margin:0;"><label>Access</label><select name="guest_ok"><option value="1">Public (Guest)</option><option value="0">Private (SMB User)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Permission</label><select name="read_only"><option value="0">Read / Write</option><option value="1">Read Only</option></select></div>
          <div class="field-group" style="margin:0;"><label>Valid Users (if Private)</label><input name="valid_users" placeholder="nasadmin" /></div>
          <button type="submit" class="btn-primary">Create Share</button>
        </form>` : ""}
        ${state.openDrawer === "smb-user" ? `<form id="smb-user-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>SMB Username</label><input name="username" required placeholder="nasadmin" /></div>
          <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" required minlength="4" /></div>
          <button type="submit" class="btn-primary">Save SMB User</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Share Name</th><th>Path</th><th>Access</th><th>Permission</th><th>Action</th></tr></thead>
        <tbody>${(s.shares || []).map((sh) => `<tr><td><strong>${esc(sh.name)}</strong></td><td><code>${esc(sh.path)}</code></td><td>${sh.guest_ok ? "Public (Guest)" : `Private (${esc(sh.valid_users || "auth")})`}</td><td>${sh.read_only ? "Read Only" : "Read / Write"}</td><td><button type="button" class="btn-danger btn-xs" data-smb-del="${esc(sh.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No SMB shares yet. Click <strong>+ Add Share</strong> to turn any disk or folder into a NAS share.</td></tr>`}</tbody></table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>SMB Users (Windows / Mac Authentication)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Username</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${(s.users || []).map((u) => `<tr><td><strong>${esc(u)}</strong></td><td><span class="status-tag status-running">Active</span></td><td><button type="button" class="btn-danger btn-xs" data-smb-user-del="${esc(u)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No private SMB users created.</td></tr>`}</tbody></table></div>
      </section>`;
    } else {
      const sub = state.diskSubTab || "physical";
      const unmounted = state.detailedDisks.filter((d) => d.mountpoint === "-" || !d.mountpoint);
      html = `<section class="panel">
        <div class="panel-head">
          <h2>Disks, S.M.A.R.T &amp; RAID Storage</h2>
          <div class="action-row">
            <button type="button" class="btn-secondary btn-sm" id="scan-raid-btn">Scan &amp; Import RAID</button>
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="raid-create">+ Create RAID</button>
          </div>
        </div>
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${sub === "physical" ? "active" : ""}" data-disk-sub="physical">Physical Disks &amp; Import</button>
          <button type="button" class="sub-tab ${sub === "raid" ? "active" : ""}" data-disk-sub="raid">RAID Arrays (mdadm / Btrfs / ZFS)</button>
          <button type="button" class="sub-tab ${sub === "mounted" ? "active" : ""}" data-disk-sub="mounted">Mounted Storage Pools</button>
        </div>
        ${state.openDrawer === "raid-create" ? `<form id="raid-create-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Array / Pool Name</label><input name="name" required placeholder="nas-raid1" /></div>
          <div class="field-group" style="margin:0;"><label>Engine</label><select name="engine"><option value="mdadm">mdadm (Linux RAID)</option><option value="btrfs">Btrfs Native RAID</option><option value="zfs">ZFS Pool</option></select></div>
          <div class="field-group" style="margin:0;"><label>RAID Level</label><select name="level"><option value="raid1">RAID 1 / Mirror</option><option value="raid0">RAID 0 (Stripe)</option><option value="raid5">RAID 5 / RAIDZ</option><option value="raid6">RAID 6 / RAIDZ2</option><option value="raid10">RAID 10</option><option value="mirror">ZFS Mirror</option><option value="raidz">ZFS RAIDZ1</option></select></div>
          <div class="field-group" style="margin:0;"><label>Devices (comma, min 2)</label><input name="devices" required placeholder="/dev/sdb,/dev/sdc" /></div>
          <button type="submit" class="btn-primary">Create RAID</button>
        </form>` : ""}
        ${
          sub === "raid"
            ? `<div class="table-wrap"><table><thead><tr><th>Array / Pool</th><th>Engine</th><th>Level</th><th>Devices</th><th>Capacity</th><th>Status</th></tr></thead>
               <tbody>${state.raidArrays.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.engine)}</code></td><td>${esc(r.level)}</td><td><code>${esc(r.devices)}</code></td><td>${esc(r.capacity)}</td><td><span class="status-tag status-running">${esc(r.status)}</span></td></tr>`).join("") || `<tr><td colspan="6">No RAID arrays detected. Click <strong>Scan &amp; Import RAID</strong> (TrueNAS / ZimaOS / FygoOS) or <strong>+ Create RAID</strong>.</td></tr>`}</tbody></table></div>`
            : sub === "mounted"
            ? `<div class="table-wrap"><table><thead><tr><th>Pool ID</th><th>Type</th><th>Mountpoint</th><th>Content</th><th>Action</th></tr></thead>
               <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td><button type="button" class="btn-secondary btn-xs" data-quick-smb="${esc(p.id)}|${esc(p.mountpoint)}">Share via SMB</button></td></tr>`).join("")}</tbody></table></div>`
            : `<div class="table-wrap"><table><thead><tr><th>Device</th><th>Size</th><th>Type</th><th>Format</th><th>Mountpoint</th><th>Model</th><th>Actions</th></tr></thead>
               <tbody>${state.detailedDisks.map((d) => `<tr>
                 <td><code>${esc(d.path)}</code></td><td>${esc(d.size)}</td><td>${esc(d.disk_type)}</td><td><code>${esc(d.fstype)}</code></td><td><code>${esc(d.mountpoint)}</code></td><td>${esc(d.model)}</td>
                 <td><div class="action-row">
                   ${d.kind === "disk" ? `<button type="button" class="btn-secondary btn-xs" data-disk-detail="${esc(d.path)}">Detail / SMART</button>` : ""}
                   ${d.mountpoint === "-" && d.fstype !== "-" ? `<button type="button" class="btn-primary btn-xs" data-disk-mount="${esc(d.path)}|${esc(d.name)}">Import &amp; Mount</button>` : ""}
                   ${d.mountpoint === "-" && d.kind === "disk" ? `<button type="button" class="btn-secondary btn-xs" data-disk-gpt="${esc(d.path)}">Init GPT</button><button type="button" class="btn-danger btn-xs" data-disk-wipe="${esc(d.path)}">Wipe</button>` : ""}
                   ${d.mountpoint === "-" ? `<button type="button" class="btn-danger btn-xs" data-disk-fmt="${esc(d.path)}">Format</button>` : ""}
                 </div></td></tr>`).join("") || `<tr><td colspan="7">No block disks detected (${unmounted.length}).</td></tr>`}</tbody></table></div>`
        }
      </section>`;
    }

  return { html, heading };
}

export function renderPeerView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
    if (state.scopeType === "peernode") {
      const peer = (state.clusterPeers || []).find((p) => p.name === state.scopeId) || { name: state.scopeId, online: false, vms: [], containers: [] };
      const pt = peer.telemetry || {};
      const pd = state.peerDetail;
      toolbar.innerHTML = `<button type="button" class="btn-secondary btn-sm" data-peer-shell="${esc(peer.name)}:host">Shell</button>`;
      heading = `Peer Node '${peer.name}' - ${formatTabTitle(state.tab)}`;
      if (state.tab === "shell") {
        html = renderShellPane(`peer:${peer.name}:host`);
      } else if (state.tab === "services") {
        const svcs = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' System Services</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Unit</th><th>Load / State</th><th>Action</th></tr></thead><tbody>
          ${svcs.map((s) => `<tr><td><code>${esc(s.unit || s.name || "")}</code></td><td><span class="status-tag status-${s.active === "active" || s.sub === "running" ? "running" : "stopped"}">${esc(s.active || s.state || "-")}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/services/${encodeURIComponent(s.unit || s.name)}/restart">Restart</button></td></tr>`).join("") || peerFallbackRow(3, "No peer services reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "network") {
        const ifaces = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Network Interfaces</h2><button type="button" class="btn-primary btn-xs" data-quick-modal="peer-net-add" data-modal-title="Add Bridge on ${esc(peer.name)}">Add Bridge</button></div>
          <template data-modal-tpl="peer-net-add"><form id="peer-proxy-form" data-peer-node="${esc(peer.name)}" data-peer-method="POST" data-peer-path="/api/v1/network/bridge">
            <div class="field-row"><div class="field-group"><label>Bridge Name</label><input name="name" required placeholder="vmbr1" /></div><div class="field-group"><label>Ports (opt.)</label><input name="ports" placeholder="enp0s3" /></div></div>
            <div class="field-row"><div class="field-group"><label>IPv4 CIDR (opt.)</label><input name="cidr" placeholder="192.168.10.1/24" /></div><div class="field-group"><label>Gateway (opt.)</label><input name="gateway" placeholder="192.168.10.254" /></div></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="autostart" value="1" checked /> Autostart</label>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Create Bridge</button></div>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>Interface</th><th>Type / State</th><th>Address</th></tr></thead><tbody>
          ${ifaces.map((n) => {
            const v4 = Array.isArray(n.ipv4) ? n.ipv4 : [n.ipv4 || n.cidr || n.address];
            const v6 = Array.isArray(n.ipv6) ? n.ipv6 : [n.ipv6];
            const addrs = [...v4, ...v6].filter(Boolean).join(" · ") || "-";
            return `<tr><td><code>${esc(n.name || n.iface || "")}</code></td><td>${esc(n.kind || n.state || "-")}</td><td><code>${esc(addrs)}</code></td></tr>`;
          }).join("") || peerFallbackRow(3, "No peer interfaces reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "updates") {
        const upd = Array.isArray(pd?.data) ? pd.data : (Array.isArray(pd) ? pd : []);
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Updates</h2>
          <div class="action-row">
            ${pd?.upgrading ? `<span class="status-tag status-running">Upgrading...</span>` : ""}
            <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/updates/refresh">Refresh</button>
            <button type="button" class="btn-primary btn-sm" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/updates/upgrade">Upgrade</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Package</th><th>Version</th></tr></thead><tbody>
          ${upd.map((u) => {
            if (typeof u === "string") return `<tr><td><code>${esc(u)}</code></td><td><code>-</code></td></tr>`;
            return `<tr><td><code>${esc(u.package || u.name || "")}</code></td><td><code>${esc(u.candidate || u.new_version || u.version || "")}</code></td></tr>`;
          }).join("") || peerFallbackRow(2, "System up to date.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "disks") {
        const disks = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Physical Disks</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Device</th><th>Model</th><th>Size</th><th>Mount / Usage</th></tr></thead><tbody>
          ${disks.map((d) => `<tr><td><code>${esc(d.path || d.device || d.name || "")}</code></td><td>${esc(d.model || "-")}</td><td>${esc(d.capacity || d.size || formatBytes(d.size_bytes || 0))}</td><td><code>${esc(d.used_by || d.mountpoint || d.fstype || "-")}</code></td></tr>`).join("") || peerFallbackRow(4, "No peer disks reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "syslog") {
        const lines = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' System Log</h2></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<div class="shell-box" data-scroll-key="peer-syslog" style="height:420px;">${esc(lines.join("\n") || (state.peerDetailStatus === "loading" ? "Loading peer syslog..." : "No journalctl entries reported."))}</div>`}</section>`;
      } else if (state.tab === "certificates") {
        const tc = (pd && !Array.isArray(pd)) ? pd : {};
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' TLS Certificate</h2></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<table class="kv-table"><tbody>
            <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
            <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
            <tr><td>Valid Until</td><td><code>${esc(tc.not_after || "-")}</code></td></tr>
            <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || tc.fingerprint || "-")}</code></td></tr>
          </tbody></table>`}</section>`;
      } else if (state.tab === "ceph") {
        const cp = (pd && !Array.isArray(pd)) ? pd : {};
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Ceph</h2><span class="status-tag status-${cp.health === "HEALTH_OK" ? "running" : "stopped"}">${esc(cp.health || "UNCONFIGURED")}</span></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<div class="shell-box" data-scroll-key="peer-ceph" style="height:260px;">${esc(cp.summary || (state.peerDetailStatus === "loading" ? "Loading Ceph status..." : "No Ceph cluster configured on peer."))}</div>`}</section>`;
      } else if (state.tab === "firewall") {
        const fw = Array.isArray(pd) ? pd.filter((r) => r.scope === "node") : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Node Firewall Rules</h2><button type="button" class="btn-primary btn-xs" data-quick-modal="peer-fw-add" data-modal-title="Add Node Firewall Rule on ${esc(peer.name)}">Add Rule</button></div>
          <template data-modal-tpl="peer-fw-add"><form id="peer-proxy-form" data-peer-node="${esc(peer.name)}" data-peer-method="POST" data-peer-path="/api/v1/firewall">
            <input type="hidden" name="scope" value="node" />
            <div class="field-row"><div class="field-group"><label>Direction</label><select name="direction"><option value="IN">IN</option><option value="OUT">OUT</option></select></div><div class="field-group"><label>Action</label><select name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div><div class="field-group"><label>Proto</label><select name="protocol"><option value="tcp">tcp</option><option value="udp">udp</option><option value="icmp">icmp</option></select></div></div>
            <div class="field-row"><div class="field-group"><label>Dest IP/CIDR (opt.)</label><input name="target_ip" placeholder="any" /></div><div class="field-group"><label>Port(s)</label><input name="port" placeholder="80,443 or any" /></div><div class="field-group"><label>Comment</label><input name="comment" /></div></div>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Add Rule</button></div>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>Dir</th><th>Action</th><th>Source</th><th>Proto / Port</th><th>Comment</th><th>Action</th></tr></thead><tbody>
          ${fw.map((r) => `<tr><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(r.target_ip || "any")}</code></td><td>${esc(r.macro_name || `${r.protocol}:${r.port || "any"}`)}</td><td>${esc(r.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-peer-node="${esc(peer.name)}" data-peer-method="DELETE" data-peer-path="/api/v1/firewall/${encodeURIComponent(r.id)}">Delete</button></td></tr>`).join("") || peerFallbackRow(6, `No node firewall rules on '${esc(peer.name)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "replication") {
        const reps = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Replication Jobs</h2></div>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th></tr></thead><tbody>
          ${reps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td></tr>`).join("") || peerFallbackRow(5, `No ZFS replication jobs on '${esc(peer.name)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "pci") {
        const pci = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' PCIe Devices</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Slot</th><th>Device</th><th>Class</th></tr></thead><tbody>
          ${pci.map((d) => `<tr><td><code>${esc(d.bdf || d.slot || d.id || "")}</code></td><td>${esc(d.description || d.device || "-")}</td><td>${esc(d.class || "-")}</td></tr>`).join("") || peerFallbackRow(3, "No PCIe devices reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "tasks") {
        const ptasks = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Tasks</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ptasks.slice(0, 30).map((tk) => `<tr data-task-view="${esc(tk.id)}" data-task-node="${esc(peer.name)}" tabindex="0" style="cursor:pointer;"><td>${formatTime(tk.started_at)}</td><td><code>${esc(tk.action)}</code></td><td><code>${esc(tk.target)}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : "stopped"}">${esc(tk.status)}</span></td><td>${esc(tk.output || "-")}</td></tr>`).join("") || peerFallbackRow(5, "No remote tasks found.")}
          </tbody></table></div></section>`;
      } else {
        html = `<section class="panel"><div class="panel-head"><h2>Peer Node '${esc(peer.name)}' (${esc(peer.endpoint || "")})</h2><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-quick-modal="peer-sys-edit" data-modal-title="Edit DNS / Hosts / Timezone on ${esc(peer.name)}">Edit System</button><span class="status-tag status-${peer.online ? "running" : "stopped"}">${peer.online ? "Online" : "Offline"}</span></div></div>
          <template data-modal-tpl="peer-sys-edit"><form id="peer-proxy-form" data-peer-node="${esc(peer.name)}" data-peer-method="POST" data-peer-path="/api/v1/node/system-info">
            <div class="field-group"><label>DNS Servers (blank = unchanged)</label><input name="dns" placeholder="1.1.1.1, 8.8.8.8" /></div>
            <div class="field-group"><label>Timezone (blank = unchanged)</label><input name="timezone" placeholder="Asia/Jakarta" /></div>
            <div class="field-group"><label>/etc/hosts (blank = unchanged)</label><textarea name="hosts" rows="4" placeholder="127.0.0.1 localhost"></textarea></div>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Save</button></div>
          </form></template>
          <div class="gauge-grid" style="margin-bottom:12px;">
            ${renderRingGauge("CPU", pt.cpu_usage_pct || 0, `${pt.cpu_cores || 0} Cores`, "var(--accent)")}
            ${renderRingGauge("Memory", pct(pt.mem_used_bytes, pt.mem_total_bytes), `${formatBytes(pt.mem_used_bytes)} / ${formatBytes(pt.mem_total_bytes)}`, "var(--indigo)")}
            ${renderRingGauge("Disk", pct(pt.disk_used_bytes, pt.disk_total_bytes), `${formatBytes(pt.disk_used_bytes)} / ${formatBytes(pt.disk_total_bytes)}`, "var(--accent)")}
            ${renderPowerCard(pt, peer.name)}
          </div>
          <div class="table-wrap"><table><thead><tr><th>Type</th><th>ID</th><th>Name</th><th>Status</th><th>Remote Action</th></tr></thead><tbody>
            ${(peer.vms || []).map((v) => `<tr><td>VM</td><td>${v.id}</td><td><strong>${esc(v.name)}</strong></td><td><span class="status-tag status-${v.status === "running" ? "running" : "stopped"}">${esc(v.status)}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/vms/${v.id}/${v.status === "running" ? "shutdown" : "start"}">${v.status === "running" ? "Shutdown" : "Start"}</button></td></tr>`).join("")}
            ${(peer.containers || []).map((c) => `<tr><td>CT</td><td>${c.ctid || 100}</td><td><strong>${esc(c.name)}</strong></td><td><span class="status-tag status-${c.state === "running" ? "running" : "stopped"}">${esc(c.state)}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/containers/${encodeURIComponent(c.name)}/${c.state === "running" ? "stop" : "start"}">${c.state === "running" ? "Shutdown" : "Start"}</button></td></tr>`).join("")}
          </tbody></table></div></section>`;
      }
    } else {
      const [pNode, pId] = String(state.scopeId).split("::");
      const peer = (state.clusterPeers || []).find((p) => p.name === pNode);
      const isVm = state.scopeType === "peervm";
      const obj = isVm ? (peer?.vms || []).find((v) => String(v.id) === pId) : (peer?.containers || []).find((c) => c.name === pId);
      const running = (obj?.status || obj?.state) === "running";
      const base = isVm ? `/api/v1/vms/${pId}` : `/api/v1/containers/${encodeURIComponent(pId)}`;
      heading = `${isVm ? `VM ${pId}` : `CT ${obj?.ctid || 100} (${pId})`} on '${pNode}' - ${formatTabTitle(state.tab)}`;
      toolbar.innerHTML = running
        ? `${isVm ? `<button type="button" class="btn-primary btn-sm" data-vm-vnc="${pId}" data-vm-name="${esc(obj?.name || pId)}" data-vm-node="${esc(pNode)}">Console</button>` : `<button type="button" class="btn-primary btn-sm" data-peer-shell="${esc(pNode)}:lxc:${esc(pId)}">Console</button>`}
           <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "reset" : "reboot"}">${isVm ? "Reset" : "Reboot"}</button>
           ${isVm ? `<button type="button" class="btn-secondary btn-sm" data-vm-migrate="${pId}" data-vm-online="1" data-source-node="${esc(pNode)}">Migrate</button>` : `<button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(pId)}" data-source-node="${esc(pNode)}">Migrate</button>`}
           <button type="button" class="btn-danger btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "shutdown" : "stop"}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "stop" : "kill"}">Stop</button>`
        : `<button type="button" class="btn-primary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/start">Start</button>
           ${isVm ? `<button type="button" class="btn-secondary btn-sm" data-vm-migrate="${pId}" data-vm-online="0" data-source-node="${esc(pNode)}">Migrate</button>` : `<button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(pId)}" data-source-node="${esc(pNode)}">Migrate</button>`}
           <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/backup">Backup</button>`;
      if (state.tab === "shell" && !isVm) {
        html = renderShellPane(`peer:${pNode}:lxc:${pId}`);
      } else if (state.tab === "console" && isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote VM ${esc(pId)} Console on '${esc(pNode)}'</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-inline-vnc="${pId}" data-inline-vnc-node="${esc(pNode)}">Connect noVNC</button>
            <button type="button" class="btn-secondary btn-sm" data-popout-vnc="${pId}" data-popout-node="${esc(pNode)}">Pop-out Window</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-vnc="${pId}" data-vm-name="${esc(obj?.name || pId)}" data-vm-node="${esc(pNode)}">Pop-out Modal</button>
          </div></div>
          <div id="inline-vnc-screen" class="vnc-screen" style="height:460px;"></div>
          <p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">${running ? `Click 'Connect noVNC' to stream VM ${esc(pId)} from peer '${esc(pNode)}'.` : `Start VM ${esc(pId)} on peer '${esc(pNode)}' first.`}</p></section>`;
      } else if (state.tab === "hardware" && isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote VM Hardware on '${esc(pNode)}'</h2><button type="button" class="btn-secondary btn-xs" data-quick-modal="peer-vm-edit" data-modal-title="Edit VM ${esc(pId)} on ${esc(pNode)}">Edit</button></div>
          <template data-modal-tpl="peer-vm-edit"><form id="peer-proxy-form" data-peer-node="${esc(pNode)}" data-peer-method="PUT" data-peer-path="${base}">
            <div class="field-row"><div class="field-group"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${obj?.cores || 1}" /></div><div class="field-group"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="128" value="${obj?.memory_mb || 1024}" /></div></div>
            <div class="field-row"><div class="field-group"><label>Bridge</label><input name="bridge" value="${esc(obj?.bridge || "vmbr0")}" /></div><div class="field-group"><label>NIC Model</label><select name="nic_model"><option value="virtio" ${(obj?.nic_model || "virtio") === "virtio" ? "selected" : ""}>virtio</option><option value="e1000" ${obj?.nic_model === "e1000" ? "selected" : ""}>e1000</option><option value="rtl8139" ${obj?.nic_model === "rtl8139" ? "selected" : ""}>rtl8139</option></select></div></div>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Save</button></div>
          </form></template>
          <table class="kv-table"><tbody>
            <tr><td>Processors</td><td>${obj?.cores || 1} core(s) [<code>${esc(obj?.cpu_type || "host")}</code>]</td></tr>
            <tr><td>Memory</td><td>${obj?.memory_mb || "-"} MiB</td></tr>
            <tr><td>Boot Disk</td><td><code>${esc(obj?.storage || "local")}:vm-${pId}.qcow2</code> (${obj?.disk_gb || "-"} GiB, ${esc(obj?.disk_bus || "virtio")})</td></tr>
            <tr><td>Network (net0)</td><td><code>${esc(obj?.bridge || "vmbr0")}</code> (${esc(obj?.nic_model || "virtio")})</td></tr>
            <tr><td>BIOS / ISO</td><td>${esc(obj?.bios || "seabios")} · <code>${esc(obj?.iso || "none")}</code></td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "resources" && !isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote CT Resources on '${esc(pNode)}'</h2><button type="button" class="btn-secondary btn-xs" data-quick-modal="peer-ct-edit" data-modal-title="Edit CT ${esc(pId)} on ${esc(pNode)}">Edit</button></div>
          <template data-modal-tpl="peer-ct-edit"><form id="peer-proxy-form" data-peer-node="${esc(pNode)}" data-peer-method="PUT" data-peer-path="${base}">
            <div class="field-row"><div class="field-group"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${obj?.cores || 1}" /></div><div class="field-group"><label>Memory (MiB)</label><input name="memory_max_mb" type="number" min="64" value="${obj?.memory_max_mb || 512}" /></div><div class="field-group"><label>Swap (MiB)</label><input name="swap_max_mb" type="number" min="0" value="${obj?.swap_max_mb || 0}" /></div></div>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Save</button></div>
          </form></template>
          <table class="kv-table"><tbody>
            <tr><td>Memory / Swap</td><td>${obj?.memory_max_mb || "-"} MiB / ${obj?.swap_max_mb || 0} MiB</td></tr>
            <tr><td>Cores</td><td>${obj?.cores || 1}</td></tr>
            <tr><td>Rootfs</td><td><code>${esc(obj?.rootfs_path || "-")}</code> (${obj?.disk_gb || "-"} GiB)</td></tr>
            <tr><td>Network</td><td><code>${esc(obj?.bridge || "vmbr0")}</code> · <code>${esc(obj?.ipv4 || "DHCP")}</code></td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "options") {
        html = `<section class="panel"><div class="panel-head"><h2>Remote Guest Options on '${esc(pNode)}'</h2><button type="button" class="btn-secondary btn-xs" data-quick-modal="peer-opt-edit" data-modal-title="Edit Options on ${esc(pNode)}">Edit</button></div>
          <template data-modal-tpl="peer-opt-edit"><form id="peer-proxy-form" data-peer-node="${esc(pNode)}" data-peer-method="PUT" data-peer-path="${base}">
            <div class="field-row"><label class="check-row"><input type="checkbox" name="onboot" value="1" ${obj?.onboot ? "checked" : ""} /> Start at boot</label><label class="check-row"><input type="checkbox" name="protection" value="1" ${obj?.protection ? "checked" : ""} /> Protection</label></div>
            <div class="field-group"><label>Startup order</label><input name="startup_order" type="number" min="0" value="${esc(obj?.startup_order || 0)}" /></div>
            <div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Save</button></div>
          </form></template>
          <table class="kv-table"><tbody>
            <tr><td>Start at boot</td><td>${obj?.onboot ? "Yes" : "No"}</td></tr>
            <tr><td>Protection</td><td>${obj?.protection ? "Protected" : "No"}</td></tr>
            <tr><td>Startup order</td><td>${esc(obj?.startup_order || 0)}</td></tr>
            <tr><td>Tags</td><td>${(obj?.tags && obj.tags.length) ? renderTagPills(obj.tags) : "-"}</td></tr>
            <tr><td>Cores / Memory</td><td>${obj?.cores || "-"} Cores · ${obj?.memory_mb || obj?.memory_max_mb || "-"} MiB</td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "tasks") {
        const ptasks = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((tk) => String(tk.target || "").includes(pId) || String(tk.output || "").includes(pId));
        html = `<section class="panel"><div class="panel-head"><h2>Remote Task History on '${esc(pNode)}'</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ptasks.slice(0, 30).map((tk) => `<tr data-task-view="${esc(tk.id)}" data-task-node="${esc(pNode)}" tabindex="0" style="cursor:pointer;"><td>${formatTime(tk.started_at)}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><code>${esc(tk.target || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || "-")}</td></tr>`).join("") || peerFallbackRow(5, `No remote tasks found for ${esc(pId)}.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "firewall") {
        const fwScope = isVm ? `vm:${pId}` : `ct:${pId}`;
        const pfws = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((r) => r.scope === fwScope);
        html = `<section class="panel"><div class="panel-head"><h2>Remote Firewall (${esc(fwScope)}) on '${esc(pNode)}'</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Dir</th><th>Action</th><th>Source</th><th>Dest</th><th>Proto / Port</th><th>Comment</th></tr></thead><tbody>
          ${pfws.map((r) => `<tr><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(r.src_ip || "any")}</code></td><td><code>${esc(r.target_ip || r.iface || "any")}</code></td><td>${esc(r.macro_name || `${r.protocol}:${r.port || "any"}`)}</td><td>${esc(r.comment || "-")}</td></tr>`).join("") || peerFallbackRow(6, `No firewall rules on '${esc(fwScope)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "snapshots") {
        const snaps = Array.isArray(state.peerDetail) ? state.peerDetail : [];
        html = `<section class="panel"><div class="panel-head"><h2>Remote Snapshots on '${esc(pNode)}'</h2>
          <div class="action-row">
            <input id="peer-snap-name" placeholder="Snapshot name (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
            <button type="button" class="btn-primary btn-sm" data-peer-snap-create="${esc(pNode)}|${esc(base)}">Take Snapshot</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Snapshot</th><th>Action</th></tr></thead><tbody>
          ${snaps.map((s) => { const stag = typeof s === "string" ? s.split(/\s+/)[0] : (s.tag || s.id); return `<tr><td><code>${esc(typeof s === "string" ? s : `${s.tag} (${s.date || ""})`)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(pNode)}" data-peer-path="${base}/snapshots/${encodeURIComponent(stag)}/rollback">Rollback</button><button type="button" class="btn-danger btn-xs" data-peer-node="${esc(pNode)}" data-peer-method="DELETE" data-peer-path="${base}/snapshots/${encodeURIComponent(stag)}">Delete</button></div></td></tr>`; }).join("") || peerFallbackRow(2, "No remote snapshots.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "backup") {
        const ctPrefix = isVm ? `vzdump-qemu-${pId}-` : `vzdump-lxc-${obj?.ctid || 0}-`;
        const baks = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((b) => isVm ? (b.name?.startsWith(ctPrefix) || b.name?.includes(`vm-${pId}-`)) : (b.name?.startsWith(ctPrefix) || b.name?.includes(`ct-${pId}-`) || b.name?.includes(`lxc-${pId}-`)));
        html = `<section class="panel"><div class="panel-head"><h2>Remote Backups on '${esc(pNode)}'</h2>
          <button type="button" class="btn-primary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/backup">Backup Now</button></div>
          <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th></tr></thead><tbody>
          ${baks.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td></tr>`).join("") || peerFallbackRow(2, `No backups found for this guest on '${esc(pNode)}'.`)}
          </tbody></table></div></section>`;
      } else {
        html = `<section class="panel"><div class="panel-head"><h2>Remote Guest on Peer '${esc(pNode)}'</h2><span class="status-tag status-${running ? "running" : "stopped"}">${running ? "running" : "stopped"}</span></div>
          <table class="kv-table"><tbody>
            <tr><td>Peer Node</td><td><strong>${esc(pNode)}</strong></td></tr>
            <tr><td>Name</td><td><strong>${esc(obj?.name || pId)}</strong></td></tr>
            <tr><td>Cores</td><td>${obj?.cores || "-"}</td></tr>
            <tr><td>Memory</td><td>${obj?.memory_mb || obj?.memory_max_mb || "-"} MiB</td></tr>
            <tr><td>Disk</td><td>${obj?.disk_gb || "-"} GiB</td></tr>
          </tbody></table></section>`;
      }
    }

  return { html, heading };
}
