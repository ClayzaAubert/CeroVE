# Anti-Slop Follow-Up Audit Report (v1.2.15)

- Baseline Report: `anti-slop/audit-001-2026-12-16.md`
- Release Target: `v1.2.15`

## Resolution Summary (All 9 Baseline Findings Resolved)

1. **Non-nested accessible tree controls (`#server-tree`)**: Fixed in `src/assets/app.js` (`renderTree()`), `src/assets/app.css` (`.tree-row`, `.tree-item-btn`, `.tree-caret`). Replaced nested `<div role="button">` + inner `<button class="tree-caret">` with sibling `<button class="tree-caret">` and `<button class="tree-item-btn">` inside `<div class="tree-row">`.
2. **Keyboard navigation for CT Template catalog rows (`tr[data-tpl-select]`)**: Fixed in `src/assets/app.js` (`renderTplCatalog()` + `#ct-tpl-catalog-body` `keydown` handler). Rows now expose `tabindex="0"`, `role="button"`, `aria-pressed`, `Space` to select, and `Enter` to select/download.
3. **Accessible name on `#ct-local-tpl-search`**: Fixed in `src/assets/app.js`. Added `aria-label="Filter local CT templates"` on both local storage and peer storage template search inputs, and removed inline border override so `--border-control` applies cleanly.
4. **`--border-control` UI component contrast (>= 3:1 WCAG 1.4.11)**: Fixed in `src/assets/app.css` and verified with `contrast-check.py`:
   - Dark theme (`--border-control: #617392`): `3.76:1` against `#101624` (`--surface`), `3.39:1` against `#172034` (`--surface-alt`) — PASS (>= 3.0:1).
   - Light theme (`--border-control: #728197`): `3.96:1` against `#ffffff` (`--surface`), `3.40:1` against `#e9eef5` (`--surface-alt`) — PASS (>= 3.0:1).
5. **Distinct loading / error / empty states on peer views**: Fixed in `src/assets/app.js` (`state.peerDetailStatus`, `state.peerDetailError`, `peerFallbackRow()`, and `[data-peer-retry]` retry handler) across `peernode`, `peervm`, `peerct`, and `peerstorage` tabs.
6. **Minimum 44px touch targets on coarse/mobile viewports**: Fixed in `src/assets/app.css` via `@media (max-width: 900px), (pointer: coarse)` rules for buttons, inputs, selects, tree rows, and wizard tabs.
7. **960px table cell wrapping**: Fixed in `src/assets/app.css` (`td[colspan], .wrap-cell { white-space: normal; word-break: break-word; }`) so multi-column tables and empty-state rows wrap cleanly inside `.table-wrap`.
8. **Em-dashes & emoticons / HTML entity icons / Unicode tree glyphs removed**:
   - Replaced all HTML entity locks (`&#128274;`) and tree carets (`▸`/`▾`) with inline SVG icons (`lock`, `chevRight`, `chevDown` in `ICONS`).
   - Replaced `→`, `└─`, `—`, and non-ASCII text in web assets and core/daemon Rust files (`src/lxc.rs`, `src/cluster.rs`, `src/backup.rs`, `src/kvm.rs`, `src/system.rs`, `src/firewall.rs`, `src/bin/cero.rs`).
   - Verified with Python scan across `D:\project\Cero VE\src` (`.rs`, `.js`, `.html`, `.css`, `.toml`): `node --check` exit `0`, **0** emoticons/entities (excluding textarea `&#10;`), **0** `—` em-dashes in web UI & Rust core/daemon modules.
9. **Consistent tab heading capitalization**: Fixed in `src/assets/app.js` via `TAB_TITLES` / `formatTabTitle()` (`CT Templates`, `VM Disks`, `CT Volumes`, `ISO Images`, `HA`, `SDN`, `ACME / TLS`, `PCIe / GPU`, `Cloud-Init`, `DNS`).
