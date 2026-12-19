import { ICONS, esc, state } from "./core.js";

export function renderRingGauge(title, pctVal, sub, strokeColor) {
  const p = Math.max(0, Math.min(100, Number(pctVal) || 0));
  const r = 22;
  const c = 2 * Math.PI * r;
  const dash = ((100 - p) / 100) * c;
  return `<div class="gauge-card">
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="6"/>
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="6"
        stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dash.toFixed(1)}"
        stroke-linecap="round" transform="rotate(-90 28 28)"/>
      <text x="28" y="31" text-anchor="middle" fill="var(--text)" font-family="var(--font-display)" font-size="11" font-weight="600">${p}%</text>
    </svg>
    <div class="gauge-meta">
      <span class="gauge-title">${esc(title)}</span>
      <span class="gauge-val">${p}%</span>
      <span class="gauge-sub">${esc(sub)}</span>
    </div>
  </div>`;
}

export function renderPowerCard(tel, nodeKey) {
  const key = String(nodeKey || "local");
  const prev = state.lastPower[key] || {};
  const hasW = tel?.power_watts != null;
  const hasKwh = tel?.energy_kwh != null;
  const watts = hasW ? Number(tel.power_watts) : (prev.watts ?? null);
  const kwh = hasKwh ? Number(tel.energy_kwh) : (prev.kwh ?? null);
  const source = tel?.power_source || prev.source || null;
  if (hasW || hasKwh || tel?.power_source) {
    state.lastPower[key] = { watts, kwh, source };
  }
  const valText = watts != null ? `${watts.toFixed(1)} W` : (source ? "Measuring..." : "N/A");
  const subText = kwh != null
    ? `${kwh.toFixed(2)} kWh lifetime`
    : (watts != null ? "Realtime draw" : (source ? "Sampling delta" : "No power sensor"));
  const stroke = watts != null ? "var(--warn)" : "var(--border-control)";
  return `<div class="gauge-card">
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="22" fill="none" stroke="var(--surface-alt)" stroke-width="6"/>
      <circle cx="28" cy="28" r="22" fill="none" stroke="${stroke}" stroke-width="3" opacity="0.75"/>
      <svg x="18" y="18" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS.power}</svg>
    </svg>
    <div class="gauge-meta">
      <span class="gauge-title">Power Usage</span>
      <span class="gauge-val">${esc(valText)}</span>
      <span class="gauge-sub">${esc(subText)}</span>
    </div>
  </div>`;
}

export function renderSvgChart(title, values, fixedMax, strokeColor, unit) {
  const w = 280;
  const h = 76;
  const latest = values.length ? values[values.length - 1] : 0;
  const peak = values.length ? Math.max(0, ...values) : 0;
  // Proxmox-style dynamic Y-axis auto-scale so low 1-5% waves remain clearly visible
  const scaledPeak = Math.max(5, Math.ceil(peak * 1.35));
  const maxVal = fixedMax ? Math.min(fixedMax, scaledPeak) : Math.max(10, scaledPeak);
  const pts = values.length > 1
    ? values
        .map((v, idx) => {
          const x = (idx / (values.length - 1)) * w;
          const y = h - Math.min(1, Math.max(0, v / maxVal)) * (h - 10) - 5;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ")
    : `0,${h - 5} ${w},${h - 5}`;

  const encodedVals = esc(JSON.stringify(values));
  return `
    <div class="metric-block">
      <div class="metric-label"><span>${esc(title)} <span class="muted" style="font-size:0.72rem;">(max ${maxVal}${unit})</span></span><strong>${latest}${unit}</strong></div>
      <svg class="perf-svg" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;" data-chart-title="${esc(title)}" data-chart-unit="${esc(unit)}" data-chart-max="${maxVal}" data-chart-vals="${encodedVals}">
        <line x1="0" y1="${(h * 0.25).toFixed(0)}" x2="${w}" y2="${(h * 0.25).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <line x1="0" y1="${(h * 0.5).toFixed(0)}" x2="${w}" y2="${(h * 0.5).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <line x1="0" y1="${(h * 0.75).toFixed(0)}" x2="${w}" y2="${(h * 0.75).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <polyline fill="none" stroke="${strokeColor}" stroke-width="2" points="${pts}" />
        <line class="chart-cross" y1="0" y2="${h}" stroke="var(--accent)" stroke-dasharray="2,2" stroke-width="1" hidden />
        <circle class="chart-dot" r="3" fill="${strokeColor}" hidden />
      </svg>
    </div>`;
}

