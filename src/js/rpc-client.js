/* ==========================================================================
   迎风素笺 (Komari-Windward) — Real Komari REST + JSON-RPC 2.0 Dual Client
   Supports:
   - GET /api/public, GET /api/me, POST /api/login, GET /api/oauth
   - WS(S) /api/rpc2 primary streaming + POST /api/rpc2 automatic HTTP fallback
   - Separate 1.0.5-fix1 adapter (REST and WS /api/clients) and 1.2.6 RPC2
   ========================================================================== */

import { isInternalGfwPingTask } from "./utils.js";

export class RpcError extends Error {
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

export class KomariRpcClient {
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

export function normalizeSingleStatus(s, meta = {}) {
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

export function enrichPingOverviewFromStatusMap(overview, statusMap, visible = null) {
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

export function normalizeQueryMetricsResult(qm, uuid, nodeMeta = {}) {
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

export function normalizeLegacyLoadRecords(raw, nodeMeta = {}, uuid = "") {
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
