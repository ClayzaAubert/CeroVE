import { $, esc, formatTime, ico, pct, renderStorageBar, renderTagPills, state } from "./core.js";

export function renderTree() {
  const host = state.telemetry?.hostname || "cerove";
  const q = state.search.toLowerCase();
  const matchGuest = (id, name, tags) => !q || String(name).toLowerCase().includes(q) || String(id).includes(q) || (tags || []).some((tg) => tg.toLowerCase().includes(q));
  const vms = state.vms.filter((v) => matchGuest(v.id, v.name, v.tags));
  const cts = state.containers.filter((c) => matchGuest(c.ctid || "", c.name, c.tags));

  const allNodes = [
    {
      name: host,
      online: true,
      isLocal: true,
      vms: state.vms,
      containers: state.containers,
      pools: state.pools.length ? state.pools : [{ id: "local", kind: "dir" }],
    },
    ...(state.clusterPeers || []).map((p) => ({
      ...p,
      isLocal: false,
      pools: p.pools?.length ? p.pools : (p.online ? [{ id: "local", kind: "dir" }] : []),
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const isActive = (t, id) => state.scopeType === t && String(state.scopeId) === String(id);
  const poolBar = (nd, p) => renderStorageBar(
    p,
    p.id === "local"
      ? pct(nd.isLocal ? state.telemetry?.disk_used_bytes : nd.telemetry?.disk_used_bytes, nd.isLocal ? state.telemetry?.disk_total_bytes : nd.telemetry?.disk_total_bytes)
      : 0,
  );
  const items = [
    `<div class="tree-row ${isActive("datacenter", "datacenter") ? "active" : ""}">
       <button type="button" class="tree-caret" data-toggle-dc="1" aria-expanded="${!state.dcCollapsed}" aria-label="Toggle Datacenter">${ico(state.dcCollapsed ? "chevRight" : "chevDown", "ico-caret")}</button>
       <button type="button" class="tree-item-btn" data-scope="datacenter" data-id="datacenter">${ico("datacenter", "ico-indigo")}<span>Datacenter</span></button>
     </div>`,
  ];

  if (state.dcCollapsed) {
    $("#server-tree").innerHTML = items.join("");
    return;
  }

  if (state.treeView === "storage") {
    for (const nd of allNodes) {
      for (const p of nd.pools || []) {
        if (q && !`${p.id} ${nd.name} ${p.kind || ""}`.toLowerCase().includes(q)) continue;
        const sc = nd.isLocal ? "storage" : "peerstorage";
        const id = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
        items.push(`<button type="button" class="tree-item tree-indent-1 ${isActive(sc, id) ? "active" : ""}" data-scope="${sc}" data-id="${esc(id)}">
          ${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span>
        </button>`);
      }
    }
  } else if (state.treeView === "tag") {
    const allGuests = [
      ...vms.map((v) => ({ kind: "vm", numId: v.id, scopeId: v.id, name: v.name, status: v.status, tpl: v.is_template, tags: v.tags || [], node: host })),
      ...cts.map((c) => ({ kind: "ct", numId: c.ctid || 100, scopeId: c.name, name: c.name, status: c.state, tpl: c.is_template, tags: c.tags || [], node: host })),
      ...(state.clusterPeers || []).flatMap((p) => [
        ...(p.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags)).map((v) => ({ kind: "peervm", numId: v.id, scopeId: `${p.name}::${v.id}`, name: v.name, status: v.status || "stopped", tpl: v.is_template, tags: v.tags || [], node: p.name })),
        ...(p.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags)).map((c) => ({ kind: "peerct", numId: c.ctid || 100, scopeId: `${p.name}::${c.name}`, name: c.name, status: c.state || "stopped", tpl: c.is_template, tags: c.tags || [], node: p.name })),
      ]),
    ];
    const tagMap = new Map();
    const untagged = [];
    for (const g of allGuests) {
      if (!g.tags.length) untagged.push(g);
      for (const tg of g.tags) {
        if (!tagMap.has(tg)) tagMap.set(tg, []);
        tagMap.get(tg).push(g);
      }
    }
    for (const tg of [...tagMap.keys()].sort()) {
      items.push(`<div class="tree-item tree-indent-1">${ico("options", "ico-indigo")}<span>${esc(tg)} (${tagMap.get(tg).length})</span></div>`);
      for (const g of tagMap.get(tg).sort((a, b) => a.numId - b.numId)) {
        const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
        const iconCls = g.status === "running" ? "ico-ok" : "ico-muted";
        const stateTag = (g.status === "paused" || g.status === "hibernated") ? ` <span class="badge warn">${esc(g.status)}</span>` : "";
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">${ico(iconName, iconCls)}<span>${g.numId} (${esc(g.name)})${stateTag}</span></button>`);
      }
    }
    if (untagged.length) {
      items.push(`<div class="tree-item tree-indent-1">${ico("options", "ico-muted")}<span>No Tag (${untagged.length})</span></div>`);
      for (const g of untagged.sort((a, b) => a.numId - b.numId)) {
        const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">${ico(iconName, g.status === "running" ? "ico-ok" : "ico-muted")}<span>${g.numId} (${esc(g.name)})</span></button>`);
      }
    }
  } else if (state.treeView === "folder") {
    const allVms = [
      ...vms.map((v) => ({ ...v, scope: "vm", scopeId: v.id, node: host })),
      ...(state.clusterPeers || []).flatMap((p) => (p.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags)).map((v) => ({ ...v, scope: "peervm", scopeId: `${p.name}::${v.id}`, node: p.name }))),
    ];
    const allCts = [
      ...cts.map((c) => ({ ...c, scope: "ct", scopeId: c.name, node: host })),
      ...(state.clusterPeers || []).flatMap((p) => (p.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags)).map((c) => ({ ...c, scope: "peerct", scopeId: `${p.name}::${c.name}`, node: p.name }))),
    ];
    items.push(`<div class="tree-item tree-indent-1">${ico("vm", "ico-indigo")}<span>Virtual Machine (${allVms.filter((v) => !v.is_template).length})</span></div>`);
    for (const v of allVms.filter((x) => !x.is_template).sort((a, b) => a.id - b.id)) {
      const sb = (v.status === "paused" || v.status === "hibernated") ? ` <span class="badge warn">${esc(v.status)}</span>` : "";
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(v.scope, v.scopeId) ? "active" : ""}" data-scope="${v.scope}" data-id="${esc(v.scopeId)}">${ico("vm", v.status === "running" ? "ico-ok" : "ico-muted")}<span>${v.id} (${esc(v.name)})${sb}${renderTagPills(v.tags)}</span></button>`);
    }
    items.push(`<div class="tree-item tree-indent-1">${ico("ct", "ico-indigo")}<span>LXC Container (${allCts.filter((c) => !c.is_template).length})</span></div>`);
    for (const c of allCts.filter((x) => !x.is_template).sort((a, b) => (a.ctid || 100) - (b.ctid || 100))) {
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(c.scope, c.scopeId) ? "active" : ""}" data-scope="${c.scope}" data-id="${esc(c.scopeId)}">${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>${c.ctid || 100} (${esc(c.name)})${renderTagPills(c.tags)}</span></button>`);
    }
    const tpls = [
      ...allVms.filter((x) => x.is_template).map((v) => ({ t: v.scope, id: v.scopeId, label: `${v.id} (${v.name})` })),
      ...allCts.filter((x) => x.is_template).map((c) => ({ t: c.scope, id: c.scopeId, label: `${c.ctid || 100} (${c.name})` })),
    ];
    items.push(`<div class="tree-item tree-indent-1">${ico("template", "ico-indigo")}<span>Templates (${tpls.length})</span></div>`);
    for (const tp of tpls) {
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(tp.t, tp.id) ? "active" : ""}" data-scope="${tp.t}" data-id="${esc(tp.id)}">${ico("template", "ico-muted")}<span>${esc(tp.label)}</span></button>`);
    }
    const totalPools = allNodes.reduce((n, nd) => n + (nd.pools || []).length, 0);
    items.push(`<div class="tree-item tree-indent-1">${ico("storage", "ico-indigo")}<span>Storage (${totalPools})</span></div>`);
    for (const nd of allNodes) {
      for (const p of nd.pools || []) {
        const sc = nd.isLocal ? "storage" : "peerstorage";
        const id = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(sc, id) ? "active" : ""}" data-scope="${sc}" data-id="${esc(id)}">${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span></button>`);
      }
    }
  } else if (state.treeView === "pool") {
    const peerVms = (state.clusterPeers || []).flatMap((p) => (p.vms || []).map((v) => ({ ...v, peerNode: p.name })));
    const peerCts = (state.clusterPeers || []).flatMap((p) => (p.containers || []).map((c) => ({ ...c, peerNode: p.name })));
    for (const rp of state.rpools) {
      items.push(`<div class="tree-item tree-indent-1">${ico("storage", "ico-indigo")}<span>Pool: ${esc(rp.id)}</span></div>`);
      for (const vid of (rp.vms || [])) {
        const v = vms.find((x) => x.id === vid);
        if (v) {
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("vm", v.id) ? "active" : ""}" data-scope="vm" data-id="${v.id}">${ico("vm", v.status === "running" ? "ico-ok" : "ico-muted")}<span>${v.id} (${esc(v.name)})${renderTagPills(v.tags)}</span></button>`);
        } else {
          const pv = peerVms.find((x) => x.id === vid && matchGuest(x.id, x.name, x.tags));
          if (pv) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("peervm", `${pv.peerNode}::${pv.id}`) ? "active" : ""}" data-scope="peervm" data-id="${esc(`${pv.peerNode}::${pv.id}`)}">${ico("vm", pv.status === "running" ? "ico-ok" : "ico-muted")}<span>${pv.id} (${esc(pv.name)} @ ${esc(pv.peerNode)})${renderTagPills(pv.tags)}</span></button>`);
        }
      }
      for (const cname of (rp.cts || [])) {
        const c = cts.find((x) => x.name === cname);
        if (c) {
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("ct", c.name) ? "active" : ""}" data-scope="ct" data-id="${esc(c.name)}">${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>${c.ctid || 100} (${esc(c.name)})${renderTagPills(c.tags)}</span></button>`);
        } else {
          const pc = peerCts.find((x) => x.name === cname && matchGuest(x.ctid || "", x.name, x.tags));
          if (pc) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("peerct", `${pc.peerNode}::${pc.name}`) ? "active" : ""}" data-scope="peerct" data-id="${esc(`${pc.peerNode}::${pc.name}`)}">${ico("ct", pc.state === "running" ? "ico-ok" : "ico-muted")}<span>${pc.ctid || 100} (${esc(pc.name)} @ ${esc(pc.peerNode)})${renderTagPills(pc.tags)}</span></button>`);
        }
      }
    }
    if (!state.rpools.length) items.push(`<div class="tree-item tree-indent-1 muted">No pools (create under Permissions)</div>`);
  } else {
    for (const nd of allNodes) {
      const nodeSc = nd.isLocal ? "node" : "peernode";
      const collapsed = Boolean(state.collapsedNodes?.[nd.name]);
      items.push(`<div class="tree-row tree-indent-1 ${isActive(nodeSc, nd.name) && state.tab !== "network" ? "active" : ""}">
        <button type="button" class="tree-caret" data-toggle-node="${esc(nd.name)}" aria-expanded="${!collapsed}" aria-label="Toggle ${esc(nd.name)}">${ico(collapsed ? "chevRight" : "chevDown", "ico-caret")}</button>
        <button type="button" class="tree-item-btn" data-scope="${nodeSc}" data-id="${esc(nd.name)}">${ico("node", nd.online ? "ico-ok" : "ico-muted")}<span>${esc(nd.name)}${nd.online ? "" : " (offline)"}</span></button>
      </div>`);
      if (!collapsed) {
        const nVms = (nd.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags));
        const nCts = (nd.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags));
        const guests = [
          ...nVms.map((v) => ({ kind: nd.isLocal ? "vm" : "peervm", numId: v.id, scopeId: nd.isLocal ? v.id : `${nd.name}::${v.id}`, name: v.name, status: v.status, tpl: v.is_template, tags: v.tags })),
          ...nCts.map((c) => ({ kind: nd.isLocal ? "ct" : "peerct", numId: c.ctid || 100, scopeId: nd.isLocal ? c.name : `${nd.name}::${c.name}`, name: c.name, status: c.state, tpl: c.is_template, tags: c.tags })),
        ].sort((a, b) => a.numId - b.numId);
        for (const g of guests) {
          const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
          const iconCls = g.status === "running" ? "ico-ok" : "ico-muted";
          const stBadge = (g.status === "paused" || g.status === "hibernated") ? ` <span class="badge warn">${esc(g.status)}</span>` : "";
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">
            ${ico(iconName, iconCls)}<span>${g.numId} (${esc(g.name)})${stBadge}${renderTagPills(g.tags)}</span>
          </button>`);
        }
        if (nd.online && (!q || `localnetwork ${nd.name}`.toLowerCase().includes(q))) {
          if (nd.isLocal) {
            items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("localnet", nd.name) ? "active" : ""}" data-scope="localnet" data-id="${esc(nd.name)}">
              ${ico("localnetwork", "ico-muted")}<span>localnetwork (${esc(nd.name)})</span>
            </button>`);
          } else {
            items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(nodeSc, nd.name) && state.tab === "network" ? "active" : ""}" data-scope="${nodeSc}" data-id="${esc(nd.name)}" data-target-tab="network">
              ${ico("localnetwork", "ico-muted")}<span>localnetwork (${esc(nd.name)})</span>
            </button>`);
          }
        }
        for (const p of nd.pools || []) {
          const stSc = nd.isLocal ? "storage" : "peerstorage";
          const stId = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(stSc, stId) ? "active" : ""}" data-scope="${stSc}" data-id="${esc(stId)}">
            ${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span>
          </button>`);
        }
      }
    }
  }
  $("#server-tree").innerHTML = items.join("");
}

