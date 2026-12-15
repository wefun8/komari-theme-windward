/*! 迎风素笺 (Komari-Windward) v1.0.0 */
(function () {
  "use strict";

/* === Module: constants.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Constants, Beaufort Wind Table & 5 Postures
   ========================================================================== */
const BEAUFORT_SCALE = [
  { code: "F0", name: "烟直风静", lines: 3, leaves: 1, speed: 0.32, amp: 14 },
  { code: "F1", name: "软风微漾", lines: 5, leaves: 3, speed: 0.52, amp: 13 },
  { code: "F2", name: "轻风拂面", lines: 7, leaves: 4, speed: 0.78, amp: 12 },
  { code: "F3", name: "微风扶柳", lines: 9, leaves: 6, speed: 1.08, amp: 10.5 },
  { code: "F4", name: "和风徐来", lines: 11, leaves: 8, speed: 1.42, amp: 9.5 },
  { code: "F5", name: "清风舒卷", lines: 13, leaves: 10, speed: 1.82, amp: 8.2 },
  { code: "F6", name: "强风振叶", lines: 15, leaves: 12, speed: 2.30, amp: 6.8 },
  { code: "F7", name: "疾风劲吹", lines: 17, leaves: 13, speed: 2.85, amp: 5.2 },
  { code: "F8", name: "大风呼啸", lines: 19, leaves: 14, speed: 3.35, amp: 4.2 },
  { code: "F9", name: "烈风破云", lines: 21, leaves: 15, speed: 3.85, amp: 3.4 },
  { code: "F10", name: "狂风骤起", lines: 23, leaves: 16, speed: 4.35, amp: 2.8 }
];
const POSTURES = {
  idle: {
    src: "/assets/pose-idle.jpg",
    name: "软风酣眠",
    sealA: "闲适",
    sealB: "IDLE",
    isAlert: false
  },
  normal: {
    src: "/assets/pose-normal.jpg",
    name: "清风守望",
    sealA: "稳态",
    sealB: "STEADY",
    isAlert: false
  },
  gale: {
    src: "/assets/pose-gale.jpg",
    name: "疾风死撑",
    sealA: "高压",
    sealB: "GALE!!",
    isAlert: true
  },
  offline: {
    src: "/assets/pose-offline.jpg",
    name: "风止惊觉",
    sealA: "失联",
    sealB: "LOST?",
    isAlert: true
  },
  happy: {
    src: "/assets/pose-happy.jpg",
    name: "拍肚展颜",
    sealA: "报喜",
    sealB: "SMILE",
    isAlert: false
  }
};
const DEFAULT_MANAGED_SETTINGS = {
  colorScheme: "a",
  defaultAppearance: "auto",
  allowVisitorSchemeSwitch: true,
  brandSealText: "风",
  customSubtitle: "",
  windMotionLevel: "telemetry",
  pollingIntervalSec: 2,
  overloadThreshold: 85,
  enableLoadingScreen: true,
  customMascotQuotes: "",
  defaultLayout: "grid",
  defaultSortBy: "weight",
  showBillingAndQuota: true,
  showAdminEntry: true
};

// 50 KB/s per-node heartbeat dead-zone threshold for Beaufort wind telemetry
const HEARTBEAT_DEADZONE_BYTES = 50 * 1024;


/* === Module: utils.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Pure Telemetry & Formatting Utilities
   ========================================================================== */
function escapeHtml(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
function formatBytes(bytes, decimals = 1) {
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
function formatSpeedParts(bytesPerSec) {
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
function formatSpeed(bytesPerSec) {
  return formatSpeedParts(bytesPerSec).full;
}
function formatUptime(seconds) {
  const s = Math.floor(Number(seconds) || 0);
  if (s <= 0) return "--";
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分`;
  return `${Math.max(1, mins)} 分钟`;
}
function formatRelativeAgo(tsOrIso, nowMs = Date.now()) {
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
function calculateAccountedTraffic(netTotalUp, netTotalDown, limitType = "sum") {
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
function computeExpiryInfo(node, nowMs = Date.now()) {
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
function parseRegionDisplay(regionRaw) {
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
function parseTagsList(tagsField) {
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
function isInternalGfwPingTask(taskName) {
  if (!taskName) return false;
  const s = String(taskName).trim();
  return /\[?\s*komari\s+gfw\s*:/i.test(s);
}

/* --------------------------------------------------------------------------
   Managed Theme Settings Normalizers (komari-theme.json -> Runtime State)
   -------------------------------------------------------------------------- */
function normalizeColorScheme(val) {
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
function normalizeAppearanceSetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "dark" || s.includes("夜岚") || s.includes("dark")) return "dark";
  if (s === "light" || s.includes("素笺晴风") || s.includes("light")) return "light";
  return "auto";
}
function normalizeWindGear(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "static" || s.includes("定格") || s.includes("static")) return "static";
  if (s === "calm" || s.includes("静谧") || s.includes("微风") || s.includes("calm")) return "calm";
  return "telemetry";
}
function normalizeLayoutSetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "table" || s === "list" || s.includes("表格") || s.includes("账本") || s.includes("table")) {
    return "table";
  }
  return "grid";
}
function parseBooleanSetting(val, fallback = false) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  return fallback;
}
function normalizeSortBySetting(val) {
  const s = String(val || "").trim().toLowerCase();
  if (s === "cpu" || s.includes("算力") || s.includes("cpu")) return "cpu";
  if (s === "speed" || s.includes("网速") || s.includes("speed")) return "speed";
  if (s === "expiry" || s.includes("到期") || s.includes("expiry")) return "expiry";
  return "weight";
}


/* === Module: rpc-client.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Real Komari REST + JSON-RPC 2.0 Dual Client
   Supports:
   - GET /api/public, GET /api/me, POST /api/login, GET /api/oauth
   - WS(S) /api/rpc2 primary streaming + POST /api/rpc2 automatic HTTP fallback
   - Separate 1.0.5-fix1 adapter (REST and WS /api/clients) and 1.2.6 RPC2
   ========================================================================== */
class RpcError extends Error {
  constructor(message, code = 0, httpStatus = 0, extra = {}) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.requires2fa = Boolean(extra.requires2fa);
  }

  get isAuthError() {
    return (
      this.httpStatus === 401 ||
      this.httpStatus === 403 ||
      this.code === 401 ||
      this.code === -32001 ||
      this.code === -32040 ||
      this.code === -32041 ||
      /unauthoriz|not logged in|login required|please login first|private_site|permission denied/i.test(
        this.message
      )
    );
  }

  get isMethodNotFound() {
    return this.code === -32601 || this.code === -32050;
  }
}
class KomariRpcClient {
  constructor(options = {}) {
    this.baseUrl = options.baseUrl || "";
    this.legacy = Boolean(options.legacy);
    this.forceHttp = Boolean(options.forceHttp) && !this.legacy;
    this.ws = null;
    this.wsConnecting = null;
    this.nextId = 1;
    this.pending = new Map();
    this.transport = "init"; // "ws" | "http" | "legacy" | "offline"
    this.lastWsRetryAt = 0;
    this.unsupportedMethods = new Map();
    this.onTransportChange = options.onTransportChange || (() => {});
  }

  setTransport(next) {
    if (this.transport !== next) {
      this.transport = next;
      this.onTransportChange(next);
    }
  }

  /* ------------------------------------------------------------------------
     1. Core Komari REST Bootstrap & Authentication Endpoints
     ------------------------------------------------------------------------ */
  async fetchJson(path, init = {}, timeoutMs = 6000) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (init.signal?.aborted) abort();
    init.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        credentials: "include",
        ...init,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(init.headers || {})
        }
      });

      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (!res.ok) {
        const msg = (json && (json.message || json.error?.message || json.error)) || `HTTP ${res.status}`;
        const requires2fa =
          Boolean(json?.requires_2fa) || /2fa code is required/i.test(String(msg));
        throw new RpcError(String(msg), json?.error?.code || res.status, res.status, {
          requires2fa
        });
      }
      if (!json || typeof json !== "object") throw new RpcError("服务器未返回有效 JSON");
      return json;
    } finally {
      init.signal?.removeEventListener("abort", abort);
      clearTimeout(timer);
    }
  }

  async fetchPublicSettings() {
    const raw = await this.fetchJson("/api/public", { method: "GET" });
    const settings = "data" in raw ? raw.data : raw;
    if (raw.status === "error" || !settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new RpcError("站点配置响应无效");
    }
    return settings;
  }

  async fetchMe() {
    try {
      const raw = await this.fetchJson("/api/me", { method: "GET" });
      if (raw && typeof raw === "object" && raw.data && typeof raw.data === "object") {
        return raw.data;
      }
      return raw;
    } catch (err) {
      if (err.isAuthError) return { logged_in: false };
      throw err;
    }
  }

  async login({ username, password, code2fa = "" }) {
    const payload = { username, password };
    if (code2fa && String(code2fa).trim()) {
      payload["2fa_code"] = String(code2fa).trim();
    }
    const raw = await this.fetchJson("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (raw.status !== "success" && raw.status !== 200) {
      throw new RpcError(raw.message || "登录验证未通过", 401, 401, {
        requires2fa: Boolean(raw.requires_2fa)
      });
    }
    // Reset any pre-login anonymous WebSocket because Komari binds principal once at WS upgrade time
    this.close();
    this.lastWsRetryAt = 0;
    return raw;
  }

  /* ------------------------------------------------------------------------
     2. WebSocket /api/rpc2 Connection + Automatic HTTP POST /api/rpc2 Fallback
     ------------------------------------------------------------------------ */
  canAttemptWebSocket() {
    if (this.forceHttp) return false;
    if (typeof WebSocket === "undefined") return false;
    const proto = window.location.protocol;
    return proto === "http:" || proto === "https:";
  }

  async ensureWebSocket(timeoutMs = 2200) {
    if (!this.canAttemptWebSocket()) return false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return true;
    if (this.wsConnecting) return this.wsConnecting;

    const now = Date.now();
    if (this.transport === "http" && now - this.lastWsRetryAt < 15000) {
      return false;
    }
    this.lastWsRetryAt = now;

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const path = this.legacy ? "/api/clients" : "/api/rpc2";
    let sock;
    try {
      sock = new WebSocket(`${proto}//${window.location.host}${path}`);
    } catch {
      return false; // The caller can still use HTTP.
    }
    this.ws = sock;
    this.wsConnecting = new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.ws === sock) this.close();
      }, timeoutMs);
      this.finishHandshake = (ok) => {
        clearTimeout(timer);
        this.wsConnecting = null;
        this.finishHandshake = null;
        resolve(ok);
      };
      sock.addEventListener("open", () => {
        if (this.ws !== sock) return;
        this.unsupportedMethods.clear();
        this.finishHandshake(true);
      });
      sock.addEventListener("message", (event) => {
        if (this.ws !== sock) return;
        try {
          this.handleRpcMessage(JSON.parse(event.data));
        } catch {
          this.close(); // Malformed frame. Reject this socket's pending reads.
        }
      });
      const disconnect = () => {
        if (this.ws === sock) this.close();
      };
      sock.addEventListener("error", disconnect);
      sock.addEventListener("close", disconnect);
    });
    return this.wsConnecting;
  }

  handleRpcMessage(msg) {
    const id = this.legacy ? "latest" : msg?.id;
    const entry = this.pending.get(id);
    if (!entry) return;
    if (this.legacy) {
      if (msg?.status !== "success" || !Array.isArray(msg.data?.online) || !msg.data.data) {
        entry.reject(new RpcError("旧版状态响应无效"));
        return;
      }
      const online = new Set(msg.data.online);
      const map = normalizeStatusMap(msg.data.data);
      for (const [uuid, status] of map) map.set(uuid, { ...status, online: online.has(uuid) });
      for (const uuid of online) if (!map.has(uuid)) map.set(uuid, { online: true });
      entry.resolve(map);
    } else if (msg.error) {
      entry.reject(new RpcError(msg.error.message || "RPC 请求失败", msg.error.code));
    } else if (msg.jsonrpc !== "2.0" || !("result" in msg)) {
      entry.reject(new Error("无效 RPC 响应"));
    } else {
      entry.resolve(msg.result);
    }
  }

  callViaWebSocket(method, params = {}, timeoutMs = 4500, signal) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("__WS_DROPPED__"));
        return;
      }
      const id = this.legacy ? "latest" : this.nextId++;
      if (this.pending.has(id)) {
        reject(new Error("重复的旧版状态请求"));
        return;
      }
      const settle = (fn, value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        this.pending.delete(id);
        fn(value);
      };
      const abort = () => settle(reject, new DOMException("请求已取消", "AbortError"));
      const timer = setTimeout(() => {
        settle(reject, new Error("__WS_TIMEOUT__"));
        this.close();
      }, timeoutMs);
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      this.pending.set(id, {
        resolve: (value) => settle(resolve, value),
        reject: (err) => settle(reject, err)
      });
      try {
        this.ws.send(this.legacy ? "get" : JSON.stringify({ jsonrpc: "2.0", method, params, id }));
      } catch (err) {
        settle(reject, err);
      }
    });
  }

  async callViaHttpPost(method, params = {}, timeoutMs = 6000, signal) {
    const id = this.nextId++;
    const json = await this.fetchJson(
      "/api/rpc2",
      {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method,
          params,
          id
        })
      },
      timeoutMs
    );
    if (json.jsonrpc !== "2.0" || json.id !== id) throw new RpcError("无效 RPC 响应");
    if (json.error) {
      throw new RpcError(
        json.error.message || JSON.stringify(json.error),
        json.error.code || -32000,
        0
      );
    }
    if (!("result" in json)) {
      throw new RpcError("无效 RPC 响应");
    }
    if (method === "common:getNodesLatestStatus") this.setTransport("http");
    return json.result;
  }

  async call(method, params = {}, timeoutMs = 5000, signal) {
    if (this.legacy || this.unsupportedMethods.get(method) > Date.now()) {
      throw new RpcError(`Unsupported method: ${method}`, -32601);
    }
    try {
      const ready = await this.ensureWebSocket();
      if (signal?.aborted) throw new DOMException("请求已取消", "AbortError");
      if (ready) {
        try {
          const result = await this.callViaWebSocket(method, params, timeoutMs, signal);
          if (method === "common:getNodesLatestStatus") this.setTransport("ws");
          return result;
        } catch (err) {
          if (err instanceof RpcError || signal?.aborted) throw err;
        }
      }
      return await this.callViaHttpPost(method, params, timeoutMs, signal);
    } catch (err) {
      if (err.isMethodNotFound) this.unsupportedMethods.set(method, Date.now() + 60000);
      throw err;
    }
  }

  close() {
    const sock = this.ws;
    this.ws = null;
    this.finishHandshake?.(false);
    for (const entry of this.pending.values()) entry.reject(new Error("__WS_DROPPED__"));
    this.unsupportedMethods.clear();
    if (sock && sock.readyState < 2) sock.close();
  }

  /* ------------------------------------------------------------------------
     3. High-Level Normalized Komari Data Queries
     ------------------------------------------------------------------------ */
  async getNodesInformation() {
    let raw = null;
    try {
      raw = await this.call("public:getNodesInformation", {});
    } catch (err) {
      if (err instanceof RpcError && err.isAuthError) throw err;
      try {
        raw = await this.call("common:getNodes", {});
      } catch (err2) {
        if (err2 instanceof RpcError && err2.isAuthError) throw err2;
        const rest = await this.fetchJson("/api/nodes", { method: "GET" });
        raw = "data" in rest ? rest.data : rest;
      }
    }
    if (!raw || typeof raw !== "object" || raw.status === "error") {
      throw new RpcError("节点清单响应无效");
    }
    const nodes = normalizeNodesMetaList(raw);
    if (new Set(nodes.map((n) => n.uuid)).size !== nodes.length) throw new RpcError("节点标识重复");
    return nodes;
  }

  async getNodesLatestStatus() {
    if (this.legacy) {
      if (!await this.ensureWebSocket()) throw new RpcError("无法连接旧版实时接口");
      const map = await this.callViaWebSocket("get");
      this.setTransport("legacy");
      return map;
    }
    const raw = await this.call("common:getNodesLatestStatus");
    if (!raw || typeof raw !== "object" || raw.status === "error") {
      throw new RpcError("实时状态响应无效");
    }
    return normalizeStatusMap(raw);
  }

  async getPublicPingOverview() {
    if (this.legacy) return normalizePingOverview([], []); // No public overview endpoint in 1.0.5-fix1.
    let rawTasks = [];
    try {
      const res = await this.call("public:getPublicPingTasks", {});
      rawTasks = Array.isArray(res) ? res : Array.isArray(res?.tasks) ? res.tasks : [];
    } catch {
      try {
        const rest = await this.fetchJson("/api/task/ping", { method: "GET" });
        const arr = rest?.data || rest;
        rawTasks = Array.isArray(arr) ? arr : [];
      } catch {
        rawTasks = [];
      }
    }

    // Strictly filter out internal [Komari GFW: ...] tasks
    const tasks = rawTasks
      .filter((t) => t && !isInternalGfwPingTask(t.name))
      .map((t) => ({
        id: t.id ?? t.task_id,
        name: String(t.name || `线路 #${t.id}`),
        weight: Number(t.weight) || 0,
        clients: Array.isArray(t.clients) ? t.clients : [],
        interval: Number(t.interval) || 60,
        type: String(t.type || "icmp")
      }));

    let statsRaw = null;
    try {
      statsRaw = await this.call("public:getPingMetricStats", { hours: 1 });
    } catch {
      statsRaw = null;
    }

    return normalizePingOverview(tasks, statsRaw);
  }

  // A valid empty response is final. Only try a different contract on failure.
  async historyRequest(methods, path, signal) {
    for (const [method, params] of methods) {
      try {
        const data = await this.call(method, params, 5000, signal);
        return { data, source: "RPC2 · " + method };
      } catch (err) {
        if (signal?.aborted || err.isAuthError) throw err;
      }
    }
    const rest = await this.fetchJson(path, { signal });
    return { data: rest.data ?? rest, source: "REST · " + path.split("?")[0] };
  }

  async getNodeRecentRecords(uuid, nodeMeta = {}, signal) {
    const { data, source } = await this.historyRequest([
      ["public:getClientRecentRecords", { uuid }],
      ["common:getNodeRecentStatus", { uuid }]
    ], `/api/recent/${encodeURIComponent(uuid)}`, signal);
    return { points: normalizeRecentPoints(data, nodeMeta, uuid), source };
  }

  async getNodeHistoricalMetrics(uuid, hours, nodeMeta = {}, signal) {
    const intHours = Math.max(1, Math.round(Number(hours) || 1));
    const metricKeySets = [
      ["cpu.usage", "memory.used", "net.in.rate", "net.out.rate"],
      ["cpu", "ram", "net_in", "net_out"]
    ];
    for (const metricKeys of metricKeySets) {
      try {
        const qm = await this.call("public:queryMetrics", {
          entity_ids: [uuid], metric_keys: metricKeys, hours: intHours,
          max_points: 180, fill_empty: false
        }, 5000, signal);
        const parsed = normalizeQueryMetricsResult(qm, uuid, nodeMeta);
        if (parsed || Array.isArray(qm?.series) || Array.isArray(qm)) {
          return { cpu: [], ram: [], netIn: [], netOut: [], ...parsed, source: "RPC2 · public:queryMetrics (降采样)" };
        }
        break;
      } catch (err) {
        if (signal?.aborted || err.isAuthError) throw err;
        if (err.code !== -32602 || !/unknown metric key/i.test(err.message)) break;
      }
    }
    const { data, source } = await this.historyRequest([
      ["public:getRecordsByUUID", { uuid, load_type: "all", hours: String(intHours) }],
      ["common:getRecords", { type: "load", uuid, hours: intHours, maxCount: 500 }]
    ], `/api/records/load?uuid=${encodeURIComponent(uuid)}&hours=${intHours}`, signal);
    return { ...normalizeLegacyLoadRecords(data, nodeMeta, uuid), source };
  }

  async getNodePingHistory(uuid, hours, publicTasks = [], signal) {
    const intHours = Math.max(1, Math.round(Number(hours) || 1));
    const params = { uuid, hours: String(intHours) };
    const method = "public:getPingRecords";
    try {
      const data = await this.call(method, params, 5000, signal);
      return { tasks: normalizeCombinedPingPayload(data, publicTasks, uuid), source: "RPC2 · " + method };
    } catch (err) {
      if (signal?.aborted || err.isAuthError) throw err;
      // Some older RPC servers require a task id rather than accepting a combined query.
      if (err.code === -32602) {
        const assigned = publicTasks.filter((t) => !isInternalGfwPingTask(t.name) &&
          (!t.clients?.length || t.clients.includes(uuid)));
        const results = await Promise.allSettled(assigned.slice(0, 12).map(async (task) => ({
          task, res: await this.call(method, { ...params, task_id: String(task.id) }, 5000, signal)
        })));
        const failed = results.find((r) => r.status === "rejected" && (signal?.aborted || r.reason.isAuthError));
        if (failed) throw failed.reason;
        const tasks = normalizePerTaskPingResults(results.filter((r) => r.status === "fulfilled").map((r) => r.value), uuid);
        if (tasks.length) return { tasks, source: "RPC2 · " + method };
      }
    }
    const { data, source } = await this.historyRequest([
      ["common:getRecords", { type: "ping", uuid, hours: intHours, maxCount: 1500 }]
    ], `/api/records/ping?uuid=${encodeURIComponent(uuid)}&hours=${intHours}`, signal);
    return { tasks: normalizeCombinedPingPayload(data, publicTasks, uuid), source };
  }
}

