/* ==========================================================================
   迎风素笺 (Komari-Windward) — Beaufort Telemetry Engine, Day/Night Feathered
   Sprite Bank & Mouse-Deflected Leeward Wind Canvas Renderer
   ========================================================================== */

import { BEAUFORT_SCALE, HEARTBEAT_DEADZONE_BYTES, POSTURES } from "./constants.js";
import { clamp } from "./utils.js";

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/* --------------------------------------------------------------------------
   1. Beaufort Telemetry Wind Force Calculator (0 ~ 10 Scale)
   -------------------------------------------------------------------------- */
export class BeaufortWindCalculator {
  constructor() {
    this.smoothedIndex = null;
  }

  compute(nodes, overloadThreshold = 85) {
    const totalCount = nodes.length;
    const onlineNodes = nodes.filter((n) => n.status.online);
    const offlineNodes = nodes.filter((n) => n.status.online === false);

    let sumCpu = 0;
    let sumRamPct = 0;
    let cpuCount = 0;
    let ramCount = 0;
    let totalDown = 0;
    let totalUp = 0;
    let effectiveWindBytes = 0;
    const overloadNames = [];

    for (const n of onlineNodes) {
      const st = n.status;
      if (Number.isFinite(st.cpu)) {
        sumCpu += st.cpu;
        cpuCount++;
      }
      if (Number.isFinite(st.ramPct)) {
        sumRamPct += st.ramPct;
        ramCount++;
      }
      totalDown += st.netIn;
      totalUp += st.netOut;

      const nodeSpeed = st.netIn + st.netOut;
      // Filter < 50 KB/s RPC probe heartbeat noise out of wind calculation
      if (nodeSpeed >= HEARTBEAT_DEADZONE_BYTES) {
        effectiveWindBytes += nodeSpeed - HEARTBEAT_DEADZONE_BYTES;
      }

      const isNodeOverload =
        n.cardState === "overload" ||
        (!n.cardState &&
          (st.cpu >= overloadThreshold ||
            st.ramPct >= overloadThreshold ||
            st.diskPct >= overloadThreshold));
      if (isNodeOverload) {
        overloadNames.push(n.meta.name);
      }
    }

    const onlineCount = onlineNodes.length;
    const overloadNodesCount = overloadNames.length;
    const avgCpu = cpuCount ? sumCpu / cpuCount : 0;
    const avgRam = ramCount ? sumRamPct / ramCount : 0;

    // Per-online-node logarithmic normalization (50 KB/s deadzone .. 150 MB/s ~1.2Gbps peak)
    const perNodeEffBytes = onlineCount > 0 ? effectiveWindBytes / onlineCount : 0;
    const maxRefPerNodeBytes = 150 * 1024 * 1024;
    const logRatio =
      perNodeEffBytes <= 0
        ? 0
        : clamp(
            Math.log10(perNodeEffBytes / HEARTBEAT_DEADZONE_BYTES + 1) /
              Math.log10(maxRefPerNodeBytes / HEARTBEAT_DEADZONE_BYTES + 1),
            0,
            1
          );
    const netScore = Math.pow(logRatio, 1.75) * 100;

    const rawIndex =
      onlineCount === 0
        ? 0
        : clamp(Math.max(avgCpu * 0.95, avgCpu * 0.60 + netScore * 0.40, netScore * 0.78), 0, 100);

    if (this.smoothedIndex === null) {
      this.smoothedIndex = rawIndex;
    } else {
      // Exponential damping to smooth 1-tick spikes
      this.smoothedIndex += (rawIndex - this.smoothedIndex) * 0.38;
    }

    const beaufortForce =
      onlineCount === 0 ? 0 : clamp(Math.round((this.smoothedIndex / 100) * 10), 0, 10);
    const scaleEntry = BEAUFORT_SCALE[beaufortForce] || BEAUFORT_SCALE[0];

    // Strictly decouple node disconnection ("风止惊觉") from high-wind gale ("疾风死撑")
    let naturalPose = "normal";
    if (totalCount === 0) {
      naturalPose = "idle";
    } else if (offlineNodes.length > 0) {
      naturalPose = "offline";
    } else if (
      beaufortForce >= 7 ||
      avgCpu >= 75 ||
      (overloadNodesCount >= 2 && avgCpu >= 58) ||
      (onlineCount === 1 && overloadNodesCount === 1)
    ) {
      naturalPose = "gale";
    } else if (beaufortForce <= 2 && avgCpu < 15 && overloadNodesCount === 0) {
      naturalPose = "idle";
    } else {
      naturalPose = "normal";
    }

    return {
      totalCount,
      onlineCount,
      offlineCount: offlineNodes.length,
      offlineNames: offlineNodes.map((n) => n.meta.name),
      overloadCount: overloadNodesCount,
      overloadNames,
      avgCpu: cpuCount ? avgCpu : null,
      avgRam: ramCount ? avgRam : null,
      totalDown: onlineNodes.some((n) => n.status.netIn !== null) ? totalDown : null,
      totalUp: onlineNodes.some((n) => n.status.netOut !== null) ? totalUp : null,
      effectiveWindBytes,
      beaufortForce,
      windCode: scaleEntry.code,
      windName: offlineNodes.length > 0 && onlineCount === 0 ? "断风静默" : scaleEntry.name,
      naturalPose
    };
  }
}

