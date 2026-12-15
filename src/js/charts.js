/* ==========================================================================
   迎风素笺 (Komari-Windward) — Pen-Single-Line + Pencil-Wash Historical Charts
   Strict Scheme B 0%-Saturation Compliance & Day/Night Silver-Chalk Support
   ========================================================================== */

import { escapeHtml } from "./utils.js";

function formatAxisTime(tsMs, spanMs) {
  const d = new Date(tsMs);
  const pad = (n) => String(n).padStart(2, "0");
  if (spanMs > 36 * 3600 * 1000) {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getChartPalette(scheme, isDark) {
  if (scheme === "b") {
    // STRICT R===G===B Zero-Saturation Monochrome Palette (Day & Night)
    const ink = isDark ? "244, 244, 244" : "18, 18, 18";
    const sub = isDark ? "176, 176, 176" : "96, 96, 96";
    const grid = isDark ? "rgba(244, 244, 244, 0.12)" : "rgba(18, 18, 18, 0.11)";
    const label = isDark ? "rgb(156, 156, 156)" : "rgb(104, 104, 104)";
    return {
      primaryStroke: `rgb(${ink})`,
      primaryWashTop: `rgba(${ink}, ${isDark ? 0.20 : 0.14})`,
      primaryWashBot: `rgba(${ink}, 0.01)`,
      secondaryStroke: `rgba(${sub}, 0.92)`,
      thresholdStroke: `rgba(${ink}, 0.42)`,
      gridStroke: grid,
      labelFill: label,
      crosshair: `rgba(${ink}, 0.45)`,
      lossTick: `rgb(${ink})`,
      pingSeries: [
        { color: `rgb(${ink})`, dash: [], width: 1.65, cssBorder: "solid" },
        { color: `rgba(${ink}, 0.82)`, dash: [6, 3.5], width: 1.45, cssBorder: "dashed" },
        { color: `rgba(${sub}, 0.95)`, dash: [2, 2.5], width: 1.45, cssBorder: "dotted" },
        { color: `rgba(${ink}, 0.65)`, dash: [8, 3, 2, 3], width: 1.35, cssBorder: "dashed" }
      ]
    };
  }

  // Scheme A: 95% Sumi/Silver-Chalk Sketch + 5% Pine-Green / Cinnabar Accents
  const ink = isDark ? "244, 244, 245" : "23, 23, 21";
  const sub = isDark ? "161, 161, 170" : "110, 109, 102";
  const pine = isDark ? "62, 163, 112" : "43, 110, 76";
  const cinnabar = isDark ? "226, 90, 79" : "192, 54, 44";
  return {
    primaryStroke: `rgb(${ink})`,
    primaryWashTop: `rgba(${ink}, ${isDark ? 0.19 : 0.13})`,
    primaryWashBot: `rgba(${ink}, 0.01)`,
    secondaryStroke: `rgb(${pine})`,
    thresholdStroke: `rgba(${cinnabar}, 0.50)`,
    gridStroke: isDark ? "rgba(244, 244, 245, 0.11)" : "rgba(23, 23, 21, 0.11)",
    labelFill: `rgb(${sub})`,
    crosshair: `rgba(${ink}, 0.42)`,
    lossTick: `rgb(${cinnabar})`,
    pingSeries: [
      { color: `rgb(${pine})`, dash: [], width: 1.65, cssBorder: "solid" },
      { color: `rgb(${ink})`, dash: [], width: 1.5, cssBorder: "solid" },
      { color: `rgb(${cinnabar})`, dash: [5, 3], width: 1.45, cssBorder: "dashed" },
      { color: `rgb(${sub})`, dash: [2.5, 2.5], width: 1.35, cssBorder: "dotted" }
    ]
  };
}

// Input series are sorted by timestamp. Avoid spreading unbounded arrays into Math.min/max.
function chartBounds(series) {
  let minTs = Infinity;
  let maxTs = -Infinity;
  let peak = 0;
  let count = 0;
  for (const points of series) {
    for (const point of points) {
      minTs = Math.min(minTs, point.ts);
      maxTs = Math.max(maxTs, point.ts);
      if (!point.lost && point.value !== null) peak = Math.max(peak, point.value);
      count++;
    }
  }
  return { minTs, maxTs, peak, count };
}

function nearestPoint(points, ts) {
  if (!points.length) return null;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].ts < ts) low = mid + 1;
    else high = mid;
  }
  const prev = points[low - 1];
  return prev && ts - prev.ts <= points[low].ts - ts ? prev : points[low];
}