/* ==========================================================================
   Schema Normalizers (Compatible across Object-Map & Array & Nested/Flat)
   ========================================================================== */
function normalizeNodesMetaList(raw) {
  if (!raw) return [];
  let entries = [];
  if (Array.isArray(raw)) {
    entries = raw;
  } else if (typeof raw === "object") {
    if (Array.isArray(raw.nodes)) {
      entries = raw.nodes;
    } else {
      entries = Object.entries(raw).map(([key, val]) =>
        val && typeof val === "object" ? { ...val, uuid: val.uuid || key } : null
      );
    }
  }

  if (entries.some((item) => !item || Array.isArray(item) || !(item.uuid || item.id || item.client))) {
    throw new RpcError("节点清单缺少标识");
  }
  return entries
    .filter((item) => !item.hidden)
    .map((n, index) => ({
      uuid: String(n.uuid || n.id || n.client),
      name: String(n.name || n.hostname || `Node-${index + 1}`),
      region: String(n.region || ""),
      group: String(n.group || "").trim(),
      tags: n.tags || "",
      weight: Number.isFinite(Number(n.weight)) ? Number(n.weight) : index,
      os: String(n.os || ""),
      arch: String(n.arch || ""),
      virtualization: String(n.virtualization || ""),
      cpu_name: String(n.cpu_name || ""),
      cpu_cores: Number(n.cpu_cores) || 0,
      mem_total: Number(n.mem_total) || 0,
      swap_total: Number(n.swap_total) || 0,
      disk_total: Number(n.disk_total) || 0,
      traffic_limit: Number(n.traffic_limit) || 0,
      traffic_limit_type: String(n.traffic_limit_type || "sum").toLowerCase(),
      expired_at: n.expired_at || null,
      price: Number.isFinite(Number(n.price)) ? Number(n.price) : 0,
      billing_cycle: Number(n.billing_cycle) || 0,
      currency: String(n.currency || "¥"),
      public_remark: String(n.public_remark || "")
    }));
}

function metricNumber(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function usagePercent(used, total) {
  return used !== null && total > 0 ? Math.min(100, used / total * 100) : null;
}
function normalizeSingleStatus(s, meta = {}) {
  if (!s || typeof s !== "object") s = {};
  const cpuVal = metricNumber(s.cpu?.usage ?? s.cpu);
  const ramUsed = metricNumber(s.ram?.used ?? s.ram);
  const ramTotal = metricNumber(s.ram?.total ?? s.ram_total) || meta.mem_total || 0;
  const swapUsed = metricNumber(s.swap?.used ?? s.swap);
  const swapTotal = metricNumber(s.swap?.total ?? s.swap_total) || meta.swap_total || 0;
  const diskUsed = metricNumber(s.disk?.used ?? s.disk);
  const diskTotal = metricNumber(s.disk?.total ?? s.disk_total) || meta.disk_total || 0;
  const netIn = metricNumber(s.net_in ?? s.network?.down);
  const netOut = metricNumber(s.net_out ?? s.network?.up);
  const netTotalUp = metricNumber(s.net_total_up ?? s.network?.totalUp);
  const netTotalDown = metricNumber(s.net_total_down ?? s.network?.totalDown);
  const load1 = metricNumber(s.load?.load1 ?? s.load);
  const load5 = metricNumber(s.load?.load5 ?? s.load5);
  const load15 = metricNumber(s.load?.load15 ?? s.load15);

  const connectionsUdp = metricNumber(s.connections?.udp ?? s.connections_udp);
  let connections = metricNumber(s.connections?.tcp ?? s.connections_tcp);
  const total = metricNumber(s.connections);
  if (connections === null && total !== null && connectionsUdp !== null && total >= connectionsUdp) {
    connections = total - connectionsUdp;
  }

  const updatedAt = parseTimestampMs(s.updated_at ?? s.time);
  const online = typeof s.online === "boolean" ? s.online
    : updatedAt === null ? null : Date.now() - updatedAt <= 90000;
  const ramPct = usagePercent(ramUsed, ramTotal);
  const diskPct = usagePercent(diskUsed, diskTotal);

  return {
    online,
    cpu: cpuVal === null ? null : Math.min(100, cpuVal),
    ramUsed,
    ramTotal,
    ramPct,
    swapUsed,
    swapTotal,
    diskUsed,
    diskTotal,
    diskPct,
    netIn, netOut, netTotalUp, netTotalDown,
    load1,
    load5,
    load15,
    uptime: Number(s.uptime) || 0,
    process: metricNumber(s.process),
    connections,
    connectionsUdp,
    updatedAt
  };
}

function normalizeStatusMap(raw) {
  const map = new Map();
  if (!raw) return map;

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item?.uuid || item?.client || item?.id || "");
      if (!id || map.has(id)) throw new RpcError("状态标识无效");
      map.set(id, item);
    }
    return map;
  }

  if (typeof raw === "object") {
    if (typeof raw.status === "string" || "error" in raw || ("data" in raw && "message" in raw)) {
      throw new RpcError("状态响应信封无效");
    }
    const source = raw.status && typeof raw.status === "object" && !Array.isArray(raw.status)
      ? raw.status
      : raw;
    if ("data" in source && Object.keys(source).length <= 2 && !("online" in (source.data || {})) && !("cpu" in (source.data || {}))) {
      throw new RpcError("状态响应结构无效");
    }
    for (const [k, val] of Object.entries(source)) {
      if (val === null) continue;
      if (typeof val !== "object" || Array.isArray(val)) throw new RpcError("状态记录无效");
      if ((val.uuid && String(val.uuid) !== k) || (val.client && String(val.client) !== k)) {
        throw new RpcError("状态标识与键名冲突");
      }
      const id = String(k);
      if (!id || map.has(id)) throw new RpcError("状态标识重复");
      map.set(id, val);
    }
  }
  return map;
}

function parseTimestampMs(value) {
  const ms = typeof value === "number"
    ? (value < 1e12 ? value * 1000 : value)
    : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && ms > 0 && ms <= 8640000000000000 ? ms : null;
}

function extractValidPingRow(item, taskMap, visible = null) {
  if (!item || typeof item !== "object") return null;
  const uuid = String(item.entity_id || item.uuid || item.client || "");
  if (visible && (!uuid || !visible.has(uuid))) return null;

  const taskId = String(item.task_id ?? item.taskId ?? item.id ?? "");
  if (taskMap.size > 0) {
    if (!taskId || !taskMap.has(taskId)) return null;
    const taskMeta = taskMap.get(taskId);
    if (uuid && Array.isArray(taskMeta?.clients) && taskMeta.clients.length > 0 && !taskMeta.clients.includes(uuid)) {
      return null;
    }
  }

  const taskName = String(
    item.task_name || item.name || taskMap.get(taskId)?.name || (taskId ? `线路 #${taskId}` : "")
  ).trim();
  if (!taskName || isInternalGfwPingTask(taskName)) return null;

  const rawAvg = item.avg ?? item.latency_avg ?? item.mean ?? item.value;
  const avgMs = metricNumber(rawAvg);
  const rawLoss = item.loss ?? item.loss_rate ?? item.packet_loss ?? (Number(rawAvg) < 0 ? 100 : 0);
  if (typeof rawLoss === "boolean" || (typeof rawLoss === "string" && !rawLoss.trim())) return null;
  const loss = Number(rawLoss ?? 0);
  if (!Number.isFinite(loss) || loss < 0 || loss > 100 || (avgMs === null && loss <= 0)) return null;

  const validMs = avgMs !== null && loss < 100 && item.valid !== 0;
  const pairKey = `${uuid}\0${taskId || taskName}`;
  return {
    uuid,
    taskId,
    taskName,
    avgMs,
    loss,
    validMs,
    pairKey
  };
}

function normalizePingOverview(tasks, statsRaw, extraMeta = {}) {
  const safeTasks = Array.isArray(tasks) ? tasks.filter((t) => t && !isInternalGfwPingTask(t.name)) : [];
  const taskMap = new Map(safeTasks.map((t) => [String(t.id), t]));
  const perNode = new Map(); // uuid -> { sumMs, countMs, lossSum, lossCount, bars }
  const perTaskAgg = new Map(); // taskKey -> { name, sumMs, count, lossSum, lossCount }

  const rawItems = Array.isArray(statsRaw)
    ? statsRaw
    : Array.isArray(statsRaw?.stats)
    ? statsRaw.stats
    : Array.isArray(statsRaw?.items)
    ? statsRaw.items
    : [];

  const seenPairs = new Set();
  for (const item of rawItems) {
    const parsed = extractValidPingRow(item, taskMap, null);
    if (!parsed) continue;
    if (parsed.uuid && seenPairs.has(parsed.pairKey)) continue;
    if (parsed.uuid) seenPairs.add(parsed.pairKey);

    const { uuid, taskId, taskName, avgMs, loss, validMs } = parsed;
    if (uuid) {
      if (!perNode.has(uuid)) {
        perNode.set(uuid, { sumMs: 0, countMs: 0, lossSum: 0, lossCount: 0, bars: [] });
      }
      const entry = perNode.get(uuid);
      if (validMs) {
        entry.sumMs += avgMs;
        entry.countMs += 1;
      }
      entry.lossSum += Math.max(0, loss);
      entry.lossCount += 1;
      entry.bars.push({
        ms: validMs ? avgMs : 0,
        lost: loss >= 50 || !validMs,
        lossPct: Math.max(0, loss),
        taskName
      });
    }

    const tKey = taskId || taskName;
    if (!perTaskAgg.has(tKey)) {
      perTaskAgg.set(tKey, { name: taskName, sumMs: 0, count: 0, lossSum: 0, lossCount: 0 });
    }
    const ta = perTaskAgg.get(tKey);
    if (validMs) {
      ta.sumMs += avgMs;
      ta.count += 1;
    }
    ta.lossSum += Math.max(0, loss);
    ta.lossCount += 1;
  }

  let globalSumMs = 0;
  let globalCount = 0;
  let globalLossSum = 0;
  let globalLossCount = 0;
  const lineSummaries = [];

  for (const ta of perTaskAgg.values()) {
    globalLossSum += ta.lossSum;
    globalLossCount += ta.lossCount;
    const lossAvg = ta.lossCount > 0 ? ta.lossSum / ta.lossCount : 0;
    if (ta.count > 0) {
      const avg = Math.round(ta.sumMs / ta.count);
      globalSumMs += ta.sumMs;
      globalCount += ta.count;
      lineSummaries.push({ name: ta.name, avgMs: avg, lossPct: lossAvg });
    } else if (ta.lossCount > 0) {
      lineSummaries.push({ name: ta.name, avgMs: null, lossPct: lossAvg });
    }
  }

  const nodePingSummary = new Map();
  for (const [uuid, entry] of perNode.entries()) {
    nodePingSummary.set(uuid, {
      avgMs: entry.countMs > 0 ? Math.round(entry.sumMs / entry.countMs) : null,
      lossPct: entry.lossCount > 0 ? entry.lossSum / entry.lossCount : 0,
      bars: entry.bars.slice(0, 12)
    });
  }

  return {
    tasks: safeTasks,
    stats: rawItems,
    globalAvgMs: globalCount > 0 ? Math.round(globalSumMs / globalCount) : null,
    globalLossPct: globalLossCount > 0 ? globalLossSum / globalLossCount : null,
    lineSummaries: lineSummaries.slice(0, 3),
    nodePingSummary,
    partialCoverage: Boolean(extraMeta.partialCoverage)
  };
}
function enrichPingOverviewFromStatusMap(overview, statusMap, visible = null) {
  // Filter invalid / internal / deleted rows FIRST, then deduplicate & supplement by (uuid, taskId) pair.
  const safeTasks = Array.isArray(overview?.tasks)
    ? overview.tasks.filter((t) => t && !isInternalGfwPingTask(t.name))
    : [];
  const taskMap = new Map(safeTasks.map((t) => [String(t.id), t]));
  const rawStats = Array.isArray(overview?.stats) ? overview.stats : [];

  const rows = [];
  const coveredPairs = new Set();
  let authoritativeCount = 0;
  let supplementedCount = 0;

  for (const row of rawStats) {
    const parsed = extractValidPingRow(row, taskMap, visible);
    if (!parsed || coveredPairs.has(parsed.pairKey)) continue;
    coveredPairs.add(parsed.pairKey);
    rows.push(row);
    authoritativeCount += 1;
  }

  if (statusMap && typeof statusMap.entries === "function") {
    for (const [uuid, status] of statusMap.entries()) {
      if (!uuid || (visible && !visible.has(uuid))) continue;
      for (const [id, ping] of Object.entries(status?.ping || {})) {
        if (!ping || typeof ping !== "object") continue;
        const candidate = {
          entity_id: uuid,
          task_id: id,
          name: ping.name,
          avg: ping.avg ?? ping.latest,
          loss: ping.loss
        };
        const parsed = extractValidPingRow(candidate, taskMap, visible);
        if (!parsed || coveredPairs.has(parsed.pairKey)) continue;
        coveredPairs.add(parsed.pairKey);
        rows.push(candidate);
        supplementedCount += 1;
      }
    }
  }

  const partialCoverage = authoritativeCount > 0 && supplementedCount > 0;
  return {
    ...normalizePingOverview(safeTasks, rows, { partialCoverage }),
    stats: rawStats
  };
}

