/* ==========================================================================
   迎风素笺 (Komari-Windward) — Pure Telemetry & Formatting Utilities
   ========================================================================== */

export function escapeHtml(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function formatBytes(bytes, decimals = 1) {
  if (bytes == null) return "--";
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return "0 B";
  if (b < 1) return `${b.toFixed(decimals)} B`;
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
  const idx = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024))));
  const scaled = b / Math.pow(1024, idx);
  const prec = idx === 0 ? 0 : scaled >= 100 ? 0 : decimals;
  return `${scaled.toFixed(prec)} ${units[idx]}`;
}

export function formatSpeedParts(bytesPerSec) {
  if (bytesPerSec == null) return { num: "--", unit: "B/s", full: "--" };
  const b = Number(bytesPerSec);
  if (!Number.isFinite(b) || b <= 0) {
    return { num: "0", unit: "B/s", full: "0 B/s" };
  }
  if (b < 1) {
    const num = b >= 0.05 ? b.toFixed(1) : "0";
    return { num, unit: "B/s", full: `${num} B/s` };
  }
  const units = ["B/s", "KB/s", "MB/s", "GB/s", "TB/s", "PB/s"];
  const idx = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024))));
  const scaled = b / Math.pow(1024, idx);
  const prec = idx === 0 ? 0 : scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  const num = scaled.toFixed(prec);
  const unit = units[idx];
  return { num, unit, full: `${num} ${unit}` };
}

export function formatSpeed(bytesPerSec) {
  return formatSpeedParts(bytesPerSec).full;
}

export function formatUptime(seconds) {
  const s = Math.floor(Number(seconds) || 0);
  if (s <= 0) return "--";
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分`;
  return `${Math.max(1, mins)} 分钟`;
}

export function formatRelativeAgo(tsOrIso, nowMs = Date.now()) {
  if (!tsOrIso) return "心跳时间未知";
  const parsed = typeof tsOrIso === "number"
    ? (tsOrIso < 1e12 ? tsOrIso * 1000 : tsOrIso)
    : Date.parse(tsOrIso);
  if (!Number.isFinite(parsed) || parsed <= 0) return "心跳时间未知";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return `${diffSec}s 前`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ${diffSec % 60}s 前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ${Math.floor((diffSec % 3600) / 60)}m 前`;
  return `${Math.floor(diffSec / 86400)}d 前`;
}

/**
 * Strictly calculates accounted traffic based on Komari's traffic_limit_type:
 * - "sum" (default): net_total_up + net_total_down
 * - "max": Math.max(net_total_up, net_total_down)
 * - "min": Math.min(net_total_up, net_total_down)
 * - "up": net_total_up
 * - "down": net_total_down
 */
export function calculateAccountedTraffic(netTotalUp, netTotalDown, limitType = "sum") {
  const up = netTotalUp == null ? null : Math.max(0, Number(netTotalUp) || 0);
  const down = netTotalDown == null ? null : Math.max(0, Number(netTotalDown) || 0);
  const partial = up === null || down === null;
  const mode = String(limitType || "sum").trim().toLowerCase();
  switch (mode) {
    case "max":
      return { used: partial ? null : Math.max(up, down), mode: "max", label: "双向取大" };
    case "min":
      return { used: partial ? null : Math.min(up, down), mode: "min", label: "双向取小" };
    case "up":
      return { used: up, mode: "up", label: "仅计上行" };
    case "down":
      return { used: down, mode: "down", label: "仅计下行" };
    case "sum":
    default:
      return { used: partial ? null : up + down, mode: "sum", label: "双向总和" };
  }
}

export function computeExpiryInfo(node, nowMs = Date.now()) {
  const rawExp = node?.expired_at;
  let hasExpiry = false;
  let expMs = Infinity;
  let isExpiringSoon = false;
  let isExpired = false;
  let expiryText = "";

  if (rawExp) {
    const parsed = typeof rawExp === "number"
      ? (rawExp < 1e12 ? rawExp * 1000 : rawExp)
      : Date.parse(String(rawExp));
    // Ignore Go zero-time ("0001-01-01...") or epoch <= 1971
    if (Number.isFinite(parsed) && parsed > 31536000000) {
      hasExpiry = true;
      expMs = parsed;
      const delta = parsed - nowMs;
      isExpired = delta <= 0;
      isExpiringSoon = delta <= 7 * 86400000;
      if (isExpired) {
        const days = Math.floor(-delta / 86400000);
        expiryText = days ? `已逾期 ${days} 天` : "已到期";
      } else if (new Date(parsed).toDateString() === new Date(nowMs).toDateString()) {
        expiryText = "今日到期";
      } else {
        expiryText = `剩 ${Math.ceil(delta / 86400000)} 天`;
      }
    }
  }

  let billingText = "";
  const price = Number(node?.price);
  if (Number.isFinite(price) && price > 0) {
    const currency = String(node?.currency || "¥").trim();
    const cycle = Number(node?.billing_cycle) || 0;
    let cycleUnit = "";
    if (cycle >= 360 && cycle <= 370) cycleUnit = "/年";
    else if (cycle >= 88 && cycle <= 95) cycleUnit = "/季";
    else if (cycle >= 28 && cycle <= 32) cycleUnit = "/月";
    else if (cycle > 0) cycleUnit = `/${cycle}d`;
    billingText = `${currency}${price}${cycleUnit}`;
  } else if (price === -1) {
    billingText = "免费";
  }

  return {
    hasExpiry,
    expMs,
    isExpiringSoon,
    isExpired,
    expiryText,
    billingText
  };
}

