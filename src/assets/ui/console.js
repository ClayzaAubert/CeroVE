import { $, api, esc, state } from "./core.js";

let _consoleRenderMain = () => {};
export function setConsoleRenderMain(fn) { _consoleRenderMain = fn; }
export function hasActiveConsole() { return Boolean(shellWs || inlineRfb); }
export function getActiveRfb() { return activeRfb; }
export function clearActiveRfb() { if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; } }
export function getInlineRfb() { return inlineRfb; }
export function getShellWs() { return shellWs; }

export function sendRfbCombo(rfb, combo) {
  if (!rfb || !combo) return;
  const combos = {
    "alt-tab": [[0xffe9, "AltLeft"], [0xff09, "Tab"]],
    "ctrl-alt-f1": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xffbe, "F1"]],
    "ctrl-alt-f2": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xffbf, "F2"]],
    "ctrl-alt-bs": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xff08, "Backspace"]],
    "printscreen": [[0xff61, "PrintScreen"]],
  };
  const seq = combos[combo];
  if (!seq) return;
  for (const [ks, code] of seq) rfb.sendKey(ks, code, true);
  for (const [ks, code] of [...seq].reverse()) rfb.sendKey(ks, code, false);
}

let activeRfb = null;
let inlineRfb = null;
let shellWs = null;
let xtermTerm = null;
let shellResizeObs = null;
export function closeActiveConsoles() {
  if (shellResizeObs) { try { shellResizeObs.disconnect(); } catch {} shellResizeObs = null; }
  if (shellWs) { try { shellWs.close(); } catch {} shellWs = null; }
  if (xtermTerm) { try { xtermTerm.dispose(); } catch {} xtermTerm = null; }
  if (inlineRfb) { try { inlineRfb.disconnect(); } catch {} inlineRfb = null; }
  if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; }
}

export function renderShellPane(target) {
  state.shellTarget = target;
  return `
    <section class="panel" style="padding:10px 12px;">
      <div class="panel-head" style="margin-bottom:8px;">
        <h2>Shell (${esc(target)})</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-popout-shell="${esc(target)}">Pop-out</button>
          <button type="button" class="btn-secondary btn-sm" id="shell-connect-btn">Reconnect</button>
        </div>
      </div>
      <div id="shell-output-box" class="shell-box">${esc(state.shellOutput || "Connecting to terminal...")}</div>
      <form id="shell-input-form" class="action-row" hidden>
        <input id="shell-cmd-input" type="text" placeholder="Offline fallback: type command and press Enter..." style="flex:1;min-height:34px;padding:4px 10px;font-family:var(--font-mono);" />
        <button type="submit" class="btn-primary btn-sm">Send</button>
      </form>
    </section>`;
}