function normalizeRecentPoints(raw, nodeMeta = {}, uuid) {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.records)
    ? raw.records
    : [];

  return arr
    .filter((r) => r && typeof r === "object" && (r.client || r.uuid || uuid) === uuid)
    .map((r) => {
      const st = normalizeSingleStatus(r, nodeMeta);
      const ts = parseTimestampMs(r.updated_at ?? r.time ?? r.timestamp ?? r.created_at);
      return {
        ts,
        cpu: st.cpu,
        ram: st.ramPct,
        netIn: st.netIn,
        netOut: st.netOut
      };
    })
    .filter((point) => point.ts !== null)
    .sort((a, b) => a.ts - b.ts);
}
function normalizeQueryMetricsResult(qm, uuid, nodeMeta = {}) {
  const seriesArr = Array.isArray(qm?.series)
    ? qm.series
    : Array.isArray(qm)
    ? qm
    : [];
  if (seriesArr.length === 0) return null;

  const out = { cpu: [], ram: [], netIn: [], netOut: [] };
  const memTotal = Number(nodeMeta.mem_total) || 0;

  for (const s of seriesArr) {
    if (!s || typeof s !== "object") continue;
    // Real Komari publicMetricSeries uses `points: [{ time, value, count }]`; also support `data` tuple arrays
    const rawPts = Array.isArray(s.points)
      ? s.points
      : Array.isArray(s.data)
      ? s.data
      : null;
    if (!rawPts) continue;
    if (s.entity_id && uuid && String(s.entity_id) !== String(uuid)) continue;
    const key = String(s.metric_key || s.metric || "").toLowerCase();
    const unit = String(s.unit || "").toLowerCase();

    const pts = rawPts
      .map((tuple) => {
        if (Array.isArray(tuple) && tuple.length >= 2) {
          if (tuple[1] === null || tuple[1] === undefined) return null;
          const v = metricNumber(tuple[1]);
          if (!Number.isFinite(v)) return null;
          return { ts: parseTimestampMs(tuple[0]), value: v };
        }
        if (tuple && typeof tuple === "object") {
          const rawVal = tuple.value ?? tuple.val ?? tuple.v;
          if (rawVal === null || rawVal === undefined) return null;
          const v = metricNumber(rawVal);
          if (!Number.isFinite(v)) return null;
          return { ts: parseTimestampMs(tuple.time ?? tuple.ts ?? tuple.timestamp), value: v };
        }
        return null;
      })
      .filter((point) => point && point.ts !== null)
      .sort((a, b) => a.ts - b.ts);

    if (key === "cpu.usage" || key === "cpu") {
      out.cpu = pts.map((p) => ({ ts: p.ts, value: Math.min(100, Math.max(0, p.value)) }));
    } else if (
      key === "memory.used" ||
      key === "ram" ||
      key === "ram.usage" ||
      key === "memory"
    ) {
      const isBytesMetric = key === "memory.used" || unit === "bytes";
      if (isBytesMetric && !memTotal) continue;
      out.ram = pts.map((p) => {
        let val = p.value;
        if (isBytesMetric) {
          val = memTotal > 0 ? (val / memTotal) * 100 : 0;
        } else if (val > 100.5 && memTotal > 0) {
          val = (val / memTotal) * 100;
        }
        return { ts: p.ts, value: Math.min(100, Math.max(0, val)) };
      });
    } else if (
      key === "net.in.rate" ||
      key === "net_in" ||
      key === "network.down" ||
      key === "traffic.down"
    ) {
      if (out.netIn.length === 0 || key === "net.in.rate" || key === "net_in") {
        out.netIn = pts.map((p) => ({ ts: p.ts, value: Math.max(0, p.value) }));
      }
    } else if (
      key === "net.out.rate" ||
      key === "net_out" ||
      key === "network.up" ||
      key === "traffic.up"
    ) {
      if (out.netOut.length === 0 || key === "net.out.rate" || key === "net_out") {
        out.netOut = pts.map((p) => ({ ts: p.ts, value: Math.max(0, p.value) }));
      }
    }
  }

  return out;
}
function normalizeLegacyLoadRecords(raw, nodeMeta = {}, uuid = "") {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (Array.isArray(raw?.records)) {
    list = raw.records;
  } else if (raw?.records && typeof raw.records === "object") {
    // Komari common:getRecords returns `records: { [uuid]: Record[] }`
    if (uuid) list = Array.isArray(raw.records[uuid]) ? raw.records[uuid] : [];
    else list = Object.values(raw.records).find(Array.isArray) || [];
  }

  const cpu = [];
  const ram = [];
  const netIn = [];
  const netOut = [];

  for (const r of list) {
    if (!r || typeof r !== "object" || (uuid && (r.client || r.uuid || uuid) !== uuid)) continue;
    const ts = parseTimestampMs(r.time ?? r.updated_at ?? r.timestamp ?? r.created_at);
    if (ts === null) continue;
    const st = normalizeSingleStatus(r, nodeMeta);
    if (st.cpu !== null) cpu.push({ ts, value: st.cpu });
    if (st.ramPct !== null) ram.push({ ts, value: st.ramPct });
    if (st.netIn !== null) netIn.push({ ts, value: st.netIn });
    if (st.netOut !== null) netOut.push({ ts, value: st.netOut });
  }

  cpu.sort((a, b) => a.ts - b.ts);
  ram.sort((a, b) => a.ts - b.ts);
  netIn.sort((a, b) => a.ts - b.ts);
  netOut.sort((a, b) => a.ts - b.ts);

  return {
    cpu,
    ram,
    netIn,
    netOut
  };
}