export function getContextTabs() {
  const leaf = (pairs) => pairs.map(([key, label]) => ({ key, label }));
  if (state.scopeType === "datacenter") {
    return [
      { key: "search", label: "Search" },
      { key: "summary", label: "Summary" },
      { key: "cluster", label: "Cluster" },
      { key: "options", label: "Options" },
      { key: "storage", label: "Storage" },
      { key: "backup", label: "Backup" },
      { key: "replication", label: "Replication" },
      {
        key: "permissions", label: "Permissions", subKey: "permSubTab", subVal: "acls",
        children: [
          { key: "permissions", label: "Users", subKey: "permSubTab", subVal: "users" },
          { key: "permissions", label: "Groups", subKey: "permSubTab", subVal: "groups" },
          { key: "permissions", label: "Pools", subKey: "permSubTab", subVal: "pools" },
          { key: "permissions", label: "Roles", subKey: "permSubTab", subVal: "roles" },
          { key: "permissions", label: "API Tokens", subKey: "permSubTab", subVal: "tokens" },
          { key: "permissions", label: "Realms", subKey: "permSubTab", subVal: "realms" },
          { key: "permissions", label: "Two Factor", subKey: "permSubTab", subVal: "tfa" },
          { key: "permissions", label: "Audit", subKey: "permSubTab", subVal: "audit" },
        ],
      },
      { key: "ha", label: "HA" },
      { key: "acme", label: "ACME / TLS" },
      {
        key: "firewall", label: "Firewall", subKey: "fwSubTab", subVal: "rules",
        children: [
          { key: "firewall", label: "Options", subKey: "fwSubTab", subVal: "options" },
          { key: "firewall", label: "Security Group", subKey: "fwSubTab", subVal: "groups" },
          { key: "firewall", label: "Alias", subKey: "fwSubTab", subVal: "aliases" },
          { key: "firewall", label: "IPSet", subKey: "fwSubTab", subVal: "ipsets" },
          { key: "firewall", label: "Log", subKey: "fwSubTab", subVal: "log" },
        ],
      },
      { key: "metrics", label: "Metric Server" },
      { key: "mappings", label: "Resource Mappings" },
      { key: "cpumodels", label: "CPU Models" },
      {
        key: "sdn", label: "SDN", subKey: "sdnSubTab", subVal: "zones",
        children: [
          { key: "sdn", label: "Zones", subKey: "sdnSubTab", subVal: "zones" },
          { key: "sdn", label: "VNets & Subnets", subKey: "sdnSubTab", subVal: "vnets" },
          { key: "sdn", label: "IPAM / Apply", subKey: "sdnSubTab", subVal: "ipam" },
        ],
      },
      { key: "notifications", label: "Notifications" },
    ];
  }
  if (state.scopeType === "node") {
    return [
      { key: "summary", label: "Summary" },
      { key: "shell", label: "Shell" },
      {
        key: "services", label: "System",
        children: [
          { key: "network", label: "Network" },
          { key: "certificates", label: "Certificates" },
          { key: "options", label: "DNS / Hosts / Time" },
          { key: "syslog", label: "System Log" },
          { key: "accesslog", label: "Access Log" },
        ],
      },
      { key: "updates", label: "Updates" },
      { key: "firewall", label: "Firewall" },
      {
        key: "disks", label: "Disks", subKey: "diskSubTab", subVal: "physical",
        children: [
          { key: "disks", label: "RAID Arrays", subKey: "diskSubTab", subVal: "raid" },
          { key: "disks", label: "Mounted Pools", subKey: "diskSubTab", subVal: "mounted" },
        ],
      },
      { key: "smb", label: "NAS / SMB Shares" },
      { key: "pci", label: "PCIe / GPU" },
      { key: "ceph", label: "Ceph" },
      { key: "replication", label: "Replication" },
      { key: "tasks", label: "Task History" },
    ];
  }
  if (state.scopeType === "vm") {
    return leaf([
      ["summary", "Summary"],
      ["console", "Console"],
      ["monitor", "Monitor"],
      ["hardware", "Hardware"],
      ["cloudinit", "Cloud-Init"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["replication", "Replication"],
      ["firewall", "Firewall"],
      ["permissions", "Permissions"],
    ]);
  }
  if (state.scopeType === "ct") {
    return leaf([
      ["summary", "Summary"],
      ["shell", "Console"],
      ["resources", "Resources"],
      ["network", "Network"],
      ["dns", "DNS"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["replication", "Replication"],
      ["firewall", "Firewall"],
      ["permissions", "Permissions"],
    ]);
  }
  if (state.scopeType === "peernode") {
    return [
      { key: "summary", label: "Summary" },
      { key: "shell", label: "Shell" },
      {
        key: "services", label: "System",
        children: [
          { key: "network", label: "Network" },
          { key: "certificates", label: "Certificates" },
          { key: "syslog", label: "System Log" },
        ],
      },
      { key: "updates", label: "Updates" },
      { key: "firewall", label: "Firewall" },
      { key: "disks", label: "Disks" },
      { key: "pci", label: "PCIe / GPU" },
      { key: "ceph", label: "Ceph" },
      { key: "replication", label: "Replication" },
      { key: "tasks", label: "Task History" },
    ];
  }
  if (state.scopeType === "peervm") {
    return leaf([
      ["summary", "Summary"],
      ["console", "Console"],
      ["hardware", "Hardware"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["snapshots", "Snapshots"],
      ["backup", "Backup"],
      ["firewall", "Firewall"],
    ]);
  }
  if (state.scopeType === "peerct") {
    return leaf([
      ["summary", "Summary"],
      ["shell", "Console"],
      ["resources", "Resources"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["snapshots", "Snapshots"],
      ["backup", "Backup"],
      ["firewall", "Firewall"],
    ]);
  }
  if (state.scopeType === "localnet") {
    return leaf([
      ["content", "Content"],
      ["permissions", "Permissions"],
    ]);
  }
  return leaf([
    ["summary", "Summary"],
    ["vmdisks", "VM Disks"],
    ["ctvolumes", "CT Volumes"],
    ["isos", "ISO Images"],
    ["cttemplates", "CT Templates"],
    ["backups", "Backups"],
    ["snippets", "Snippets"],
    ...(state.scopeType === "storage" ? [["permissions", "Permissions"]] : []),
  ]);
}

export function renderContextNav() {
  const tree = getContextTabs();
  const flatKeys = new Set();
  tree.forEach((n) => {
    flatKeys.add(n.key);
    (n.children || []).forEach((c) => flatKeys.add(c.key));
  });
  if (!flatKeys.has(state.tab)) state.tab = tree[0]?.key || "summary";

  const [pPeer, pPool] = String(state.scopeId || "").split("::");
  const labels = {
    datacenter: "Datacenter",
    node: `Node '${state.scopeId}'`,
    localnet: `localnetwork (${state.scopeId})`,
    peernode: `Node '${state.scopeId}'`,
    vm: `VM ${state.scopeId}`,
    peervm: `VM ${pPool || state.scopeId}`,
    ct: `CT '${state.scopeId}'`,
    peerct: `CT '${pPool || state.scopeId}'`,
    storage: `Storage '${state.scopeId}'`,
    peerstorage: `Storage '${pPool || "local"}' (${pPeer})`,
  };
  const isItemActive = (item) => (item.subKey
    ? state.tab === item.key && state[item.subKey] === item.subVal
    : state.tab === item.key);
  const dataSub = (item) => (item.subKey ? ` data-sub-key="${item.subKey}" data-sub-val="${esc(item.subVal)}"` : "");
  $("#context-header").textContent = labels[state.scopeType] || "Menu";
  $("#context-nav").innerHTML = tree
    .map((item) => {
      if (!item.children || !item.children.length) {
        return `<button type="button" class="ctx-item ${isItemActive(item) ? "active" : ""}" data-tab="${item.key}"${dataSub(item)}>${ico(item.icon || item.key)}<span>${item.label}</span></button>`;
      }
      const gKey = `${state.scopeType}:${item.key}`;
      const hasActiveChild = item.children.some(isItemActive);
      const expanded = state.expandedCtxGroups?.[gKey] === true || (state.expandedCtxGroups?.[gKey] !== false && hasActiveChild);
      const childHtml = expanded
        ? item.children
            .map((ch) => `<button type="button" class="ctx-item ctx-child ${isItemActive(ch) ? "active" : ""}" data-tab="${ch.key}"${dataSub(ch)}>${ico(ch.icon || ch.key)}<span>${ch.label}</span></button>`)
            .join("")
        : "";
      return `<div class="ctx-row ${isItemActive(item) ? "active" : ""}">
        <button type="button" class="ctx-item" data-tab="${item.key}"${dataSub(item)}>${ico(item.icon || item.key)}<span>${item.label}</span></button>
        <button type="button" class="tree-caret" data-ctx-toggle="${esc(gKey)}" aria-expanded="${expanded}" aria-label="Toggle ${esc(item.label)}">${ico(expanded ? "chevDown" : "chevRight", "ico-caret")}</button>
      </div>${childHtml}`;
    })
    .join("");
}

export function renderTasksDock() {
  const localHost = state.telemetry?.hostname || "cerove";
  const list = (state.clusterTasks && state.clusterTasks.length) ? state.clusterTasks : state.tasks;
  const runningCount = list.filter((t) => String(t.status || "").toLowerCase() === "running").length;
  document.querySelectorAll("[data-dock-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.dockTab === state.dockTab);
    if (b.dataset.dockTab === "tasks") {
      b.textContent = runningCount > 0 ? `Tasks (${runningCount} running)` : "Tasks";
    }
  });
  if (state.dockTab === "log") {
    const logs = list.slice(0, 20).map(
      (t) => `<tr><td>${formatTime(t.started_at)}</td><td>${esc(t.node || localHost)}</td><td>cero-daemon</td><td><code>${esc(t.action)}</code> on <code>${esc(t.target)}</code> -> ${esc(t.status)} ${esc(t.output || "")}</td></tr>`
    );
    $("#dock-tasks-body").innerHTML = `
      <table>
        <thead><tr><th>Time</th><th>Node</th><th>Service</th><th>Log Message</th></tr></thead>
        <tbody>${logs.join("") || `<tr><td colspan="4" style="color:var(--text-muted);">Cluster log is empty.</td></tr>`}</tbody>
      </table>`;
    return;
  }
  const rows = list.slice(0, 15).map(
    (t) => `
    <tr data-task-view="${esc(t.id)}" data-task-node="${esc(t.node || localHost)}" tabindex="0" style="cursor:pointer;" title="Click to open Task Viewer / Output Log">
      <td>${formatTime(t.started_at)}</td>
      <td><code>${esc(t.node || localHost)}</code></td>
      <td><strong>${esc(t.action)}</strong></td>
      <td><code>${esc(t.target)}</code></td>
      <td><span class="status-tag status-${t.status === "ok" || t.status === "running" ? "running" : (t.status === "error" ? "error" : "stopped")}">${esc(t.status)}</span></td>
      <td>${esc(t.output || "-")}</td>
    </tr>`
  );
  $("#dock-tasks-body").innerHTML = `
    <table>
      <thead><tr><th>Time</th><th>Node</th><th>Description</th><th>Target</th><th>Status</th><th>Message</th></tr></thead>
      <tbody>${rows.join("") || `<tr><td colspan="6" style="color:var(--text-muted);">No tasks recorded yet.</td></tr>`}</tbody>
    </table>`;
}

export function initSplitters() {
  const shell = $("#app-shell");
  if (!shell) return;
  const savedTree = localStorage.getItem("cero-w-tree");
  const savedCtx = localStorage.getItem("cero-w-ctx");
  const savedDock = localStorage.getItem("cero-h-dock");
  if (savedTree) shell.style.setProperty("--tree-w", savedTree);
  if (savedCtx) shell.style.setProperty("--ctx-w", savedCtx);
  if (savedDock) shell.style.setProperty("--dock-h", savedDock);

  const wireDrag = (el, axis, prop, storageKey, min, max, compute) => {
    if (!el) return;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        const val = Math.max(min, Math.min(max, Math.round(compute(ev))));
        shell.style.setProperty(prop, `${val}px`);
        localStorage.setItem(storageKey, `${val}px`);
      };
      const onUp = () => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
    });
  };
  wireDrag($("#split-tree"), "x", "--tree-w", "cero-w-tree", 160, 420, (e) => e.clientX);
  wireDrag($("#split-ctx"), "x", "--ctx-w", "cero-w-ctx", 140, 320, (e) => e.clientX - parseInt(getComputedStyle(shell).getPropertyValue("--tree-w"), 10) - 4);
  wireDrag($("#split-dock"), "y", "--dock-h", "cero-h-dock", 70, 360, (e) => window.innerHeight - e.clientY);
}