/* --------------------------------------------------------------------------
   2. Day (Sumi Ink) & Night (Silver Chalk) Alpha-Feathered Sprite Bank
   -------------------------------------------------------------------------- */
export class SpriteBank {
  constructor() {
    this.day = {};
    this.night = {};
  }

  async loadAll() {
    const keys = Object.keys(POSTURES);
    await Promise.all(keys.map((k) => this.loadPose(k, POSTURES[k].src)));
  }

  loadPose(poseKey, url) {
    return new Promise((resolve) => {
      const img = new Image();
      const resolvedUrl =
        typeof window !== "undefined" &&
        window.location?.protocol === "file:" &&
        url.startsWith("/assets/")
          ? `.${url}`
          : url;
      const finish = (ok) => {
        clearTimeout(timer);
        img.onload = img.onerror = null;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 10000);
      img.onload = () => {
        try {
          this.preparePose(poseKey, img);
          finish(true);
        } catch (error) {
          console.warn("无法绘制姿态", poseKey, error.name);
          finish(false);
        }
      };
      img.onerror = () => finish(false);
      img.src = resolvedUrl;
    });
  }

  preparePose(poseKey, img) {
    const targetW = 640;
    const targetH = Math.round((img.height / img.width) * targetW) || 480;

    const dayCv = document.createElement("canvas");
    dayCv.width = targetW;
    dayCv.height = targetH;
    const dayCtx = dayCv.getContext("2d", { willReadFrequently: true });
    dayCtx.drawImage(img, 0, 0, targetW, targetH);

    const nightCv = document.createElement("canvas");
    nightCv.width = targetW;
    nightCv.height = targetH;
    const nightCtx = nightCv.getContext("2d");

    const leftFullX = poseKey === "idle" || poseKey === "offline" ? 0.088 : 0.155;

    try {
      const dayData = dayCtx.getImageData(0, 0, targetW, targetH);
      const nightData = nightCtx.createImageData(targetW, targetH);
      const dd = dayData.data;
      const nd = nightData.data;

      for (let y = 0; y < targetH; y++) {
        const yf = y / targetH;
        const fyTop = smoothstep(0.012, 0.165, yf);
        const fyBot = 1 - smoothstep(0.942, 0.994, yf);
        const fy = fyTop * fyBot;

        for (let x = 0; x < targetW; x++) {
          const xf = x / targetW;
          const fxLeft = smoothstep(0.008, leftFullX, xf);
          const fxRight = 1 - smoothstep(0.56, 0.988, xf);
          const feather = fxLeft * fxRight * fy;

          const idx = (y * targetW + x) * 4;
          const lum = (0.299 * dd[idx] + 0.587 * dd[idx + 1] + 0.114 * dd[idx + 2]) / 255;

          if (lum >= 0.945 || feather <= 0.004) {
            dd[idx + 3] = 0;
            nd[idx + 3] = 0;
          } else {
            const rawInk = Math.min(1, Math.max(0, (0.945 - lum) / (0.945 - 0.08)));
            const alphaByte = Math.round(Math.pow(rawInk, 0.86) * feather * 255);

            // Day: Pure neutral Sumi Ink (R===G===B===20 -> 0 chromatic spread)
            dd[idx] = 20;
            dd[idx + 1] = 20;
            dd[idx + 2] = 20;
            dd[idx + 3] = alphaByte;

            // Night ("夜岚银墨"): Pure neutral Silver-Chalk Ink (R===G===B===242 -> 0 chromatic spread)
            nd[idx] = 242;
            nd[idx + 1] = 242;
            nd[idx + 2] = 242;
            nd[idx + 3] = alphaByte;
          }
        }
      }

      dayCtx.putImageData(dayData, 0, 0);
      nightCtx.putImageData(nightData, 0, 0);
      dayCv.__usedAlphaExtraction = true;
      nightCv.__usedAlphaExtraction = true;
    } catch {
      // Direct file:// fallback
      nightCtx.drawImage(img, 0, 0, targetW, targetH);
      dayCv.__usedAlphaExtraction = false;
      nightCv.__usedAlphaExtraction = false;
    }

    this.day[poseKey] = dayCv;
    this.night[poseKey] = nightCv;
  }