export async function connectShell(target) {
  closeActiveConsoles();
  state.shellTarget = target;
  state.shellOutput = "";
  const box = $("#shell-output-box");
  const fallbackForm = $("#shell-input-form");
  if (!box) return;

  const fitCols = Math.max(52, Math.floor(((box.clientWidth || 720) - 24) / 8.2));
  const fitRows = Math.max(18, Math.floor(((box.clientHeight || 420) - 16) / 17.5));

  // Load offline Debian libjs-xterm (/xterm/*) or CDN before connecting WebSocket so early output renders cleanly
  let usingXterm = false;
  let term = null;
  const loadScript = (src) => new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
  const ensureXtermCss = (href) => {
    let link = document.getElementById("xterm-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "xterm-css";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== href) link.href = href;
  };
  try {
    let TermCtor = window.Terminal;
    if (!TermCtor) {
      try {
        ensureXtermCss("/xterm/xterm.css");
        await loadScript("/xterm/xterm.js");
        TermCtor = window.Terminal;
      } catch {}
    }
    if (!TermCtor) {
      ensureXtermCss("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css");
      const mod = await import("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/+esm");
      TermCtor = mod.Terminal;
    }
    if (TermCtor) {
      box.innerHTML = "";
      box.className = "xterm-host";
      if (fallbackForm) fallbackForm.hidden = true;
      term = new TermCtor({
        cursorBlink: true,
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 13,
        cols: fitCols,
        rows: fitRows,
        theme: { background: "#060911", foreground: "#f5f7fa", cursor: "#17e8c4" },
      });
      xtermTerm = term;
      term.open(box);
      term.focus();
      usingXterm = true;
    }
  } catch {
    if (fallbackForm) fallbackForm.hidden = false;
  }
  if (!usingXterm && fallbackForm) fallbackForm.hidden = false;

  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${window.location.host}/api/v1/shell/ws?target=${encodeURIComponent(target)}&cols=${fitCols}&rows=${fitRows}`);
  shellWs = ws;
  if (usingXterm && term) {
    term.onData((d) => { if (ws === shellWs && ws.readyState === WebSocket.OPEN) ws.send(d); });
    if (typeof ResizeObserver !== "undefined") {
      let rTimer = null;
      shellResizeObs = new ResizeObserver(() => {
        if (ws !== shellWs || term !== xtermTerm) return;
        clearTimeout(rTimer);
        rTimer = setTimeout(() => {
          const c = Math.max(52, Math.floor(((box.clientWidth || 720) - 24) / 8.2));
          const r = Math.max(18, Math.floor(((box.clientHeight || 420) - 16) / 17.5));
          try { term.resize(c, r); } catch {}
          if (ws === shellWs && ws.readyState === WebSocket.OPEN) {
            ws.send(`\x1bcero-resize:${c}x${r}`);
          }
        }, 120);
      });
      shellResizeObs.observe(box);
    }
  }

  ws.onopen = () => {
    if (ws !== shellWs) return;
    if (!usingXterm) appendShell(`[Connected to ${target}]\n`);
  };
  ws.onmessage = (ev) => {
    if (ws !== shellWs) return;
    if (usingXterm && term && term === xtermTerm) term.write(ev.data);
    else appendShell(ev.data);
  };
  ws.onclose = () => {
    if (ws !== shellWs) return;
    if (usingXterm && term && term === xtermTerm) term.writeln("\r\n\x1b[33m[Session closed - click Reconnect]\x1b[0m");
    else appendShell("\n[Disconnected]\n");
  };
}

export async function loadRfbClass() {
  try {
    const localMod = await import("/novnc/core/rfb.js");
    if (localMod?.default) return localMod.default;
  } catch {}
  const cdnMod = await import("https://cdn.jsdelivr.net/npm/@novnc/novnc@1.5.0/core/rfb.js");
  return cdnMod.default;
}

export async function connectInlineVnc(vmId, peerNode = "") {
  closeActiveConsoles();
  if (state.shellTarget) {
    state.shellTarget = "";
    _consoleRenderMain();
  }
  const screen = $("#inline-vnc-screen");
  const status = $("#inline-vnc-status");
  if (!screen) return;
  screen.innerHTML = "";
  if (status) status.textContent = "Connecting to noVNC...";
  try {
    const RFB = await loadRfbClass();
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = peerNode ? `?node=${encodeURIComponent(peerNode)}` : "";
    inlineRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc${qs}`);
    inlineRfb.scaleViewport = true;
    inlineRfb.resizeSession = true;
    inlineRfb.addEventListener("connect", () => { if (status) status.textContent = `Connected inline to VM ${vmId}${peerNode ? ` (${peerNode})` : ""}`; });
    inlineRfb.addEventListener("disconnect", () => { if (status) status.textContent = "Disconnected."; });
  } catch (err) {
    if (status) status.textContent = `noVNC unavailable (${err.message}). Install Debian 'novnc' package for offline console.`;
  }
}

export function appendShell(txt) {
  state.shellOutput += txt;
  if (state.shellOutput.length > 24000) state.shellOutput = state.shellOutput.slice(-20000);
  const box = $("#shell-output-box");
  if (box) { box.textContent = state.shellOutput; box.scrollTop = box.scrollHeight; }
}

export async function openVncConsole(vmId, vmName, peerNode = "") {
  const modal = $("#vnc-modal");
  const screen = $("#vnc-screen");
  const status = $("#vnc-status");
  state.activeVnc = { id: vmId, name: vmName, node: peerNode };
  $("#vnc-modal-title").textContent = `Console: VM ${vmId} (${vmName})${peerNode ? ` @ ${peerNode}` : ""}`;
  screen.innerHTML = "";
  status.textContent = "Connecting to WebSocket VNC...";
  modal.showModal();
  try {
    const RFB = await loadRfbClass();
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = peerNode ? `?node=${encodeURIComponent(peerNode)}` : "";
    activeRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc${qs}`);
    activeRfb.scaleViewport = true;
    activeRfb.resizeSession = true;
    activeRfb.addEventListener("connect", () => { status.textContent = `Connected to VM ${vmId}${peerNode ? ` (${peerNode})` : ""}`; });
    activeRfb.addEventListener("disconnect", () => { status.textContent = "Disconnected."; });
  } catch (err) {
    status.textContent = `noVNC unavailable (${err.message}). Install Debian 'novnc' package for offline console.`;
  }
}