function buildPingSeriesSummary(taskId, taskName, rawPoints) {
  if (isInternalGfwPingTask(taskName)) return null;
  const pts = rawPoints
    .filter((point) => point && typeof point === "object")
    .map((p) => {
      const ts = parseTimestampMs(p.time ?? p.ts ?? p.timestamp ?? p.created_at);
      if (ts === null) return null;
      const raw = p.value ?? p.latency ?? p.ping;
      const hasRawNumber =
        typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "");
      const hasLossFlag = Boolean(p.lost) || Number(p.loss) >= 100;
      if (!hasRawNumber && !hasLossFlag) return null;
      const val = hasRawNumber ? Number(raw) : -1;
      if (!Number.isFinite(val)) return null;
      const explicitLoss = hasLossFlag || val < 0;
      return {
        ts,
        value: explicitLoss ? null : Math.max(0, val),
        lost: explicitLoss,
        lossPct: Number.isFinite(Number(p.loss)) ? Number(p.loss) : explicitLoss ? 100 : 0
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.ts - b.ts);

  if (pts.length === 0) return null;
  const valid = pts.filter((p) => !p.lost && p.value !== null);
  const avg = valid.length > 0
    ? Math.round(valid.reduce((acc, p) => acc + p.value, 0) / valid.length)
    : null;
  const lossAvg =
    pts.reduce((acc, p) => acc + (p.lost ? 100 : p.lossPct || 0), 0) / pts.length;

  return {
    id: String(taskId),
    name: String(taskName),
    avgMs: avg,
    lossPct: Number(lossAvg.toFixed(1)),
    points: pts
  };
}

function normalizePerTaskPingResults(taskResults, uuid) {
  const out = [];
  for (const { task, res } of taskResults) {
    if (!res) continue;
    const arr = Array.isArray(res)
      ? res
      : Array.isArray(res.records)
      ? res.records
      : [];
    const built = buildPingSeriesSummary(task.id, task.name, arr.filter((r) => r && (r.client || r.uuid || uuid) === uuid));
    if (built) out.push(built);
  }
  return out;
}

function normalizeCombinedPingPayload(payload, fallbackTasks = [], uuid) {
  if (!payload) return [];
  const tasksMeta = Array.isArray(payload.tasks) ? payload.tasks : fallbackTasks;
  const records = Array.isArray(payload.records)
    ? payload.records
    : Array.isArray(payload)
    ? payload
    : [];

  const nameMap = new Map();
  for (const t of tasksMeta) {
    if (t && t.id !== undefined) {
      nameMap.set(String(t.id), String(t.name || `线路 #${t.id}`));
    }
  }

  const grouped = new Map();
  for (const rec of records) {
    if (!rec || typeof rec !== "object" || (rec.client || rec.uuid || uuid) !== uuid) continue;
    const tid = String(rec.task_id ?? rec.taskId ?? "default");
    const tName = String(rec.task_name || nameMap.get(tid) || `线路 #${tid}`);
    if (isInternalGfwPingTask(tName)) continue;
    if (!grouped.has(tid)) {
      grouped.set(tid, { name: tName, list: [] });
    }
    grouped.get(tid).list.push(rec);
  }

  const out = [];
  for (const [tid, entry] of grouped.entries()) {
    const built = buildPingSeriesSummary(tid, entry.name, entry.list);
    if (built) out.push(built);
  }
  return out;
}


/* === Module: wind-engine.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Beaufort Telemetry Engine, Day/Night Feathered
   Sprite Bank & Mouse-Deflected Leeward Wind Canvas Renderer
   ========================================================================== */


function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/* --------------------------------------------------------------------------
   1. Beaufort Telemetry Wind Force Calculator (0 ~ 10 Scale)
   -------------------------------------------------------------------------- */
class BeaufortWindCalculator {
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
class SpriteBank {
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
class SketchWindRenderer {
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


/* === Module: charts.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Pen-Single-Line + Pencil-Wash Historical Charts
   Strict Scheme B 0%-Saturation Compliance & Day/Night Silver-Chalk Support
   ========================================================================== */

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
function attachDualAreaChart(canvas, readoutEl, config) {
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
function attachMultiPingChart(canvas, readoutEl, legendEl, pingTasks = [], opts = {}) {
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


/* === Module: main.js === */
/* ==========================================================================
   迎风素笺 (Komari-Windward) — Main Application Orchestrator
   ========================================================================== */





const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = {
  settings: { ...DEFAULT_MANAGED_SETTINGS },
  publicInfo: {},

  scheme: "a", // "a" | "b"
  isDark: false, // false = 素笺晴风 (light), true = 夜岚银墨 (dark)
  windGear: "telemetry", // "telemetry" | "calm" | "static"

  pose: "normal",
  naturalPose: "normal",
  tapTimer: null,
  customQuoteIdx: -1,

  loadingAct: 1,
  loadingPose: "idle",
  loadingPct: 12,
  loadingSkipped: false,
  loadingExited: false,
  loadingDismissSeq: 0,
  authChecked: false,
  gatekeeperActive: false,
  gatekeeperPromise: null,
  holdLoading: false,

  nodesMeta: [], // Normalized array of node metadata
  statusMap: new Map(), // uuid -> raw status
  mergedNodes: [], // [{ uuid, meta, status, regionInfo, tagsList, quotaInfo, expiryInfo, cardState }]
  sparkHistory: new Map(), // uuid -> last 16 timestamped samples
  pingOverview: {
    tasks: [],
    globalAvgMs: null,
    globalLossPct: null,
    lineSummaries: [],
    nodePingSummary: new Map()
  },

  telemetry: null,

  // Filter, Search, Sort & View Controls
  filterGroup: "all", // "all" | "__alert__" | groupName
  filterRegion: "all",
  filterTag: "all",
  searchQuery: "",
  sortBy: "weight", // "weight" | "cpu" | "speed" | "expiry"
  sortAsc: true,
  layout: "grid", // "grid" | "table"

  // Sketchbook Detail Drawer
  drawerUuid: null,
  drawerRange: "1", // "recent" | "1" | "6" | "24" | "168"
  drawerRequest: null,
  drawerReturnFocus: null,
  drawerLastMetrics: null,
  drawerLastPing: null,

  pollTimer: null,
  lastSuccess: 0,
  lastMeta: 0,
  pollErrors: 0,
  needsSettings: false,
  settingsDirty: false,
  pingPollCounter: 0
};

let rpcClient = null;
const spriteBank = new SpriteBank();
const windCalc = new BeaufortWindCalculator();
let heroWind = null;
let loadingWind = null;
let customCodeInjected = false;

/* --------------------------------------------------------------------------
   1. Managed Settings & Appearance / Color Scheme Resolution
   -------------------------------------------------------------------------- */
function resolveSystemDark() {
  try {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

function resolveReducedMotion() {
  try {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function injectCustomSnippetOnce(rawSnippet, targetEl) {
  const snippet = String(rawSnippet || "").trim();
  if (!snippet || !targetEl) return;

  // Avoid duplicate injection when Komari Go server already injected custom_head / custom_body via strings.NewReplacer
  const tpl = document.createElement("template");
  tpl.innerHTML = snippet;
  if (targetEl.innerHTML.includes(tpl.innerHTML)) return;

  // Check nested and top-level scripts against the document before inserting the fragment.
  const prior = Array.from(document.scripts);
  function activate(script) {
    const src = script.getAttribute("src");
    const code = script.textContent.trim();
    const exists = prior.some((s) => src ? s.getAttribute("src") === src
      : code && !s.hasAttribute("src") && s.textContent.trim() === code && targetEl.contains(s));
    if (exists) {
      script.remove();
      return;
    }
    const live = document.createElement("script");
    for (const attr of script.attributes) live.setAttribute(attr.name, attr.value);
    live.textContent = script.textContent;
    script.replaceWith(live);
  }

  for (const node of Array.from(tpl.content.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE && node.id && document.getElementById(node.id)) continue;
    const cloned = node.cloneNode(true);
    targetEl.appendChild(cloned);
    if (cloned.nodeType !== Node.ELEMENT_NODE) continue;
    if (cloned.tagName === "SCRIPT") activate(cloned);
    else cloned.querySelectorAll("script").forEach(activate);
  }
}

function numericSetting(value, fallback, min, max) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return fallback;
  return Number.isFinite(Number(value)) ? clamp(Number(value), min, max) : fallback;
}

const percent = (value) => Number.isFinite(value) ? value.toFixed(1) + "%" : "--";
const decimal = (value) => value?.toFixed(2) ?? "--";

function applyPublicAndManagedSettings(pub = {}) {
  state.publicInfo = pub || {};
  const ts = (pub && typeof pub.theme_settings === "object" && pub.theme_settings) || {};

  const s = {
    colorScheme: normalizeColorScheme(ts.colorScheme ?? DEFAULT_MANAGED_SETTINGS.colorScheme),
    defaultAppearance: normalizeAppearanceSetting(
      ts.defaultAppearance ?? DEFAULT_MANAGED_SETTINGS.defaultAppearance
    ),
    allowVisitorSchemeSwitch: parseBooleanSetting(
      ts.allowVisitorSchemeSwitch,
      DEFAULT_MANAGED_SETTINGS.allowVisitorSchemeSwitch
    ),
    brandSealText:
      Array.from(String(ts.brandSealText ?? DEFAULT_MANAGED_SETTINGS.brandSealText).trim())
        .slice(0, 2)
        .join("") || "风",
    customSubtitle: String(ts.customSubtitle ?? "").trim(),
    windMotionLevel: normalizeWindGear(ts.windMotionLevel ?? DEFAULT_MANAGED_SETTINGS.windMotionLevel),
    pollingIntervalSec: numericSetting(ts.pollingIntervalSec, DEFAULT_MANAGED_SETTINGS.pollingIntervalSec, 1, 30),
    overloadThreshold: numericSetting(ts.overloadThreshold, DEFAULT_MANAGED_SETTINGS.overloadThreshold, 50, 99),
    enableLoadingScreen: parseBooleanSetting(
      ts.enableLoadingScreen,
      DEFAULT_MANAGED_SETTINGS.enableLoadingScreen
    ),
    customMascotQuotes: String(ts.customMascotQuotes ?? "").trim(),
    defaultLayout: normalizeLayoutSetting(ts.defaultLayout ?? DEFAULT_MANAGED_SETTINGS.defaultLayout),
    defaultSortBy: normalizeSortBySetting(ts.defaultSortBy ?? DEFAULT_MANAGED_SETTINGS.defaultSortBy),
    showBillingAndQuota: parseBooleanSetting(
      ts.showBillingAndQuota,
      DEFAULT_MANAGED_SETTINGS.showBillingAndQuota
    ),
    showAdminEntry: parseBooleanSetting(
      ts.showAdminEntry,
      DEFAULT_MANAGED_SETTINGS.showAdminEntry
    )
  };
  state.settings = s;

  const params = new URLSearchParams(window.location.search);

  // 1) Color Scheme Priority: Admin lock (!allowVisitorSchemeSwitch) -> URL ?scheme= -> Admin managed colorScheme (with visitor override tracking)
  const urlScheme = params.get("scheme");
  if (!s.allowVisitorSchemeSwitch) {
    state.scheme = s.colorScheme;
  } else if (urlScheme === "a" || urlScheme === "b") {
    state.scheme = urlScheme;
  } else {
    try {
      const lastAdmin = localStorage.getItem("windward_last_admin_scheme");
      if (lastAdmin !== s.colorScheme) {
        // Admin updated managed setting in Komari backend -> immediately honor new admin choice!
        localStorage.setItem("windward_last_admin_scheme", s.colorScheme);
        localStorage.removeItem("windward_visitor_scheme");
        state.scheme = s.colorScheme;
      } else {
        const visitorOverride = localStorage.getItem("windward_visitor_scheme");
        state.scheme = visitorOverride === "a" || visitorOverride === "b" ? visitorOverride : s.colorScheme;
      }
    } catch {
      state.scheme = s.colorScheme;
    }
  }

  // 2) Day/Night Appearance Priority: URL ?theme= -> localStorage.appearance -> managed defaultAppearance
  const urlTheme = params.get("theme");
  if (urlTheme === "dark" || urlTheme === "night") {
    state.isDark = true;
  } else if (urlTheme === "light" || urlTheme === "day") {
    state.isDark = false;
  } else {
    let storedApp = "";
    try {
      storedApp = String(localStorage.getItem("appearance") || "").toLowerCase();
    } catch {}
    if (storedApp === "dark") {
      state.isDark = true;
    } else if (storedApp === "light") {
      state.isDark = false;
    } else if (s.defaultAppearance === "dark") {
      state.isDark = true;
    } else if (s.defaultAppearance === "light") {
      state.isDark = false;
    } else {
      state.isDark = resolveSystemDark();
    }
  }

  // 3) Wind Motion Gear (respects prefers-reduced-motion)
  const urlGear = params.get("wind");
  if (["telemetry", "calm", "static"].includes(urlGear)) {
    state.windGear = urlGear;
  } else {
    let storedGear = "";
    try {
      storedGear = localStorage.getItem("windward_wind_gear") || "";
    } catch {}
    if (["telemetry", "calm", "static"].includes(storedGear)) {
      state.windGear = storedGear;
    } else if (resolveReducedMotion()) {
      state.windGear = "static";
    } else {
      state.windGear = s.windMotionLevel;
    }
  }

  // 4) Layout & Sort defaults
  const urlLayout = params.get("layout");
  state.layout = urlLayout === "table" || urlLayout === "grid" ? urlLayout : s.defaultLayout;
  state.sortBy = s.defaultSortBy;
  state.sortAsc = state.sortBy === "weight" || state.sortBy === "expiry";

  // 5) Inject Komari custom_head / custom_body once if not already injected server-side, activating <script> tags
  if (!customCodeInjected && (pub.custom_head || pub.custom_body)) {
    customCodeInjected = true;
    injectCustomSnippetOnce(pub.custom_head, document.head);
    injectCustomSnippetOnce(pub.custom_body, document.body);
  }

  syncDocumentAttributes();
  renderHeaderBranding();
}

function syncDocumentAttributes() {
  document.body.setAttribute("data-scheme", state.scheme);
  document.body.setAttribute("data-theme", state.isDark ? "dark" : "light");
  document.body.setAttribute("data-pose", state.pose);
  document.body.setAttribute("data-wind-gear", state.windGear);
  document.documentElement.classList.toggle("dark", state.isDark);
}

function renderHeaderBranding() {
  const pub = state.publicInfo || {};
  const s = state.settings;

  const sealEl = document.getElementById("brandSeal");
  if (sealEl) sealEl.textContent = s.brandSealText || "风";

  const siteTitle = document.getElementById("siteTitle");
  const sitename = String(pub.sitename || "").trim();
  if (siteTitle) {
    siteTitle.textContent = sitename || "迎风素笺";
  }
  if (sitename && sitename !== "Komari") {
    document.title = `${sitename} · Komari Monitor`;
  }

  const mottoEl = document.getElementById("siteMotto");
  if (mottoEl) {
    if (s.customSubtitle) {
      mottoEl.textContent = s.customSubtitle;
    } else if (pub.description && pub.description !== "A simple server monitor tool.") {
      mottoEl.textContent = pub.description;
    } else {
      mottoEl.textContent =
        state.scheme === "a"
          ? "素笺点朱 · 留白铅笔素描与松烟朱砂遥测风场"
          : "纯墨漫画 · 100% 纯黑白钢笔排线与网点遥测风场";
    }
  }

  const adminLink = document.getElementById("adminEntryLink");
  if (adminLink) {
    adminLink.classList.toggle("hidden", !s.showAdminEntry);
  }

  const schemeBtn = document.getElementById("schemeQuickToggle");
  const schemeLabel = document.getElementById("schemeQuickLabel");
  if (schemeBtn && schemeLabel) {
    schemeLabel.textContent = state.scheme === "a" ? "素笺点朱" : "纯墨漫画";
    schemeBtn.classList.toggle("hidden", !s.allowVisitorSchemeSwitch);
    schemeBtn.classList.toggle("is-locked", !s.allowVisitorSchemeSwitch);
    schemeBtn.title = s.allowVisitorSchemeSwitch
      ? "点击切换「素笺点朱 (Scheme A)」与「纯墨漫画 (Scheme B)」"
      : "色彩方案已由 Komari 后台主题设置锁定";
  }

  const gearLabel = document.getElementById("windGearLabel");
  if (gearLabel) {
    const map = { telemetry: "风效：实时", calm: "风效：微风", static: "风效：定格" };
    gearLabel.textContent = map[state.windGear] || "风效：实时";
  }

  const appLabel = document.getElementById("appearanceLabel");
  if (appLabel) {
    appLabel.textContent = state.isDark ? "☾ 夜岚银墨" : "☀ 素笺晴风";
  }

  const legendHint = document.getElementById("legendHint");
  if (legendHint) {
    if (state.scheme === "a") {
      legendHint.innerHTML = `
        <span class="legend-chip"><span class="status-dot online"></span>松烟绿：在线</span>
        <span class="legend-chip"><span class="seal-stamp-a" style="transform:none;font-size:10px;padding:0 4px;">朱砂</span>≥${s.overloadThreshold}% 过载 / 失联</span>
      `;
    } else {
      legendHint.innerHTML = `
        <span class="legend-chip"><span class="status-dot online"></span>双圈墨点：在线</span>
        <span class="legend-chip"><span class="manga-tag-b" style="font-size:10px;padding:0 4px;">!! 排线</span>≥${s.overloadThreshold}% 满载</span>
        <span class="legend-chip"><span class="manga-tag-b offline" style="font-size:10px;padding:0 4px;">× 网点</span>断风失联</span>
      `;
    }
  }
}

function updateRpcHeaderPill() {
  const dot = document.getElementById("rpcStatusDot");
  const txt = document.getElementById("rpcStatusText");
  if (!dot || !txt || !rpcClient) return;

  const t = rpcClient.transport;
  const sec = `${state.settings.pollingIntervalSec.toFixed(1)}s`;
  if (state.gatekeeperActive) {
    dot.className = "status-dot alert";
    txt.textContent = "门扉待验印";
  } else if (state.pollErrors) {
    dot.className = "status-dot alert";
    txt.textContent = state.lastSuccess
      ? "重连中 · 上次同步 " + new Date(state.lastSuccess).toLocaleTimeString()
      : "数据暂不可用 · 重连中…";
  } else if (t === "legacy") {
    dot.className = "status-dot online";
    txt.textContent = "Clients WS · " + sec + " 实时";
  } else if (t === "ws") {
    dot.className = "status-dot online";
    txt.textContent = `RPC2 WS · ${sec} 实时`;
  } else if (t === "http") {
    dot.className = "status-dot online";
    txt.textContent = `RPC2 HTTP · ${sec} 轮询`;
  } else if (t === "offline") {
    dot.className = "status-dot alert";
    txt.textContent = "RPC2 重连中…";
  } else {
    dot.className = "status-dot online";
    txt.textContent = "RPC2 握手同步中";
  }
}

/* --------------------------------------------------------------------------
   2. 《起笔 · 听风》 Three-Act Loading Stage & Private Probe Login Gate
   -------------------------------------------------------------------------- */
function updateLoadingStage(pct, actNum, poseKey, actTitle, stepCopy) {
  state.loadingPct = clamp(pct, 0, 100);
  state.loadingAct = actNum;
  state.loadingPose = poseKey;

  const fill = document.getElementById("horizonFill");
  const pctEl = document.getElementById("loadingPctText");
  const actPill = document.getElementById("loadingActPill");
  const stepEl = document.getElementById("loadingStepText");
  const sealBadge = document.getElementById("loadingSealBadge");

  if (sealBadge) sealBadge.textContent = state.scheme === "a" ? "听风" : "SYNC";
  if (fill) fill.style.width = `${state.loadingPct}%`;
  if (pctEl) pctEl.textContent = `${Math.round(state.loadingPct)}%`;
  if (actPill && actTitle) actPill.textContent = actTitle;
  if (stepEl && stepCopy) stepEl.textContent = stepCopy;

  document.querySelectorAll("#loadingActsStepper .act-step").forEach((el) => {
    const n = Number(el.getAttribute("data-act"));
    el.classList.toggle("done", n < actNum);
    el.classList.toggle("current", n === actNum);
  });

  spriteBank.draw(document.getElementById("loadingMascotCanvas"), poseKey, state.isDark);
  if (loadingWind) loadingWind.step(0.016);
}

function clearDrawerDomContent() {
  const specsGrid = document.getElementById("drawerSpecsGrid");
  if (specsGrid) {
    specsGrid.replaceChildren();
    specsGrid.__lastHtml = "";
  }
  const regionTag = document.getElementById("drawerRegionTag");
  if (regionTag) regionTag.textContent = "--";
  const nodeName = document.getElementById("drawerNodeName");
  if (nodeName) nodeName.textContent = "节点速写详情";
  const statusBadge = document.getElementById("drawerStatusBadge");
  if (statusBadge) statusBadge.replaceChildren();
  const subSpecs = document.getElementById("drawerSubSpecs");
  if (subSpecs) subSpecs.textContent = "--";
  const metricSrc = document.getElementById("drawerMetricSource");
  if (metricSrc) metricSrc.textContent = "准备加载…";
}

function lockAndPurgeForGatekeeper() {
  clearTimeout(state.pollTimer);
  clearTimeout(state.tapTimer);
  state.tapTimer = null;

  // Close and completely purge any open or cached drawer content + URL node target
  state.drawerUuid = null;
  state.drawerReturnFocus = null;
  resetDrawerCharts();
  clearDrawerDomContent();
  document.getElementById("detailDrawerBackdrop")?.classList.add("hidden");
  const drawer = document.getElementById("detailDrawer");
  if (drawer) {
    drawer.classList.add("hidden");
    drawer.inert = true;
  }
  if (readNodeUuidFromUrl()) {
    syncDrawerUrl(null, true);
  }

  // Isolate main dashboard shell from keyboard/AT focus & interaction while unauthenticated
  const mainShell = document.getElementById("mainShell");
  if (mainShell) {
    mainShell.inert = true;
    mainShell.setAttribute("aria-hidden", "true");
  }
  if (document.activeElement && mainShell?.contains(document.activeElement)) {
    document.activeElement.blur?.();
  }

  // Purge stale private telemetry caches and DOM nodes from previous session
  state.nodesMeta = [];
  state.statusMap = new Map();
  state.mergedNodes = [];
  state.sparkHistory.clear();
  state.pingOverview = {
    tasks: [],
    stats: [],
    globalAvgMs: null,
    globalLossPct: null,
    lineSummaries: [],
    nodePingSummary: new Map(),
    partialCoverage: false
  };
  state.telemetry = null;
  state.lastSuccess = 0;
  state.lastMeta = 0;
  state.pollErrors = 0;

  const grid = document.getElementById("nodesGrid");
  if (grid) {
    grid.replaceChildren();
    grid.classList.add("hidden");
  }
  const tableWrap = document.getElementById("nodesTableWrap");
  if (tableWrap) {
    tableWrap.replaceChildren();
    tableWrap.classList.add("hidden");
  }
  document.getElementById("emptyStateBox")?.classList.add("hidden");
  const pills = document.getElementById("groupFilterPills");
  if (pills) {
    pills.innerHTML = '<button type="button" class="f-pill active" data-group="all">全部节点 <span class="mono">0</span></button>';
    pills.__lastHtml = "";
  }

  const resetMap = {
    hmOnlineCount: "0<small>/0</small>",
    hmNetDown: "↓ 0<small>B/s</small>",
    hmPingAvg: "--<small>ms</small>"
  };
  for (const [id, html] of Object.entries(resetMap)) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }
  const resetText = {
    hmOnlineBadge: "待验印",
    hmOnlineFoot: "私有探针会话待验证…",
    hmWindForce: "F0",
    hmWindName: "门扉轻掩",
    hmCpuRamSummary: "平均算力 --% · 内存 --%",
    hmNetUpQuota: "↑ 0 B/s · 周期总计 --",
    hmLossBadge: "待授权",
    hmPingFoot: "登录后同步链路统计…",
    bubbleStateTag: "门扉轻掩 · 待验印",
    bubbleQuote: "「此风场已设门扉保护，请先叩门验印后再览群峰。」"
  };
  for (const [id, text] of Object.entries(resetText)) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }
  updateRpcHeaderPill();
}

function unlockFromGatekeeper() {
  state.gatekeeperActive = false;
  const mainShell = document.getElementById("mainShell");
  if (mainShell) {
    mainShell.inert = false;
    mainShell.removeAttribute("aria-hidden");
  }
  const drawer = document.getElementById("detailDrawer");
  if (drawer) {
    drawer.inert = false;
  }
}

function getGatekeeperFocusableElements() {
  const card = document.getElementById("gatekeeperCard");
  if (!card || card.classList.contains("hidden")) return [];
  return Array.from(
    card.querySelectorAll('input:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')
  ).filter((el) => !el.closest(".hidden") && el.offsetWidth > 0 && el.offsetHeight > 0);
}

function focusGatekeeperPrimaryControl() {
  const card = document.getElementById("gatekeeperCard");
  const focusables = getGatekeeperFocusableElements();
  if (focusables.length > 0) {
    focusables[0].focus({ preventScroll: true });
  } else if (card) {
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
  }
}

function promptPrivateProbeGatekeeper() {
  if (state.gatekeeperPromise) return state.gatekeeperPromise;

  state.gatekeeperPromise = new Promise((resolve) => {
    state.gatekeeperActive = true;
    state.loadingExited = false;
    state.loadingDismissSeq += 1;
    lockAndPurgeForGatekeeper();

    const pub = state.publicInfo || {};
    const shell = document.getElementById("loadingShell");
    const fromWrap = document.getElementById("loadingCreatureWrap");
    const card = document.getElementById("gatekeeperCard");
    const prog = document.getElementById("loadingProgressWrap");
    const actions = document.getElementById("loadingActionsRow");
    const pwFields = document.getElementById("gkPasswordFields");
    const lockedNotice = document.getElementById("gkLockedNotice");
    const oauthBox = document.getElementById("gkOauthBox");
    const oauthLink = document.getElementById("gkOauthLink");
    const errBox = document.getElementById("gkErrorMsg");
    const seal = document.getElementById("gatekeeperSeal");
    const form = document.getElementById("gatekeeperForm");
    const submitBtn = document.getElementById("gkSubmitBtn");
    const twoFaWrap = document.getElementById("gk2faFieldWrap");
    const twoFaLabel = document.getElementById("gk2faLabel");
    const twoFaInput = document.getElementById("gk2fa");

    if (fromWrap) {
      fromWrap.style.transition = "";
      fromWrap.style.transform = "";
      fromWrap.style.opacity = "";
    }

    const pwDisabled = Boolean(pub.disable_password_login);
    const hasOauth = Boolean(pub.oauth_enable);
    const authChannelLabel = pwDisabled
      ? hasOauth
        ? "GET /api/oauth"
        : "鉴权通道已锁定"
      : "POST /api/login";

    updateLoadingStage(
      32,
      1,
      "offline",
      `门扉轻掩 · 私有探针鉴权（${authChannelLabel}）`,
      "── 此风场已开启 private_site 保护 · 请验印入内 ──"
    );

    if (shell) {
      shell.classList.remove("hidden", "is-exiting");
      shell.classList.add("has-gatekeeper");
    }
    if (seal) seal.textContent = state.scheme === "a" ? "门扉" : "AUTH";
    if (prog) prog.classList.add("hidden");
    if (actions) actions.classList.add("hidden");
    if (errBox) errBox.classList.add("hidden");
    if (card) card.classList.remove("hidden");

    if (pwFields) {
      pwFields.classList.toggle("hidden", pwDisabled);
    }
    if (lockedNotice) {
      lockedNotice.classList.toggle("hidden", !(pwDisabled && !hasOauth));
    }
    if (oauthBox && oauthLink) {
      oauthBox.classList.toggle("hidden", !hasOauth);
      if (hasOauth) {
        const provider = pub.oauth_provider ? String(pub.oauth_provider).toUpperCase() : "OAuth";
        oauthLink.textContent = `通过 ${provider} 单点登录叩门 ↗`;
      }
    }
    if (loadingWind) {
      loadingWind.resize();
      loadingWind.step(0.016);
    }
    queueMicrotask(focusGatekeeperPrimaryControl);

    const onSubmit = async (ev) => {
      ev.preventDefault();
      if (pwDisabled || submitBtn?.disabled) return;
      if (errBox) errBox.classList.add("hidden");
      const username = document.getElementById("gkUsername")?.value.trim() || "";
      const password = document.getElementById("gkPassword")?.value || "";
      const code2fa = twoFaInput?.value.trim() || "";

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "正在叩门验印…";
      }

      try {
        await rpcClient.login({ username, password, code2fa });
        const session = await rpcClient.fetchMe();
        if (session?.logged_in !== true) throw new Error("无法确认登录会话，请重试");
        form.reset();
        form.removeEventListener("submit", onSubmit);
        if (twoFaWrap) twoFaWrap.classList.remove("needs-2fa");
        if (twoFaLabel) twoFaLabel.textContent = "两步验证码 / 2FA Code（未开启可留空）";
        if (shell) shell.classList.remove("has-gatekeeper");
        if (card) card.classList.add("hidden");
        if (prog) prog.classList.remove("hidden");
        if (actions) actions.classList.remove("hidden");
        unlockFromGatekeeper();
        state.gatekeeperPromise = null;
        resolve(true);
      } catch (err) {
        const needs2fa = Boolean(err?.requires2fa) || /2fa/i.test(String(err?.message || ""));
        if (needs2fa && !code2fa) {
          if (twoFaWrap) twoFaWrap.classList.add("needs-2fa");
          if (twoFaLabel) twoFaLabel.textContent = "两步验证码 / 2FA Code（该账户已启用 2FA，必填）";
          twoFaInput?.focus();
          if (errBox) {
            errBox.textContent = "该账户已开启两步验证（2FA），请填入 6 位动态口令或恢复码后再次叩门。";
            errBox.classList.remove("hidden");
          }
        } else if (errBox) {
          errBox.textContent = `验印未果：${err.message || "账号、密码或两步验证码有误"}`;
          errBox.classList.remove("hidden");
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "叩门验印 · 进入风场 →";
        }
      }
    };

    form.addEventListener("submit", onSubmit);
  });

  return state.gatekeeperPromise;
}

async function dismissLoadingWithSharedMascotTransition(instant = false) {
  if (state.gatekeeperActive || state.loadingExited) return;
  state.loadingExited = true;
  const dismissSeq = ++state.loadingDismissSeq;

  const shell = document.getElementById("loadingShell");
  const fromWrap = document.getElementById("loadingCreatureWrap");
  const toStage = document.getElementById("mascotStage");

  if (!shell) return;

  if (instant || state.windGear === "static" || !fromWrap || !toStage) {
    if (state.gatekeeperActive || dismissSeq !== state.loadingDismissSeq) return;
    shell.classList.add("hidden");
    shell.classList.remove("is-exiting");
    if (heroWind) {
      heroWind.resize();
      heroWind.step(0.016);
    }
    return;
  }

  // Compute FLIP delta from loading mascot to Hero Wind-Tunnel mascot
  const fromRect = fromWrap.getBoundingClientRect();
  const toRect = toStage.getBoundingClientRect();

  if (fromRect.width > 0 && toRect.width > 0) {
    const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
    const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
    const sx = toRect.width / fromRect.width;
    const sy = toRect.height / fromRect.height;

    shell.classList.add("is-exiting");
    fromWrap.style.transition = "transform 0.48s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.44s ease";
    fromWrap.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    fromWrap.style.opacity = "0.25";
    await sleep(460);
  }

  if (state.gatekeeperActive || dismissSeq !== state.loadingDismissSeq || !state.loadingExited) {
    return;
  }

  shell.classList.add("hidden");
  shell.classList.remove("is-exiting");
  if (fromWrap) {
    fromWrap.style.transition = "";
    fromWrap.style.transform = "";
    fromWrap.style.opacity = "";
  }
  if (heroWind) {
    heroWind.resize();
    heroWind.step(0.016);
  }
}

/* --------------------------------------------------------------------------
   3. Merge Nodes + Status, Compute Beaufort Telemetry & Render Dashboard
   -------------------------------------------------------------------------- */
function mergeNodesAndTelemetry() {
  const threshold = state.settings.overloadThreshold;
  const merged = state.nodesMeta.map((meta) => {
    const rawSt = state.statusMap.get(meta.uuid) ?? (rpcClient.legacy ? { online: false } : null);
    const status = normalizeSingleStatus(rawSt, meta);

    if (status.online) {
      const history = state.sparkHistory.get(meta.uuid) || [];
      const ts = status.updatedAt ?? Date.now();
      const previous = history[history.length - 1];
      if (previous && ts - previous.ts > state.settings.pollingIntervalSec * 3000) history.length = 0;
      if (!previous || ts > previous.ts) {
        history.push({ ts, cpu: status.cpu, ram: status.ramPct, netIn: status.netIn, netOut: status.netOut });
        if (history.length > 16) history.shift();
      }
      state.sparkHistory.set(meta.uuid, history);
    } else {
      state.sparkHistory.delete(meta.uuid);
    }

    const regionInfo = parseRegionDisplay(meta.region);
    const tagsList = parseTagsList(meta.tags);
    const quotaCalc = calculateAccountedTraffic(
      status.netTotalUp,
      status.netTotalDown,
      meta.traffic_limit_type
    );
    const quotaPct =
      meta.traffic_limit > 0 && quotaCalc.used !== null
        ? (quotaCalc.used / meta.traffic_limit) * 100
        : null;
    const expiryInfo = computeExpiryInfo(meta);

    let cardState = "online";
    if (!status.online) {
      cardState = status.online === false ? "offline" : "unknown";
    } else if (
      status.cpu >= threshold ||
      status.ramPct >= threshold ||
      status.diskPct >= threshold
    ) {
      cardState = "overload";
    }

    return {
      uuid: meta.uuid,
      meta,
      status,
      regionInfo,
      tagsList,
      quotaInfo: {
        ...quotaCalc,
        limit: meta.traffic_limit,
        pct: quotaPct
      },
      expiryInfo,
      cardState
    };
  });

  state.mergedNodes = merged;
  const visible = new Set(merged.map((n) => n.uuid));
  for (const id of state.sparkHistory.keys()) if (!visible.has(id)) state.sparkHistory.delete(id);
  state.pingOverview = enrichPingOverviewFromStatusMap(state.pingOverview, state.statusMap, visible);
  state.telemetry = windCalc.compute(merged, threshold);
  state.naturalPose = state.telemetry.naturalPose;

  if (!state.tapTimer) {
    state.pose = state.naturalPose;
  }
  syncDocumentAttributes();
}

function buildDynamicSpeechQuote() {
  const t = state.telemetry;
  if (state.pollErrors && !state.lastSuccess) return "「风场数据暂不可用，正在重试…」";
  if (!t || t.totalCount === 0) {
    return "「素笺已展，暂未检出公开节点，可在后台添加探针客户端。」";
  }

  if (state.pose === "happy") {
    const customRaw = state.settings.customMascotQuotes;
    if (customRaw) {
      const parts = customRaw.split("|").map((x) => x.trim()).filter(Boolean);
      if (parts.length > 0) {
        const picked = parts[state.customQuoteIdx % parts.length];
        return picked.startsWith("「") ? picked : `「${picked}」`;
      }
    }
    const pingPart =
      state.pingOverview.globalAvgMs !== null
        ? `全站链路均值 ${state.pingOverview.globalAvgMs}ms，`
        : "";
    return `「嘿嘿别挠痒～ 当前 ${t.onlineCount}/${t.totalCount} 台节点迎风在线，${pingPart}总下行 ${formatSpeed(t.totalDown)}！」`;
  }

  if (state.pose === "offline") {
    const names = t.offlineNames.slice(0, 2).join("、");
    const suffix = t.offlineNames.length > 2 ? ` 等 ${t.offlineCount} 台` : "";
    return `「咦… 远处的风声突然少了一缕，[${names}${suffix}] 失去心跳暂别风场了？」`;
  }

  if (state.pose === "gale") {
    const hot = t.overloadNames.slice(0, 2).join(" 与 ") || "主力集群";
    return `「风力 ${t.beaufortForce} 级（${t.windName}）！！${hot} 负载拉满，抓紧肚皮顶住疾风——！」`;
  }

  if (state.pose === "idle" && t.avgCpu !== null) {
    return `「风力 ${t.beaufortForce} 级 · 平均算力仅 ${t.avgCpu.toFixed(1)}%，瘫坐草地打个小盹… 呼——」`;
  }

  return `「${t.windName}（${t.windCode}），${t.onlineCount} 台节点迎风稳立，实时吞吐 ↓${formatSpeed(t.totalDown)}。」`;
}

function renderHeroSection() {
  const t = state.telemetry;
  if (!t) return;

  const scheme = state.scheme;
  const poseObj = POSTURES[state.pose] || POSTURES.normal;

  // 1. Mascot Sprite + Speech Bubble
  spriteBank.draw(document.getElementById("mascotAlphaCanvas"), state.pose, state.isDark);

  const bubbleTag = document.getElementById("bubbleStateTag");
  const bubbleSeal = document.getElementById("bubbleSeal");
  const bubbleQuote = document.getElementById("bubbleQuote");

  if (bubbleTag) {
    if (state.pose === "offline") {
      bubbleTag.textContent = `风止惊觉 · ${t.offlineCount} 台失联`;
    } else if (state.pose === "happy") {
      bubbleTag.textContent = "拍肚展颜 · 实时简报";
    } else {
      bubbleTag.textContent = `${poseObj.name} · ${t.windCode} ${t.windName}`;
    }
  }
  if (bubbleSeal) {
    bubbleSeal.textContent = scheme === "a" ? poseObj.sealA : poseObj.sealB;
    bubbleSeal.className = poseObj.isAlert ? "bubble-seal alert" : "bubble-seal";
  }
  if (bubbleQuote) {
    bubbleQuote.textContent = buildDynamicSpeechQuote();
  }

  // 2. Hero Card 1: Cluster Nodes
  const regionSet = new Set(state.mergedNodes.map((n) => n.regionInfo.code).filter(Boolean));
  const normalOnlineCount = Math.max(0, t.onlineCount - t.overloadCount);

  document.getElementById("hmOnlineCount").innerHTML = `${t.onlineCount}<small>/${t.totalCount}</small>`;
  const hmOnlineBadge = document.getElementById("hmOnlineBadge");
  const unknown = t.totalCount - t.onlineCount - t.offlineCount;
  const isClusterAlert = t.offlineCount > 0 || t.overloadCount > 0 || unknown || !t.totalCount || state.pollErrors;
  hmOnlineBadge.className = isClusterAlert ? "hm-badge alert" : "hm-badge online";
  if (state.pollErrors) {
    hmOnlineBadge.textContent = state.lastSuccess ? "上次采样" : "重连中";
  } else if (!t.totalCount || unknown) {
    hmOnlineBadge.textContent = unknown ? unknown + " 台待采样" : "暂无节点";
  } else if (t.offlineCount > 0) {
    hmOnlineBadge.textContent =
      scheme === "a" ? `${t.offlineCount} 台失联` : `× ${t.offlineCount} OFFLINE`;
  } else if (t.overloadCount > 0) {
    hmOnlineBadge.textContent =
      scheme === "a" ? `${t.overloadCount} 台高压` : `!! ${t.overloadCount} OVERLOAD`;
  } else {
    hmOnlineBadge.textContent = scheme === "a" ? "松烟稳态" : "ALL · ONLINE";
  }
  document.getElementById("hmOnlineFoot").textContent =
    `覆盖 ${regionSet.size} 个地区 · ${normalOnlineCount} 常态 / ${t.overloadCount} 高压 / ${t.offlineCount} 失联`;

  // 3. Hero Card 2: Beaufort Wind Force & Avg CPU/RAM
  document.getElementById("hmWindForce").textContent = t.windCode;
  document.getElementById("hmWindName").textContent = t.windName;
  document.getElementById("hmCpuRamSummary").textContent =
    t.onlineCount > 0
      ? `平均算力 ${percent(t.avgCpu)} · 内存 ${percent(t.avgRam)}`
      : "当前无在线活跃节点";

  // 4. Hero Card 3: Live Throughput & Periodic Total Traffic
  const downParts = formatSpeedParts(t.totalDown);
  document.getElementById("hmNetDown").innerHTML =
    `↓ ${downParts.num}<small>${downParts.unit}</small>`;

  const limited = state.mergedNodes.filter((n) => n.quotaInfo.limit > 0);
  const counted = limited.length ? limited : state.mergedNodes;
  const used = counted.some((n) => n.quotaInfo.used === null)
    ? null : counted.reduce((sum, n) => sum + n.quotaInfo.used, 0);
  const limit = limited.reduce((sum, n) => sum + n.quotaInfo.limit, 0);
  const quotaSummary = limit
    ? `周期流量 ${formatBytes(used)} / ${formatBytes(limit)}`
    : `累计流量 ${formatBytes(used)}`;
  document.getElementById("hmNetUpQuota").textContent =
    `↑ ${formatSpeed(t.totalUp)} · ${quotaSummary}`;

  // 5. Hero Card 4: Global Ping Health
  const po = state.pingOverview;
  const hmPingAvg = document.getElementById("hmPingAvg");
  const hmLossBadge = document.getElementById("hmLossBadge");
  const hmPingFoot = document.getElementById("hmPingFoot");

  if (po.globalAvgMs !== null || po.globalLossPct !== null) {
    hmPingAvg.innerHTML = `${po.globalAvgMs ?? '--'}<small>ms</small>`;
    hmLossBadge.textContent = `丢包 ${percent(po.globalLossPct)}`;
    hmLossBadge.className = po.globalLossPct >= 5 ? "hm-badge alert" : "hm-badge subtle";
    const summaryText =
      po.lineSummaries.length > 0
        ? po.lineSummaries
            .map((l) => `${l.name} ${l.avgMs !== null ? `${l.avgMs}ms` : `丢包 ${percent(l.lossPct)}`}`)
            .join(" · ")
        : `已聚合 ${po.tasks.length} 条公共监测链路`;
    hmPingFoot.textContent = po.partialCoverage ? `${summaryText} · 部分实时补齐` : summaryText;
  } else {
    hmPingAvg.innerHTML = `--<small>ms</small>`;
    hmLossBadge.textContent = po.tasks.length > 0 ? `${po.tasks.length} 条任务` : "无公共任务";
    hmLossBadge.className = "hm-badge subtle";
    hmPingFoot.textContent = "点击任意节点可查阅单机多线历史延迟";
  }
}

/* --------------------------------------------------------------------------
   4. Filter, Search, Sort Controls & Dynamic Selectors
   -------------------------------------------------------------------------- */
// Escape reserved filter values and the escape prefix itself.
const filterKey = (s) => s === "all" || s === "__alert__" || s.startsWith("~") ? "~" + s : s;

function syncDynamicFilterControls() {
  const nodes = state.mergedNodes;

  // 1) Group Pills (全部节点 + dynamic groups + 异常/高压)
  const groupCounts = new Map();
  let alertCount = 0;
  for (const n of nodes) {
    const g = filterKey(n.meta.group || "");
    if (g) groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
    if (n.cardState !== "online") alertCount += 1;
  }

  if (
    state.filterGroup !== "all" &&
    state.filterGroup !== "__alert__" &&
    !groupCounts.has(state.filterGroup)
  ) {
    state.filterGroup = "all";
  }

  const pillsContainer = document.getElementById("groupFilterPills");
  if (pillsContainer) {
    const groupButtonsHtml = Array.from(groupCounts.entries())
      .map(
        ([g, count]) => `
          <button type="button" class="f-pill ${state.filterGroup === g ? "active" : ""}" data-group="${escapeHtml(g)}">
            ${escapeHtml(g.replace(/^~/, ""))} <span class="mono">${count}</span>
          </button>
        `
      )
      .join("");

      const pillsHtml = `
      <button type="button" class="f-pill ${state.filterGroup === "all" ? "active" : ""}" data-group="all">
        全部节点 <span class="mono">${nodes.length}</span>
      </button>
      ${groupButtonsHtml}
      <button type="button" class="f-pill alert-pill ${state.filterGroup === "__alert__" ? "active" : ""}" data-group="__alert__">
        异常 / 高压 <span class="mono">${alertCount}</span>
      </button>
    `;
    if (pillsContainer.__lastHtml !== pillsHtml) {
      pillsContainer.innerHTML = pillsHtml;
      pillsContainer.__lastHtml = pillsHtml;
    }
  }

  // 2) Region Dropdown (never slam shut an actively focused <select> during 2s polling)
  const regionSelect = document.getElementById("regionSelect");
  if (regionSelect) {
    const regions = new Map();
    for (const n of nodes) {
      const code = n.regionInfo.code;
      if (!regions.has(code)) {
        regions.set(code, { label: n.regionInfo.label, count: 0 });
      }
      regions.get(code).count += 1;
    }
    if (state.filterRegion !== "all" && !regions.has(state.filterRegion)) {
      state.filterRegion = "all";
    }
    const regionHtml =
      `<option value="all">全部地区 (${regions.size})</option>` +
      Array.from(regions.entries())
        .map(
          ([code, info]) =>
            `<option value="${escapeHtml(code)}" ${state.filterRegion === code ? "selected" : ""}>${escapeHtml(info.label)} (${info.count})</option>`
        )
        .join("");
    if (regionSelect.__lastHtml !== regionHtml && document.activeElement !== regionSelect) {
      regionSelect.innerHTML = regionHtml;
      regionSelect.__lastHtml = regionHtml;
      regionSelect.value = state.filterRegion;
    }
  }

  // 3) Tag Dropdown (;-separated tags; preserve open dropdown menu when focused)
  const tagSelect = document.getElementById("tagSelect");
  if (tagSelect) {
    const tagsMap = new Map();
    for (const n of nodes) {
      for (const tag of n.tagsList) {
        const tg = filterKey(tag);
        tagsMap.set(tg, (tagsMap.get(tg) || 0) + 1);
      }
    }
    if (state.filterTag !== "all" && !tagsMap.has(state.filterTag)) {
      state.filterTag = "all";
    }
    const tagHtml =
      `<option value="all">全部标签 (${tagsMap.size})</option>` +
      Array.from(tagsMap.entries())
        .map(
          ([tg, cnt]) =>
            `<option value="${escapeHtml(tg)}" ${state.filterTag === tg ? "selected" : ""}>#${escapeHtml(tg.replace(/^~/, ""))} (${cnt})</option>`
        )
        .join("");
    if (tagSelect.__lastHtml !== tagHtml && document.activeElement !== tagSelect) {
      tagSelect.innerHTML = tagHtml;
      tagSelect.__lastHtml = tagHtml;
      tagSelect.value = state.filterTag;
    }
  }

  // 4) Sort & Layout UI sync
  const sortSelect = document.getElementById("sortBySelect");
  if (sortSelect) sortSelect.value = state.sortBy;

  const sortDirBtn = document.getElementById("sortDirBtn");
  if (sortDirBtn) sortDirBtn.textContent = state.sortAsc ? "↑" : "↓";

  document.querySelectorAll("#layoutSwitchBox [data-layout]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-layout") === state.layout);
  });

  const hasActiveFilter =
    state.filterGroup !== "all" ||
    state.filterRegion !== "all" ||
    state.filterTag !== "all" ||
    state.searchQuery.trim() !== "";
  const resetBtn = document.getElementById("resetFilterBtn");
  if (resetBtn) resetBtn.classList.toggle("hidden", !hasActiveFilter);
}

function getFilteredAndSortedNodes() {
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = state.mergedNodes.filter((n) => {
    if (state.filterGroup === "__alert__") {
      if (n.cardState === "online") return false;
    } else if (state.filterGroup !== "all") {
      if (filterKey(n.meta.group) !== state.filterGroup) return false;
    }

    if (state.filterRegion !== "all" && n.regionInfo.code !== state.filterRegion) {
      return false;
    }

    if (state.filterTag !== "all" && !n.tagsList.some((tag) => filterKey(tag) === state.filterTag)) {
      return false;
    }

    if (q) {
      const hay = [
        n.meta.name,
        n.meta.region,
        n.regionInfo.code,
        n.meta.group,
        n.tagsList.join(" "),
        n.meta.os,
        n.meta.virtualization,
        n.meta.public_remark
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  const dir = state.sortAsc ? 1 : -1;
  return filtered.sort((a, b) => {
    if (state.sortBy === "cpu" || state.sortBy === "speed") {
      const metric = (s) => !s.online ? null : state.sortBy === "cpu" ? s.cpu
        : s.netIn === null && s.netOut === null ? null : s.netIn + s.netOut;
      const av = metric(a.status);
      const bv = metric(b.status);
      if (av === null || bv === null) return Number(av === null) - Number(bv === null);
      return (av - bv) * dir;
    }
    if (state.sortBy === "expiry") {
      if (a.expiryInfo.hasExpiry !== b.expiryInfo.hasExpiry) {
        return a.expiryInfo.hasExpiry ? -1 : 1;
      }
      return a.expiryInfo.hasExpiry ? (a.expiryInfo.expMs - b.expiryInfo.expMs) * dir : 0;
    }
    // Default: weight
    if (a.meta.weight !== b.meta.weight) {
      return (a.meta.weight - b.meta.weight) * dir;
    }
    return a.meta.name.localeCompare(b.meta.name, "zh-CN") * dir;
  });
}

/* --------------------------------------------------------------------------
   5. Wind-Sculpted Server Cards (.km-node-card) & Ledger Table Renderers
   -------------------------------------------------------------------------- */
function buildStatusBadgeHTML(node) {
  if (node.cardState === "unknown") return '<span class="online-label-text">待采样</span>';
  const scheme = state.scheme;
  if (node.cardState === "overload") {
    return scheme === "a"
      ? `<span class="seal-stamp-a" title="负载达到 ${state.settings.overloadThreshold}%">过载</span>`
      : `<span class="manga-tag-b" title="纯墨排线满载标记">!! 满载</span>`;
  }
  if (node.cardState === "offline") {
    return scheme === "a"
      ? `<span class="seal-stamp-a" title="节点失去心跳">失联</span>`
      : `<span class="manga-tag-b offline" title="节点断风失联">× 断风</span>`;
  }
  if (scheme === "a") {
    return `<span class="status-dot online"></span><span class="online-label-text">在线</span>`;
  }
  return `<span class="status-dot online"></span><span class="online-label-text mono">ONLINE</span>`;
}

function sparkPaths(node) {
  const hist = state.sparkHistory.get(node.uuid) || [];
  const downArr = hist.map((p) => p.netIn);
  const upArr = hist.map((p) => p.netOut);
  const w = 132;
  const h = 28;
  const maxSpeed = Math.max(16 * 1024, ...downArr, ...upArr);

  const toCoords = (arr) => {
    const step = w / Math.max(1, arr.length - 1);
    return arr
      .map((val, i) => {
        if (val === null) return "";
        const x = (arr.length === 1 ? w / 2 : i * step).toFixed(1);
        const y = (h - 2.5 - Math.min(1, Math.max(0, val / maxSpeed)) * (h - 6)).toFixed(1);
        if (arr[i - 1] == null && arr[i + 1] == null) return `M${x},${y}h0`;
        return `${arr[i - 1] == null ? "M" : "L"}${x},${y}`;
      })
      .join(" ");
  };

  const downPath = toCoords(downArr);
  const upPath = toCoords(upArr);
  const areaPath = hist.length < 2 || downArr.includes(null) ? "" : `${downPath} L${w},${h} L0,${h} Z`;

  return [areaPath, upPath, downPath];
}

function buildLiveSparklineSVG(node) {
  const isOverA = node.cardState === "overload" && state.scheme === "a";
  const inkRgb = state.isDark ? "244, 244, 244" : "24, 24, 24";
  const cinnabarHex = state.isDark ? "#E25A4F" : "#C0362C";
  const strokeDown = isOverA ? cinnabarHex : `rgb(${inkRgb})`;
  const strokeUp = `rgba(${inkRgb}, 0.42)`;
  const areaFill = isOverA
    ? state.isDark
      ? "rgba(226, 90, 79, 0.14)"
      : "rgba(192, 54, 44, 0.09)"
    : `rgba(${inkRgb}, ${state.isDark ? 0.11 : 0.065})`;

  return `
    <svg class="nc-spark-svg" viewBox="0 0 132 28" preserveAspectRatio="none" aria-hidden="true">
      <path d="" fill="${areaFill}" />
      <path d="" fill="none" stroke="${strokeUp}" stroke-width="1" stroke-linecap="round" stroke-dasharray="2.5 2.5" />
      <path d="" fill="none" stroke="${strokeDown}" stroke-width="1.45" stroke-linecap="round" />
    </svg>
  `;
}

function buildLeewardWispsSVG() {
  const color =
    state.scheme === "a"
      ? state.isDark
        ? "#E25A4F"
        : "#C0362C"
      : state.isDark
      ? "#F4F4F4"
      : "#141414";
  const opacity = state.scheme === "a" ? "0.48" : "0.68";
  return `
    <svg class="leeward-wisps" viewBox="0 0 22 140" preserveAspectRatio="none" fill="none" aria-hidden="true">
      <path d="M1,22 Q12,19 20,15" stroke="${color}" stroke-opacity="${opacity}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M1,64 Q13,66 21,60" stroke="${color}" stroke-opacity="${opacity}" stroke-width="1.05" stroke-linecap="round"/>
      <path d="M1,110 Q11,107 19,113" stroke="${color}" stroke-opacity="${opacity}" stroke-width="1.15" stroke-linecap="round"/>
    </svg>
  `;
}

function buildNodePingClusterHTML(node) {
  const pInfo = state.pingOverview.nodePingSummary.get(node.uuid);
  if (node.status.online === null) return '<span class="ping-text mono">暂无采样</span>';
  if (!node.status.online) {
    const bars = Array.from({ length: 6 }, (_, i) => {
      const cls = state.scheme === "a" ? "p-bar loss-a" : "p-bar loss-b";
      return `<span class="${cls}" style="height:${i < 2 ? 6 : 11}px"></span>`;
    }).join("");
    return `
      <div class="ping-cluster">
        <div class="ping-bars">${bars}</div>
        <span class="ping-text mono">心跳超时</span>
      </div>
    `;
  }

  if (pInfo && pInfo.bars.length > 0) {
    const barsHtml = pInfo.bars
      .map((b) => {
        if (b.lost) {
          const cls = state.scheme === "a" ? "p-bar loss-a" : "p-bar loss-b";
          return `<span class="${cls}" style="height:11px" title="${escapeHtml(b.taskName)}: 丢包"></span>`;
        }
        const h = clamp(Math.round((b.ms / 160) * 13), 3, 13);
        const cls = state.scheme === "a" && node.cardState === "online" ? "p-bar good-a" : "p-bar";
        return `<span class="${cls}" style="height:${h}px" title="${escapeHtml(b.taskName)}: ${Math.round(b.ms)}ms"></span>`;
      })
      .join("");
    const lossNote = pInfo.lossPct >= 1 ? ` · 丢 ${pInfo.lossPct.toFixed(1)}%` : "";
    return `
      <div class="ping-cluster">
        <div class="ping-bars">${barsHtml}</div>
        <span class="ping-text mono">${pInfo.avgMs !== null ? `${pInfo.avgMs} ms` : "--"}${lossNote}</span>
      </div>
    `;
  }

  return `
    <div class="ping-cluster">
      <span class="ping-text mono">负载 ${decimal(node.status.load1)} · 速写详情 ↗</span>
    </div>
  `;
}

function buildQuotaAndBillingTagHTML(node) {
  if (!state.settings.showBillingAndQuota) return "";
  const parts = [];
  if (node.quotaInfo.limit > 0) {
    parts.push(`${formatBytes(node.quotaInfo.used)} / ${formatBytes(node.quotaInfo.limit)}`);
  } else if (node.quotaInfo.used > 0) {
    parts.push(`累计 ${formatBytes(node.quotaInfo.used)}`);
  }

  if (node.expiryInfo.hasExpiry) {
    parts.push(node.expiryInfo.expiryText);
  } else if (node.expiryInfo.billingText) {
    parts.push(node.expiryInfo.billingText);
  }

  if (parts.length === 0) return "";
  const cls = node.expiryInfo.isExpiringSoon ? "quota-tag mono expiring-soon" : "quota-tag mono";
  return `<span class="${cls}" title="计费方式: ${node.quotaInfo.label}">${escapeHtml(parts.join(" · "))}</span>`;
}

function formatNodeSpecsLine(node) {
  const m = node.meta;
  const segs = [];
  if (m.virtualization) segs.push(m.virtualization);
  if (m.cpu_cores > 0 || m.mem_total > 0) {
    const c = m.cpu_cores > 0 ? `${m.cpu_cores}C` : "";
    const g = m.mem_total > 0 ? formatBytes(m.mem_total, 0).replace(/\s+/g, "") : "";
    segs.push([c, g].filter(Boolean).join(" "));
  }
  if (m.os) {
    segs.push(m.os.split(/\s+/).slice(0, 2).join(" "));
  }
  if (node.status.online && node.status.uptime > 0) {
    segs.push(`在线 ${formatUptime(node.status.uptime)}`);
  } else if (node.status.online === false) {
    segs.push(`${formatRelativeAgo(node.status.updatedAt)}失联`);
  }
  return segs.join(" · ") || "标准探针节点";
}


function renderNodeCardInnerHTML(node) {
  const isOffline = node.cardState === "offline";
  const tagsRow =
    node.tagsList.length > 0
      ? `<div class="nc-tags-row">${node.tagsList
          .slice(0, 4)
          .map((t) => `<span class="nc-mini-tag">#${escapeHtml(t)}</span>`)
          .join("")}</div>`
      : "";

  const leafStroke =
    state.scheme === "a"
      ? state.isDark
        ? "#E25A4F"
        : "#C0362C"
      : state.isDark
      ? "#D6D6D6"
      : "#3F3F3F";
  const elegyTitle =
    state.scheme === "a" ? "风止叶落 · 等待心跳重连" : "── · · ── 墨迹中断 · 信号静默";

  return `
      ${node.cardState === "overload" ? buildLeewardWispsSVG() : ""}
      <div class="nc-head">
        <div class="nc-head-left">
          <div class="nc-title-group">
            <span class="nc-region-tag">${escapeHtml(node.regionInfo.code)}</span>
            <h3 class="nc-name">${escapeHtml(node.meta.name)}</h3>
          </div>
          <div class="nc-specs"></div>
          ${tagsRow}
        </div>
        <div class="nc-status-area">
          ${buildStatusBadgeHTML(node)}
        </div>
      </div>

      <div class="nc-meters">
        ${["CPU", "RAM", "DISK"].map((label) => `
          <div class="meter-row">
            <span class="meter-label">${label}</span>
            <div class="meter-track"><div></div></div>
            <span></span>
          </div>`).join("")}
      </div>

      ${
        isOffline
          ? `
        <div class="nc-offline-elegy">
          <div class="elegy-left">
            <svg width="24" height="20" viewBox="0 0 26 22" fill="none" aria-hidden="true">
              <path d="M4,15 Q12,4 23,8 Q15,19 4,15 Z M4,15 L22,8" stroke="${leafStroke}" stroke-width="1.35" stroke-linecap="round"/>
              <path d="M2,19 L24,19" stroke="currentColor" stroke-opacity="0.28" stroke-width="1" stroke-dasharray="2 2"/>
            </svg>
            <div>
              <div class="elegy-text">${elegyTitle}</div>
              <div class="elegy-sub mono"></div>
            </div>
          </div>
        </div>
      `
          : `
        <div class="nc-net-box">
          <div class="nc-speeds mono">
            <span class="spd-down"></span>
            <span class="spd-up"></span>
          </div>
          ${buildLiveSparklineSVG(node)}
        </div>
      `
      }

      <div class="nc-foot">
      </div>
  `;
}

function ledgerBody(wrap) {
  if (!wrap.firstElementChild) {
    wrap.innerHTML = `
      <table class="km-ledger-table">
        <thead><tr>
          <th>状态</th><th>节点 / 规格</th><th>CPU</th><th>内存</th><th>磁盘</th>
          <th>实时风速 (↓ / ↑)</th><th>链路延迟</th><th>配额与到期</th>
        </tr></thead>
        <tbody></tbody>
      </table>`;
  }
  return wrap.querySelector("tbody");
}

function ledgerCells(n) {
  return `
    <td><div class="nc-status-area">${buildStatusBadgeHTML(n)}</div></td>
    <td>
      <div class="nc-title-group">
        <span class="nc-region-tag">${escapeHtml(n.regionInfo.code)}</span>
        <strong class="nc-name" style="font-size:13.5px">${escapeHtml(n.meta.name)}</strong>
      </div>
      <div class="nc-specs"></div>
    </td>
    <td class="ledger-bar-cell"></td><td class="ledger-bar-cell"></td><td class="ledger-bar-cell"></td>
    <td class="mono"></td><td class="mono"></td><td></td>`;
}

function setText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function setMarkup(el, html) {
  if (el.__lastHtml === html) return;
  el.innerHTML = html;
  el.__lastHtml = html;
}

function updateMeter(el, pct, table) {
  const over = pct >= state.settings.overloadThreshold;
  const value = percent(pct);
  if (el.__value === value && el.__over === over) return;
  el.__value = value;
  el.__over = over;
  const fill = "meter-fill" + (over ? " overload-" + state.scheme : "");
  const label = (table ? "mono" : "meter-val mono") + (over ? " overload-text-" + state.scheme : "");
  if (table && pct === null) {
    el.innerHTML = '<span class="mono" style="color:var(--ink-faint)">--</span>';
    return;
  }
  if (table && !el.querySelector(".ledger-mini-meter")) {
    el.innerHTML = '<div class="ledger-mini-meter"><div class="meter-track"><div></div></div><span></span></div>';
  }
  const meter = table ? el.firstElementChild : el;
  const text = meter.lastElementChild;
  const bar = text.previousElementSibling.firstElementChild;
  bar.className = fill;
  bar.style.width = pct === null ? "0%" : percent(clamp(pct, 0, 100));
  text.className = label;
  text.style.color = pct === null ? "var(--ink-faint)" : "";
  setText(text, value);
}

function updateNodeElement(el, node, table) {
  const { status: st, cardState, meta } = node;
  const offline = cardState === "offline";
  // Rebuild only when the structure or static content changes.
  const key = JSON.stringify([state.scheme, state.isDark, cardState, meta.name,
    node.regionInfo.code, node.tagsList.slice(0, 4), state.settings.overloadThreshold]);
  if (el.__structure !== key) {
    el.__structure = key;
    el.setAttribute("aria-label", `查看 ${meta.name} 历史速写详情`);
    el.className = table ? (offline ? "row-offline" : "")
      : "km-node-card" + (offline ? " is-offline" : cardState === "overload" ? " is-overload" : "");
    el.innerHTML = table ? ledgerCells(node) : renderNodeCardInnerHTML(node);
    el.__meters = el.querySelectorAll(table ? ".ledger-bar-cell" : ".meter-row");
    el.__paths = el.querySelectorAll(".nc-spark-svg path");
  }
  setText(el.querySelector(".nc-specs"), formatNodeSpecsLine(node));
  [st.cpu, st.ramPct, st.diskPct].forEach((pct, i) => {
    updateMeter(el.__meters[i], offline ? null : pct, table);
  });
  const down = "↓ " + formatSpeed(st.netIn);
  const up = "↑ " + formatSpeed(st.netOut);
  const quota = buildQuotaAndBillingTagHTML(node);
  if (table) {
    const ping = state.pingOverview.nodePingSummary.get(node.uuid);
    setText(el.cells[5], offline ? "── 断风静默 ──" : down + " · " + up);
    setText(el.cells[6], offline ? "心跳超时" : ping?.avgMs != null ? ping.avgMs + " ms"
      : ping?.lossPct === 100 ? "丢包 100%" : "Load " + decimal(st.load1));
    setMarkup(el.cells[7], quota || '<span class="mono" style="color:var(--ink-faint)">--</span>');
  } else {
    if (offline) {
      setText(el.querySelector(".elegy-sub"), "Last heartbeat · " + formatRelativeAgo(st.updatedAt));
    } else {
      setText(el.querySelector(".spd-down"), down);
      setText(el.querySelector(".spd-up"), up);
      sparkPaths(node).forEach((path, i) => {
        const line = el.__paths[i];
        if (line.getAttribute("d") !== path) line.setAttribute("d", path);
      });
    }
    setMarkup(el.querySelector(".nc-foot"), buildNodePingClusterHTML(node) + quota);
  }
}

let selectionDeferred = false;
function renderNodesList({ force = false } = {}) {
  const nodes = getFilteredAndSortedNodes();
  const grid = document.getElementById("nodesGrid");
  const wrap = document.getElementById("nodesTableWrap");
  const table = state.layout === "table";
  grid.classList.toggle("hidden", table || !nodes.length);
  wrap.classList.toggle("hidden", !table || !nodes.length);
  document.getElementById("emptyStateBox").classList.toggle("hidden", !!nodes.length);
  const parent = table ? ledgerBody(wrap) : grid;
  // Release retained DOM from the inactive layout when switching between Grid and Table
  if (table && grid.childElementCount > 0) {
    grid.replaceChildren();
  } else if (!table && wrap.firstElementChild) {
    wrap.replaceChildren();
  }
  const existing = new Map(Array.from(parent.children, (el) => [el.dataset.nodeUuid, el]));
  const selection = !force && window.getSelection();
  const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  nodes.forEach((node, index) => {
    let el = existing.get(node.uuid);
    existing.delete(node.uuid);
    if (!el) {
      el = document.createElement(table ? "tr" : "article");
      el.dataset.nodeUuid = node.uuid;
      el.tabIndex = 0;
      el.setAttribute("role", "button");
    }
    if (range && range.intersectsNode(el)) selectionDeferred = true;
    else updateNodeElement(el, node, table);
    const current = parent.children[index];
    if (current !== el) {
      const focused = document.activeElement === el;
      parent.insertBefore(el, current || null);
      if (focused) el.focus({ preventScroll: true });
    }
  });
  for (const el of existing.values()) el.remove();
}

function renderDashboard({ force = false } = {}) {
  if (force) renderHeaderBranding();
  renderHeroSection();
  syncDynamicFilterControls();
  renderNodesList({ force });

  if (state.windGear === "static") heroWind.step(0.016);
  if (state.drawerUuid) {
    renderDrawerHeaderAndSpecs();
  }
}

/* --------------------------------------------------------------------------
   6. 「速写本」 Slide-Out Node Historical Detail Drawer & SPA Route Sync
   -------------------------------------------------------------------------- */
function isProtectedBackendRoute() {
  const p = window.location.pathname || "/";
  return p.startsWith("/admin") || p.startsWith("/terminal");
}

function readNodeUuidFromUrl() {
  if (isProtectedBackendRoute()) return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get("node")) return params.get("node");
  const pathname = window.location.pathname || "/";
  const pm = pathname.match(/^\/(?:node|instance)\/([^/?#]+)/);
  const match = pm || window.location.hash.match(/^#\/?(?:node|instance)\/([^/?&]+)/);
  try {
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function syncDrawerUrl(uuid, replace = false) {
  if (isProtectedBackendRoute()) return;
  try {
    const url = new URL(window.location.href);
    if (/^#\/?(?:node|instance)\//.test(url.hash)) url.hash = "";
    if (/^\/(?:node|instance)\/[^/?#]+/.test(url.pathname)) {
      url.pathname = "/";
    }
    if (uuid) {
      url.searchParams.set("node", uuid);
    } else {
      url.searchParams.delete("node");
    }
    if (replace) {
      window.history.replaceState({ node: uuid }, "", url.toString());
    } else {
      window.history.pushState({ node: uuid }, "", url.toString());
    }
  } catch {}
}

function renderDrawerHeaderAndSpecs() {
  const node = state.mergedNodes.find((n) => n.uuid === state.drawerUuid);
  if (!node) return;

  document.getElementById("drawerRegionTag").textContent = node.regionInfo.code;
  document.getElementById("drawerNodeName").textContent = node.meta.name;
  document.getElementById("drawerStatusBadge").innerHTML = buildStatusBadgeHTML(node);

  const subParts = [
    node.meta.group ? `分组: ${node.meta.group}` : null,
    node.meta.os || null,
    node.meta.arch || null,
    node.status.online === null ? "暂无采样" : node.status.online ? `连续在线 ${formatUptime(node.status.uptime)}` : `离线 · 上次采样 ${formatRelativeAgo(node.status.updatedAt)}`
  ].filter(Boolean);
  document.getElementById("drawerSubSpecs").textContent = subParts.join(" · ");

  const m = node.meta;
  const st = node.status;
  const q = node.quotaInfo;
  const ex = node.expiryInfo;

  const cpuTitle = [m.cpu_name, m.cpu_cores > 0 ? `${m.cpu_cores} Cores` : ""].filter(Boolean).join(" · ") || "--";
  const ramDetail =
    st.ramTotal > 0
      ? `${formatBytes(st.ramUsed)} / ${formatBytes(st.ramTotal)} (${percent(st.ramPct)})`
      : percent(st.ramPct);
  const swapDetail =
    st.swapTotal > 0
      ? `${formatBytes(st.swapUsed)} / ${formatBytes(st.swapTotal)}`
      : "未启用 Swap";
  const diskDetail =
    st.diskTotal > 0
      ? `${formatBytes(st.diskUsed)} / ${formatBytes(st.diskTotal)} (${percent(st.diskPct)})`
      : percent(st.diskPct);

  const quotaTitle =
    q.limit > 0
      ? `${formatBytes(q.used)} / ${formatBytes(q.limit)} (${percent(q.pct)} · ${q.label} [${m.traffic_limit_type || "sum"}])`
      : `累计 ↑${formatBytes(st.netTotalUp)} / ↓${formatBytes(st.netTotalDown)} (${q.label})`;

  const quotaBarHtml =
    q.pct !== null
      ? `
      <div class="meter-track dsl-quota-bar">
        <div class="${q.pct >= state.settings.overloadThreshold ? (state.scheme === "a" ? "meter-fill overload-a" : "meter-fill overload-b") : "meter-fill"}" style="width:${percent(Math.min(100, q.pct))}"></div>
      </div>
    `
      : "";

  const billingParts = state.settings.showBillingAndQuota
    ? [ex.billingText, ex.hasExpiry ? ex.expiryText : "长期有效"]
    : [];
  const billingSummary =
    [...billingParts, node.tagsList.map((t) => `#${t}`).join(" ")]
      .filter(Boolean)
      .join(" · ");

  const remarkBlock = m.public_remark
    ? `
      <div class="dsl-item span-full">
        <div class="dsl-label">公开备注 · REMARK</div>
        <div class="dsl-val" style="white-space:normal">${escapeHtml(m.public_remark)}</div>
      </div>
    `
    : "";

  setMarkup(
    document.getElementById("drawerSpecsGrid"),
    `
    <div class="dsl-item">
      <div class="dsl-label">处理器规格 · CPU</div>
      <div class="dsl-val" title="${escapeHtml(cpuTitle)}">${escapeHtml(cpuTitle)}</div>
    </div>
    <div class="dsl-item">
      <div class="dsl-label">系统负载 · LOAD (1 / 5 / 15m)</div>
      <div class="dsl-val mono">${decimal(st.load1)} / ${decimal(st.load5)} / ${decimal(st.load15)}</div>
    </div>
    <div class="dsl-item">
      <div class="dsl-label">进程与连接 · PROC / CONN</div>
      <div class="dsl-val mono">${st.process ?? "--"} 进程 · TCP ${st.connections ?? "--"} / UDP ${st.connectionsUdp ?? "--"}</div>
    </div>
    <div class="dsl-item">
      <div class="dsl-label">物理内存 · RAM</div>
      <div class="dsl-val mono">${escapeHtml(ramDetail)}</div>
    </div>
    <div class="dsl-item">
      <div class="dsl-label">交换分区 · SWAP</div>
      <div class="dsl-val mono">${escapeHtml(swapDetail)}</div>
    </div>
    <div class="dsl-item">
      <div class="dsl-label">存储空间 · DISK</div>
      <div class="dsl-val mono">${escapeHtml(diskDetail)}</div>
    </div>
    <div class="dsl-item span-full">
      <div class="dsl-label">流量配额核算 · TRAFFIC QUOTA &amp; BILLING</div>
      <div class="dsl-val mono">${escapeHtml(quotaTitle)}${billingSummary ? ` · ${escapeHtml(billingSummary)}` : ""}</div>
      ${state.settings.showBillingAndQuota ? quotaBarHtml : ""}
    </div>
    ${remarkBlock}
  `
  );
}

function redrawDrawerChartsFromCache(section) {
  if (!state.drawerUuid) return;
  const m = state.drawerLastMetrics;
  if (m && section !== "ping") {
    attachDualAreaChart(
      document.getElementById("chartCpuRam"),
      document.getElementById("chartCpuRamReadout"),
      {
        primary: m.cpu,
        secondary: m.ram,
        primaryLabel: "CPU",
        secondaryLabel: "RAM",
        yMaxFixed: 100,
        thresholdVal: state.settings.overloadThreshold,
        formatValue: (v) => `${v.toFixed(1)}%`,
        scheme: state.scheme,
        isDark: state.isDark
      }
    );

    attachDualAreaChart(
      document.getElementById("chartNetwork"),
      document.getElementById("chartNetReadout"),
      {
        primary: m.netIn,
        secondary: m.netOut,
        primaryLabel: "↓入站",
        secondaryLabel: "↑出站",
        yMaxFixed: null,
        thresholdVal: null,
        formatValue: formatSpeed,
        scheme: state.scheme,
        isDark: state.isDark
      }
    );
  }

  if (state.drawerLastPing && section !== "metrics") {
    attachMultiPingChart(
      document.getElementById("chartPing"),
      document.getElementById("chartPingReadout"),
      document.getElementById("drawerPingLegend"),
      state.drawerLastPing.tasks,
      { scheme: state.scheme, isDark: state.isDark }
    );
  }
}

function resetDrawerCharts() {
  state.drawerRequest?.controller.abort();
  state.drawerRequest = null;
  state.drawerLastMetrics = null;
  state.drawerLastPing = null;
  for (const id of ["chartCpuRam", "chartNetwork", "chartPing"]) {
    const canvas = document.getElementById(id);
    canvas.onpointermove = canvas.onpointerleave = null;
    canvas.width = canvas.width;
  }
  for (const id of ["chartCpuRamReadout", "chartNetReadout", "chartPingReadout", "drawerPingLegend"]) {
    document.getElementById(id).textContent = "";
  }
}

function refreshRecentChart() {
  const request = state.drawerRequest;
  if (!request?.recent) return;
  const { points, source } = request.recent;
  const byTime = new Map(points.map((p) => [p.ts, p]));
  for (const p of state.sparkHistory.get(request.uuid) || []) byTime.set(p.ts, p);
  const rows = [...byTime.values()].sort((a, b) => a.ts - b.ts);
  const series = (key) => rows.filter((p) => Number.isFinite(p[key])).map((p) => ({ ts: p.ts, value: p[key] }));
  state.drawerLastMetrics = {
    cpu: series("cpu"), ram: series("ram"), netIn: series("netIn"), netOut: series("netOut"),
    source: points.length ? source : "实时采样窗口缓存"
  };
  redrawDrawerChartsFromCache("metrics");
}

async function loadDrawerHistoricalData() {
  const { drawerUuid: uuid, drawerRange: range } = state;
  const node = state.mergedNodes.find((n) => n.uuid === uuid);
  if (!node) return;
  const active = state.drawerRequest;
  if (active?.pending && active.uuid === uuid && active.range === range) return;
  resetDrawerCharts();
  const controller = new AbortController();
  const { signal } = controller;
  const request = { uuid, range, controller, pending: true };
  state.drawerRequest = request;
  const src = document.getElementById("drawerMetricSource");
  src.textContent = "正在拉取历史曲线…";
  const hours = range === "recent" ? 1 : Number(range);
  const metrics = range === "recent"
    ? rpcClient.getNodeRecentRecords(uuid, node.meta, signal)
    : rpcClient.getNodeHistoricalMetrics(uuid, hours, node.meta, signal);
  const ping = rpcClient.getNodePingHistory(uuid, hours, state.pingOverview.tasks, signal);

  await Promise.all([
    metrics.then((data) => {
      if (signal.aborted) return;
      if (range === "recent") {
        request.recent = data;
        refreshRecentChart();
      } else {
        state.drawerLastMetrics = data;
        redrawDrawerChartsFromCache("metrics");
      }
      src.textContent = state.drawerLastMetrics.source;
    }).catch((err) => {
      if (signal.aborted) return;
      if (range === "recent" && !err.isAuthError) {
        request.recent = { points: [] };
        refreshRecentChart();
        src.textContent = "历史不可用 · 实时采样窗口缓存";
      } else src.textContent = err.isAuthError ? "无历史数据访问权限" : "历史曲线加载失败";
    }),
    ping.then((data) => {
      if (signal.aborted) return;
      state.drawerLastPing = data;
      redrawDrawerChartsFromCache("ping");
    }).catch((err) => {
      if (!signal.aborted) document.getElementById("chartPingReadout").textContent =
        err.isAuthError ? "无 Ping 访问权限" : "Ping 加载失败";
    })
  ]);
  request.pending = false;
}

function openNodeDrawer(uuid, { pushUrl = true } = {}) {
  if (state.gatekeeperActive) return;
  const node = state.mergedNodes.find((n) => n.uuid === uuid);
  if (!node) return;

  if (!state.drawerUuid) state.drawerReturnFocus = document.activeElement;
  state.drawerUuid = uuid;
  document.getElementById("mainShell").inert = true;
  document.getElementById("detailDrawerBackdrop").classList.remove("hidden");
  const drawer = document.getElementById("detailDrawer");
  drawer.inert = false;
  drawer.classList.remove("hidden");

  document.querySelectorAll("#drawerRangeTabs .r-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-range") === state.drawerRange);
  });

  if (pushUrl) syncDrawerUrl(uuid, false);

  renderDrawerHeaderAndSpecs();
  document.getElementById("drawerCloseBtn").focus({ preventScroll: true });
  loadDrawerHistoricalData();
}

function closeNodeDrawer({ pushUrl = true } = {}) {
  if (!state.drawerUuid) return;
  state.drawerUuid = null;
  resetDrawerCharts();
  clearDrawerDomContent();
  if (!state.gatekeeperActive) {
    document.getElementById("mainShell").inert = false;
    state.drawerReturnFocus?.focus({ preventScroll: true });
  }
  state.drawerReturnFocus = null;
  document.getElementById("detailDrawerBackdrop").classList.add("hidden");
  document.getElementById("detailDrawer").classList.add("hidden");
  if (pushUrl) syncDrawerUrl(null, false);
}

function stepDrawerNeighbor(offset) {
  if (!state.drawerUuid) return;
  const list = getFilteredAndSortedNodes();
  const pool = list.length > 0 ? list : state.mergedNodes;
  if (pool.length <= 1) return;
  const idx = pool.findIndex((n) => n.uuid === state.drawerUuid);
  const nextIdx = (Math.max(0, idx) + offset + pool.length) % pool.length;
  openNodeDrawer(pool[nextIdx].uuid, { pushUrl: true });
}

/* --------------------------------------------------------------------------
   7. Configurable Telemetry Polling Loop (Auto-Sleeps in Background Tab)
   -------------------------------------------------------------------------- */
let pollingStarted = false;
let syncing = false;
let wakeRequested = false;
let pingPending = false;
let dashboardPainted = false;

async function refreshPingOverview() {
  if (pingPending) return;
  pingPending = true;
  try {
    const overview = await rpcClient.getPublicPingOverview();
    state.pingOverview = enrichPingOverviewFromStatusMap(
      overview, state.statusMap, new Set(state.nodesMeta.map((n) => n.uuid))
    );
    if (dashboardPainted && !document.hidden) {
      renderHeroSection();
      renderNodesList();
    }
  } catch (err) {
    console.warn("Ping 统计暂不可用", err.name);
  } finally {
    pingPending = false;
  }
}

async function refreshCluster(forceMeta = false) {
  const needMeta = forceMeta || !state.nodesMeta.length || Date.now() - state.lastMeta >= 30000;
  // Settle both before retrying. Never let an older request commit a later frame.
  const [latest, meta] = await Promise.allSettled([
    rpcClient.getNodesLatestStatus(),
    needMeta ? rpcClient.getNodesInformation() : state.nodesMeta
  ]);
  const failures = [latest, meta].filter((r) => r.status === "rejected").map((r) => r.reason);
  if (failures.length) throw failures.find((err) => err.isAuthError) || failures[0];
  state.statusMap = latest.value;
  state.nodesMeta = meta.value;
  if (needMeta) state.lastMeta = Date.now();
  state.lastSuccess = Date.now();
  state.pollErrors = 0;
  mergeNodesAndTelemetry();
  if (state.drawerUuid && !state.nodesMeta.some((n) => n.uuid === state.drawerUuid)) {
    closeNodeDrawer({ pushUrl: false });
    syncDrawerUrl(null, true);
  }
}

function syncSettingsDependentViews() {
  if (state.nodesMeta.length > 0) {
    mergeNodesAndTelemetry();
  }
  renderDashboard({ force: true });
  redrawDrawerChartsFromCache();
  if (!state.loadingExited) {
    const loadingSeal = document.getElementById("loadingSealBadge");
    if (loadingSeal) loadingSeal.textContent = state.scheme === "a" ? "听风" : "SYNC";
    const gkSeal = document.getElementById("gatekeeperSeal");
    if (gkSeal) gkSeal.textContent = state.scheme === "a" ? "门扉" : "AUTH";
    spriteBank.draw(document.getElementById("loadingMascotCanvas"), state.loadingPose, state.isDark);
    if (loadingWind) loadingWind.step(0.016);
  }
  if (heroWind) heroWind.step(0.016);
}

async function syncCluster(forceMeta) {
  try {
    if (state.needsSettings && pollingStarted) {
      try {
        const settings = await rpcClient.fetchPublicSettings();
        applyPublicAndManagedSettings(settings);
        state.needsSettings = false;
        state.settingsDirty = true;
        scheduleAnimation();
        syncSettingsDependentViews();
      } catch (err) {
        console.warn("暂用默认站点配置", err.name);
      }
    }
    await refreshCluster(forceMeta);
  } catch (err) {
    if (err.isAuthError) {
      try {
        const session = await rpcClient.fetchMe();
        if (session?.logged_in === false) {
          state.authChecked = false;
          await promptPrivateProbeGatekeeper();
          state.authChecked = true;
          if (pollingStarted) await dismissLoadingWithSharedMascotTransition(true);
          await refreshCluster(true);
          void refreshPingOverview();
          return;
        }
      } catch (retryError) {
        err = retryError;
      }
    }
    if (!(err instanceof RpcError || err instanceof DOMException)) console.warn("同步失败", err.name);
    state.pollErrors++;
    rpcClient.setTransport("offline");
    if (!state.telemetry) mergeNodesAndTelemetry();
  }
}

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (!pollingStarted || document.hidden || syncing) return;
  const base = state.settings.pollingIntervalSec * 1000;
  const delay = Math.min(30000, base * 2 ** Math.min(5, state.pollErrors));
  state.pollTimer = setTimeout(pollLatestTelemetry, delay);
}

async function pollLatestTelemetry(wake = false) {
  if (!pollingStarted || document.hidden) return;
  if (syncing) {
    wakeRequested ||= wake;
    return;
  }
  clearTimeout(state.pollTimer);
  syncing = true;
  try {
    await syncCluster(wake || state.pollErrors > 0);
    updateRpcHeaderPill();
    const forceRender = state.settingsDirty;
    state.settingsDirty = false;
    renderDashboard({ force: forceRender });
    if (forceRender) {
      redrawDrawerChartsFromCache();
    }
    if (!state.pollErrors) {
      if (!state.drawerUuid) {
        const target = readNodeUuidFromUrl();
        if (target) openNodeDrawer(target, { pushUrl: false });
      }
      if (state.drawerRange === "recent" && state.drawerUuid) refreshRecentChart();
      if (wake || state.pingPollCounter++ % 15 === 0) void refreshPingOverview();
    }
  } finally {
    syncing = false;
    if (wakeRequested) {
      wakeRequested = false;
      pollLatestTelemetry(true);
    } else schedulePoll();
  }
}

let animationFrame = null;
let lastNow = 0;
function scheduleAnimation() {
  if (animationFrame !== null || document.hidden || state.windGear === "static") return;
  animationFrame = requestAnimationFrame((now) => {
    animationFrame = null;
    if (document.hidden || state.windGear === "static") return;
    const dt = Math.min(0.05, (now - lastNow) / 1000);
    lastNow = now;
    if (!state.loadingExited) loadingWind.step(dt);
    heroWind.step(dt);
    scheduleAnimation();
  });
}

/* --------------------------------------------------------------------------
   8. Interactive Event Listeners
   -------------------------------------------------------------------------- */
function bindEvents() {
  document.addEventListener("selectionchange", () => {
    if (selectionDeferred && window.getSelection()?.isCollapsed) {
      selectionDeferred = false;
      renderNodesList();
    }
  });
  // Skip loading prologue button (never hides curtain before auth check completes or while gatekeeper is active)
  document.getElementById("btnSkipLoading")?.addEventListener("click", () => {
    state.loadingSkipped = true;
    state.holdLoading = false;
    if (!state.authChecked || state.gatekeeperActive) return;
    dismissLoadingWithSharedMascotTransition(false);
  });

  // Quick Scheme A <-> Scheme B Toggle (when permitted by admin managed settings)
  document.getElementById("schemeQuickToggle")?.addEventListener("click", () => {
    if (!state.settings.allowVisitorSchemeSwitch) return;
    state.scheme = state.scheme === "a" ? "b" : "a";
    try {
      localStorage.setItem("windward_visitor_scheme", state.scheme);
    } catch {}
    syncDocumentAttributes();
    renderDashboard({ force: true });
    redrawDrawerChartsFromCache();
    if (heroWind) heroWind.step(0.016);
  });

  // Wind Motion Gear Toggle (实时遥测风力 -> 静谧微风 -> 定格纯线稿)
  document.getElementById("windGearToggle")?.addEventListener("click", () => {
    const order = ["telemetry", "calm", "static"];
    const next = order[(order.indexOf(state.windGear) + 1) % order.length];
    state.windGear = next;
    scheduleAnimation();
    try {
      localStorage.setItem("windward_wind_gear", next);
    } catch {}
    syncDocumentAttributes();
    renderHeaderBranding();
    if (heroWind) heroWind.step(0.016);
  });

  // Day ("素笺晴风") <-> Night ("夜岚银墨") Toggle (synced with localStorage.appearance)
  document.getElementById("appearanceToggle")?.addEventListener("click", () => {
    state.isDark = !state.isDark;
    try {
      localStorage.setItem("appearance", state.isDark ? "dark" : "light");
    } catch {}
    syncDocumentAttributes();
    renderDashboard({ force: true });
    redrawDrawerChartsFromCache();
    if (!state.loadingExited) {
      spriteBank.draw(document.getElementById("loadingMascotCanvas"), state.loadingPose, state.isDark);
      if (loadingWind) loadingWind.step(0.016);
    }
    if (heroWind) heroWind.step(0.016);
  });

  // Mascot Belly-Pat Q-Bounce Easter Egg (race-free)
  const triggerBellyPat = () => {
    if (state.gatekeeperActive) return;
    state.customQuoteIdx += 1;
    state.pose = "happy";
    syncDocumentAttributes();
    renderHeroSection();
    if (heroWind) heroWind.step(0.016);

    clearTimeout(state.tapTimer);
    state.tapTimer = setTimeout(() => {
      state.tapTimer = null;
      state.pose = state.naturalPose || "normal";
      syncDocumentAttributes();
      renderHeroSection();
      if (heroWind) heroWind.step(0.016);
    }, 2800);
  };

  const mascotStage = document.getElementById("mascotStage");
  mascotStage?.addEventListener("click", triggerBellyPat);
  mascotStage?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      triggerBellyPat();
    }
  });

  // Group Filter Pills delegation
  document.getElementById("groupFilterPills")?.addEventListener("click", (ev) => {
    const pill = ev.target.closest("[data-group]");
    if (!pill) return;
    state.filterGroup = pill.getAttribute("data-group") || "all";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  // Layout Switch (Grid vs Ledger Table)
  document.getElementById("layoutSwitchBox")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-layout]");
    if (!btn) return;
    state.layout = btn.getAttribute("data-layout") || "grid";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  // Search Input
  document.getElementById("searchInput")?.addEventListener("input", (ev) => {
    state.searchQuery = ev.target.value || "";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  // Region & Tag Selects
  document.getElementById("regionSelect")?.addEventListener("change", (ev) => {
    state.filterRegion = ev.target.value || "all";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  document.getElementById("tagSelect")?.addEventListener("change", (ev) => {
    state.filterTag = ev.target.value || "all";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  // Sort Field & Direction
  document.getElementById("sortBySelect")?.addEventListener("change", (ev) => {
    state.sortBy = ev.target.value || "weight";
    state.sortAsc = state.sortBy === "weight" || state.sortBy === "expiry";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  document.getElementById("sortDirBtn")?.addEventListener("click", () => {
    state.sortAsc = !state.sortAsc;
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  });

  // Reset Filters
  const resetAllFilters = () => {
    state.filterGroup = "all";
    state.filterRegion = "all";
    state.filterTag = "all";
    state.searchQuery = "";
    const inp = document.getElementById("searchInput");
    if (inp) inp.value = "";
    syncDynamicFilterControls();
    renderNodesList({ force: true });
  };
  document.getElementById("resetFilterBtn")?.addEventListener("click", resetAllFilters);
  document.getElementById("emptyResetBtn")?.addEventListener("click", resetAllFilters);

  // Card & Ledger Row Click -> Open Sketchbook Detail Drawer
  const onNodeActivate = (ev) => {
    if (state.gatekeeperActive) return;
    const cardOrRow = ev.target.closest("[data-node-uuid]");
    if (!cardOrRow) return;
    const uuid = cardOrRow.getAttribute("data-node-uuid");
    if (uuid) openNodeDrawer(uuid, { pushUrl: true });
  };
  for (const id of ["nodesGrid", "nodesTableWrap"]) {
    const container = document.getElementById(id);
    container.addEventListener("click", onNodeActivate);
    container.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      onNodeActivate(ev);
    });
  }

  // Drawer Controls
  document.getElementById("detailDrawerBackdrop")?.addEventListener("click", () =>
    closeNodeDrawer({ pushUrl: true })
  );
  document.getElementById("drawerCloseBtn")?.addEventListener("click", () =>
    closeNodeDrawer({ pushUrl: true })
  );
  document.getElementById("drawerPrevBtn")?.addEventListener("click", () => stepDrawerNeighbor(-1));
  document.getElementById("drawerNextBtn")?.addEventListener("click", () => stepDrawerNeighbor(1));

  document.getElementById("drawerRangeTabs")?.addEventListener("click", (ev) => {
    const tab = ev.target.closest("[data-range]");
    if (!tab) return;
    state.drawerRange = tab.getAttribute("data-range") || "1";
    document.querySelectorAll("#drawerRangeTabs .r-tab").forEach((b) => {
      b.classList.toggle("active", b === tab);
    });
    loadDrawerHistoricalData();
  });

  // Global Keyboard Shortcuts, Gatekeeper Focus Trap & History Popstate
  window.addEventListener("keydown", (ev) => {
    if (state.gatekeeperActive) {
      if (ev.key === "Tab") {
        const focusables = getGatekeeperFocusableElements();
        if (focusables.length === 0) {
          ev.preventDefault();
          focusGatekeeperPrimaryControl();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const card = document.getElementById("gatekeeperCard");
        if (!card?.contains(document.activeElement)) {
          ev.preventDefault();
          (ev.shiftKey ? last : first).focus();
        } else if (document.activeElement === (ev.shiftKey ? first : last)) {
          ev.preventDefault();
          (ev.shiftKey ? last : first).focus();
        }
      }
      return;
    }
    if (!state.drawerUuid) return;
    if (ev.key === "Tab") {
      const buttons = document.querySelectorAll("#detailDrawer button:not([disabled])");
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (document.activeElement === (ev.shiftKey ? first : last)) {
        ev.preventDefault();
        (ev.shiftKey ? last : first).focus();
      }
      return;
    }
    const tag = document.activeElement?.tagName || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.key === "Escape") closeNodeDrawer({ pushUrl: true });
    else if (ev.key === "ArrowLeft") stepDrawerNeighbor(-1);
    else if (ev.key === "ArrowRight") stepDrawerNeighbor(1);
  });

  window.addEventListener("popstate", () => {
    if (state.gatekeeperActive) return;
    const targetUuid = readNodeUuidFromUrl();
    if (targetUuid && state.mergedNodes.some((n) => n.uuid === targetUuid)) {
      openNodeDrawer(targetUuid, { pushUrl: false });
    } else {
      closeNodeDrawer({ pushUrl: false });
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearTimeout(state.pollTimer);
    } else {
      scheduleAnimation();
      pollLatestTelemetry(true);
    }
  });
  window.addEventListener("pagehide", () => {
    clearTimeout(state.pollTimer);
    rpcClient.close();
  });
  window.addEventListener("pageshow", (ev) => {
    if (ev.persisted) pollLatestTelemetry(true);
  });

  // Resize Handler
  window.addEventListener("resize", () => {
    if (heroWind) {
      heroWind.resize();
      heroWind.step(0.016);
    }
    if (loadingWind && !state.loadingExited) {
      loadingWind.resize();
      loadingWind.step(0.016);
    }
    if (state.drawerUuid) {
      redrawDrawerChartsFromCache();
    }
  });
}

/* --------------------------------------------------------------------------
   9. Bootstrap Sequence & 60fps Background-Safe Animation Loop
   -------------------------------------------------------------------------- */
function isLocalDebugOrigin() {
  const h = window.location.hostname || "";
  return (
    window.location.protocol === "file:" ||
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "[::1]"
  );
}

async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  state.holdLoading = isLocalDebugOrigin() && params.get("holdLoading") === "1";
  const forceHttp = params.get("transport") === "http";

  rpcClient = new KomariRpcClient({
    forceHttp,
    legacy: document.documentElement.dataset.komariLegacy === "true",
    onTransportChange: () => updateRpcHeaderPill()
  });

  heroWind = new SketchWindRenderer("heroWindCanvas", "mascotStage", () => ({
    pose: state.pose,
    beaufortForce: state.telemetry ? state.telemetry.beaufortForce : 4,
    windGear: state.windGear,
    scheme: state.scheme,
    isDark: state.isDark
  }));

  loadingWind = new SketchWindRenderer("loadingWindCanvas", "loadingMascotCanvas", () => ({
    pose: state.loadingPose,
    beaufortForce: state.loadingAct === 1 ? 1 : state.loadingAct === 2 ? 4 : 5,
    windGear: state.windGear,
    scheme: state.scheme,
    isDark: state.isDark
  }));

  bindEvents();

  // Decorative images must never block telemetry or authentication.
  spriteBank.loadAll().then(() => {
    spriteBank.draw(document.getElementById("mascotAlphaCanvas"), state.pose, state.isDark);
    if (!state.loadingExited) {
      spriteBank.draw(document.getElementById("loadingMascotCanvas"), state.loadingPose, state.isDark);
    }
  });
  const [settings, session] = await Promise.allSettled([
    rpcClient.fetchPublicSettings(), rpcClient.fetchMe()
  ]);
  const publicData = settings.value || {};
  if (settings.status === "fulfilled") applyPublicAndManagedSettings(publicData);
  else {
    syncDocumentAttributes();
    renderHeaderBranding();
  }
  state.needsSettings = settings.status === "rejected";

  heroWind.resize();
  loadingWind.resize();

  let alreadyBootedInSession = false;
  try {
    alreadyBootedInSession = sessionStorage.getItem("windward_booted") === "1";
  } catch {}

  const fastSession =
    !state.holdLoading &&
    (params.get("skipLoading") === "1" ||
      !state.settings.enableLoadingScreen ||
      alreadyBootedInSession ||
      state.windGear === "static");

  updateLoadingStage(
    28,
    1,
    "idle",
    state.needsSettings ? "第一幕 · 素笺落笔（站点配置待重试）" : "第一幕 · 素笺落笔（GET /api/public 站点握手完成）",
    rpcClient.legacy ? "── 素笺展卷 · 灵兽初醒 · 准备接入 /api/clients ──" : "── 素笺展卷 · 灵兽初醒 · 准备接入 /api/rpc2 遥测管道 ──"
  );

  scheduleAnimation();

  // Private Site Gatekeeper Check (prevents deadlock when private_site=true & unauthenticated)
  if (publicData.private_site && session.value?.logged_in === false) {
    await promptPrivateProbeGatekeeper();
  }
  if (!state.needsSettings || session.value?.logged_in === true) {
    state.authChecked = true;
  }

  const telemetryTitle = rpcClient.legacy ? "第二幕 · 墨丝化风（/api/clients 节点遥测同步 · 清风守望）"
    : "第二幕 · 墨丝化风（/api/rpc2 节点遥测同步 · 清风守望）";
  updateLoadingStage(
    56,
    2,
    "normal",
    telemetryTitle,
    rpcClient.legacy ? "── 正在拉取 /api/nodes 与实时风场遥测 ──" : "── 正在拉取 public:getNodesInformation 与实时风场遥测 ──"
  );

  await syncCluster(true);
  state.authChecked = true;
  if (!state.pollErrors) {
    state.pingPollCounter = 1;
    await Promise.race([refreshPingOverview(), sleep(state.loadingSkipped ? 0 : 900)]);
  }

  const t = state.telemetry;
  updateLoadingStage(
    82,
    2,
    "normal",
    telemetryTitle,
    `── 听风辨位 · 已唤醒 ${t.onlineCount} / ${t.totalCount} 台节点 · 蒲福风力 ${t.windCode} ──`
  );

  renderDashboard();
  dashboardPainted = true;
  updateRpcHeaderPill();

  // Open Sketchbook Detail Drawer if deep-linked via ?node=<uuid> or #/instance/<uuid>
  const initialNodeUuid = readNodeUuidFromUrl();
  if (initialNodeUuid) {
    openNodeDrawer(initialNodeUuid, { pushUrl: false });
  }

  // ACT 3: Exhibition Smile & Smooth Shared-Character Glide into Hero Wind Tunnel
  if (state.holdLoading) {
    const holdPct = Number(params.get("pct"));
    if (Number.isFinite(holdPct) && holdPct > 0) {
      const act = holdPct < 34 ? 1 : holdPct < 88 ? 2 : 3;
      const pKey = act === 1 ? "idle" : act === 2 ? "normal" : "happy";
      updateLoadingStage(
        holdPct,
        act,
        pKey,
        act === 1
          ? "第一幕 · 素笺落笔（GET /api/public 站点握手）"
          : act === 2
          ? "第二幕 · 墨丝化风（/api/rpc2 遥测同步 · 清风守望）"
          : "第三幕 · 风卷入画（首帧风场就绪 · 拍肚展颜）",
        `── 听风辨位 · 已唤醒 ${t.onlineCount} / ${t.totalCount} 台节点 · 首帧遥测同步完毕 ──`
      );
    }
  } else if (fastSession || state.loadingSkipped || state.pollErrors) {
    await dismissLoadingWithSharedMascotTransition(true);
  } else {
    await sleep(280);
    if (!state.loadingSkipped) {
      updateLoadingStage(
        100,
        3,
        "happy",
        "第三幕 · 风卷入画（首帧态势就绪 · 拍肚展颜迎客）",
        `── 首帧风场同步完毕（${t.onlineCount}/${t.totalCount} 在线）· 即将滑入迎风风洞 ──`
      );
      await sleep(360);
    }
    try {
      sessionStorage.setItem("windward_booted", "1");
    } catch {}
    await dismissLoadingWithSharedMascotTransition(false);
  }

  pollingStarted = true;
  schedulePoll();
  window.__WINDWARD_READY__ = true;
}

bootstrap();

})();