  draw(canvasEl, poseKey, isDark = false) {
    if (!canvasEl) return;
    const bank = isDark ? this.night : this.day;
    const sprite = bank[poseKey] || bank.normal;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    if (sprite) {
      canvasEl.classList.toggle("multiply-fallback", !sprite.__usedAlphaExtraction);
      ctx.drawImage(sprite, 0, 0, canvasEl.width, canvasEl.height);
    }
  }
}

/* --------------------------------------------------------------------------
   3. Mouse-Deflected Leeward Wind Streamlines & Willow-Leaf Renderer
   -------------------------------------------------------------------------- */
export class SketchWindRenderer {
  constructor(canvasId, anchorId, getContextStateFn) {
    this.canvas = document.getElementById(canvasId);
    this.anchorId = anchorId;
    this.getState = getContextStateFn;
    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.t = 12.5;
    this.w = 0;
    this.h = 0;
    this.anchorBox = null;
    this.pointer = { x: -999, y: -999, active: false, strength: 0 };
    this.leaves = Array.from({ length: 18 }, (_, i) => ({
      seed: i * 1.73,
      xFrac: (i * 0.19 + 0.12) % 0.92,
      yFrac: 0.16 + ((i * 0.29) % 0.68),
      size: 6.4 + (i % 4) * 2.1
    }));

    this.bindPointerDeflection();
  }

