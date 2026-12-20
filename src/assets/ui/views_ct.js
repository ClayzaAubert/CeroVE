import { api, esc, filterTaskList, formatBytes, formatTabTitle, formatUptime, ico, pct, renderFwRuleForm, renderFwRuleRows, renderNotesPanel, renderObjectAclSection, renderTagPills, renderTaskFilterBar, state } from "./core.js";
import { renderSvgChart } from "./charts.js";
import { renderShellPane } from "./console.js";

export function renderCtView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
    const ct = state.containers.find((c) => c.name === state.scopeId);
    heading = `CT ${ct?.ctid || 100} (${state.scopeId}) - ${formatTabTitle(state.tab)}`;
    if (ct) {
      toolbar.innerHTML = ct.state === "running"
        ? `<button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           <button type="button" class="btn-secondary btn-sm" data-popout-shell="lxc:${esc(ct.name)}">Pop-out Console</button>
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="ct|${esc(ct.name)}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-act="reboot" data-ct-name="${esc(ct.name)}">Reboot</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(ct.name)}">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="kill" data-ct-name="${esc(ct.name)}">Stop</button>`
        : `${ct.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>`}
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="ct|${esc(ct.name)}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-clone="${esc(ct.name)}">Clone</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(ct.name)}">Migrate</button>
           ${ct.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-ct-tpl="${esc(ct.name)}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           ${ct.protection ? `<span class="tag-pill" title="Protected against removal">${ico("lock", "ico-sm")} Protected</span>` : `<button type="button" class="btn-danger btn-sm" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`}`;
    }
    if (state.tab === "shell") {
      html = renderShellPane(`lxc:${state.scopeId}`);
    } else if (state.tab === "resources") {
      const memMax = ct?.memory_max_mb || 512;
      const swapMax = ct?.swap_max_mb || 0;
      const cores = ct?.cores || 1;
      const ctResEditable = ["ct-mem", "ct-swap", "ct-cores", "ct-rootfs"].includes(state.selectedHwRow);
      html = `<section class="panel"><div class="panel-head"><h2>Container Resources</h2>
        <div class="action-row">
          <button type="button" class="btn-primary btn-sm" data-edit-selected ${ctResEditable ? "" : "disabled"}>Edit</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-res">Edit All</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-mp">Add Mount Point / GPU</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-resize">Resize Disk</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-move-vol">Move Volume</button>
        </div></div>
        ${state.openDrawer === "ct-res" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="128" step="128" value="${memMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Swap (MiB)</label><input name="swap_mb" type="number" min="0" step="128" value="${swapMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="64" value="${cores}" /></div>
          <div class="field-group" style="margin:0;"><label>CPU Limit (0=unlim)</label><input name="cpu_limit" type="number" min="0" max="64" step="0.5" value="${ct?.cpu_limit || 0}" style="width:90px;" /></div>
          <div class="field-group" style="margin:0;"><label>CPU Units</label><input name="cpu_units" type="number" min="8" max="10000" value="${ct?.cpu_units || 1024}" style="width:90px;" /></div>
          <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="${ct?.io_mbps || 0}" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        ${state.openDrawer === "ct-mp" ? `<form id="ct-vol-mp-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Allocated Volume Pool</label><select name="storage">${(state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Size (GiB)</label><input name="size_gb" type="number" min="1" max="4096" value="10" required /></div>
          <div class="field-group" style="margin:0;"><label>CT Path</label><input name="mp_path" value="mnt/data" required placeholder="mnt/data" /></div>
          <button type="submit" class="btn-primary">Create Volume MP</button>
        </form>
        <form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          ${state.editingCtMpIdx !== null ? `<input type="hidden" name="replace_mount_idx" value="${state.editingCtMpIdx}" />` : ""}
          <div class="field-group" style="margin:0;"><label>${state.editingCtMpIdx !== null ? `Replace Bind Mount mp${state.editingCtMpIdx}` : "Bind Mount"} (host:ct_path)</label><input id="ct-mp-input" name="add_mount" placeholder="/mnt/cero-disks/naspool:mnt/nas" /></div>
          <div class="field-group" style="margin:0;"><label>Device Passthrough</label><input name="add_device" placeholder="/dev/dri (iGPU)" /></div>
          <button type="submit" class="btn-secondary">${state.editingCtMpIdx !== null ? "Update Mount" : "Attach Bind/Dev"}</button>
        </form>` : ""}
        ${state.openDrawer === "ct-move-vol" ? `<form id="ct-move-vol-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Volume</label><select name="volume"><option value="rootfs">rootfs (${ct?.disk_gb || "?"} GiB)</option>${(ct?.mp_volumes || []).map((r) => { const [id, , mp, gb] = r.split("|"); return `<option value="${esc(id)}">${esc(id)}: /${esc(mp)} (${gb} GiB)</option>`; }).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Target Storage Pool (stop CT first)</label><select name="storage">${(state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}${p.kind ? ` (${esc(p.kind)})` : ""}</option>`).join("")}</select></div>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="delete_source" value="1" checked /> Delete source</label>
          <button type="submit" class="btn-primary">Move Volume</button>
        </form>` : ""}
        ${state.openDrawer === "ct-resize" ? `<form id="ct-resize-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Volume</label><select name="volume"><option value="rootfs">rootfs (${ct?.disk_gb || "?"} GiB)</option>${(ct?.mp_volumes || []).map((r) => { const [id, , mp, gb] = r.split("|"); return `<option value="${esc(id)}">${esc(id)}: /${esc(mp)} (${gb} GiB)</option>`; }).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode" ${state.ctResizing ? "disabled" : ""}><option value="set">Set Exact Size (GiB)</option><option value="add">Add Increment (+GiB)</option></select></div>
          <div class="field-group" style="margin:0;"><label>${(ct?.rootfs_path || "").endsWith(".raw") ? `Size (GiB; grow online, shrink requires CT stopped · current ${ct?.disk_gb || "?"} GiB)` : "Target Disk Size (GiB; stop CT to auto-convert dir -> .raw)"}</label><input name="size_gb" type="number" min="1" max="4096" value="${(ct?.rootfs_path || "").endsWith(".raw") ? (ct?.disk_gb || 20) : 20}" ${state.ctResizing ? "disabled" : ""} /></div>
          <button type="submit" class="btn-primary" id="ct-resize-submit-btn" ${state.ctResizing ? "disabled" : ""}>${state.ctResizing ? "Resizing..." : "Resize"}</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Resource</th><th>Value</th></tr></thead><tbody>
          <tr data-hw-row="ct-mem" data-row-edit="ct-res|ct-mem" tabindex="0" class="${state.selectedHwRow === "ct-mem" ? "hw-row-selected" : ""}"><td>Memory</td><td><strong>${memMax} MiB</strong></td></tr>
          <tr data-hw-row="ct-swap" data-row-edit="ct-res|ct-swap" tabindex="0" class="${state.selectedHwRow === "ct-swap" ? "hw-row-selected" : ""}"><td>Swap</td><td>${swapMax} MiB</td></tr>
          <tr data-hw-row="ct-cores" data-row-edit="ct-res|ct-cores" tabindex="0" class="${state.selectedHwRow === "ct-cores" ? "hw-row-selected" : ""}"><td>Cores</td><td><strong>${cores}</strong>${ct?.cpu_limit ? ` (limit=${ct.cpu_limit})` : ""} · units=${ct?.cpu_units || 1024}</td></tr>
          <tr data-hw-row="ct-rootfs" data-row-edit="ct-res|ct-rootfs" tabindex="0" class="${state.selectedHwRow === "ct-rootfs" ? "hw-row-selected" : ""}"><td>Root Disk</td><td><code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>${ct?.disk_gb ? ` (${ct.disk_gb} GiB)` : ""}</td></tr>
          ${(ct?.mp_volumes || []).map((r) => { const [id, volPath, mp, gb, st] = r.split("|"); return `<tr data-hw-row="ct-mpvol-${esc(id)}" class="${state.selectedHwRow === `ct-mpvol-${id}` ? "hw-row-selected" : ""}"><td>Volume (${esc(id)})</td><td><code>/${esc(mp || "")}</code> &larr; <code>${esc(volPath || "")}</code> (${esc(gb || "?")} GiB${st ? ` on ${esc(st)}` : ""})</td></tr>`; }).join("")}
          ${(ct?.mounts || []).map((m, i) => `<tr data-hw-row="ct-mp${i}" class="${state.selectedHwRow === `ct-mp${i}` ? "hw-row-selected" : ""}"><td>Bind Mount (mp${i})</td><td><code>${esc(m)}</code> <button type="button" class="btn-secondary btn-xs" data-ct-edit-mp="${i}">Edit</button> <button type="button" class="btn-danger btn-xs" data-ct-rm-mp="${i}">Detach</button></td></tr>`).join("")}
          ${(ct?.devices || []).map((d, i) => `<tr data-hw-row="ct-dev${i}" class="${state.selectedHwRow === `ct-dev${i}` ? "hw-row-selected" : ""}"><td>Device Passthrough (dev${i})</td><td><code>${esc(d)}</code> <button type="button" class="btn-danger btn-xs" data-ct-rm-dev="${i}">Detach</button></td></tr>`).join("")}
        </tbody></table></div></section>`;
    } else if (state.tab === "network") {
      const bridges = t?.bridges || ["vmbr0"];
      const extraRows = (ct?.extra_nics || []).map((spec) => {
        const [nid, iface, br, ip4, gw4, vl, mac, ip6, gw6, rate] = spec.split("|");
        const idxNum = Number(String(nid || "").replace("net", ""));
        const ipTxt = `${ip4 || "DHCP"}${gw4 ? ` gw ${gw4}` : ""}${ip6 ? ` · ${ip6}` : ""}${gw6 ? ` gw6 ${gw6}` : ""}`;
        const rateTxt = Number(rate || 0) > 0 ? `${rate} MB/s` : "unlimited";
        return `<tr data-hw-row="ct-net${idxNum}" class="${state.selectedHwRow === `ct-net${idxNum}` ? "hw-row-selected" : ""}"><td><code>${esc(nid)}</code></td><td><code>${esc(iface)}</code></td><td><code>${esc(br)}${vl ? ` (VLAN ${esc(vl)})` : ""}</code></td><td><code>${esc(mac || "auto")}</code></td><td><code>${esc(ipTxt)}</code></td><td><code>${esc(rateTxt)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ct-edit-nic="${idxNum}">Edit</button><button type="button" class="btn-danger btn-xs" data-ct-rm-nic="${idxNum}">Remove</button></div></td></tr>`;
      }).join("");
      html = `<section class="panel"><div class="panel-head"><h2>Container Network</h2>
        <div class="action-row">
          <button type="button" class="btn-primary btn-sm" data-edit-selected ${state.selectedHwRow === "ct-net0" ? "" : "disabled"}>Edit</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-net">Edit net0</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-add-nic">Add Network (netN)</button>
        </div></div>
        ${state.openDrawer === "ct-add-nic" ? (() => {
          const editRow = state.editingCtNicIdx !== null ? (ct?.extra_nics || []).find((s) => Number(String(s.split("|")[0] || "").replace("net", "")) === state.editingCtNicIdx) : null;
          const ec = editRow ? editRow.split("|") : [];
          return `<form id="ct-add-nic-form" class="drawer-form field-row" style="align-items:end;">
          ${state.editingCtNicIdx !== null ? `<input type="hidden" name="replace_nic_idx" value="${state.editingCtNicIdx}" />` : ""}
          <div class="field-group" style="margin:0;"><label>${state.editingCtNicIdx !== null ? `Edit net${state.editingCtNicIdx} Bridge` : "Bridge"}</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${(ec[2] || "vmbr0") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="ip_cidr" value="${esc(ec[3] || "")}" placeholder="10.10.0.10/24 (opt.)" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway</label><input name="gateway" value="${esc(ec[4] || "")}" placeholder="10.10.0.1" /></div>
          <div class="field-group" style="margin:0;"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ec[7] || "")}" placeholder="fd00::10/64" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway IPv6</label><input name="ipv6_gateway" value="${esc(ec[8] || "")}" placeholder="fd00::1" /></div>
          <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="1" max="4094" value="${esc(ec[5] || "")}" placeholder="none" /></div>
          <div class="field-group" style="margin:0;"><label>Rate (MB/s)</label><input name="rate_mbps" type="number" min="0" value="${Number(ec[9] || 0)}" style="width:82px;" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac_addr" value="${esc(ec[6] || "")}" placeholder="auto" /></div>
          <button type="submit" class="btn-primary">${state.editingCtNicIdx !== null ? "Save NIC" : "Add NIC"}</button>
        </form>`;
        })() : ""}
        ${state.openDrawer === "ct-net" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Network Mode</label><select name="net_mode"><option value="bridge" ${(ct?.net_mode || "bridge") === "bridge" ? "selected" : ""}>Bridge (LAN)</option><option value="nat" ${ct?.net_mode === "nat" ? "selected" : ""}>NAT (ceronat0)</option><option value="none" ${ct?.net_mode === "none" ? "selected" : ""}>None (No NIC)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${(ct?.bridge || "vmbr0") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>IPv4 / CIDR (blank = DHCP)</label><input name="ip_cidr" value="${esc(ct?.config_ipv4 || (ct?.ipv4 && ct.ipv4 !== "-" ? ct.ipv4 : ""))}" placeholder="192.168.100.50/24" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(ct?.gw4 || "")}" placeholder="192.168.100.1" /></div>
          <div class="field-group" style="margin:0;"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ct?.config_ipv6 || (ct?.ipv6 && ct.ipv6 !== "-" ? ct.ipv6 : ""))}" placeholder="fd00::50/64" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(ct?.gw6 || "")}" placeholder="fd00::1" /></div>
          <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="0" max="4094" value="${ct?.vlan || ""}" placeholder="none" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac_addr" value="${esc(ct?.mac_addr || "")}" placeholder="auto" /></div>
          <div class="field-group" style="margin:0;"><label>Rate Limit (MB/s)</label><input name="rate_mbps" type="number" min="0" value="${ct?.rate_mbps || 0}" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Bridge / VLAN</th><th>MAC</th><th>IPv4 / IPv6</th><th>Rate</th><th>State / Action</th></tr></thead><tbody>
          <tr data-hw-row="ct-net0" data-row-edit="ct-net|ct-net0" tabindex="0" class="${state.selectedHwRow === "ct-net0" ? "hw-row-selected" : ""}"><td><code>net0</code></td><td><code>${ct?.net_mode === "none" ? "-" : "eth0"}</code></td><td><code>${ct?.net_mode === "none" ? "none (No NIC)" : ct?.net_mode === "nat" ? "NAT (ceronat0)" : `${esc(ct?.bridge || "vmbr0")}${ct?.vlan ? ` (VLAN ${ct.vlan})` : ""}`}</code></td><td><code>${ct?.net_mode === "none" ? "-" : esc(ct?.mac_addr || "auto")}</code></td><td><code>${ct?.net_mode === "none" ? "-" : `${esc(ct?.ipv4 || "DHCP")}${ct?.gw4 ? ` gw ${esc(ct.gw4)}` : ""}${ct?.ipv6 && ct.ipv6 !== "-" ? ` · ${esc(ct.ipv6)}` : ""}${ct?.gw6 ? ` gw6 ${esc(ct.gw6)}` : ""}`}</code></td><td><code>${ct?.net_mode === "none" ? "-" : (ct?.rate_mbps ? `${ct.rate_mbps} MB/s` : "unlimited")}</code></td><td><span class="status-tag status-${ct?.state === "running" && ct?.net_mode !== "none" ? "running" : "stopped"}">${ct?.net_mode === "none" ? "disabled" : (ct?.state === "running" ? "up" : "down")}</span></td></tr>
          ${extraRows}
        </tbody></table></div></section>`;
    } else if (state.tab === "dns") {
      const ctDnsEditable = ["ct-dns-host", "ct-dns-domain", "ct-dns-servers"].includes(state.selectedHwRow);
      html = `<section class="panel"><div class="panel-head"><h2>DNS &amp; Hostname Settings</h2><div class="action-row"><button type="button" class="btn-primary btn-sm" data-edit-selected ${ctDnsEditable ? "" : "disabled"}>Edit</button><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-dns">Edit All</button></div></div>
        ${state.openDrawer === "ct-dns" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Hostname</label><input name="hostname" value="${esc(ct?.hostname || ct?.name || state.scopeId)}" required /></div>
          <div class="field-group" style="margin:0;"><label>DNS Search Domain</label><input name="searchdomain" value="${esc(ct?.searchdomain || "")}" placeholder="home.arpa" /></div>
          <div class="field-group" style="margin:0;"><label>DNS Servers (comma-separated)</label><input name="dns" value="${esc(ct?.dns === "use host settings" ? "" : (ct?.dns || ""))}" placeholder="1.1.1.1, 8.8.8.8" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <table class="kv-table"><tbody>
          <tr data-hw-row="ct-dns-host" data-row-edit="ct-dns|ct-dns-host" tabindex="0" class="${state.selectedHwRow === "ct-dns-host" ? "hw-row-selected" : ""}"><td>Hostname</td><td><strong>${esc(ct?.hostname || ct?.name || state.scopeId)}</strong></td></tr>
          <tr data-hw-row="ct-dns-domain" data-row-edit="ct-dns|ct-dns-domain" tabindex="0" class="${state.selectedHwRow === "ct-dns-domain" ? "hw-row-selected" : ""}"><td>DNS Domain</td><td><code>${esc(ct?.searchdomain || "use host settings")}</code></td></tr>
          <tr data-hw-row="ct-dns-servers" data-row-edit="ct-dns|ct-dns-servers" tabindex="0" class="${state.selectedHwRow === "ct-dns-servers" ? "hw-row-selected" : ""}"><td>DNS Servers</td><td><code>${esc(ct?.dns || "use host settings")}</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "options") {
      const ctOptEditable = ["ct-opt-protection", "ct-opt-onboot", "ct-opt-hookscript", "ct-opt-tags", "ct-opt-features", "ct-opt-console", "ct-opt-entry"].includes(state.selectedHwRow);
      html = `<section class="panel"><div class="panel-head"><h2>Container Options</h2><div class="action-row"><button type="button" class="btn-primary btn-sm" data-edit-selected ${ctOptEditable ? "" : "disabled"}>Edit</button><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-opt">Edit All</button></div></div>
        ${state.openDrawer === "ct-opt" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${ct?.autostart ? "selected" : ""}>Yes</option><option value="0" ${!ct?.autostart ? "selected" : ""}>No</option></select></div>
          <div class="field-group" style="margin:0;"><label>Start Order</label><input name="startup_order" type="number" min="0" value="${ct?.startup_order || 0}" /></div>
          <div class="field-group" style="margin:0;"><label>Nesting (Docker)</label><select name="nesting"><option value="1" ${ct?.nesting ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.nesting ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>Keyctl</label><select name="features_keyctl"><option value="1" ${ct?.features_keyctl ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_keyctl ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>FUSE</label><select name="features_fuse"><option value="1" ${ct?.features_fuse ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_fuse ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>mknod</label><select name="features_mknod"><option value="1" ${ct?.features_mknod ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_mknod ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>Mount FS</label><input name="features_mount" value="${esc(ct?.features_mount || "")}" placeholder="nfs;cifs" style="width:110px;" /></div>
          <div class="field-group" style="margin:0;"><label>Console Mode</label><select name="console_mode"><option value="tty" ${(ct?.console_mode || "tty") === "tty" ? "selected" : ""}>/bin/login (TTY)</option><option value="shell" ${ct?.console_mode === "shell" ? "selected" : ""}>/bin/bash (Shell)</option></select></div>
          <div class="field-group" style="margin:0;"><label>TTY Count</label><input name="tty" type="number" min="0" max="6" value="${ct?.tty ?? 2}" style="width:72px;" /></div>
          <div class="field-group" style="margin:0;"><label>Entrypoint</label><input name="entrypoint" value="${esc(ct?.entrypoint || "/sbin/init")}" placeholder="/sbin/init" /></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Environment (KEY=VAL, comma)</label><input name="env_vars" value="${esc((ct?.env_vars || []).join(", "))}" placeholder="TZ=UTC,APP_ENV=prod" /></div>
            <div class="field-group" style="margin:0;"><label>Protection</label><select name="protection"><option value="0" ${!ct?.protection ? "selected" : ""}>No</option><option value="1" ${ct?.protection ? "selected" : ""}>Yes (Prevent Remove)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Hookscript (snippet)</label><input name="hookscript" value="${esc(ct?.hookscript || "")}" placeholder="local:ct-hook.sh" /></div>
            <div class="field-group" style="margin:0;"><label>Tags (comma)</label><input name="tags" value="${esc((ct?.tags || []).join(","))}" placeholder="prod,docker" /></div>
            <button type="submit" class="btn-primary">Save</button>
          </form>` : ""}
          <table class="kv-table"><tbody>
            <tr><td>CT ID</td><td><code>${ct?.ctid || 100}</code> (veth: <code>veth${ct?.ctid || 100}i0</code>)</td></tr>
            <tr data-hw-row="ct-opt-protection" data-row-edit="ct-opt|ct-opt-protection" tabindex="0" class="${state.selectedHwRow === "ct-opt-protection" ? "hw-row-selected" : ""}"><td>Protection</td><td>${ct?.protection ? "Yes (Locked)" : "No"}</td></tr>
            <tr data-hw-row="ct-opt-onboot" data-row-edit="ct-opt|ct-opt-onboot" tabindex="0" class="${state.selectedHwRow === "ct-opt-onboot" ? "hw-row-selected" : ""}"><td>Start at boot</td><td>${ct?.autostart ? "Yes" : "No"} (order: <code>${ct?.startup_order || "any"}</code>)</td></tr>
            <tr data-hw-row="ct-opt-hookscript" data-row-edit="ct-opt|ct-opt-hookscript" tabindex="0" class="${state.selectedHwRow === "ct-opt-hookscript" ? "hw-row-selected" : ""}"><td>Hookscript</td><td><code>${esc(ct?.hookscript || "-")}</code></td></tr>
          <tr data-hw-row="ct-opt-tags" data-row-edit="ct-opt|ct-opt-tags" tabindex="0" class="${state.selectedHwRow === "ct-opt-tags" ? "hw-row-selected" : ""}"><td>Tags</td><td>${(ct?.tags && ct.tags.length) ? renderTagPills(ct.tags) : "-"}</td></tr>
          <tr><td>Architecture</td><td><code>${esc(ct?.arch || "amd64")}</code></td></tr>
          <tr><td>Unprivileged container</td><td>${ct?.unprivileged ? "Yes" : "No"}</td></tr>
          <tr data-hw-row="ct-opt-features" data-row-edit="ct-opt|ct-opt-features" tabindex="0" class="${state.selectedHwRow === "ct-opt-features" ? "hw-row-selected" : ""}"><td>Features</td><td>Nesting=${ct?.nesting ? "1" : "0"}, Keyctl=${ct?.features_keyctl ? "1" : "0"}, FUSE=${ct?.features_fuse ? "1" : "0"}, Mknod=${ct?.features_mknod ? "1" : "0"}${ct?.features_mount ? `, Mount=${esc(ct.features_mount)}` : ""}</td></tr>
          <tr data-hw-row="ct-opt-console" data-row-edit="ct-opt|ct-opt-console" tabindex="0" class="${state.selectedHwRow === "ct-opt-console" ? "hw-row-selected" : ""}"><td>Console / TTYs</td><td><code>${ct?.console_mode === "shell" ? "/bin/bash (Direct Shell)" : "/bin/login (TTY)"}</code> · ${ct?.tty ?? 2} TTY(s)</td></tr>
          <tr data-hw-row="ct-opt-entry" data-row-edit="ct-opt|ct-opt-entry" tabindex="0" class="${state.selectedHwRow === "ct-opt-entry" ? "hw-row-selected" : ""}"><td>Entrypoint / Env</td><td><code>${esc(ct?.entrypoint || "/sbin/init")}</code>${(ct?.env_vars || []).length ? ` · <code>${esc(ct.env_vars.join(" "))}</code>` : ""}</td></tr>
          <tr><td>Config Path</td><td><code>/var/lib/lxc/${esc(state.scopeId)}/config</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "tasks") {
      const ctTasks = filterTaskList(state.tasks.filter((tk) => tk.target === state.scopeId || (tk.output || tk.message || "").includes(state.scopeId)));
      html = `<section class="panel"><div class="panel-head"><h2>Task History (Click row to inspect UPID log)</h2>${renderTaskFilterBar()}</div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ctTasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for CT ${esc(state.scopeId)}.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "firewall") {
      const fwScope = `ct:${state.scopeId}`;
      const ctRules = state.firewall.filter((r) => r.scope === fwScope);
      const veth = `veth${ct?.ctid || 100}i*`;
      const gopt = state.guestFwOptions[fwScope] || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", dhcp: true, macfilter: true };
      html = `<section class="panel"><div class="panel-head"><h2>CT '${esc(state.scopeId)}' Firewall (nftables · <code>${esc(veth)}</code>)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
        <form id="guest-fw-opts-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
          <input type="hidden" name="scope" value="${esc(fwScope)}" />
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${gopt.enabled !== false ? "checked" : ""} /> Firewall</label>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${gopt.dhcp !== false ? "checked" : ""} /> DHCP</label>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="macfilter" value="1" ${gopt.macfilter !== false ? "checked" : ""} /> MAC Filter</label>
          <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${gopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${gopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <button type="submit" class="btn-secondary btn-sm">Save CT Options</button>
        </form>
        ${renderFwRuleForm(fwScope, "10.0.2.60, alias, or +ipset", "btn-secondary")}
        <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
        <tbody>${renderFwRuleRows(ctRules, "No CT-specific firewall rules yet.")}</tbody></table></div></section>`;
    } else if (state.tab === "snapshots") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Snapshots</h2>
        <form id="ct-snap-form" class="action-row">
          <input name="name" placeholder="Snapshot name (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
          <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
        </form></div>
        <div class="table-wrap"><table><thead><tr><th>Snapshot Entry</th><th>Actions</th></tr></thead>
        <tbody>${state.ctSnapshots.map((s) => { const sid = s.split(/\s+/)[0]; return `<tr><td><code>${esc(s)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ct-snap-rb="${esc(sid)}">Rollback</button><button type="button" class="btn-danger btn-xs" data-ct-snap-del="${esc(sid)}">Remove</button></div></td></tr>`; }).join("") || `<tr><td colspan="2">No container snapshots.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "replication") {
      const ctReps = (state.replications || []).filter((r) => String(r.dataset || "").includes(state.scopeId));
      html = `<section class="panel"><div class="panel-head"><h2>CT '${esc(state.scopeId)}' ZFS Replication Jobs</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="ct-rep-add" data-modal-title="Add Replication Job">Add Job</button></div>
        <template data-modal-tpl="ct-rep-add"><form id="rep-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required value="rpool/data/subvol-${ct?.ctid || 100}-disk-0" /></div>
          <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
          <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required value="rpool/replica/subvol-${ct?.ctid || 100}-disk-0" /></div>
          <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
          <button type="submit" class="btn-primary">Add Job</button>
        </form></template>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${ctReps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs for CT '${esc(state.scopeId)}'.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "permissions") {
      html = renderObjectAclSection(`/cts/${state.scopeId}`, `CT '${state.scopeId}' Permissions`);
    } else if (state.tab === "backup") {
      const bakPools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
      const curSt = state.ctBakStorage || "local";
      const ctBakList = state.backups.filter((b) => b.name.startsWith(`vzdump-lxc-${ct?.ctid || 0}-`) || b.name.includes(`ct-${state.scopeId}-`) || b.name.includes(`lxc-${state.scopeId}-`));
      html = `<section class="panel"><div class="panel-head"><h2>Container Backups</h2>
        <div class="action-row">
          <select id="ct-bak-storage" style="min-height:30px;padding:0 8px;width:auto;">${bakPools.map((p) => `<option value="${esc(p.id)}" ${p.id === curSt ? "selected" : ""}>Storage: ${esc(p.id)}</option>`).join("")}</select>
          <select id="ct-bak-mode" style="min-height:30px;padding:0 8px;width:auto;"><option value="snapshot">Mode: Snapshot (zstd)</option><option value="suspend">Mode: Suspend</option><option value="stop">Mode: Stop</option></select>
          <button type="button" class="btn-primary btn-sm" data-ct-backup="${esc(state.scopeId)}">Backup Now</button>
        </div></div>
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Actions</th></tr></thead>
        <tbody>${ctBakList.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download?storage=${encodeURIComponent(curSt)}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button></div></td></tr>`).join("") || `<tr><td colspan="4">No backups for CT ${esc(state.scopeId)} on '${esc(curSt)}'.</td></tr>`}</tbody></table></div></section>`;
    } else {
      const memMaxB = (ct?.memory_max_mb || 512) * 1024 * 1024;
      const memUsedB = ct?.memory_used_bytes || 0;
      const memPct = pct(memUsedB, memMaxB);
      const swapMaxB = (ct?.swap_max_mb || 0) * 1024 * 1024;
      const swapUsedB = ct?.swap_used_bytes || 0;
      const swapPct = swapMaxB > 0 ? pct(swapUsedB, swapMaxB) : 0;
      const running = ct?.state === "running";
      const ch = state.ctHistory[state.scopeId] || { cpu: [0], mem: [memPct], net: [0], io: [0], cpuPct: 0 };
      const cpuPct = running ? (ch.cpuPct || 0) : 0;
      const diskTotalB = ct?.disk_total_bytes || ((ct?.disk_gb || 0) * 1073741824);
      const diskUsedB = ct?.disk_used_bytes || 0;
      const diskPct = diskTotalB > 0 ? Math.min(100, pct(diskUsedB, diskTotalB)) : 0;
      const ipDisplay = (ct?.ipv4 && ct.ipv4 !== "-") ? ct.ipv4 : ((ct?.ipv6 && ct.ipv6 !== "-") ? ct.ipv6 : "-");
      const ctHa = (state.ha || []).find((h) => (h.resource_type === "ct" && h.ct_name === state.scopeId) || Number(h.vmid) === Number(ct?.ctid));
      const ctHaLabel = ctHa ? `${ctHa.desired_state} (enabled)` : "none";
      html = `<div class="spec-grid" style="margin-bottom:12px;">
        <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${running ? "running" : "stopped"}">${esc(ct?.state || "stopped")}</span></div>
          <table class="kv-table"><tbody>
            <tr><td>Status</td><td><strong>${esc(ct?.state || "stopped")}</strong></td></tr>
            <tr><td>HA State</td><td>${esc(ctHaLabel)}</td></tr>
            <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
            <tr><td>Uptime</td><td>${running ? formatUptime(ct?.uptime_secs || 0) : "-"}</td></tr>
            <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${ct?.cores || 1} CPU(s)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
            <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of ${ct?.memory_max_mb || 512} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
            <tr><td>Swap usage</td><td>${swapPct}% (${formatBytes(swapUsedB)} of ${ct?.swap_max_mb || 0} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${swapPct}%"></div></div></td></tr>
            <tr><td>Bootdisk size</td><td>${diskTotalB > 0 ? `${diskPct}% (${formatBytes(diskUsedB)} of <strong>${formatBytes(diskTotalB)}</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div>` : `<code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>`}</td></tr>
            <tr><td>IPs</td><td><code>${ct?.net_mode === "none" ? "-" : esc(ipDisplay)}</code> (<code>${ct?.net_mode === "none" ? "No NIC" : ct?.net_mode === "nat" ? "NAT (ceronat0)" : esc(ct?.bridge || "vmbr0")}</code>)</td></tr>
          </tbody></table></section>
        ${renderNotesPanel()}
      </div>
      <section class="panel"><div class="panel-head"><h2>Performance Graphs</h2><span class="helper-text" style="margin:0;">Real-time per-CT cgroup2 &amp; netns telemetry</span></div>
        <div class="spec-grid">
          ${renderSvgChart("CPU usage (%)", ch.cpu.length > 1 ? ch.cpu : [cpuPct, cpuPct], 100, "#007368", "%")}
          ${renderSvgChart("Memory usage (%)", ch.mem.length > 1 ? ch.mem : [memPct, memPct], 100, "#2563eb", "%")}
          ${renderSvgChart("Network traffic (KB/s)", ch.net.length > 1 ? ch.net : [0, 0], 0, "#7c3aed", " KB/s")}
          ${renderSvgChart("Disk IO (KB/s)", ch.io.length > 1 ? ch.io : [0, 0], 0, "#d97706", " KB/s")}
        </div>
      </section>`;
    }

  return { html, heading };
}