/**
 * Converts Unicode Regional Indicator Flag Emojis (e.g. "🇭🇰" -> "HK")
 * or standard region codes/names into clean compact tags.
 */
export function parseRegionDisplay(regionRaw) {
  const raw = String(regionRaw || "").trim();
  if (!raw) return { code: "UN", label: "未分区" };

  // Decode Unicode Regional Indicator Symbols (U+1F1E6..U+1F1FF -> A..Z)
  const codePoints = Array.from(raw);
  if (
    codePoints.length >= 2 &&
    codePoints[0].codePointAt(0) >= 0x1f1e6 &&
    codePoints[0].codePointAt(0) <= 0x1f1ff &&
    codePoints[1].codePointAt(0) >= 0x1f1e6 &&
    codePoints[1].codePointAt(0) <= 0x1f1ff
  ) {
    const iso =
      String.fromCharCode(codePoints[0].codePointAt(0) - 0x1f1e6 + 65) +
      String.fromCharCode(codePoints[1].codePointAt(0) - 0x1f1e6 + 65);
    return { code: iso, label: `${raw} ${iso}` };
  }

  const upper = raw.toUpperCase();
  if (/^[A-Z]{2,4}$/.test(upper)) {
    return { code: upper, label: upper };
  }
  return { code: raw.slice(0, 4), label: raw };
}

export function parseTagsList(tagsField) {
  if (!tagsField) return [];
  if (Array.isArray(tagsField)) {
    return Array.from(new Set(tagsField.map((t) => String(t).trim()).filter(Boolean)));
  }
  const str = String(tagsField).trim();
  if (!str) return [];
  const sep = str.includes(";") ? ";" : ",";
  return Array.from(new Set(str.split(sep).map((t) => t.trim()).filter(Boolean)));
}

/**
 * Filters out internal Komari GFW diagnostic tasks like "[Komari GFW: ...]"
 */
export function isInternalGfwPingTask(taskName) {
  if (!taskName) return false;
  const s = String(taskName).trim();
  return /\[?\s*komari\s+gfw\s*:/i.test(s);
}

/* --------------------------------------------------------------------------
   Managed Theme Settings Normalizers (komari-theme.json -> Runtime State)
   -------------------------------------------------------------------------- */
export function normalizeColorScheme(val) {
  const s = String(val || "").trim().toLowerCase();
  if (
    s === "b" ||
    s === "scheme_b" ||
    s === "manga" ||
    s.includes("纯墨") ||
    s.includes("scheme b") ||
    s.includes("黑白")
  ) {
    return "b";
  }
  return "a";
}

export function normalizeAppearanceSetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "dark" || s.includes("夜岚") || s.includes("dark")) return "dark";
  if (s === "light" || s.includes("素笺晴风") || s.includes("light")) return "light";
  return "auto";
}

export function normalizeWindGear(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "static" || s.includes("定格") || s.includes("static")) return "static";
  if (s === "calm" || s.includes("静谧") || s.includes("微风") || s.includes("calm")) return "calm";
  return "telemetry";
}

export function normalizeLayoutSetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "table" || s === "list" || s.includes("表格") || s.includes("账本") || s.includes("table")) {
    return "table";
  }
  return "grid";
}

export function parseBooleanSetting(val, fallback = false) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  return fallback;
}

export function normalizeSortBySetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "cpu" || s.includes("算力") || s.includes("cpu")) return "cpu";
  if (s === "speed" || s.includes("网速") || s.includes("speed")) return "speed";
  if (s === "expiry" || s.includes("到期") || s.includes("expiry")) return "expiry";
  return "weight";
}