  bindPointerDeflection() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const host = this.canvas.parentElement;
    host.addEventListener("pointermove", (ev) => {
      const rect = host.getBoundingClientRect();
      this.pointer.x = ev.clientX - rect.left;
      this.pointer.y = ev.clientY - rect.top;
      this.pointer.active = true;
    });
    host.addEventListener("pointerleave", () => {
      this.pointer.active = false;
    });
  }

  resize() {
    if (!this.canvas || !this.canvas.parentElement || !this.ctx) return;
    const parentRect = this.canvas.parentElement.getBoundingClientRect();
    if (parentRect.width > 0 && parentRect.height > 0) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(parentRect.width * dpr);
      this.canvas.height = Math.round(parentRect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.w = parentRect.width;
      this.h = parentRect.height;

      const anchorEl = this.anchorId ? document.getElementById(this.anchorId) : null;
      if (anchorEl) {
        const ar = anchorEl.getBoundingClientRect();
        if (ar.width > 0 && ar.height > 0) {
          this.anchorBox = {
            left: ar.left - parentRect.left,
            top: ar.top - parentRect.top,
            width: ar.width,
            height: ar.height
          };
        }
      }
    }
  }

  resolveWindProfile(st) {
    const poseKey = st.pose || "normal";
    const gear = st.windGear || "telemetry";

    if (poseKey === "offline") {
      return { lines: 6, leaves: 7, speed: gear === "static" ? 0 : 0.45, amp: 14.5, falling: true };
    }
    if (gear === "calm") {
      return { lines: 7, leaves: 4, speed: 0.68, amp: 11.5, falling: false };
    }
    if (gear === "static") {
      return { lines: 8, leaves: 5, speed: 0, amp: 10.0, falling: false };
    }
    if (poseKey === "happy") {
      return { lines: 12, leaves: 10, speed: 1.75, amp: 11.5, falling: false };
    }

    const bf = BEAUFORT_SCALE[clamp(st.beaufortForce ?? 4, 0, 10)] || BEAUFORT_SCALE[4];
    return {
      lines: bf.lines,
      leaves: bf.leaves,
      speed: bf.speed,
      amp: bf.amp,
      falling: false
    };
  }

  computeDeflectionOffset(px, py) {
    if (this.pointer.strength <= 0.01) return 0;
    const dx = px - this.pointer.x;
    const dy = py - this.pointer.y;
    const dist = Math.hypot(dx, dy);
    const radius = 118;
    if (dist >= radius) return 0;
    const falloff = 1 - dist / radius;
    const sign = dy >= 0 ? 1 : -1;
    return sign * falloff * falloff * 24 * this.pointer.strength;
  }

  step(dt) {
    if (!this.ctx || !this.w || !this.h) return;
    const st = this.getState();
    const wp = this.resolveWindProfile(st);

    const targetPtr = this.pointer.active && st.windGear !== "static" ? 1 : 0;
    this.pointer.strength += (targetPtr - this.pointer.strength) * Math.min(1, dt * 8);

    this.t += dt * wp.speed;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);

    const ab = this.anchorBox || {
      left: 0,
      top: this.h * 0.12,
      width: Math.min(278, this.w * 0.35),
      height: this.h * 0.76
    };

    // Wind originates strictly from the creature's open back — never crosses its face!
    const backOriginX = ab.left + ab.width * 0.48;
    const backTopY = ab.top + ab.height * 0.20;
    const backSpanH = ab.height * 0.66;
    const maxRightSpan = Math.max(110, this.w - backOriginX - 12);

    const inkRgb = st.isDark ? "242, 242, 242" : "20, 20, 20";
    const peakAlpha = st.pose === "gale" ? (st.isDark ? 0.30 : 0.25) : st.isDark ? 0.21 : 0.17;

    for (let i = 0; i < wp.lines; i++) {
      const yBase = backTopY + (i / Math.max(1, wp.lines - 1)) * backSpanH;
      const phase = this.t * 1.45 + i * 0.85;
      const x0 = backOriginX + ((i * 23) % 52);
      const len = wp.falling
        ? Math.min(maxRightSpan, 90 + (i % 3) * 34)
        : Math.min(maxRightSpan, maxRightSpan * (0.52 + ((i * 17) % 35) * 0.013));

      ctx.beginPath();
      const segs = 20;
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const px = x0 + u * len;
        const wave = Math.sin(u * 4.5 - phase) * wp.amp * (0.25 + u * 0.75);
        let py = yBase + wave + (wp.falling ? u * u * 24 : -u * 5);
        py += this.computeDeflectionOffset(px, py) * u;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }

      const grad = ctx.createLinearGradient(x0, yBase, x0 + len, yBase);
      grad.addColorStop(0, `rgba(${inkRgb}, 0.02)`);
      grad.addColorStop(0.16, `rgba(${inkRgb}, ${peakAlpha})`);
      grad.addColorStop(0.75, `rgba(${inkRgb}, ${(peakAlpha * 0.6).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${inkRgb}, 0)`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = i % 3 === 0 ? 1.15 : 0.74;
      ctx.stroke();
    }

    // Drifting willow leaves
    for (let i = 0; i < wp.leaves; i++) {
      const lf = this.leaves[i];
      let lx;
      let ly;
      let angle;
      if (wp.falling) {
        lx =
          backOriginX +
          18 +
          ((lf.xFrac * 180) % Math.min(220, maxRightSpan)) +
          Math.sin(this.t + lf.seed) * 9;
        ly = backTopY + (((lf.yFrac + this.t * 0.08) % 0.88) * backSpanH);
        angle = 0.7 + Math.sin(this.t * 1.5 + lf.seed) * 0.4;
      } else {
        const travel = (lf.xFrac + this.t * 0.08 * (0.8 + (i % 3) * 0.18)) % 0.94;
        lx = backOriginX + 24 + travel * Math.max(40, maxRightSpan - 28);
        ly = backTopY + lf.yFrac * backSpanH + Math.sin(travel * 8 + lf.seed) * wp.amp;
        ly += this.computeDeflectionOffset(lx, ly);
        angle = (st.pose === "gale" ? -0.05 : -0.14) + Math.sin(this.t * 2 + lf.seed) * 0.18;
      }

      const fadeOut = smoothstep(this.w - 16, this.w - 92, lx);
      if (fadeOut <= 0.02) continue;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle);
      ctx.beginPath();
      const sz = lf.size;
      ctx.moveTo(-sz, 0);
      ctx.quadraticCurveTo(0, -sz * 0.46, sz, 0);
      ctx.quadraticCurveTo(0, sz * 0.42, -sz, 0);
      ctx.moveTo(-sz * 0.85, 0);
      ctx.lineTo(sz * 0.85, 0);

      const isCinnabarLeaf = st.scheme === "a" && wp.falling && i === 0;
      const cinnabarRgb = st.isDark ? "226, 90, 79" : "192, 54, 44";
      ctx.strokeStyle = isCinnabarLeaf
        ? `rgba(${cinnabarRgb}, ${(0.82 * fadeOut).toFixed(2)})`
        : `rgba(${inkRgb}, ${(0.52 * fadeOut).toFixed(2)})`;
      ctx.lineWidth = 1.05;
      ctx.stroke();
      ctx.restore();
    }
  }
}