function setupHiDpiCanvas(canvas) {
  canvas.onpointermove = canvas.onpointerleave = null;
  const rect = canvas.parentElement
    ? canvas.parentElement.getBoundingClientRect()
    : canvas.getBoundingClientRect();
  const w = Math.max(260, Math.floor(rect.width || 560));
  const h = Math.max(140, Math.floor(rect.height || 176));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function drawEmptyChartNotice(ctx, w, h, palette, text) {
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = palette.gridStroke;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.setLineDash([]);
  ctx.fillStyle = palette.labelFill;
  ctx.font = '12px "Noto Serif SC", serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2);
}

function splitSeriesByGap(series, spanTs) {
  if (!series || series.length === 0) return [];
  if (series.length === 1) return [[series[0]]];
  let totalDiff = 0;
  for (let i = 1; i < series.length; i++) {
    totalDiff += Math.max(0, series[i].ts - series[i - 1].ts);
  }
  const avgStep = totalDiff / (series.length - 1);
  const gapThreshold = Math.max(180000, avgStep * 6.5, spanTs * 0.25);

  const segments = [];
  let current = [series[0]];
  for (let i = 1; i < series.length; i++) {
    if (series[i].ts - series[i - 1].ts > gapThreshold) {
      segments.push(current);
      current = [series[i]];
    } else {
      current.push(series[i]);
    }
  }
  segments.push(current);
  return segments;
}

/* --------------------------------------------------------------------------
   1. Dual Pen-Line + Pencil-Wash Area Chart (CPU/RAM & Net Down/Up)
   -------------------------------------------------------------------------- */
export function attachDualAreaChart(canvas, readoutEl, config) {
  if (!canvas) return;
  const {
    primary = [],
    secondary = [],
    primaryLabel = "CPU",
    secondaryLabel = "RAM",
    yMaxFixed = null,
    thresholdVal = null,
    formatValue = (v) => `${v.toFixed(1)}%`,
    scheme = "a",
    isDark = false
  } = config;

  const palette = getChartPalette(scheme, isDark);
  const { ctx, w, h } = setupHiDpiCanvas(canvas);
  if (!ctx) return;

  if (primary.length === 0 && secondary.length === 0) {
    drawEmptyChartNotice(ctx, w, h, palette, "── 素笺尚白 · 当前窗口暂无采样点 ──");
    if (readoutEl) readoutEl.textContent = "暂无采样";
    return;
  }

  const { minTs, maxTs, peak, count } = chartBounds([primary, secondary]);
  const spanTs = Math.max(1000, maxTs - minTs);
  const yMax = yMaxFixed || Math.max(1024, peak) * 1.16;

  const ticks = [0, 0.5, 1];
  ctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
  const maxTickWidth = Math.max(
    ...ticks.map((frac) => ctx.measureText(formatValue(yMax * frac)).width)
  );
  const pad = {
    left: Math.max(54, Math.ceil(maxTickWidth) + 14),
    right: 14,
    top: 14,
    bottom: 24
  };
  const plotW = Math.max(40, w - pad.left - pad.right);
  const plotH = Math.max(40, h - pad.top - pad.bottom);

  const xOf = (ts) =>
    count <= 1 ? pad.left + plotW / 2 : pad.left + ((ts - minTs) / spanTs) * plotW;
  const yOf = (val) =>
    pad.top + plotH - Math.min(1, Math.max(0, (Number(val) || 0) / yMax)) * plotH;

  const setLatestReadout = () => {
    if (!readoutEl) return;
    const pLast = primary.length > 0 ? primary[primary.length - 1].value : null;
    const sLast = secondary.length > 0 ? secondary[secondary.length - 1].value : null;
    const parts = [];
    if (pLast !== null) parts.push(`${primaryLabel} ${formatValue(pLast)}`);
    if (sLast !== null) parts.push(`${secondaryLabel} ${formatValue(sLast)}`);
    readoutEl.textContent = parts.join(" · ") || "--";
  };
  setLatestReadout();

  const renderFrame = (hoverX = null) => {
    ctx.clearRect(0, 0, w, h);

    // Horizontal sketch grid lines + Y-axis labels
    ctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = palette.labelFill;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    for (const frac of ticks) {
      const yy = pad.top + plotH * (1 - frac);
      ctx.beginPath();
      ctx.strokeStyle = palette.gridStroke;
      ctx.lineWidth = 1;
      ctx.setLineDash([2.5, 3]);
      ctx.moveTo(pad.left, yy);
      ctx.lineTo(pad.left + plotW, yy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(formatValue(yMax * frac), pad.left - 7, yy);
    }

    // Optional overload threshold line (e.g. 85%)
    if (thresholdVal && thresholdVal < yMax) {
      const ty = yOf(thresholdVal);
      ctx.beginPath();
      ctx.strokeStyle = palette.thresholdStroke;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.moveTo(pad.left, ty);
      ctx.lineTo(pad.left + plotW, ty);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // X-axis start/mid/end timestamps
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const f of ticks) {
      const tx = pad.left + plotW * f;
      if (f === 0) ctx.textAlign = "left";
      else if (f === 1) ctx.textAlign = "right";
      else ctx.textAlign = "center";
      ctx.fillText(formatAxisTime(minTs + spanTs * f, spanTs), tx, pad.top + plotH + 6);
    }

    // Primary Series Pencil-Wash Area + Pen Solid Line (gap-aware + single-point dot)
    if (primary.length > 0) {
      const pSegments = splitSeriesByGap(primary, spanTs);
      for (const seg of pSegments) {
        if (seg.length > 1) {
          ctx.save();
          ctx.beginPath();
          seg.forEach((pt, idx) => {
            const px = xOf(pt.ts);
            const py = yOf(pt.value);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.lineTo(xOf(seg[seg.length - 1].ts), pad.top + plotH);
          ctx.lineTo(xOf(seg[0].ts), pad.top + plotH);
          ctx.closePath();
          const wash = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
          wash.addColorStop(0, palette.primaryWashTop);
          wash.addColorStop(1, palette.primaryWashBot);
          ctx.fillStyle = wash;
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.beginPath();
      const singleDotsP = [];
      for (const seg of pSegments) {
        if (seg.length === 1) {
          singleDotsP.push(seg[0]);
          continue;
        }
        seg.forEach((pt, idx) => {
          const px = xOf(pt.ts);
          const py = yOf(pt.value);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
      }
      ctx.strokeStyle = palette.primaryStroke;
      ctx.lineWidth = 1.65;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();

      for (const pt of singleDotsP) {
        ctx.beginPath();
        ctx.fillStyle = palette.primaryStroke;
        ctx.arc(xOf(pt.ts), yOf(pt.value), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Secondary Series Dashed Pen Stroke (gap-aware + single-point dot)
    if (secondary.length > 0) {
      const sSegments = splitSeriesByGap(secondary, spanTs);
      ctx.beginPath();
      const singleDotsS = [];
      for (const seg of sSegments) {
        if (seg.length === 1) {
          singleDotsS.push(seg[0]);
          continue;
        }
        seg.forEach((pt, idx) => {
          const px = xOf(pt.ts);
          const py = yOf(pt.value);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
      }
      ctx.strokeStyle = palette.secondaryStroke;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4.5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of singleDotsS) {
        ctx.beginPath();
        ctx.fillStyle = palette.secondaryStroke;
        ctx.arc(xOf(pt.ts), yOf(pt.value), 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Hover Crosshair & Nearest Point Inspection
    if (hoverX !== null && hoverX >= pad.left && hoverX <= pad.left + plotW) {
      const targetTs = minTs + ((hoverX - pad.left) / plotW) * spanTs;
      const nearP = nearestPoint(primary, targetTs);
      const nearS = nearestPoint(secondary, targetTs);
      const snapTs = nearP ? nearP.ts : nearS ? nearS.ts : targetTs;
      const cx = xOf(snapTs);

      ctx.beginPath();
      ctx.strokeStyle = palette.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.moveTo(cx, pad.top);
      ctx.lineTo(cx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      if (nearP) {
        ctx.beginPath();
        ctx.fillStyle = palette.primaryStroke;
        ctx.arc(xOf(nearP.ts), yOf(nearP.value), 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      if (nearS) {
        ctx.beginPath();
        ctx.fillStyle = palette.secondaryStroke;
        ctx.arc(xOf(nearS.ts), yOf(nearS.value), 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      if (readoutEl) {
        const items = [formatAxisTime(snapTs, spanTs)];
        if (nearP) items.push(`${primaryLabel} ${formatValue(nearP.value)}`);
        if (nearS) items.push(`${secondaryLabel} ${formatValue(nearS.value)}`);
        readoutEl.textContent = items.join(" · ");
      }
    }
  };

  renderFrame(null);

  canvas.onpointermove = (ev) => {
    const r = canvas.getBoundingClientRect();
    renderFrame(ev.clientX - r.left);
  };
  canvas.onpointerleave = () => {
    setLatestReadout();
    renderFrame(null);
  };
}

/* --------------------------------------------------------------------------
   2. Multi-ISP Ping Latency & Packet-Loss Chart
   -------------------------------------------------------------------------- */
// Compress only the visual trace into O(plotWidth) points even under alternating packet loss.
function pingTrace(points, xOf, width) {
  if (points.length <= width * 4) return points;
  const trace = [];
  let i = 0;
  while (i < points.length) {
    const column = Math.floor(xOf(points[i].ts));
    let firstValid = -1;
    let lastValid = -1;
    let minValid = -1;
    let maxValid = -1;
    let firstLoss = -1;
    let midLoss = -1;
    let trailingLoss = -1;

    while (i < points.length && Math.floor(xOf(points[i].ts)) === column) {
      const pt = points[i];
      const isLost = pt.lost || pt.value === null;
      if (isLost) {
        if (firstValid === -1) {
          if (firstLoss === -1) firstLoss = i;
        } else {
          trailingLoss = i;
        }
      } else {
        if (trailingLoss !== -1 && midLoss === -1) {
          midLoss = trailingLoss;
        }
        trailingLoss = -1;
        if (firstValid === -1) firstValid = i;
        lastValid = i;
        if (minValid === -1 || pt.value < points[minValid].value) minValid = i;
        if (maxValid === -1 || pt.value > points[maxValid].value) maxValid = i;
      }
      i++;
    }

    if (firstLoss !== -1) trace.push(points[firstLoss]);
    if (firstValid !== -1) {
      if (midLoss === -1) {
        trace.push(points[firstValid]);
        for (const idx of [Math.min(minValid, maxValid), Math.max(minValid, maxValid)]) {
          if (idx > firstValid && idx < lastValid) trace.push(points[idx]);
        }
        if (lastValid > firstValid) trace.push(points[lastValid]);
      } else {
        const earlyIdx = minValid < midLoss ? minValid : firstValid;
        trace.push(points[earlyIdx]);
        trace.push(points[midLoss]);
        const lateIdx = maxValid > midLoss ? maxValid : lastValid;
        trace.push(points[lateIdx]);
      }
    }
    if (trailingLoss !== -1) trace.push(points[trailingLoss]);
  }
  return trace;
}

export function attachMultiPingChart(canvas, readoutEl, legendEl, pingTasks = [], opts = {}) {
  if (!canvas) return;
  const { scheme = "a", isDark = false } = opts;
  const palette = getChartPalette(scheme, isDark);
  const { ctx, w, h } = setupHiDpiCanvas(canvas);
  if (!ctx) return;

  if (!pingTasks || pingTasks.length === 0) {
    if (legendEl) legendEl.innerHTML = "";
    drawEmptyChartNotice(ctx, w, h, palette, "── 未检出公共 Ping 监测曲线 ──");
    if (readoutEl) readoutEl.textContent = "无公共任务";
    return;
  }

  // Render Task Legend Chips (Strict Monochrome in Scheme B!)
  if (legendEl) {
    legendEl.innerHTML = pingTasks
      .map((t, idx) => {
        const styleSpec = palette.pingSeries[idx % palette.pingSeries.length];
        const avgStr = t.avgMs !== null ? `${t.avgMs}ms` : "--";
        return `
          <span class="pt-chip">
            <span class="pt-line-sample" style="border-top-color:${styleSpec.color};border-top-style:${styleSpec.cssBorder};"></span>
            <span>${escapeHtml(t.name)}</span>
            <span class="mono">${avgStr} · 丢包 ${t.lossPct}%</span>
          </span>
        `;
      })
      .join("");
  }

  const { minTs, maxTs, peak, count } = chartBounds(pingTasks.map((task) => task.points));
  if (!count) {
    drawEmptyChartNotice(ctx, w, h, palette, "── 暂无 Ping 采样记录 ──");
    if (readoutEl) readoutEl.textContent = "暂无采样";
    return;
  }
  const spanTs = Math.max(1000, maxTs - minTs);
  const yMax = Math.max(50, (peak || 100) * 1.18);

  ctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
  const maxPingTickWidth = Math.max(
    ...[0, 0.5, 1].map((frac) => ctx.measureText(`${Math.round(yMax * frac)}ms`).width)
  );
  const pad = {
    left: Math.max(48, Math.ceil(maxPingTickWidth) + 13),
    right: 14,
    top: 16,
    bottom: 24
  };
  const plotW = Math.max(40, w - pad.left - pad.right);
  const plotH = Math.max(40, h - pad.top - pad.bottom);

  const xOf = (ts) =>
    count <= 1 ? pad.left + plotW / 2 : pad.left + ((ts - minTs) / spanTs) * plotW;
  const yOf = (val) =>
    pad.top + plotH - Math.min(1, Math.max(0, (Number(val) || 0) / yMax)) * plotH;

  const traces = pingTasks.map((task) => pingTrace(task.points, xOf, plotW));
  const setDefaultReadout = () => {
    if (!readoutEl) return;
    const summary = pingTasks
      .slice(0, 3)
      .map((t) => `${t.name} ${t.avgMs !== null ? `${t.avgMs}ms` : "超时"}`)
      .join(" · ");
    readoutEl.textContent = summary || "--";
  };
  setDefaultReadout();

  const renderFrame = (hoverX = null) => {
    ctx.clearRect(0, 0, w, h);

    ctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = palette.labelFill;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    for (const frac of [0, 0.5, 1]) {
      const yy = pad.top + plotH * (1 - frac);
      ctx.beginPath();
      ctx.strokeStyle = palette.gridStroke;
      ctx.setLineDash([2.5, 3]);
      ctx.moveTo(pad.left, yy);
      ctx.lineTo(pad.left + plotW, yy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(`${Math.round(yMax * frac)}ms`, pad.left - 6, yy);
    }

    ctx.textBaseline = "top";
    for (const f of [0, 0.5, 1]) {
      const tx = pad.left + plotW * f;
      ctx.textAlign = f === 0 ? "left" : f === 1 ? "right" : "center";
      ctx.fillText(formatAxisTime(minTs + spanTs * f, spanTs), tx, pad.top + plotH + 6);
    }

    // Draw each ISP / Ping task curve + isolated valid dots + top packet-loss ticks
    traces.forEach((trace, idx) => {
      const spec = palette.pingSeries[idx % palette.pingSeries.length];
      ctx.beginPath();
      let drawing = false;
      let runLen = 0;
      let runStartPt = null;
      const isolatedValidPts = [];
      for (const pt of trace) {
        const px = xOf(pt.ts);
        if (pt.lost || pt.value === null) {
          if (drawing && runLen === 1 && runStartPt) {
            isolatedValidPts.push(runStartPt);
          }
          drawing = false;
          runLen = 0;
          runStartPt = null;
          // Draw loss ticks separately so beginPath cannot erase earlier segments.
          continue;
        }
        const py = yOf(pt.value);
        if (!drawing) {
          ctx.moveTo(px, py);
          drawing = true;
          runLen = 1;
          runStartPt = pt;
        } else {
          ctx.lineTo(px, py);
          runLen += 1;
        }
      }
      if (drawing && runLen === 1 && runStartPt) {
        isolatedValidPts.push(runStartPt);
      }
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = spec.width;
      ctx.setLineDash(spec.dash);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of isolatedValidPts) {
        ctx.beginPath();
        ctx.fillStyle = spec.color;
        ctx.arc(xOf(pt.ts), yOf(pt.value), 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      for (const point of trace) {
        if (!point.lost && point.value !== null) continue;
        const px = xOf(point.ts);
        ctx.moveTo(px, pad.top - 5);
        ctx.lineTo(px, pad.top + 3);
      }
      ctx.strokeStyle = palette.lossTick;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    });

    if (hoverX !== null && hoverX >= pad.left && hoverX <= pad.left + plotW) {
      const targetTs = minTs + ((hoverX - pad.left) / plotW) * spanTs;
      ctx.beginPath();
      ctx.strokeStyle = palette.crosshair;
      ctx.setLineDash([2, 2]);
      ctx.moveTo(hoverX, pad.top);
      ctx.lineTo(hoverX, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const parts = [formatAxisTime(targetTs, spanTs)];
      pingTasks.slice(0, 3).forEach((task, idx) => {
        if (task.points.length === 0) return;
        const best = nearestPoint(task.points, targetTs);
        if (best.lost || best.value === null) {
          parts.push(`${task.name} 丢包`);
        } else {
          const spec = palette.pingSeries[idx % palette.pingSeries.length];
          ctx.beginPath();
          ctx.fillStyle = spec.color;
          ctx.arc(xOf(best.ts), yOf(best.value), 3, 0, Math.PI * 2);
          ctx.fill();
          parts.push(`${task.name} ${Math.round(best.value)}ms`);
        }
      });
      if (readoutEl) readoutEl.textContent = parts.join(" · ");
    }
  };

  renderFrame(null);

  canvas.onpointermove = (ev) => {
    const r = canvas.getBoundingClientRect();
    renderFrame(ev.clientX - r.left);
  };
  canvas.onpointerleave = () => {
    setDefaultReadout();
    renderFrame(null);
  };
}

