import { computePruneSim, esc, formatBytes, formatDateTime, formatTabTitle, formatTime, formatUptime, pct, renderFwRuleForm, renderFwRuleRows, renderNotesPanel, renderTableFilter, renderTagPills, sortArrow, sortRows, state } from "./core.js";
import { renderRingGauge } from "./charts.js";

export function renderDatacenterView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
    heading = `Datacenter - ${formatTabTitle(state.tab)}`;
    if (state.tab === "options") {
      const o = state.dcOptions || { keyboard: "en-us", language: "en", console: "novnc", migration_type: "secure", migration_network: "", mac_prefix: "52:54:00", max_workers: 4, next_id_min: 100, next_id_max: 999999 };
      html = `<section class="panel"><div class="panel-head"><h2>Datacenter Options</h2></div>
        <form id="dc-options-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Keyboard Layout</label><select name="keyboard">${["en-us","de","fr","es","it","ja","pt-br"].map((k) => `<option value="${k}" ${o.keyboard === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Language</label><select name="language">${[["en","English"],["id","Bahasa Indonesia"],["de","Deutsch"],["fr","French"],["ja","Japanese"]].map(([k, l]) => `<option value="${k}" ${o.language === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Console Viewer</label><select name="console"><option value="novnc" ${o.console !== "xtermjs" ? "selected" : ""}>noVNC</option><option value="xtermjs" ${o.console === "xtermjs" ? "selected" : ""}>xterm.js</option></select></div>
          <div class="field-group" style="margin:0;"><label>Migration Mode</label><select name="migration_type"><option value="secure" ${o.migration_type !== "insecure" ? "selected" : ""}>secure (SSH/TLS)</option><option value="insecure" ${o.migration_type === "insecure" ? "selected" : ""}>insecure (fast LAN)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Migration Network (CIDR)</label><input name="migration_network" value="${esc(o.migration_network || "")}" placeholder="10.10.0.0/24" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Prefix (3 octets)</label><input name="mac_prefix" value="${esc(o.mac_prefix || "52:54:00")}" placeholder="52:54:00" /></div>
          <div class="field-group" style="margin:0;"><label>Max Workers</label><input name="max_workers" type="number" min="1" max="32" value="${o.max_workers || 4}" style="width:82px;" /></div>
          <div class="field-group" style="margin:0;"><label>Next-ID Min</label><input name="next_id_min" type="number" min="100" max="999999" value="${o.next_id_min || 100}" style="width:94px;" /></div>
          <div class="field-group" style="margin:0;"><label>Next-ID Max</label><input name="next_id_max" type="number" min="100" max="999999" value="${o.next_id_max || 999999}" style="width:104px;" /></div>
          <button type="submit" class="btn-primary">Save Options</button>
        </form>
        <div class="table-wrap" style="margin-top:12px;"><table class="kv-table"><tbody>
          <tr><td>Console / Keyboard / Language</td><td><code>${esc(o.console)}</code> · <code>${esc(o.keyboard)}</code> · <code>${esc(o.language)}</code></td></tr>
          <tr><td>Migration</td><td><code>${esc(o.migration_type)}</code>${o.migration_network ? ` via <code>${esc(o.migration_network)}</code>` : " (default cluster network)"}</td></tr>
          <tr><td>Generated MAC Prefix</td><td><code>${esc(o.mac_prefix)}:XX:XX:XX</code></td></tr>
          <tr><td>Next Guest ID Range</td><td><code>${o.next_id_min} .. ${o.next_id_max}</code> · Max Workers: <code>${o.max_workers}</code></td></tr>
        </tbody></table></div></section>`;
    } else if (state.tab === "summary") {
      const onlinePeers = (state.clusterPeers || []).filter((p) => p.online && p.telemetry);
      const totalCores = (t?.cpu_cores || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.cpu_cores || 0), 0);
      const weightedCpu = totalCores > 0
        ? (((t?.cpu_usage_pct || 0) * (t?.cpu_cores || 0)) + onlinePeers.reduce((a, p) => a + ((p.telemetry?.cpu_usage_pct || 0) * (p.telemetry?.cpu_cores || 0)), 0)) / totalCores
        : (t?.cpu_usage_pct || 0);
      const memUsedAll = (t?.mem_used_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.mem_used_bytes || 0), 0);
      const memTotAll = (t?.mem_total_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.mem_total_bytes || 0), 0);
      const diskUsedAll = (t?.disk_used_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.disk_used_bytes || 0), 0);
      const diskTotAll = (t?.disk_total_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.disk_total_bytes || 0), 0);
      const runVms = state.vms.filter((v) => v.status === "running").length + onlinePeers.reduce((a, p) => a + (p.vms || []).filter((v) => v.status === "running").length, 0);
      const totVms = state.vms.length + onlinePeers.reduce((a, p) => a + (p.vms || []).length, 0);
      const runCts = state.containers.filter((c) => c.state === "running").length + onlinePeers.reduce((a, p) => a + (p.containers || []).filter((c) => c.state === "running").length, 0);
      const totCts = state.containers.length + onlinePeers.reduce((a, p) => a + (p.containers || []).length, 0);
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const memPctAll = pct(memUsedAll, memTotAll);
      const diskPctAll = pct(diskUsedAll, diskTotAll);
      const dcNodeRows = sortRows([
        {
          name: host,
          scope: "node",
          online: true,
          cpuPct: Number(t?.cpu_usage_pct || 0),
          cpuText: `${t?.cpu_usage_pct || 0}% (${t?.cpu_cores || 0}C)`,
          memPct,
          uptimeSecs: Number(t?.uptime_secs || 0),
        },
        ...(state.clusterPeers || []).map((p) => {
          const pt = p.telemetry || {};
          const pMemPct = pt.mem_total_bytes ? pct(pt.mem_used_bytes, pt.mem_total_bytes) : 0;
          return {
            name: p.name,
            scope: "peernode",
            online: Boolean(p.online),
            cpuPct: p.online ? Number(pt.cpu_usage_pct || 0) : -1,
            cpuText: p.online ? `${(pt.cpu_usage_pct || 0).toFixed(1)}% (${pt.cpu_cores || 0}C)` : "-",
            memPct: p.online ? pMemPct : -1,
            uptimeSecs: p.online ? Number(pt.uptime_secs || 0) : -1,
          };
        }),
      ], state.dcNodesSort, {
        name: (r) => r.name,
        status: (r) => (r.online ? 1 : 0),
        cpu: (r) => r.cpuPct,
        mem: (r) => r.memPct,
        uptime: (r) => r.uptimeSecs,
      }).map((r) => `<tr data-scope="${r.scope}" data-id="${esc(r.name)}" tabindex="0" style="cursor:pointer;"><td><strong>${esc(r.name)}</strong></td><td><span class="status-tag status-${r.online ? "running" : "stopped"}">${r.online ? "Online" : "Offline"}</span></td><td>${r.cpuText}</td><td>${r.online ? `${r.memPct}%` : "-"}</td><td>${r.online ? formatUptime(r.uptimeSecs) : "-"}</td></tr>`).join("");
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Health &amp; Resources</h2><span class="status-tag status-running">${state.cluster ? `Cluster: ${esc(state.cluster.cluster_name)} (${1 + onlinePeers.length} online)` : "Standalone Node"}</span></div>
          <div class="gauge-grid">
            ${renderRingGauge("CPU", Number(weightedCpu.toFixed(1)), `${totalCores} Cores`, "var(--accent)")}
            ${renderRingGauge("Memory", memPctAll, `${formatBytes(memUsedAll)} / ${formatBytes(memTotAll)}`, "var(--indigo)")}
            ${renderRingGauge("Storage", diskPctAll, `${formatBytes(diskUsedAll)} / ${formatBytes(diskTotAll)}`, "var(--accent)")}
            <div class="gauge-card">
              <div class="gauge-meta">
                <span class="gauge-title">Guests Running</span>
                <span class="gauge-val">${runVms}/${totVms} VM · ${runCts}/${totCts} CT</span>
                <span class="gauge-sub">Pools: ${state.pools.length} · SDN: ${state.sdn.length}</span>
              </div>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Nodes &amp; Operations</h2>
            <div class="action-row">
              <button type="button" class="btn-secondary btn-sm" data-open-bulk="1">Bulk Actions</button>
            </div>
          </div>
          <div class="table-wrap" style="margin-bottom:10px;"><table><thead><tr><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="name">Name${sortArrow(state.dcNodesSort, "name")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="status">Status${sortArrow(state.dcNodesSort, "status")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="cpu">CPU${sortArrow(state.dcNodesSort, "cpu")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="mem">Memory${sortArrow(state.dcNodesSort, "mem")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="uptime">Uptime${sortArrow(state.dcNodesSort, "uptime")}</th></tr></thead>
          <tbody>${dcNodeRows}</tbody></table></div>
          <form id="tag-color-form" class="field-row" style="align-items:end;border-top:1px solid var(--border);padding-top:10px;">
            <div class="field-group" style="margin:0;flex:1;"><label>Tag Colors (tag:#hex, comma-separated)</label><input name="tag_colors" value="${esc(state.notes["cero-tag-colors"] ?? localStorage.getItem("cero-tag-colors") ?? "")}" placeholder="prod:#dc2626,dev:#2563eb,db:#16a34a" /></div>
            <button type="submit" class="btn-secondary btn-sm">Save Tag Styles</button>
          </form>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "search") {
      const sq = (state.dcSearch || "").toLowerCase();
      const sk = state.dcSearchKind || "";
      const stg = state.searchTag || "";
      const peers = state.clusterPeers || [];
      const allTags = [...new Set([
        ...state.vms.flatMap((v) => v.tags || []),
        ...state.containers.flatMap((c) => c.tags || []),
        ...peers.flatMap((p) => [
          ...(p.vms || []).flatMap((v) => v.tags || []),
          ...(p.containers || []).flatMap((c) => c.tags || []),
        ]),
      ])].sort();
      const items = [
        { type: "node", id: host, name: host, status: "online", node: host, info: `${t?.cpu_cores || 0} cores, ${formatBytes(t?.mem_total_bytes)} RAM`, scope: "node", scopeId: host, tags: [] },
        ...state.vms.map((v) => ({ type: "qemu", id: String(v.id), name: v.name, status: v.status, node: host, info: `${v.cores}C / ${v.memory_mb}MiB / ${v.disk_gb}G`, scope: "vm", scopeId: String(v.id), tags: v.tags || [] })),
        ...state.containers.map((c) => ({ type: "lxc", id: String(c.ctid || 100), name: c.name, status: c.state, node: host, info: `${c.cores}C / ${c.memory_max_mb}MiB / ${c.ipv4 || "DHCP"}`, scope: "ct", scopeId: c.name, tags: c.tags || [] })),
        ...state.pools.map((p) => ({ type: "storage", id: p.id, name: p.id, status: p.enabled === false ? "disabled" : "available", node: host, info: `${p.kind}: ${p.mountpoint}`, scope: "storage", scopeId: p.id, tags: [] })),
        ...peers.flatMap((p) => {
          const pt = p.telemetry || {};
          return [
            { type: "node", id: p.name, name: p.name, status: p.online ? "online" : "offline", node: p.name, info: p.online ? `${pt.cpu_cores || 0} cores, ${formatBytes(pt.mem_total_bytes)} RAM` : "unreachable", scope: "peernode", scopeId: p.name, tags: [] },
            ...(p.vms || []).map((v) => ({ type: "qemu", id: String(v.id), name: v.name, status: v.status || "stopped", node: p.name, info: `${v.cores || 1}C / ${v.memory_mb || 0}MiB`, scope: "peervm", scopeId: `${p.name}::${v.id}`, tags: v.tags || [] })),
            ...(p.containers || []).map((c) => ({ type: "lxc", id: String(c.ctid || 100), name: c.name, status: c.state || "stopped", node: p.name, info: `${c.cores || 1}C / ${c.memory_max_mb || 0}MiB`, scope: "peerct", scopeId: `${p.name}::${c.name}`, tags: c.tags || [] })),
            ...(p.pools || []).map((sp) => ({ type: "storage", id: `${p.name}:${sp.id}`, name: sp.id, status: sp.enabled === false ? "disabled" : "available", node: p.name, info: `${sp.kind}: ${sp.mountpoint || "-"}`, scope: "peerstorage", scopeId: `${p.name}::${sp.id}`, tags: [] })),
          ];
        }),
      ].filter((it) => (!sk || it.type === sk) && (!stg || it.tags.includes(stg)) && (!sq || it.name.toLowerCase().includes(sq) || it.id.toLowerCase().includes(sq) || it.node.toLowerCase().includes(sq) || it.tags.join(",").toLowerCase().includes(sq)));
      const sortedItems = sortRows(items, state.dcSearchSort, {
        type: (x) => x.type,
        id: (x) => (/^\d+$/.test(x.id) ? Number(x.id) : x.id),
        name: (x) => x.name,
        node: (x) => x.node,
        status: (x) => x.status,
      });
      html = `<section class="panel"><div class="panel-head"><h2>Datacenter Search (${sortedItems.length} resources)</h2></div>
        <div class="field-row" style="margin-bottom:8px;align-items:end;">
          <div class="field-group" style="margin:0;flex:1;"><label>Filter by Name, ID, or Tag</label><input id="dc-search-input" value="${esc(state.dcSearch || "")}" placeholder="Search VM, CT, storage, node, or tag..." /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select id="dc-search-kind"><option value="">All Types</option><option value="qemu" ${sk === "qemu" ? "selected" : ""}>VM (qemu)</option><option value="lxc" ${sk === "lxc" ? "selected" : ""}>CT (lxc)</option><option value="node" ${sk === "node" ? "selected" : ""}>Node</option><option value="storage" ${sk === "storage" ? "selected" : ""}>Storage</option></select></div>
        </div>
        ${allTags.length ? `<div class="action-row" style="margin-bottom:10px;flex-wrap:wrap;"><span class="helper-text" style="margin:0;">Tag Filter:</span><button type="button" class="${!stg ? "btn-primary" : "btn-secondary"} btn-xs" data-search-tag="">All</button>${allTags.map((tg) => `<button type="button" class="${stg === tg ? "btn-primary" : "btn-secondary"} btn-xs" data-search-tag="${esc(tg)}">${esc(tg)}</button>`).join("")}</div>` : ""}
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="type">Type${sortArrow(state.dcSearchSort, "type")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="id">ID${sortArrow(state.dcSearchSort, "id")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="name">Name${sortArrow(state.dcSearchSort, "name")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="node">Node${sortArrow(state.dcSearchSort, "node")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="status">Status${sortArrow(state.dcSearchSort, "status")}</th><th>Tags</th><th>Details</th></tr></thead>
        <tbody>${sortedItems.map((it) => `<tr data-scope="${esc(it.scope)}" data-id="${esc(it.scopeId)}" tabindex="0" style="cursor:pointer;"><td><code>${esc(it.type)}</code></td><td><code>${esc(it.id)}</code></td><td><strong>${esc(it.name)}</strong></td><td>${esc(it.node)}</td><td><span class="status-tag status-${it.status === "running" || it.status === "online" || it.status === "available" ? "running" : (it.status === "paused" ? "paused" : "stopped")}">${esc(it.status)}</span></td><td>${renderTagPills(it.tags)}</td><td><code>${esc(it.info)}</code></td></tr>`).join("") || `<tr><td colspan="7">No matching resources.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cluster") {
      const c = state.cluster;
      const fp = state.tlsCert?.sha256 || state.tlsCert?.fingerprint || "-";
      const quorumLabel = state.quorum
        ? (state.quorum.corosync_installed
          ? (state.quorum.quorate ? "Corosync Quorate" : "Corosync No Quorum")
          : `${c?.nodes?.length || 1} node(s) (Built-in Quorum)`)
        : `${c?.nodes?.length || 1} node(s)`;
      const joinEndpoint = `${window.location.protocol}//${window.location.hostname}:${window.location.port || "8006"}`;
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Cluster Mesh</h2>
            ${
                !c
                ? `<div class="action-row"><button type="button" class="btn-secondary btn-sm" id="corosync-conf-btn">Corosync Config</button><form id="create-cluster-form" class="action-row">
                     <input name="cluster_name" required placeholder="Cluster name (e.g. cero-prod)" />
                     <button type="submit" class="btn-primary btn-sm">Create Cluster</button>
                   </form></div>`
                : `<div class="action-row"><span class="helper-text" style="margin:0;">Quorum: ${esc(quorumLabel)}</span><button type="button" class="btn-secondary btn-sm" id="corosync-conf-btn">Corosync Config</button><button type="button" class="btn-secondary btn-sm" id="sync-cluster-btn">Sync Configs</button><button type="button" class="btn-secondary btn-sm" id="corosync-init-btn">Init Corosync</button></div>`
            }
          </div>
          ${
            c
              ? `<div class="notice" style="margin-bottom:12px;">
                   <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                     <strong>Join Information (${esc(c.cluster_name)})</strong>
                     <button type="button" class="btn-secondary btn-xs" id="copy-join-info-btn">Copy Join Info</button>
                   </div>
                   <div style="margin-top:6px;font-family:var(--font-mono);font-size:0.78rem;">
                     Endpoint: <code>${esc(joinEndpoint)}</code> · TLS Fingerprint: <code>${esc(fp)}</code>${(c.join_token && c.join_token !== "********") ? ` · Token: <code>${esc(c.join_token)}</code>` : " · Token: <em>(Administrator only)</em>"}
                   </div>
                 </div>
                 <form id="join-node-form" class="field-row" style="margin-bottom:12px;align-items:end;">
                   <div class="field-group" style="margin:0;"><label for="jn-name">Peer Node Name</label><input id="jn-name" name="name" required placeholder="cerove-02" /></div>
                   <div class="field-group" style="margin:0;"><label for="jn-ep">Peer Endpoint</label><input id="jn-ep" name="endpoint" required placeholder="https://192.168.1.51:8006" /></div>
                   <div class="field-group" style="margin:0;"><label for="jn-tok">Join Token (opt.)</label><input id="jn-tok" name="token" placeholder="Paste join token" /></div>
                   <button type="submit" class="btn-primary">Add Peer Node</button>
                 </form>
                 <div class="table-wrap"><table><thead><tr><th>Node</th><th>Endpoint</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
                 <tbody>${c.nodes.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td><code>${esc(n.endpoint)}</code></td><td>${esc(n.role)}</td><td><span class="status-tag status-running">${esc(n.status)}</span></td><td>${n.role !== "primary" ? `<button type="button" class="btn-danger btn-xs" data-cluster-rm="${esc(n.name)}">Remove</button>` : "-"}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="helper-text">No cluster configured yet. Create a cluster above, or register/join a primary peer node below.</p>
                 <form id="join-cluster-self-form" class="field-row" style="align-items:end;">
                   <div class="field-group" style="margin:0;"><label for="jcs-name">Peer / Primary Name</label><input id="jcs-name" name="name" required placeholder="cerove-01" /></div>
                   <div class="field-group" style="margin:0;"><label for="jcs-ep">Peer / Primary Endpoint</label><input id="jcs-ep" name="endpoint" required placeholder="https://192.168.1.50:8006" /></div>
                   <div class="field-group" style="margin:0;"><label for="jcs-tok">Cluster Join Token</label><input id="jcs-tok" name="token" required placeholder="Paste join token from primary" /></div>
                   <button type="submit" class="btn-primary">Join Cluster</button>
                 </form>`
          }
        </section>`;
    } else if (state.tab === "ha") {
      const maintSet = new Set(state.haMaintenance?.maintenance_nodes || []);
      const allHaNodes = [...new Set([host, ...(state.clusterPeers || []).map((p) => p.name)])];
      html = `
        <section class="panel">
          <div class="panel-head"><h2>High Availability Resources (VM &amp; LXC CT + Cross-Node Failover)</h2></div>
          <form id="ha-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Resource</label>
              <select name="ha_target">
                ${state.vms.map((v) => `<option value="vm|${v.id}|">VM ${v.id} (${esc(v.name)})</option>`).join("")}
                ${state.containers.map((c) => `<option value="ct|${c.ctid || 100}|${esc(c.name)}">CT ${c.ctid || 100} (${esc(c.name)})</option>`).join("")}
              </select>
            </div>
            <div class="field-group" style="margin:0;"><label>HA Group</label>
              <select name="group"><option value="">Any Node</option>${(state.haGroups || []).map((g) => `<option value="${esc(g.name)}">${esc(g.name)}</option>`).join("")}</select>
            </div>
            <div class="field-group" style="margin:0;"><label>Desired State</label>
              <select name="desired_state"><option value="started">started (Auto-failover)</option><option value="stopped">stopped</option><option value="disabled">disabled</option><option value="ignored">ignored</option></select>
            </div>
            <div class="field-group" style="margin:0;"><label>Max Relocate</label><input name="max_relocate" type="number" min="0" max="10" value="1" style="width:76px;" /></div>
            <button type="submit" class="btn-primary">Add HA Resource</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Resource</th><th>Owner Node</th><th>Group</th><th>Desired State</th><th>Max Restart / Relocate</th><th>Action</th></tr></thead>
          <tbody>${state.ha.map((h) => `<tr><td><strong>${esc((h.resource_type || "vm").toUpperCase())} ${h.vmid}${h.ct_name ? ` (${esc(h.ct_name)})` : ""}</strong></td><td><code>${esc(h.owner_node || host)}</code></td><td><code>${esc(h.group || "-")}</code></td><td>${esc(h.desired_state)}</td><td>${h.max_restart} / ${h.max_relocate ?? 1}</td><td><button type="button" class="btn-danger btn-xs" data-ha-del="${h.vmid}">Remove</button></td></tr>`).join("") || `<tr><td colspan="6">No HA resources configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Node Maintenance Mode</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Node</th><th>Maintenance Status</th><th>Action</th></tr></thead>
          <tbody>${allHaNodes.map((n) => { const inMaint = maintSet.has(n); return `<tr><td><strong>${esc(n)}</strong></td><td><span class="status-tag status-${inMaint ? "stopped" : "running"}">${inMaint ? "Maintenance" : "Active"}</span></td><td><button type="button" class="btn-secondary btn-xs" data-ha-maint="${esc(n)}|${inMaint ? "0" : "1"}">${inMaint ? "Exit Maintenance" : "Enter Maintenance"}</button></td></tr>`; }).join("")}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Groups (Node Priority, NoFailback &amp; Affinity)</h2></div>
          <form id="ha-group-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Group Name</label><input name="name" required placeholder="prefer-node1" /></div>
            <div class="field-group" style="margin:0;"><label>Nodes (node[:prio], comma)</label><input name="nodes" required placeholder="${esc(host)}:2,cero2:1" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="restricted" value="1" /> Restricted</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="nofailback" value="1" /> No Failback</label>
            <button type="submit" class="btn-secondary">Save Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Nodes / Priorities</th><th>Restricted</th><th>NoFailback</th><th>Action</th></tr></thead>
          <tbody>${(state.haGroups || []).map((g) => { const prioStr = Object.entries(g.priorities || {}).map(([k, v]) => `${k}:${v}`).join(", "); return `<tr><td><strong>${esc(g.name)}</strong></td><td><code>${esc((g.nodes || []).join(","))}</code>${prioStr ? ` (${esc(prioStr)})` : ""}</td><td>${g.restricted ? "Yes" : "No"}</td><td>${g.nofailback ? "Yes" : "No"}</td><td><button type="button" class="btn-danger btn-xs" data-hagroup-del="${esc(g.name)}">Delete</button></td></tr>`; }).join("") || `<tr><td colspan="5">No HA groups defined.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>PVE 9 HA Affinity Rules (CRS Load-Aware Failover)</h2></div>
          <form id="ha-affinity-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Rule Name</label><input name="name" required placeholder="split-db" /></div>
            <div class="field-group" style="margin:0;"><label>Affinity Kind</label><select name="kind"><option value="negative">Negative (Keep Apart)</option><option value="positive">Positive (Keep Together)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Resources (comma, min 2)</label><input name="resources" required placeholder="vm:100,ct:101" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="HA DB pair" /></div>
            <button type="submit" class="btn-secondary">Save Rule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Rule</th><th>Kind</th><th>Resources</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.haAffinity || []).map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><span class="tag-pill">${esc(r.kind)}</span></td><td><code>${esc((r.resources || []).join(", "))}</code></td><td>${esc(r.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-haaff-del="${esc(r.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="5">No HA affinity rules defined.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Hardware / Softdog Watchdog</h2><span class="status-tag status-${state.haWatchdog?.softdog_enabled ? "running" : "stopped"}">${state.haWatchdog?.device_present ? "/dev/watchdog present" : "Not loaded"}</span></div>
          <form id="ha-watchdog-form" class="action-row" style="justify-content:space-between;">
            <label class="check-row" style="margin:0;"><input type="checkbox" name="softdog_enabled" value="1" ${state.haWatchdog?.softdog_enabled ? "checked" : ""} /> Enable Linux softdog fencing on quorum loss (30s timeout)</label>
            <button type="submit" class="btn-secondary btn-sm">Save Watchdog</button>
          </form>
        </section>`;
    } else if (state.tab === "firewall") {
      const fsub = state.fwSubTab || "rules";
      const fopt = state.fwOptions || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", log_level: "nolog" };
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${fsub === "rules" ? "active" : ""}" data-fw-sub="rules">Rules</button>
          <button type="button" class="sub-tab ${fsub === "vnet" ? "active" : ""}" data-fw-sub="vnet">VNet Rules</button>
          <button type="button" class="sub-tab ${fsub === "ipsets" ? "active" : ""}" data-fw-sub="ipsets">IPSet (${(state.fwIpsets || []).length})</button>
          <button type="button" class="sub-tab ${fsub === "groups" ? "active" : ""}" data-fw-sub="groups">Security Groups (${state.fwGroups.length})</button>
          <button type="button" class="sub-tab ${fsub === "aliases" ? "active" : ""}" data-fw-sub="aliases">Aliases (${state.fwAliases.length})</button>
          <button type="button" class="sub-tab ${fsub === "options" ? "active" : ""}" data-fw-sub="options">Options</button>
          <button type="button" class="sub-tab ${fsub === "log" ? "active" : ""}" data-fw-sub="log">Firewall Log</button>
        </div>
        ${fsub === "rules" ? `<section class="panel">
          <div class="panel-head"><h2>Datacenter Firewall Rules (Compiled nftables IPv4/IPv6 + Macros + IPSet + Aliases + Groups)</h2><div class="action-row">${renderTableFilter("tbl-dc-fw", "Filter rules...")}<button type="button" class="btn-secondary btn-sm" data-quick-modal="dc-fw" data-modal-title="Add Datacenter Firewall Rule">Add Rule</button><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div></div>
          <p class="helper-text">Ports 22 (SSH) and 8006 (Cero VE UI) are protected. Dest/Source IP accepts CIDR, Alias, or <code>+ipset_name</code>.</p>
          <template data-modal-tpl="dc-fw">${renderFwRuleForm("datacenter", "any, lan_net, or +mgmt", "btn-primary")}</template>
          <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th class="sortable-th" data-sort-tbody="tbl-dc-fw" data-sort-col-idx="2">#</th><th class="sortable-th" data-sort-tbody="tbl-dc-fw" data-sort-col-idx="3">Dir</th><th class="sortable-th" data-sort-tbody="tbl-dc-fw" data-sort-col-idx="4">Action</th><th class="sortable-th" data-sort-tbody="tbl-dc-fw" data-sort-col-idx="5">Source / Port</th><th class="sortable-th" data-sort-tbody="tbl-dc-fw" data-sort-col-idx="6">Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody id="tbl-dc-fw">${renderFwRuleRows(state.firewall.filter((r) => !r.scope || r.scope === "datacenter"), "No firewall rules configured.")}</tbody></table></div>
        </section>` : ""}
        ${fsub === "vnet" ? (() => {
          const vnets = state.sdn || [];
          const activeVnet = state.fwVnet && vnets.some((v) => v.name === state.fwVnet) ? state.fwVnet : (vnets[0]?.name || "");
          const vScope = activeVnet ? `vnet:${activeVnet}` : "";
          const vRules = vScope ? state.firewall.filter((r) => r.scope === vScope) : [];
          return `<section class="panel">
            <div class="panel-head"><h2>VNet Firewall</h2>
              <div class="action-row">
                ${vnets.length ? `<select id="fw-vnet-select" aria-label="VNet" style="min-height:28px;padding:0 8px;width:auto;">${vnets.map((v) => `<option value="${esc(v.name)}" ${v.name === activeVnet ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select>
                <button type="button" class="btn-secondary btn-sm" data-quick-modal="vnet-fw-add" data-modal-title="Add VNet Firewall Rule (${esc(activeVnet)})">Add Rule</button>` : ""}
                <button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button>
              </div>
            </div>
            ${activeVnet ? `<template data-modal-tpl="vnet-fw-add">${renderFwRuleForm(vScope, "any, 10.99.0.0/24, or +mgmt", "btn-primary")}</template>
            <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
            <tbody>${renderFwRuleRows(vRules, `No firewall rules for VNet '${esc(activeVnet)}'.`)}</tbody></table></div>` : `<p class="helper-text">No SDN VNets configured. Create a VNet under Datacenter -&gt; SDN -&gt; VNets &amp; Subnets first.</p>`}
          </section>`;
        })() : ""}
        ${fsub === "ipsets" ? `<section class="panel"><div class="panel-head"><h2>Firewall IPSets (Reference in rules as <code>+name</code>)</h2></div>
          <form id="fw-ipset-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>IPSet Name</label><input name="name" required placeholder="mgmt" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>CIDRs / IPs (comma, IPv4 &amp; IPv6)</label><input name="cidrs" required placeholder="192.168.100.0/24, 10.0.0.5, fd00::/64" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Admin networks" /></div>
            <button type="submit" class="btn-primary">Save IPSet</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>IPSet</th><th>CIDRs / IPs</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.fwIpsets || []).map((s) => `<tr><td><code>+${esc(s.name)}</code></td><td><code>${esc((s.cidrs || []).join(", "))}</code></td><td>${esc(s.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-fwipset-del="${esc(s.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No IPSets defined.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "options" ? `<section class="panel"><div class="panel-head"><h2>Datacenter Firewall Options</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div>
          <p class="helper-text">When Input Policy is DROP/REJECT, ports 22 (SSH) and 8006 (Web UI) stay allowed to prevent management lockout.</p>
          <form id="fw-options-form" class="field-row" style="align-items:end;">
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${fopt.enabled !== false ? "checked" : ""} /> Firewall Enabled</label>
            <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${fopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${fopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Log Level</label><select name="log_level">${["nolog","info","warning","err","debug"].map((lv) => `<option value="${lv}" ${(fopt.log_level || "nolog") === lv ? "selected" : ""}>${lv}</option>`).join("")}</select></div>
            <button type="submit" class="btn-primary">Save Options</button>
          </form></section>` : ""}
        ${fsub === "aliases" ? `<section class="panel"><div class="panel-head"><h2>Firewall Aliases (IP / CIDR / IPv6)</h2></div>
          <form id="fw-alias-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Alias Name</label><input name="name" required placeholder="lan_net" /></div>
            <div class="field-group" style="margin:0;"><label>IP / CIDR (IPv4 or IPv6)</label><input name="cidr" required placeholder="192.168.1.0/24" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Internal LAN" /></div>
            <button type="submit" class="btn-primary">Add Alias</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Alias</th><th>CIDR</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.fwAliases.map((a) => `<tr><td><strong>${esc(a.name)}</strong></td><td><code>${esc(a.cidr)}</code></td><td>${esc(a.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-fwalias-del="${esc(a.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No aliases.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "groups" ? `<section class="panel"><div class="panel-head"><h2>Security Groups (Multi-Rule Profiles)</h2></div>
          <form id="fw-group-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Security Group</label><input name="name" required placeholder="web-server" /></div>
            <div class="field-group" style="margin:0;"><label>Protocol</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option><option value="icmpv6">ICMPv6</option></select></div>
            <div class="field-group" style="margin:0;"><label>Ports</label><input name="ports" placeholder="80,443" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Multi-Rule Specs (opt., e.g. tcp:80,443; udp:443)</label><input name="multi_rules" placeholder="tcp:80,443; udp:443" /></div>
            <button type="submit" class="btn-primary">Add Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Rules</th><th>Action</th></tr></thead>
          <tbody>${state.fwGroups.map((g) => `<tr><td><strong>${esc(g.name)}</strong></td><td><code>${(g.rules && g.rules.length) ? esc(g.rules.map((gr) => `${gr.action} ${gr.protocol}:${gr.ports}`).join(", ")) : `${esc(g.protocol)}:${esc(g.ports)}`}</code></td><td><button type="button" class="btn-danger btn-xs" data-fwgroup-del="${esc(g.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="3">No security groups.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "log" ? `<section class="panel"><div class="panel-head"><h2>Firewall Log (kernel / nftables)</h2></div>
          <div class="shell-box" data-scroll-key="dc-fwlog" style="height:240px;">${esc((state.fwLog || []).join("\n") || "No kernel firewall drop logs recorded.")}</div></section>` : ""}`;
    } else if (state.tab === "backup") {
      const simRows = computePruneSim(state.pruneSim || {});
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Scheduled Backup Jobs (VM &amp; CT)</h2></div>
          <form id="sched-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Node</label><select name="node"><option value="">All Nodes</option><option value="${esc(host)}">${esc(host)}</option>${(state.clusterPeers || []).map((p) => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Selection Mode</label><select name="selection_mode"><option value="include">Include Guest</option><option value="all">All Local Guests</option><option value="pool">Resource Pool</option></select></div>
            <div class="field-group" style="margin:0;"><label>Resource Pool (opt.)</label><select name="pool"><option value="">None</option>${(state.rpools || []).map((rp) => `<option value="${esc(rp.id)}">${esc(rp.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Type</label><select id="sched-type-sel" name="target_type"><option value="all">All VMs &amp; CTs</option><option value="vm">VM</option><option value="ct">CT</option></select></div>
            <div class="field-group" id="sched-vm-wrap" style="margin:0;"><label>Target VM (opt.)</label><select name="vmid"><option value="">All VMs</option>${state.vms.map((v) => `<option value="${v.id}">${v.id} (${esc(v.name)})</option>`).join("")}</select></div>
            <div class="field-group" id="sched-ct-wrap" style="margin:0;" hidden><label>Target CT (opt.)</label><select name="ct_name"><option value="">All CTs</option>${state.containers.map((c) => `<option value="${esc(c.name)}">${c.ctid || 100} (${esc(c.name)})</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Target Pool</label><select name="target_storage">${state.pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Compression</label><select name="compression"><option value="zstd">zstd</option><option value="gzip">gzip</option></select></div>
            <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode"><option value="snapshot">Snapshot</option><option value="suspend">Suspend</option><option value="stop">Stop</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start Time</label><input name="start_time" placeholder="02:00" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Interval</label><select name="interval_hours"><option value="1">Hourly (1h)</option><option value="6">Every 6h</option><option value="24" selected>Daily (24h)</option><option value="168">Weekly (7d)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="1" max="100" value="5" style="width:72px;" /></div>
            <div class="field-group" style="margin:0;"><label>Daily</label><input name="keep_daily" type="number" min="0" max="365" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Weekly</label><input name="keep_weekly" type="number" min="0" max="52" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Monthly</label><input name="keep_monthly" type="number" min="0" max="24" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Yearly</label><input name="keep_yearly" type="number" min="0" max="10" value="0" style="width:68px;" /></div>
            <button type="submit" class="btn-primary">Add Schedule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Node / Target</th><th>Pool / Comp / Mode</th><th>Schedule</th><th>Retention (GFS)</th><th>Last Run</th><th>Actions</th></tr></thead>
          <tbody>${state.schedules.map((s) => `<tr><td>${s.id}</td><td><code>${esc(s.node || "all")}</code> · ${esc(s.selection_mode || "include")}: ${s.pool ? `pool ${esc(s.pool)}` : (s.vmid ? `VM ${s.vmid}` : (s.ct_name ? `CT ${esc(s.ct_name)}` : esc(s.target_type || "all")))}</td><td><code>${esc(s.target_storage || "local")}</code> (${esc(s.compression || "zstd")}, ${esc(s.mode || "snapshot")})</td><td>Every ${s.interval_hours}h${s.start_time ? ` @ ${esc(s.start_time)}` : ""}</td><td>last=${s.keep_last || 5}${s.keep_daily ? ` d=${s.keep_daily}` : ""}${s.keep_weekly ? ` w=${s.keep_weekly}` : ""}${s.keep_monthly ? ` m=${s.keep_monthly}` : ""}${s.keep_yearly ? ` y=${s.keep_yearly}` : ""}</td><td>${s.last_run ? formatTime(s.last_run) : "Pending"}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-sched-run="${s.id}">Run Now</button><button type="button" class="btn-danger btn-xs" data-sched-del="${s.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="7">No backup schedules configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>GFS Prune Simulator</h2><span class="helper-text" style="margin:0;">Preview which backups are kept vs pruned</span></div>
          <form id="prune-sim-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="0" max="100" value="${state.pruneSim?.keep_last ?? 5}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Daily</label><input name="keep_daily" type="number" min="0" max="365" value="${state.pruneSim?.keep_daily ?? 0}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Weekly</label><input name="keep_weekly" type="number" min="0" max="52" value="${state.pruneSim?.keep_weekly ?? 0}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Monthly</label><input name="keep_monthly" type="number" min="0" max="24" value="${state.pruneSim?.keep_monthly ?? 0}" style="width:76px;" /></div>
            <button type="submit" class="btn-secondary">Simulate</button>
          </form>
          <div class="table-wrap" style="max-height:190px;overflow-y:auto;"><table><thead><tr><th>Archive</th><th>Date</th><th>GFS Decision</th></tr></thead>
          <tbody>${simRows.slice(0, 20).map((r) => `<tr><td><code>${esc(r.name)}</code></td><td>${formatDateTime(r.ts)}</td><td><span class="status-tag status-${r.action === "keep" ? "running" : "stopped"}">${esc(r.action)}</span></td></tr>`).join("")}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Prune Job (Manual / Dry-Run)</h2><span class="helper-text" style="margin:0;">Applies GFS retention directly on selected storage pool</span></div>
          <form id="prune-run-form" class="field-row" style="margin-bottom:8px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Storage</label><select name="storage">${(state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="0" max="100" value="5" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Daily</label><input name="keep_daily" type="number" min="0" max="365" value="0" style="width:64px;" /></div>
            <div class="field-group" style="margin:0;"><label>Weekly</label><input name="keep_weekly" type="number" min="0" max="52" value="0" style="width:64px;" /></div>
            <div class="field-group" style="margin:0;"><label>Monthly</label><input name="keep_monthly" type="number" min="0" max="24" value="0" style="width:64px;" /></div>
            <div class="field-group" style="margin:0;"><label>Yearly</label><input name="keep_yearly" type="number" min="0" max="10" value="0" style="width:64px;" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dry_run" value="1" checked /> Dry-Run (no delete)</label>
            <button type="submit" class="btn-secondary">Run Prune</button>
          </form>
          <div id="prune-run-result" class="helper-text" style="margin:0;">${esc(state.lastPruneResult || "")}</div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Remote Backup Target (S3 / rclone / SSH / PBS) &amp; AES-256 Encryption</h2></div>
          <form id="remote-bak-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Remote Kind</label><select name="kind"><option value="none" ${(state.remoteBackup?.kind || "none") === "none" ? "selected" : ""}>Disabled</option><option value="s3" ${state.remoteBackup?.kind === "s3" ? "selected" : ""}>S3 / MinIO / R2</option><option value="rclone" ${state.remoteBackup?.kind === "rclone" ? "selected" : ""}>rclone Remote</option><option value="ssh" ${state.remoteBackup?.kind === "ssh" ? "selected" : ""}>SSH / SFTP</option><option value="pbs" ${state.remoteBackup?.kind === "pbs" ? "selected" : ""}>PBS (Proxmox Backup Server)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Endpoint URL (S3 opt.)</label><input name="endpoint" value="${esc(state.remoteBackup?.endpoint || "")}" placeholder="https://s3.example.com" /></div>
            <div class="field-group" style="margin:0;"><label>Bucket / Remote Path</label><input name="bucket_or_path" value="${esc(state.remoteBackup?.bucket_or_path || "")}" placeholder="my-bucket/cero or root@bak:/backups" /></div>
            <div class="field-group" style="margin:0;"><label>Access Key</label><input name="access_key" value="${esc(state.remoteBackup?.access_key || "")}" placeholder="Optional" /></div>
            <div class="field-group" style="margin:0;"><label>Secret Key</label><input name="secret_key" type="password" value="${esc(state.remoteBackup?.secret_key || "")}" placeholder="Optional" /></div>
            <div class="field-group" style="margin:0;"><label>AES-256 Encryption Passphrase</label><input name="encryption_key" type="password" value="${esc(state.remoteBackup?.encryption_key || "")}" placeholder="Required to encrypt/decrypt .enc" /></div>
            <div class="field-group" style="margin:0;"><label>CA Cert Path (opt., PBS TLS)</label><input name="ca_cert_path" value="${esc(state.remoteBackup?.ca_cert_path || "")}" placeholder="/etc/ssl/certs/pbs-ca.pem" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="tls_verify" value="1" ${state.remoteBackup?.tls_verify ? "checked" : ""} /> Verify TLS</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="auto_encrypt" value="1" ${state.remoteBackup?.auto_encrypt ? "checked" : ""} /> Auto-encrypt backups</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="auto_sync" value="1" ${state.remoteBackup?.auto_sync ? "checked" : ""} /> Auto-sync remote</label>
            <button type="submit" class="btn-primary">Save Remote &amp; Encryption</button>
          </form>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>PBS Datastore &amp; Namespace Browser</h2>
            <div class="action-row">
              <input id="pbs-ns-filter" type="search" value="${esc(state.pbsFilterNs || "")}" placeholder="Filter namespace..." aria-label="Filter namespace..." style="min-height:26px;padding:0 8px;width:160px;" />
              <button type="button" class="btn-secondary btn-sm" id="pbs-list-btn">Load Snapshots</button>
            </div>
          </div>
          ${(() => {
            const pd = state.pbsSnapshots;
            if (!pd) return `<p class="helper-text" style="margin:0;">Save a PBS target above, then click 'Load Snapshots' to query datastore snapshots via <code>proxmox-backup-client</code>.</p>`;
            const nsQ = String(state.pbsFilterNs || "").trim().toLowerCase();
            const raw = Array.isArray(pd.snapshots) ? pd.snapshots : [];
            const snaps = nsQ ? raw.filter((s) => String(s.ns || s.namespace || "").toLowerCase().includes(nsQ)) : raw;
            return `<p class="helper-text" style="margin:0 0 8px;"><code>proxmox-backup-client</code>: <strong>${pd.installed ? "installed" : "not installed"}</strong> · Configured: <strong>${pd.configured ? "yes" : "no"}</strong>${pd.repository ? ` · Repo: <code>${esc(pd.repository)}</code>` : ""}${pd.message ? ` · ${esc(pd.message)}` : ""}</p>
              <div class="table-wrap"><table><thead><tr><th>Namespace</th><th>Snapshot ID</th><th>Owner</th><th>Size</th><th>Date</th><th>Comment</th></tr></thead>
              <tbody>${snaps.map((s) => {
                const sid = `${s["backup-type"] || s.type || ""}/${s["backup-id"] || s.id || ""}/${s["backup-time"] || s.time || ""}`;
                const ts = typeof s["backup-time"] === "number" ? formatDateTime(s["backup-time"]) : esc(s["backup-time"] || s.date || "-");
                return `<tr><td><code>${esc(s.ns || s.namespace || "/")}</code></td><td><code>${esc(sid)}</code></td><td>${esc(s.owner || "-")}</td><td>${s.size ? formatBytes(s.size) : "-"}</td><td>${ts}</td><td>${esc(s.comment || "-")}</td></tr>`;
              }).join("") || `<tr><td colspan="6">No PBS snapshots matching filter.</td></tr>`}</tbody></table></div>`;
          })()}
        </section>
        <section class="panel">
          <div class="panel-head"><h2>PBS Jobs (Verify / Prune / GC / Sync)</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="dc-pbs-job" data-modal-title="Add PBS Job">Add PBS Job</button></div>
          <template data-modal-tpl="dc-pbs-job"><form id="pbs-job-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Job Kind</label><select name="kind"><option value="verify">verify</option><option value="prune">prune</option><option value="gc">gc</option><option value="sync">sync</option></select></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Repository (opt., uses Remote Target)</label><input name="repository" value="${esc(state.remoteBackup?.kind === "pbs" ? (state.remoteBackup?.bucket_or_path || "") : "")}" placeholder="user@pbs!tok@host:datastore" /></div>
            <div class="field-group" style="margin:0;"><label>Namespace (opt.)</label><input name="namespace" placeholder="prod" /></div>
            <div class="field-group" style="margin:0;"><label>Source Remote (for sync)</label><input name="source_repo" placeholder="remote-id" /></div>
            <div class="field-group" style="margin:0;"><label>Interval (h)</label><input name="interval_hours" type="number" min="1" value="24" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="0" value="5" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Daily</label><input name="keep_daily" type="number" min="0" value="0" style="width:64px;" /></div>
            <div class="field-group" style="margin:0;"><label>Weekly</label><input name="keep_weekly" type="number" min="0" value="0" style="width:64px;" /></div>
            <div class="field-group" style="margin:0;"><label>Monthly</label><input name="keep_monthly" type="number" min="0" value="0" style="width:64px;" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" checked /> Enabled</label>
            <button type="submit" class="btn-primary">Add PBS Job</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Kind</th><th>Repository</th><th>Namespace</th><th>Schedule</th><th>Last Status</th><th>Actions</th></tr></thead>
          <tbody>${(state.pbsJobs || []).map((j) => `<tr><td>${j.id}</td><td><code>${esc(j.kind)}</code></td><td><code>${esc(j.repository)}</code></td><td><code>${esc(j.namespace || "/")}</code></td><td>Every ${j.interval_hours}h${j.enabled ? "" : " (paused)"}</td><td>${j.last_status ? `<span class="status-tag status-${j.last_status === "ok" ? "running" : "stopped"}" title="${esc(j.last_message || "")}">${esc(j.last_status)}</span>` : "Pending"}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-pbs-job-run="${j.id}">Run Now</button><button type="button" class="btn-danger btn-xs" data-pbs-job-del="${j.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="7">No PBS jobs configured.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "replication") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>ZFS Storage Replication</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="dc-rep-add" data-modal-title="Add Replication Job">Add Job</button></div>
          <template data-modal-tpl="dc-rep-add"><form id="rep-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required placeholder="rpool/data" /></div>
            <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
            <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required placeholder="rpool/replica" /></div>
            <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
            <button type="submit" class="btn-primary">Add Job</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${state.replications.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs configured.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "sdn") {
      const ssub = state.sdnSubTab || "zones";
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${ssub === "zones" ? "active" : ""}" data-sdn-sub="zones">Zones</button>
          <button type="button" class="sub-tab ${ssub === "vnets" ? "active" : ""}" data-sdn-sub="vnets">VNets &amp; Subnets (${state.sdn.length})</button>
          <button type="button" class="sub-tab ${ssub === "ipam" ? "active" : ""}" data-sdn-sub="ipam">IPAM / Apply (${(state.sdnIpam || []).length})</button>
          <button type="button" class="sub-tab ${ssub === "frr" ? "active" : ""}" data-sdn-sub="frr">Controllers / FRR</button>
        </div>
        ${ssub === "zones" ? `<section class="panel"><div class="panel-head"><h2>SDN Zone Drivers (Persistent Network Fabrics)</h2><div class="action-row"><button type="button" class="btn-secondary btn-sm" id="sdn-frr-btn">FRR / EVPN Config</button><button type="button" class="btn-secondary btn-sm" data-goto-acl="/sdn/zones/localnetwork">Zone Permissions</button><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div></div>
          <div class="table-wrap"><table><thead><tr><th>Zone Type</th><th>Isolation / Encap</th><th>SNAT / DHCP</th><th>Configured VNets</th></tr></thead><tbody>
            <tr><td><code>vxlan</code></td><td>UDP VXLAN Mesh (VNI 1-16M)</td><td>Optional Subnet GW</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "vxlan").length}</td></tr>
            <tr><td><code>simple</code></td><td>Host NAT Bridge + dnsmasq</td><td>Built-in DHCP + SNAT</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "simple").length}</td></tr>
            <tr><td><code>vlan</code></td><td>802.1Q Trunked Bridge</td><td>Parent Bridge Tag</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "vlan").length}</td></tr>
            <tr><td><code>qinq</code></td><td>802.1ad S-VLAN + 802.1Q C-VLAN</td><td>Double-Tagged Service</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "qinq").length}</td></tr>
          </tbody></table></div></section>` : ""}
        ${ssub === "vnets" ? `<section class="panel">
          <div class="panel-head"><h2>SDN VNets &amp; Subnets</h2><div class="action-row"><button type="button" class="btn-secondary btn-sm" data-quick-modal="sdn-vnet-add" data-modal-title="Add VNet">Add VNet</button><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div></div>
          <template data-modal-tpl="sdn-vnet-add"><form id="sdn-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>VNet Name</label><input name="name" required placeholder="vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>Zone Type</label><select name="zone_kind"><option value="vxlan">VXLAN Overlay</option><option value="simple">Simple (Isolated NAT + DHCP)</option><option value="vlan">802.1Q VLAN</option><option value="qinq">QinQ (802.1ad + 802.1Q)</option></select></div>
            <div class="field-group" style="margin:0;"><label>VNI / C-VLAN</label><input name="vni" type="number" min="1" max="16777215" value="100" /></div>
            <div class="field-group" style="margin:0;"><label>S-VLAN (QinQ)</label><input name="s_vlan" type="number" min="0" max="4094" placeholder="opt." /></div>
            <div class="field-group" style="margin:0;"><label>Peers / Parent Bridge</label><input name="peers" placeholder="192.168.1.51 or vmbr0" /></div>
            <div class="field-group" style="margin:0;"><label>Subnet Gateway CIDR</label><input name="cidr" placeholder="10.99.0.1/24" /></div>
            <div class="field-group" style="margin:0;"><label>DHCP Range (Simple)</label><input name="dhcp_range" placeholder="10.99.0.50,10.99.0.200" /></div>
            <div class="field-group" style="margin:0;"><label>BGP ASN (meta)</label><input name="bgp_asn" type="number" min="0" max="4294967295" placeholder="65000" /></div>
            <div class="field-group" style="margin:0;"><label>EVPN Peers (meta)</label><input name="evpn_peers" placeholder="10.0.0.2,10.0.0.3" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="snat" value="1" checked /> SNAT</label>
            <button type="submit" class="btn-primary">Add VNet</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>VNet</th><th>Zone Type</th><th>VNI / Tag</th><th>Peers / Dev</th><th>CIDR / DHCP</th><th>Action</th></tr></thead>
          <tbody>${state.sdn.map((v) => `<tr><td><strong>${esc(v.name)}</strong></td><td><code>${esc(v.zone_kind || v.zone)}</code></td><td><code>${v.zone_kind === "qinq" ? `S:${v.s_vlan}/C:${v.vni}` : v.vni}</code></td><td><code>${esc(v.peers || "-")}${v.bgp_asn ? ` · ASN:${v.bgp_asn}` : ""}${v.evpn_peers ? ` · EVPN:${esc(v.evpn_peers)}` : ""}</code></td><td><code>${esc(v.cidr || "-")}${v.dhcp_range ? ` (DHCP ${esc(v.dhcp_range)})` : ""}${v.snat ? " [SNAT]" : ""}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-goto-fw-vnet="${esc(v.name)}">VNet Firewall</button><button type="button" class="btn-danger btn-xs" data-sdn-del="${esc(v.name)}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="6">No SDN VNets configured.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${ssub === "ipam" ? `<section class="panel">
          <div class="panel-head"><h2>SDN IPAM (Live DHCP Leases &amp; Guest IP Allocations)</h2><div class="action-row">${state.sdn.filter((v) => v.cidr).map((v) => `<button type="button" class="btn-secondary btn-xs" data-sdn-alloc="${esc(v.name)}">Alloc Next IP (${esc(v.name)})</button>`).join("")}<button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div></div>
          <div class="table-wrap"><table><thead><tr><th>VNet / Bridge</th><th>IP Address</th><th>MAC Address</th><th>Guest</th><th>Source</th></tr></thead>
          <tbody>${(state.sdnIpam || []).map((ip) => `<tr><td><code>${esc(ip.vnet)}</code></td><td><strong><code>${esc(ip.ip)}</code></strong></td><td><code>${esc(ip.mac || "-")}</code></td><td>${esc(ip.guest)}</td><td><span class="tag-pill">${esc(ip.source)}</span></td></tr>`).join("") || `<tr><td colspan="5">No IPAM allocations recorded.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${ssub === "frr" ? (() => {
          const frr = state.frrConfig;
          const bgpVnets = state.sdn.filter((v) => v.bgp_asn || v.evpn_peers);
          return `<section class="panel">
            <div class="panel-head"><h2>FRR / BGP / EVPN Controllers</h2>
              <div class="action-row">
                ${frr ? `<span class="status-tag status-${frr.active ? "running" : "stopped"}">${frr.installed ? (frr.active ? "FRR Active" : "FRR Inactive") : "FRR Not Installed"}</span>` : ""}
                <button type="button" class="btn-secondary btn-sm" id="frr-refresh-btn">Refresh</button>
                <button type="button" class="btn-secondary btn-sm" id="frr-copy-btn">Copy Config</button>
                <button type="button" class="btn-primary btn-sm" id="frr-apply-btn">Apply FRR</button>
              </div>
            </div>
            <div class="table-wrap" style="margin-bottom:10px;"><table><thead><tr><th>VNet</th><th>Zone Type</th><th>VNI / Tag</th><th>BGP ASN</th><th>EVPN Peers</th></tr></thead>
            <tbody>${bgpVnets.map((v) => `<tr><td><strong>${esc(v.name)}</strong></td><td><code>${esc(v.zone_kind || v.zone)}</code></td><td><code>${esc(v.vni)}</code></td><td><code>${esc(v.bgp_asn || "-")}</code></td><td><code>${esc(v.evpn_peers || "-")}</code></td></tr>`).join("") || `<tr><td colspan="5">No VNets with BGP ASN or EVPN peers configured. Add them under VNets &amp; Subnets.</td></tr>`}</tbody></table></div>
            <div class="shell-box" data-scroll-key="sdn-frr" style="height:220px;">${esc(frr ? (`Path: ${frr.path || "/etc/cero-ve/frr.conf"} | bgpd: ${frr.bgpd_enabled ? "yes" : "no"}\n\n` + (frr.config || "(No VNets with BGP ASN > 0 configured.)") + (frr.bgp_summary ? `\n\n=== show bgp l2vpn evpn summary ===\n${frr.bgp_summary}` : "")) : "Click 'Refresh' to render FRR configuration.")}</div>
          </section>`;
        })() : ""}`;
    } else if (state.tab === "permissions") {
      const psub = state.permSubTab || "users";
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${psub === "users" ? "active" : ""}" data-perm-sub="users">Users (${state.users.length})</button>
          <button type="button" class="sub-tab ${psub === "groups" ? "active" : ""}" data-perm-sub="groups">Groups (${(state.groups || []).length})</button>
          <button type="button" class="sub-tab ${psub === "tokens" ? "active" : ""}" data-perm-sub="tokens">API Tokens (${state.tokens.length})</button>
          <button type="button" class="sub-tab ${psub === "realms" ? "active" : ""}" data-perm-sub="realms">Realms (${state.realms.length + 1})</button>
          <button type="button" class="sub-tab ${psub === "roles" ? "active" : ""}" data-perm-sub="roles">Roles (${(state.roles || []).length})</button>
          <button type="button" class="sub-tab ${psub === "tfa" ? "active" : ""}" data-perm-sub="tfa">Two-Factor (TFA)</button>
          <button type="button" class="sub-tab ${psub === "acls" ? "active" : ""}" data-perm-sub="acls">Permissions / ACLs (${state.acls.length})</button>
          <button type="button" class="sub-tab ${psub === "pools" ? "active" : ""}" data-perm-sub="pools">Pools (${state.rpools.length})</button>
          <button type="button" class="sub-tab ${psub === "audit" ? "active" : ""}" data-perm-sub="audit">2FA &amp; Audit</button>
        </div>
        ${psub === "roles" ? `<section class="panel"><div class="panel-head"><h2>RBAC Roles &amp; Privileges (Proxmox VE Compatible)</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Role</th><th>Privileges</th><th>Description</th></tr></thead>
          <tbody>${(state.roles || []).map((rl) => `<tr><td><strong>${esc(rl.name)}</strong></td><td><code>${esc((rl.privileges || []).join(", "))}</code></td><td>${esc(rl.description || "-")}</td></tr>`).join("") || `<tr><td colspan="3">Loading roles...</td></tr>`}</tbody></table></div></section>` : ""}
        ${psub === "tfa" ? `<section class="panel"><div class="panel-head"><h2>Two-Factor Authentication (TOTP / Authenticator App)</h2></div>
          ${state.lastTotpSecret ? `<div class="notice" style="margin-bottom:10px;">Save 2FA TOTP Base32 Secret now: <code>${esc(state.lastTotpSecret)}</code><br/><span style="font-size:0.75rem;">URI: <code>otpauth://totp/CeroVE:${encodeURIComponent(state.lastTotpUser || "user")}?secret=${encodeURIComponent(state.lastTotpSecret)}&amp;issuer=CeroVE</code></span></div>` : ""}
          <div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th>2FA Status</th><th>Action</th></tr></thead>
          <tbody>${state.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td><code>${esc(u.role)}</code></td><td><span class="status-tag status-${u.totp_enabled ? "running" : "stopped"}">${u.totp_enabled ? "TOTP Enabled" : "Disabled"}</span></td><td><button type="button" class="btn-${u.totp_enabled ? "danger" : "primary"} btn-xs" data-user-tfa="${esc(u.username)}|${u.totp_enabled ? "0" : "1"}">${u.totp_enabled ? "Disable TOTP" : "Enable TOTP"}</button></td></tr>`).join("")}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>WebAuthn / FIDO2 Hardware Keys</h2><button type="button" class="btn-primary btn-sm" id="webauthn-reg-btn">Register Security Key</button></div>
          <p class="helper-text">Requires HTTPS (or localhost) and an ES256/P-256 FIDO2 authenticator (YubiKey, Passkey, Touch ID).</p>
          <div class="table-wrap"><table><thead><tr><th>Label</th><th>User</th><th>Sign Count</th><th>Created</th><th>Action</th></tr></thead>
          <tbody>${(state.webauthnCreds || []).map((k) => `<tr><td><strong>${esc(k.label)}</strong></td><td>${esc(k.username)}</td><td>${k.sign_count || 0}</td><td>${formatDateTime(k.created_at)}</td><td><button type="button" class="btn-danger btn-xs" data-webauthn-del="${esc(k.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No WebAuthn security keys registered.</td></tr>`}</tbody></table></div></section>` : ""}
        ${psub === "groups" ? `<section class="panel">
          <div class="panel-head"><h2>User Groups (Use <code>@groupname</code> in Object ACLs)</h2></div>
          <form id="group-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Group Name</label><input name="name" required placeholder="devops" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Member Usernames (comma)</label><input name="members" required placeholder="ops,alice" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Operations team" /></div>
            <button type="submit" class="btn-primary">Save Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Members</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.groups || []).map((g) => `<tr><td><strong>@${esc(g.name)}</strong></td><td><code>${esc((g.members || []).join(", ") || "-")}</code></td><td>${esc(g.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-group-del="${esc(g.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="4">No user groups created.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "users" ? `<section class="panel">
          <div class="panel-head"><h2>Users (RBAC + Argon2id + 2FA TOTP)</h2>${renderTableFilter("tbl-users", "Filter users...")}</div>
          ${state.lastTotpSecret ? `<div class="pending-box" style="margin-bottom:10px;">Save 2FA TOTP Base32 Secret now (Authenticator App): <code>${esc(state.lastTotpSecret)}</code>${(state.lastRecoveryCodes || []).length ? `<br/>Single-use Recovery Codes: <code>${esc(state.lastRecoveryCodes.join("  "))}</code>` : ""}</div>` : ""}
          <form id="user-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Username</label><input name="username" required placeholder="ops" /></div>
            <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" required minlength="4" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEVMUser">PVEVMUser (Guest Operator)</option><option value="PVEAuditor">PVEAuditor (Read-Only)</option></select></div>
            <div class="field-group" style="margin:0;"><label>2FA TOTP</label><select name="enable_totp"><option value="0" selected>Disabled</option><option value="1">Enable TOTP</option></select></div>
            <button type="submit" class="btn-primary">Add User</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-users" data-sort-col-idx="0">Username</th><th class="sortable-th" data-sort-tbody="tbl-users" data-sort-col-idx="1">Role</th><th class="sortable-th" data-sort-tbody="tbl-users" data-sort-col-idx="2">Enabled</th><th class="sortable-th" data-sort-tbody="tbl-users" data-sort-col-idx="3">2FA</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody id="tbl-users">${state.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td><code>${esc(u.role)}</code></td><td>${u.enabled !== false ? "Yes" : "No"}</td><td>${u.totp_enabled ? "TOTP" : "-"}</td><td>${esc(u.comment || "-")}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-user-edit="${esc(u.username)}">Edit / Password</button>${u.username === "root" ? "" : `<button type="button" class="btn-danger btn-xs" data-user-del="${esc(u.username)}">Remove</button>`}</div></td></tr>`).join("")}</tbody></table></div>
        </section>` : ""}
        ${psub === "tokens" ? `<section class="panel">
          <div class="panel-head"><h2>API Tokens</h2></div>
          ${state.lastCreatedToken ? `<div class="pending-box" style="margin-bottom:10px;">Save token secret now (shown once): <code>Authorization: ${esc(state.lastCreatedToken)}</code></div>` : ""}
          <form id="token-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>User</label><select name="user"><option value="root">root</option>${state.users.filter((u) => u.username !== "root").map((u) => `<option value="${esc(u.username)}">${esc(u.username)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Token ID</label><input name="token_name" required placeholder="terraform" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEVMUser">PVEVMUser</option><option value="PVEAuditor">PVEAuditor</option></select></div>
            <div class="field-group" style="margin:0;"><label>Expire Date (opt.)</label><input name="expire_date" type="date" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="CI/CD or Terraform" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="privsep" value="1" checked /> PrivSep</label>
            <button type="submit" class="btn-primary">Create API Token</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Token ID</th><th>Role</th><th>PrivSep</th><th>Expires</th><th>Comment</th><th>Created</th><th>Action</th></tr></thead>
          <tbody>${state.tokens.map((tk) => `<tr><td><code>${esc(tk.id)}</code></td><td>${esc(tk.role)}</td><td>${tk.privsep !== false ? "Yes" : "Inherit"}</td><td>${tk.expires_at ? formatDateTime(tk.expires_at) : "Never"}</td><td>${esc(tk.comment || "-")}</td><td>${formatDateTime(tk.created_at)}</td><td><button type="button" class="btn-danger btn-xs" data-token-del="${esc(tk.id)}">Revoke</button></td></tr>`).join("") || `<tr><td colspan="7">No API tokens created.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "realms" ? `<section class="panel">
          <div class="panel-head"><h2>External Authentication Realms (LDAP / Active Directory / OIDC)</h2></div>
          <form id="realm-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Realm Name</label><input name="name" required placeholder="corp-ad" /></div>
            <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="ldap">LDAP</option><option value="ad">Active Directory</option><option value="oidc">OpenID Connect (OIDC)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Server / Issuer URL</label><input name="endpoint" required placeholder="ldaps://ad.corp.local or https://sso..." /></div>
            <div class="field-group" style="margin:0;"><label>Base DN / Client ID</label><input name="base_dn_or_client" required placeholder="dc=corp,dc=local" /></div>
            <div class="field-group" style="margin:0;"><label>OIDC Secret (opt.)</label><input name="client_secret" type="password" placeholder="Optional" /></div>
            <div class="field-group" style="margin:0;"><label>CA Cert Path (opt., LDAP TLS)</label><input name="ca_cert_path" placeholder="/etc/ssl/certs/corp-ca.pem" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="tls_verify" value="1" /> Verify TLS</label>
            <button type="submit" class="btn-primary">Add Realm</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Realm</th><th>Type</th><th>Endpoint</th><th>Base DN / Client</th><th>Action</th></tr></thead>
          <tbody><tr><td><strong>pam</strong></td><td><code>local</code></td><td><code>/etc/cero-ve/users.json</code></td><td><code>Argon2id + Linux PAM</code></td><td>Built-in</td></tr>${state.realms.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.kind)}</code></td><td><code>${esc(r.endpoint)}</code></td><td><code>${esc(r.base_dn_or_client)}</code></td><td><div class="action-row">${(r.kind === "ldap" || r.kind === "ad") ? `<button type="button" class="btn-secondary btn-xs" data-quick-modal="realm-sync-${esc(r.name)}" data-modal-title="Sync Realm '${esc(r.name)}'">Sync</button><template data-modal-tpl="realm-sync-${esc(r.name)}"><form id="realm-sync-form" data-realm-name="${esc(r.name)}"><div class="field-row"><div class="field-group"><label>Bind DN (opt.)</label><input name="bind_dn" placeholder="cn=readonly,dc=corp,dc=local" /></div><div class="field-group"><label>Bind Password (opt.)</label><input name="bind_password" type="password" placeholder="Optional" /></div></div><label class="check-row" style="margin-bottom:10px;"><input type="checkbox" name="dry_run" value="1" checked /> Dry-Run (no delete)</label><div class="modal-footer"><button type="button" class="btn-secondary" data-close-modal="quick-form-modal">Cancel</button><div class="spacer"></div><button type="submit" class="btn-primary">Sync Realm</button></div></form></template>` : ""}<button type="button" class="btn-danger btn-xs" data-realm-del="${esc(r.name)}">Remove</button></div></td></tr>`).join("")}</tbody></table></div>
          <p class="helper-text" style="margin-top:10px;">User &amp; group sync uses <code>ldapsearch</code> (install <code>ldap-utils</code> on host) and runs on demand from the Sync button above.</p>
        </section>` : ""}
        ${psub === "acls" ? `<section class="panel">
          <div class="panel-head"><h2>Object-Level ACLs (Path Permissions)</h2></div>
          <form id="acl-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Object Path</label><input name="path" required placeholder="/vms/100 or /cts/web or /storage/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>User or @Group</label><input name="user" required placeholder="ops or @devops" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="PVEVMUser">PVEVMUser</option><option value="PVEAdmin">PVEAdmin</option><option value="PVEAuditor">PVEAuditor</option><option value="Administrator">Administrator</option></select></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="propagate" value="1" checked /> Propagate</label>
            <button type="submit" class="btn-primary">Add ACL</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Path</th><th>User</th><th>Role</th><th>Propagate</th><th>Action</th></tr></thead>
          <tbody>${state.acls.map((a) => `<tr><td><code>${esc(a.path)}</code></td><td><strong>${esc(a.user)}</strong></td><td><code>${esc(a.role)}</code></td><td>${a.propagate !== false ? "Yes" : "No"}</td><td><button type="button" class="btn-danger btn-xs" data-acl-del="${a.id}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No object-level ACLs configured (global user roles apply).</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "pools" ? `<section class="panel">
          <div class="panel-head"><h2>Resource Pools (Visible in Pool View)</h2></div>
          <form id="rpool-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Pool Name</label><input name="id" required placeholder="Production" /></div>
            <div class="field-group" style="margin:0;"><label>VM IDs (comma)</label><input name="vms" placeholder="100,101" /></div>
            <div class="field-group" style="margin:0;"><label>CT Names (comma)</label><input name="cts" placeholder="Hermes-Agent" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Prod workloads" /></div>
            <button type="submit" class="btn-primary">Save Pool</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Pool</th><th>VMs</th><th>CTs</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.rpools.map((rp) => `<tr><td><strong>${esc(rp.id)}</strong></td><td><code>${esc((rp.vms || []).join(",") || "-")}</code></td><td><code>${esc((rp.cts || []).join(",") || "-")}</code></td><td>${esc(rp.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-rpool-del="${esc(rp.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No resource pools defined.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "audit" ? `<section class="panel">
          <div class="panel-head"><h2>Global 2FA Policy &amp; Security Audit Trail</h2></div>
          <form id="sec-policy-form" class="field-row" style="margin-bottom:12px;align-items:center;">
            <label class="check-row"><input type="checkbox" name="enforce_2fa" value="1" ${state.secPolicy?.enforce_2fa ? "checked" : ""} /> Enforce 2FA (TOTP) for all non-root users</label>
            <button type="submit" class="btn-secondary btn-sm">Save Policy</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Result</th><th>Detail</th></tr></thead>
          <tbody>${(state.auditLog || []).slice(0, 40).map((ev) => `<tr><td>${formatTime(ev.ts)}</td><td><strong>${esc(ev.user)}</strong></td><td><code>${esc(ev.action)}</code></td><td><code>${esc(ev.target)}</code></td><td><span class="status-tag status-${ev.ok ? "running" : "stopped"}">${ev.ok ? "ok" : "denied"}</span></td><td>${esc(ev.detail || "-")}</td></tr>`).join("") || `<tr><td colspan="6">No audit events recorded yet.</td></tr>`}</tbody></table></div>
        </section>` : ""}`;
    } else if (state.tab === "acme") {
      const a = state.acme || {};
      const tc = state.tlsCert || {};
      html = `<section class="panel"><div class="panel-head"><h2>ACME / Let's Encrypt Automatic TLS (HTTP-01 &amp; DNS-01 Wildcard)</h2><button type="button" class="btn-primary btn-sm" id="acme-renew-btn">Order / Renew Certificate</button></div>
        <form id="acme-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Domain (FQDN / *.domain)</label><input name="domain" value="${esc(a.domain || "")}" placeholder="pve.example.com" required /></div>
          <div class="field-group" style="margin:0;"><label>Email</label><input name="email" type="email" value="${esc(a.email || "")}" placeholder="admin@example.com" required /></div>
          <div class="field-group" style="margin:0;"><label>Challenge</label><select name="challenge_type"><option value="http-01" ${(a.challenge_type || "http-01") === "http-01" ? "selected" : ""}>HTTP-01 (Standalone)</option><option value="dns-01" ${a.challenge_type === "dns-01" ? "selected" : ""}>DNS-01 (Wildcard / LAN)</option></select></div>
          <div class="field-group" style="margin:0;"><label>DNS Provider (DNS-01)</label><select name="dns_provider"><option value="">None</option><option value="cloudflare" ${a.dns_provider === "cloudflare" ? "selected" : ""}>Cloudflare</option><option value="digitalocean" ${a.dns_provider === "digitalocean" ? "selected" : ""}>DigitalOcean</option><option value="route53" ${a.dns_provider === "route53" ? "selected" : ""}>AWS Route53</option><option value="rfc2136" ${a.dns_provider === "rfc2136" ? "selected" : ""}>RFC2136 (BIND/TSIG)</option></select></div>
          <div class="field-group" style="margin:0;"><label>DNS API Token / Creds</label><input name="dns_api_token" type="password" value="${esc(a.dns_api_token || "")}" placeholder="Optional for HTTP-01" /></div>
          <button type="submit" class="btn-secondary">Save ACME Account</button>
        </form></section>
        <section class="panel"><div class="panel-head"><h2>Active Node TLS Certificate (<code>/etc/cero-ve/tls/cert.pem</code>)</h2><span class="status-tag status-${tc.present ? "running" : "stopped"}">${tc.present ? "Installed" : "Missing"}</span></div>
        <table class="kv-table" style="margin-bottom:12px;"><tbody>
          <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
          <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
          <tr><td>Validity</td><td><code>${esc(tc.not_before || "-")}</code> &rarr; <code>${esc(tc.not_after || "-")}</code></td></tr>
          <tr><td>Subject Alt Names</td><td><code>${esc((tc.san || []).join(", ") || "-")}</code></td></tr>
          <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || "-")}</code></td></tr>
        </tbody></table>
        <form id="cert-upload-form">
          <div class="field-row">
            <div class="field-group"><label>Upload Custom Certificate (PEM)</label><textarea name="cert_pem" rows="4" required placeholder="-----BEGIN CERTIFICATE-----&#10;..."></textarea></div>
            <div class="field-group"><label>Private Key (PEM)</label><textarea name="key_pem" rows="4" required placeholder="-----BEGIN PRIVATE KEY-----&#10;..."></textarea></div>
          </div>
          <button type="submit" class="btn-primary btn-sm">Upload Custom Certificate</button>
        </form></section>`;
    } else if (state.tab === "notifications") {
      const n = state.notifications || {};
      html = `<section class="panel"><div class="panel-head"><h2>Notifications (Webhook / Gotify / SMTP Email)</h2><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-notif-test-target="webhook">Test Webhook</button><button type="button" class="btn-secondary btn-xs" data-notif-test-target="gotify">Test Gotify</button><button type="button" class="btn-secondary btn-xs" data-notif-test-target="smtp">Test SMTP</button><button type="button" class="btn-secondary btn-sm" id="notif-test-btn">Send Test Alert</button></div></div>
        <form id="notif-form">
          <div class="field-group"><label>Webhook URL (Slack / Discord / ntfy / Generic JSON)</label><input name="webhook_url" type="url" value="${esc(n.webhook_url || "")}" placeholder="https://hooks.example.com/cero" /></div>
          <div class="field-row">
            <div class="field-group"><label>Gotify Server URL</label><input name="gotify_url" type="url" value="${esc(n.gotify_url || "")}" placeholder="https://gotify.example.com" /></div>
            <div class="field-group"><label>Gotify App Token</label><input name="gotify_token" type="password" value="${esc(n.gotify_token || "")}" placeholder="Gotify token" /></div>
          </div>
          <div class="field-row">
            <div class="field-group"><label>SMTP Host</label><input name="smtp_host" value="${esc(n.smtp_host || "")}" placeholder="smtp.gmail.com" /></div>
            <div class="field-group"><label>SMTP Port</label><input name="smtp_port" type="number" min="1" max="65535" value="${n.smtp_port || 587}" /></div>
            <div class="field-group"><label>SMTP User</label><input name="smtp_user" value="${esc(n.smtp_user || "")}" placeholder="alerts@example.com" /></div>
            <div class="field-group"><label>SMTP Password</label><input name="smtp_pass" type="password" value="${esc(n.smtp_pass || "")}" /></div>
          </div>
          <div class="field-row">
            <div class="field-group"><label>Mail From</label><input name="smtp_from" value="${esc(n.smtp_from || "")}" placeholder="cerove@example.com" /></div>
            <div class="field-group"><label>Mail To (Recipient)</label><input name="smtp_to" value="${esc(n.smtp_to || "")}" placeholder="admin@example.com" /></div>
          </div>
          <div class="field-row">
            <div class="field-group"><label>Subject Template (opt.)</label><input name="subject_template" value="${esc(n.subject_template || "")}" placeholder="[Cero VE] {title}" /></div>
            <div class="field-group"><label>Body Template (opt.)</label><input name="body_template" value="${esc(n.body_template || "")}" placeholder="{message}" /></div>
          </div>
          <label class="check-row"><input type="checkbox" name="notify_on_backup" value="1" ${n.notify_on_backup !== false ? "checked" : ""} /> Notify on scheduled backup events</label><br/>
          <label class="check-row" style="margin-bottom:12px;"><input type="checkbox" name="notify_on_ha" value="1" ${n.notify_on_ha !== false ? "checked" : ""} /> Notify on HA auto-recovery events</label><br/>
          <button type="submit" class="btn-primary">Save Notification Settings</button>
        </form></section>
        <section class="panel"><div class="panel-head"><h2>Notification Matchers (PVE 9 Routing Rules)</h2></div>
          <p class="helper-text">When one or more matchers are enabled, only matched targets receive alerts. Leave empty to notify all configured targets.</p>
          <form id="notif-matcher-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Matcher Name</label><input name="name" required placeholder="backup-smtp" /></div>
            <div class="field-group" style="margin:0;"><label>Match Field / Keyword</label><input name="match_field" placeholder="backup or ha (blank = any)" /></div>
            <div class="field-group" style="margin:0;"><label>Severity (opt.)</label><select name="match_severity"><option value="">Any</option><option value="info">info</option><option value="notice">notice</option><option value="warning">warning</option><option value="error">error</option></select></div>
            <div class="field-group" style="margin:0;"><label>Target</label><select name="target"><option value="all">all</option><option value="webhook">webhook</option><option value="gotify">gotify</option><option value="smtp">smtp</option></select></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Route rule" /></div>
            <button type="submit" class="btn-primary">Add Matcher</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Enabled</th><th>Match Field</th><th>Severity</th><th>Target</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(n.matchers || []).map((m, idx) => `<tr><td><strong>${esc(m.name)}</strong></td><td>${m.enabled !== false ? "Yes" : "No"}</td><td><code>${esc(m.match_field || "*")}</code></td><td><code>${esc(m.match_severity || "any")}</code></td><td><code>${esc(m.target || "all")}</code></td><td>${esc(m.comment || "-")}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-matcher-test="${esc(m.name)}">Test</button><button type="button" class="btn-danger btn-xs" data-matcher-del="${idx}">Remove</button></div></td></tr>`).join("") || `<tr><td colspan="7">No matchers configured (all enabled targets receive alerts).</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "mappings") {
      html = `<section class="panel"><div class="panel-head"><h2>Resource Mappings (PCI / USB / Directory)</h2>${renderTableFilter("tbl-mappings", "Filter mappings...")}</div>
        <form id="mapping-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Mapping ID</label><input name="id" required placeholder="gpu-rtx or shared-dir" /></div>
          <div class="field-group" style="margin:0;"><label>Kind</label><select name="kind"><option value="pci">PCI / GPU</option><option value="usb">USB Device</option><option value="dir">Directory Path</option></select></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Device ID (BDF, vid:pid, or /abs/path)</label><input name="device_id" required placeholder="0000:01:00.0, 046d:c52b, or /mnt/data" /></div>
          <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Optional note" /></div>
          <button type="submit" class="btn-primary">Save Mapping</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-mappings" data-sort-col-idx="0">ID</th><th class="sortable-th" data-sort-tbody="tbl-mappings" data-sort-col-idx="1">Kind</th><th class="sortable-th" data-sort-tbody="tbl-mappings" data-sort-col-idx="2">Device / Path</th><th class="sortable-th" data-sort-tbody="tbl-mappings" data-sort-col-idx="3">Node</th><th>Comment</th><th>Action</th></tr></thead>
        <tbody id="tbl-mappings">${(state.mappings || []).map((m) => `<tr><td><strong>${esc(m.id)}</strong></td><td><code>${esc(m.kind)}</code></td><td><code>${esc(m.device_id)}</code></td><td><code>${esc(m.node || host)}</code></td><td>${esc(m.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-mapping-del="${esc(m.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No resource mappings defined.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cpumodels") {
      html = `<section class="panel"><div class="panel-head"><h2>Custom CPU Models (QEMU / KVM)</h2>${renderTableFilter("tbl-cpumodels", "Filter models...")}</div>
        <form id="cpu-model-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Model ID</label><input name="id" required placeholder="custom-aes" /></div>
          <div class="field-group" style="margin:0;"><label>Reported Model</label><input name="reported_model" value="host" placeholder="host or x86-64-v3" /></div>
          <div class="field-group" style="margin:0;flex:1;"><label>CPU Flags (comma)</label><input name="flags" placeholder="+aes,+avx2,-svm" /></div>
          <div class="field-group" style="margin:0;"><label>Phys Bits</label><input name="phys_bits" placeholder="host or 40" style="width:92px;" /></div>
          <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Optional note" /></div>
          <button type="submit" class="btn-primary">Save Model</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-cpumodels" data-sort-col-idx="0">ID</th><th class="sortable-th" data-sort-tbody="tbl-cpumodels" data-sort-col-idx="1">Reported Model</th><th>Flags</th><th>Phys Bits</th><th>Comment</th><th>Action</th></tr></thead>
        <tbody id="tbl-cpumodels">${(state.cpuModels || []).map((m) => `<tr><td><strong>${esc(m.id)}</strong></td><td><code>${esc(m.reported_model || "host")}</code></td><td><code>${esc(m.flags || "-")}</code></td><td><code>${esc(m.phys_bits || "-")}</code></td><td>${esc(m.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-cpumodel-del="${esc(m.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No custom CPU models defined.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "metrics") {
      const mc = state.metricConfig || { kind: "disabled", url: "", org: "", bucket: "", token: "", prefix: "cero" };
      html = `<section class="panel"><div class="panel-head"><h2>Metric Server (Prometheus + InfluxDB v2 / Graphite Export)</h2></div>
        <p class="helper-text">Prometheus scrape endpoint on <code>cero-proxy</code>: <code>${esc(window.location.origin)}/metrics</code> <a class="btn-secondary btn-xs" href="/metrics" target="_blank" rel="noopener">Open /metrics</a></p>
        <form id="metric-cfg-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Export Server</label><select name="kind"><option value="disabled" ${mc.kind === "disabled" ? "selected" : ""}>Disabled</option><option value="influxdb" ${mc.kind === "influxdb" ? "selected" : ""}>InfluxDB v2 (HTTP Line Protocol)</option><option value="graphite" ${mc.kind === "graphite" ? "selected" : ""}>Graphite (TCP Plaintext :2003)</option></select></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Endpoint URL / Host:Port</label><input name="url" value="${esc(mc.url || "")}" placeholder="http://192.168.1.50:8086 or metrics.lan:2003" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Org</label><input name="org" value="${esc(mc.org || "")}" placeholder="homelab" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Bucket</label><input name="bucket" value="${esc(mc.bucket || "")}" placeholder="cerove" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Token</label><input name="token" type="password" value="${esc(mc.token || "")}" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Metric Prefix</label><input name="prefix" value="${esc(mc.prefix || "cero")}" placeholder="cero" /></div>
          <button type="submit" class="btn-primary">Save Metric Server</button>
        </form></section>`;
    } else {
      html = `<section class="panel"><div class="panel-head"><h2>Storage Pools (Dir / NFS / SMB / ZFS / LVM-Thin / Ceph RBD / CephFS)</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="dc-pool" data-modal-title="Add Storage Pool">Add Storage</button></div>
        <template data-modal-tpl="dc-pool"><form id="pool-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Pool ID</label><input name="id" required placeholder="nas-nfs" /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="dir">Directory</option><option value="nfs">NFS</option><option value="cifs">SMB / CIFS</option><option value="zfs">ZFS Pool (ZVOL)</option><option value="lvmthin">LVM-Thin</option><option value="rbd">Ceph RBD</option><option value="cephfs">CephFS</option></select></div>
          <div class="field-group" style="margin:0;"><label>Target / Export</label><input name="target" required placeholder="192.168.1.10:/export or //ip/share" /></div>
          <div class="field-group" style="margin:0;"><label>Username (SMB opt.)</label><input name="username" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Password (SMB opt.)</label><input name="password" type="password" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Content</label><input name="content" value="images, backups" /></div>
          <button type="submit" class="btn-primary">Add Storage</button>
        </form></template>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Target</th><th>Mountpoint</th><th>Content</th><th>Enabled</th><th>Action</th></tr></thead>
        <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.target)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td><span class="status-tag status-${p.enabled !== false ? "running" : "stopped"}">${p.enabled !== false ? "Yes" : "No"}</span></td><td>${p.id === "local" ? "-" : `<div class="action-row"><button type="button" class="btn-secondary btn-xs" data-pool-edit="${esc(p.id)}">Edit</button><button type="button" class="btn-danger btn-xs" data-pool-del="${esc(p.id)}">Remove</button></div>`}</td></tr>`).join("")}</tbody></table></div>
        ${state.openDrawer === "edit-pool" && state.editingPool ? `<form id="edit-pool-form" class="drawer-form field-row" style="margin-top:10px;align-items:end;"><input type="hidden" name="id" value="${esc(state.editingPool.id)}" /><div class="field-group" style="margin:0;flex:1;"><label>Edit Pool '${esc(state.editingPool.id)}' Content</label><input name="content" value="${esc(state.editingPool.content || "images, backups")}" /></div><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${state.editingPool.enabled !== false ? "checked" : ""} /> Enabled</label><button type="submit" class="btn-primary">Save Pool</button></form>` : ""}</section>
        <section class="panel"><div class="panel-head"><h2>Detected ZFS Pools (zpool list)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Alloc</th><th>Free</th><th>Health</th></tr></thead>
        <tbody>${state.zfsPools.map((z) => `<tr><td><strong>${esc(z.name)}</strong></td><td>${esc(z.size)}</td><td>${esc(z.alloc)}</td><td>${esc(z.free)}</td><td><span class="status-tag status-running">${esc(z.health)}</span> <button type="button" class="btn-secondary btn-xs" data-zfs-scrub="${esc(z.name)}">Scrub</button></td></tr>`).join("") || `<tr><td colspan="5">No ZFS pools detected on host.</td></tr>`}</tbody></table></div>
        <form id="zfs-snap-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>ZFS Dataset</label><input name="dataset" placeholder="rpool/data" required /></div>
          <div class="field-group" style="margin:0;"><label>Snapshot Name</label><input name="name" placeholder="pre-upgrade" required /></div>
          <button type="submit" class="btn-secondary">Take ZFS Snapshot</button>
        </form>
        ${state.zfsSnaps.length ? `<div class="table-wrap" style="margin-top:8px;"><table><thead><tr><th>ZFS Snapshots</th><th>Actions</th></tr></thead><tbody>${state.zfsSnaps.map((s) => `<tr><td><code>${esc(s)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-zfs-snap-act="${esc(s)}|rollback">Rollback</button><button type="button" class="btn-danger btn-xs" data-zfs-snap-act="${esc(s)}|destroy">Destroy</button></div></td></tr>`).join("")}</tbody></table></div>` : ""}
        <form id="zfs-create-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Create ZFS Pool Name</label><input name="name" placeholder="tank" required /></div>
          <div class="field-group" style="margin:0;"><label>RAID Level</label><select name="raid_level"><option value="single">Single</option><option value="mirror">Mirror (RAID1)</option><option value="raidz">RAIDZ1</option><option value="raidz2">RAIDZ2</option><option value="raidz3">RAIDZ3</option></select></div>
          <div class="field-group" style="margin:0;"><label>ashift</label><select name="ashift"><option value="9">9 (512B)</option><option value="12" selected>12 (4K)</option><option value="13">13 (8K)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Compression</label><select name="compression"><option value="lz4" selected>lz4</option><option value="zstd">zstd</option><option value="on">on</option><option value="gzip">gzip</option><option value="off">off</option></select></div>
          <div class="field-group" style="margin:0;"><label>Checksum</label><select name="checksum"><option value="on" selected>on</option><option value="fletcher4">fletcher4</option><option value="sha256">sha256</option><option value="skein">skein</option><option value="blake3">blake3</option><option value="off">off</option></select></div>
          <div class="field-group" style="margin:0;"><label>Devices (comma)</label><input name="devices" placeholder="/dev/sdb,/dev/sdc" required /></div>
          <button type="submit" class="btn-primary">Create ZFS Pool</button>
        </form></section>
        <section class="panel"><div class="panel-head"><h2>LVM-Thin Storage Pools</h2></div>
          <form id="lvmthin-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>VG / Pool Name</label><input name="name" placeholder="vg-data" required /></div>
            <div class="field-group" style="margin:0;"><label>Block Device</label><input name="device" placeholder="/dev/sdd" required /></div>
            <button type="submit" class="btn-secondary">Create LVM-Thin</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>VG</th><th>Thinpool LV</th><th>Size</th><th>Data %</th></tr></thead>
          <tbody>${state.lvmThin.map((l) => `<tr><td><strong>${esc(l.vg)}</strong></td><td><code>${esc(l.lv)}</code></td><td>${esc(l.size)}</td><td>${esc(l.data_pct)}%</td></tr>`).join("") || `<tr><td colspan="4">No LVM-Thin pools detected.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>iSCSI SAN Initiator (open-iscsi)</h2></div>
          <form id="iscsi-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Portal (IP:Port)</label><input name="portal" placeholder="192.168.1.50:3260" required /></div>
            <div class="field-group" style="margin:0;"><label>Target IQN (optional, auto-discovers)</label><input name="iqn" placeholder="iqn.2026-01.lan:target0" /></div>
            <button type="submit" class="btn-secondary">Discover &amp; Login</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Transport</th><th>Portal</th><th>Target IQN</th><th>Action</th></tr></thead>
          <tbody>${(state.iscsi || []).map((s) => `<tr><td><code>${esc(s.transport)}</code></td><td><code>${esc(s.portal)}</code></td><td><code>${esc(s.iqn)}</code></td><td><button type="button" class="btn-danger btn-xs" data-iscsi-logout="${esc(s.portal)}|${esc(s.iqn)}">Logout</button></td></tr>`).join("") || `<tr><td colspan="4">No active iSCSI sessions.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>ESXi Import Sources (VMware .vmx / .vmdk &amp; vSphere SOAP)</h2><button type="button" class="btn-primary btn-sm" data-quick-modal="dc-esxi-src" data-modal-title="Add ESXi Source">Add ESXi Source</button></div>
          <template data-modal-tpl="dc-esxi-src"><form id="esxi-src-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Name</label><input name="name" required placeholder="esxi-lab01" /></div>
            <div class="field-group" style="margin:0;"><label>Host / IP</label><input name="host" placeholder="192.168.1.40 (or leave blank for local)" /></div>
            <div class="field-group" style="margin:0;"><label>Port</label><input name="port" type="number" min="1" max="65535" value="443" style="width:82px;" /></div>
            <div class="field-group" style="margin:0;"><label>Username</label><input name="username" placeholder="root" /></div>
            <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" placeholder="Optional for local path" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Local Datastore Path (opt., NFS/SMB mount)</label><input name="datastore_path" placeholder="/mnt/esxi-ds" /></div>
            <div class="field-group" style="margin:0;"><label>CA Cert Path (opt., pins TLS)</label><input name="ca_cert_path" placeholder="/etc/ssl/certs/esxi-ca.pem" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="insecure_tls" value="1" checked /> Skip TLS Verify</label>
            <button type="submit" class="btn-primary">Save Source</button>
          </form></template>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Host</th><th>Username</th><th>Local Datastore</th><th>Actions</th></tr></thead>
          <tbody>${(state.esxiSources || []).map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td><code>${esc(s.host)}:${s.port || 443}</code></td><td>${esc(s.username || "-")}</td><td><code>${esc(s.datastore_path || "-")}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-esxi-browse="${esc(s.name)}">Browse VMs</button><button type="button" class="btn-danger btn-xs" data-esxi-del="${esc(s.name)}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="5">No ESXi sources configured.</td></tr>`}</tbody></table></div></section>
          ${state.esxiVms ? `<section class="panel"><div class="panel-head"><h2>Discovered VMs on ${esc(state.esxiSelectedSource)} (${state.esxiVms.length})</h2></div>
            <div class="table-wrap"><table><thead><tr><th>Name</th><th>vCPU</th><th>RAM</th><th>Guest OS</th><th>VMX / Disk</th><th>Action</th></tr></thead>
            <tbody>${state.esxiVms.map((v, i) => `<tr><td><strong>${esc(v.name)}</strong></td><td>${v.vcpus}</td><td>${v.memory_mb} MiB</td><td>${esc(v.guest_os || "-")}</td><td><code>${esc(v.vmx_path)}</code>${v.disks?.length ? `<br/><span class="muted-text">${esc(v.disks[0])}</span>` : ""}</td><td><button type="button" class="btn-primary btn-xs" data-esxi-import-idx="${i}">Import VM</button></td></tr>`).join("") || `<tr><td colspan="6">No VMs discovered on this ESXi source.</td></tr>`}</tbody></table></div></section>` : ""}`;
    }

  return { html, heading };
}