export function renderSearchPopover(query) {
  const pop = $("#global-search-popover");
  if (!pop) return;
  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    pop.hidden = true;
    pop.innerHTML = "";
    return;
  }
  const host = state.telemetry?.hostname || "cerove";
  const results = [];
  if (host.toLowerCase().includes(q) || "node".includes(q)) {
    results.push({ scope: "node", id: host, badge: "Node", label: host, sub: "Local Hypervisor Node" });
  }
  for (const v of state.vms) {
    const tagStr = (v.tags || []).join(",");
    if (String(v.id).includes(q) || (v.name || "").toLowerCase().includes(q) || tagStr.toLowerCase().includes(q)) {
      results.push({ scope: "vm", id: String(v.id), badge: `VM ${v.id}`, label: v.name, sub: `${v.status}${tagStr ? ` · ${tagStr}` : ""}` });
    }
  }
  for (const c of state.containers) {
    const cid = c.ctid || 100;
    const tagStr = (c.tags || []).join(",");
    if (String(cid).includes(q) || (c.name || "").toLowerCase().includes(q) || tagStr.toLowerCase().includes(q)) {
      results.push({ scope: "ct", id: c.name, badge: `CT ${cid}`, label: c.name, sub: `${c.state}${tagStr ? ` · ${tagStr}` : ""}` });
    }
  }
  for (const p of state.pools) {
    if ((p.id || "").toLowerCase().includes(q) || (p.kind || "").toLowerCase().includes(q)) {
      results.push({ scope: "storage", id: p.id, badge: `Storage (${p.kind})`, label: p.id, sub: p.mountpoint || p.target });
    }
  }
  for (const peer of state.clusterPeers || []) {
    if ((peer.name || "").toLowerCase().includes(q)) {
      results.push({ scope: "peernode", id: peer.name, badge: "Peer Node", label: peer.name, sub: peer.online ? "Online" : "Offline" });
    }
    for (const pv of peer.vms || []) {
      if (String(pv.id).includes(q) || (pv.name || "").toLowerCase().includes(q)) {
        results.push({ scope: "peervm", id: `${peer.name}::${pv.id}`, badge: `Peer VM ${pv.id}`, label: pv.name, sub: `@${peer.name} (${pv.status})` });
      }
    }
    for (const pc of peer.containers || []) {
      if (String(pc.ctid || 100).includes(q) || (pc.name || "").toLowerCase().includes(q)) {
        results.push({ scope: "peerct", id: `${peer.name}::${pc.name}`, badge: `Peer CT ${pc.ctid || 100}`, label: pc.name, sub: `@${peer.name} (${pc.state})` });
      }
    }
    for (const pp of peer.pools || []) {
      if ((pp.id || "").toLowerCase().includes(q) || (pp.kind || "").toLowerCase().includes(q)) {
        results.push({ scope: "peerstorage", id: `${peer.name}::${pp.id}`, badge: `Storage (${pp.kind})`, label: `${pp.id} (${peer.name})`, sub: pp.mountpoint || pp.target });
      }
    }
  }
  if (!results.length) {
    pop.innerHTML = `<div class="muted" style="padding:8px 10px;font-size:0.78rem;">No matching VM, CT, ID, tag, storage, or node.</div>`;
    pop.hidden = false;
    return;
  }
  pop.innerHTML = results
    .slice(0, 12)
    .map(
      (r) => `<button type="button" class="search-hit" data-scope="${esc(r.scope)}" data-id="${esc(r.id)}" style="display:flex;justify-content:space-between;align-items:center;width:100%;padding:6px 10px;border:none;background:transparent;text-align:left;cursor:pointer;border-bottom:1px solid var(--border);">
        <span><strong>${esc(r.badge)}</strong> &middot; ${esc(r.label)}</span>
        <span class="muted" style="font-size:0.74rem;">${esc(r.sub)}</span>
      </button>`
    )
    .join("");
  pop.hidden = false;
}

