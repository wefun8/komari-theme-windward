import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

/* --------------------------------------------------------------------------
   Realistic 6-Node Komari Cluster Dataset + Multi-Scenario Telemetry
   Covers:
   - Flag Emojis ("🇭🇰", "🇯🇵") & ISO codes ("LAX", "SZX", "SGP", "FRA")
   - Semicolon-separated tags ("CN2;GIA;主力", "BGP;直连;解锁", etc.)
   - All traffic_limit_type modes ("sum", "max", "up", "down")
   - Expiring soon (<7 days) countdown & monthly/annual billing
   - Internal "[Komari GFW: TCP-443]" ping trap task (must be filtered out!)
   -------------------------------------------------------------------------- */
const NODES_META = [
  {
    uuid: "node-hkg-bgp-01",
    name: "香港 BGP-Pro-01",
    region: "🇭🇰",
    group: "亚太直连",
    tags: "BGP;CMI;主力",
    weight: 1,
    os: "Debian GNU/Linux 12",
    arch: "amd64",
    virtualization: "KVM",
    cpu_name: "AMD EPYC 7B13",
    cpu_cores: 4,
    mem_total: 8 * 1024 ** 3,
    swap_total: 2 * 1024 ** 3,
    disk_total: 80 * 1024 ** 3,
    traffic_limit: 3 * 1024 ** 4,
    traffic_limit_type: "sum",
    expired_at: new Date(Date.now() + 26 * 86400000).toISOString(),
    price: 38,
    billing_cycle: 30,
    currency: "¥",
    public_remark: "香港三网直连主力入口，BGP 多线自动选路。"
  },
  {
    uuid: "node-lax-gia-03",
    name: "洛杉矶 CN2-GIA-03",
    region: "LAX",
    group: "欧美骨干",
    tags: "CN2-GIA;9929;大带宽",
    weight: 2,
    os: "Ubuntu 24.04 LTS",
    arch: "amd64",
    virtualization: "Dedicated",
    cpu_name: "AMD Ryzen 9 7950X",
    cpu_cores: 16,
    mem_total: 32 * 1024 ** 3,
    swap_total: 4 * 1024 ** 3,
    disk_total: 512 * 1024 ** 3,
    traffic_limit: 5 * 1024 ** 4,
    traffic_limit_type: "max",
    expired_at: new Date(Date.now() + 45 * 86400000).toISOString(),
    price: 49,
    billing_cycle: 30,
    currency: "$",
    public_remark: "美西精品网回程 GIA 高频建站与算力节点。"
  },
  {
    uuid: "node-szx-edge-02",
    name: "深圳移动 NAT-Edge-02",
    region: "SZX",
    group: "亚太直连",
    tags: "移动;边缘;NAT",
    weight: 3,
    os: "Alpine Linux 3.20",
    arch: "amd64",
    virtualization: "LXC",
    cpu_name: "Intel Xeon Platinum 8369B",
    cpu_cores: 2,
    mem_total: 2 * 1024 ** 3,
    swap_total: 0,
    disk_total: 30 * 1024 ** 3,
    traffic_limit: 1000 * 1024 ** 3,
    traffic_limit_type: "up",
    expired_at: new Date(Date.now() + 5 * 86400000).toISOString(), // <7 days expiring soon!
    price: 19,
    billing_cycle: 30,
    currency: "¥",
    public_remark: "广深港专线跳板边缘探针。"
  },
  {
    uuid: "node-tyo-iij-02",
    name: "东京 IIJ-Softbank",
    region: "🇯🇵",
    group: "亚太直连",
    tags: "IIJ;软银;解锁",
    weight: 4,
    os: "Debian GNU/Linux 12",
    arch: "amd64",
    virtualization: "KVM",
    cpu_name: "AMD EPYC 9654",
    cpu_cores: 8,
    mem_total: 16 * 1024 ** 3,
    swap_total: 2 * 1024 ** 3,
    disk_total: 160 * 1024 ** 3,
    traffic_limit: 4 * 1024 ** 4,
    traffic_limit_type: "sum",
    expired_at: new Date(Date.now() + 62 * 86400000).toISOString(),
    price: 52,
    billing_cycle: 30,
    currency: "¥",
    public_remark: "东京双线低延迟媒体节点。"
  },
  {
    uuid: "node-sgp-cmi-01",
    name: "新加坡 CMI-Direct",
    region: "SGP",
    group: "亚太直连",
    tags: "CMI;直连;轻量",
    weight: 5,
    os: "Debian GNU/Linux 12",
    arch: "arm64",
    virtualization: "KVM",
    cpu_name: "Ampere Altra Q80-30",
    cpu_cores: 2,
    mem_total: 4 * 1024 ** 3,
    swap_total: 1 * 1024 ** 3,
    disk_total: 60 * 1024 ** 3,
    traffic_limit: 2000 * 1024 ** 3,
    traffic_limit_type: "down",
    expired_at: new Date(Date.now() + 188 * 86400000).toISOString(),
    price: 24,
    billing_cycle: 365,
    currency: "$",
    public_remark: "南洋直连备份探针。"
  },
  {
    uuid: "node-fra-9929-01",
    name: "法兰克福 9929-VIP",
    region: "FRA",
    group: "欧美骨干",
    tags: "9929;欧洲;存储",
    weight: 6,
    os: "Rocky Linux 9.4",
    arch: "amd64",
    virtualization: "KVM",
    cpu_name: "AMD EPYC 7763",
    cpu_cores: 4,
    mem_total: 8 * 1024 ** 3,
    swap_total: 2 * 1024 ** 3,
    disk_total: 240 * 1024 ** 3,
    traffic_limit: 2500 * 1024 ** 3,
    traffic_limit_type: "sum",
    expired_at: new Date(Date.now() + 94 * 86400000).toISOString(),
    price: 6.5,
    billing_cycle: 30,
    currency: "€",
    public_remark: "欧洲核心交换中心节点。"
  }
];

const PING_TASKS = [
  { id: 1, name: "电信 163", weight: 1, type: "icmp", interval: 60, default_on: true },
  { id: 2, name: "联通 4837", weight: 2, type: "icmp", interval: 60, default_on: true },
  { id: 3, name: "移动 CMI", weight: 3, type: "tcp", interval: 60, default_on: true },
  // Internal GFW diagnostic trap task — MUST be filtered out by the theme!
  { id: 99, name: "[Komari GFW: TCP-443-Check]", weight: 99, type: "tcp", interval: 120, default_on: false }
];

const VALID_KOMARI_METRIC_KEYS = new Set([
  "cpu.usage",
  "gpu.usage",
  "gpu.device.usage",
  "gpu.memory.used",
  "gpu.memory.total",
  "gpu.temperature",
  "memory.used",
  "swap.used",
  "load.average",
  "disk.used",
  "net.in.rate",
  "net.out.rate",
  "net.total.up",
  "net.total.down",
  "traffic.up",
  "traffic.down",
  "process.count",
  "connections.tcp",
  "connections.udp",
  "ping.latency_ms",
  "ping.loss"
]);

export function createMockKomariServer(initialConfig = {}, DIST_DIR = path.join(ROOT, "dist")) {
  const sim = {
    sitename: "迎风素笺",
    description: "留白铅笔素描与纯墨漫画遥测风场",
    custom_head: "",
    custom_body: "",
    simulateGoHtmlReplacer: false,
    private_site: false,
    require2fa: false,
    disable_password_login: false,
    oauth_enable: true,
    oauth_provider: "github",
    disableWs: false,
    disableQueryMetrics: false,
    disableRecordsByUUID: false,
    disablePingMetricStats: false,
    publicDelayMs: 0,
    failNextPublicCount: 0,
    scenario: "steady", // "steady" (all online normal+1 overload) | "idle" | "gale" | "offline" (1 node offline)
    tick: 0,
    validSessionTokens: new Set(),
    rpcStats: { wsCalls: 0, httpCalls: 0, lastMethods: [] },
    ...initialConfig,
    theme_settings: {
      colorScheme: "素笺点朱 (Scheme A)",
      defaultAppearance: "跟随系统 (Auto)",
      allowVisitorSchemeSwitch: true,
      brandSealText: "风",
      customSubtitle: "",
      windMotionLevel: "实时遥测风力 (Telemetry)",
      pollingIntervalSec: 2,
      overloadThreshold: 85,
      enableLoadingScreen: true,
      customMascotQuotes: "",
      defaultLayout: "素描卡片网格 (Grid)",
      defaultSortBy: "权重排序 (Weight)",
      showBillingAndQuota: true,
      showAdminEntry: true,
      ...(initialConfig.theme_settings || {})
    }
  };

  function isAuthenticated(req) {
    const cookieHeader = req.headers.cookie || "";
    const m = cookieHeader.match(/session_token=([^;\s]+)/);
    return Boolean(m && sim.validSessionTokens.has(m[1]));
  }

  function buildStatusMap() {
    sim.tick += 1;
    const wave = Math.sin(sim.tick * 0.65);
    const nowIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 14 * 60 * 1000 - 22000).toISOString();

    const out = {};
    NODES_META.forEach((m, idx) => {
      let online = true;
      let cpu = 28;
      let ramPct = 46;
      let diskPct = 42 + idx * 4;
      let netIn = 4.2 * 1024 * 1024;
      let netOut = 1.6 * 1024 * 1024;

      if (sim.scenario === "idle") {
        online = true;
        cpu = [5.4, 8.2, 3.8, 6.9, 4.1, 7.6][idx] + wave * 0.6;
        ramPct = [31, 38, 25, 35, 27, 34][idx];
        // Under 50 KB/s heartbeat deadzone!
        netIn = [18 * 1024, 24 * 1024, 9 * 1024, 15 * 1024, 11 * 1024, 14 * 1024][idx];
        netOut = [8 * 1024, 11 * 1024, 4 * 1024, 7 * 1024, 5 * 1024, 6 * 1024][idx];
      } else if (sim.scenario === "gale") {
        online = true;
        cpu = [88.4, 96.2, 68.5, 92.1, 74.0, 81.5][idx] + wave * 1.2;
        ramPct = [81.2, 91.5, 64.0, 87.8, 68.2, 76.4][idx];
        netIn = [26, 68, 12, 44, 15, 22][idx] * 1024 * 1024;
        netOut = [14, 31, 6, 21, 8, 11][idx] * 1024 * 1024;
      } else if (sim.scenario === "offline") {
        online = m.uuid !== "node-szx-edge-02";
        cpu = [24.5, 93.8, 0, 66.4, 11.2, 41.6][idx] + (online ? wave * 1.1 : 0);
        ramPct = [46.2, 88.4, 0, 71.0, 31.5, 54.2][idx];
        netIn = online ? [8.4, 41.2, 0, 15.6, 0.52, 6.2][idx] * 1024 * 1024 : 0;
        netOut = online ? [3.1, 18.5, 0, 6.4, 0.19, 2.8][idx] * 1024 * 1024 : 0;
      } else {
        // "steady" — all 6 online (5 normal + 1 single overload node, Beaufort F4 normal clear-wind pose!)
        online = true;
        cpu = [24.5, 91.4, 19.2, 54.8, 10.6, 36.4][idx] + wave * 1.1;
        ramPct = [46.2, 87.2, 38.0, 64.5, 31.0, 52.3][idx];
        netIn = [8.4, 32.6, 3.2, 14.8, 0.52, 5.8][idx] * 1024 * 1024;
        netOut = [3.15, 14.2, 1.4, 6.1, 0.19, 2.5][idx] * 1024 * 1024;
      }

      cpu = Math.max(0, Math.min(99.5, cpu));
      const totalUpBytes = [0.42, 4.62, 0.312, 0.84, 0.18, 0.35][idx] * 1024 ** 4;
      const totalDownBytes = [0.76, 3.10, 0.48, 1.10, 0.42, 0.54][idx] * 1024 ** 4;

      const basePingByNode = {
        "node-hkg-bgp-01": [14, 17, 12],
        "node-lax-gia-03": [134, 141, 148],
        "node-szx-edge-02": [21, 24, 18],
        "node-tyo-iij-02": [36, 34, 39],
        "node-sgp-cmi-01": [46, 51, 43],
        "node-fra-9929-01": [154, 149, 163]
      }[m.uuid] || [35, 38, 32];

      const pingMap = {};
      PING_TASKS.forEach((task, tIdx) => {
        const ms = task.id === 99 ? 999 : !online ? -1 : basePingByNode[tIdx % 3];
        const loss = task.id === 99 ? 88 : !online ? 100 : m.uuid === "node-lax-gia-03" && tIdx === 2 ? 1.4 : 0.2;
        pingMap[String(task.id)] = {
          name: task.name,
          latest: ms,
          avg: ms,
          tail: 0.12,
          loss,
          min: ms > 0 ? Math.max(1, ms - 3) : 0,
          max: ms > 0 ? ms + 5 : 0
        };
      });

      const tcpConn = online ? 298 + idx * 101 : 0;
      const udpConn = online ? 42 + idx * 14 : 0;

      out[m.uuid] = {
        client: m.uuid,
        online,
        cpu: Number(cpu.toFixed(1)),
        ram: Math.round((ramPct / 100) * m.mem_total),
        ram_total: m.mem_total,
        swap: Math.round(0.18 * m.swap_total),
        swap_total: m.swap_total,
        disk: Math.round((diskPct / 100) * m.disk_total),
        disk_total: m.disk_total,
        net_in: Math.round(netIn),
        net_out: Math.round(netOut),
        net_total_up: Math.round(totalUpBytes),
        net_total_down: Math.round(totalDownBytes),
        load: Number(((cpu / 100) * Math.max(1, m.cpu_cores * 0.65)).toFixed(2)),
        load5: Number(((cpu / 100) * Math.max(1, m.cpu_cores * 0.58)).toFixed(2)),
        load15: Number(((cpu / 100) * Math.max(1, m.cpu_cores * 0.52)).toFixed(2)),
        uptime: online ? (142 - idx * 19) * 86400 + 14200 : 0,
        process: online ? 118 + idx * 27 : 0,
        // common:getNodesLatestStatus returns connections = TCP + UDP, connections_udp = UDP
        connections: tcpConn + udpConn,
        connections_udp: udpConn,
        ping: pingMap,
        updated_at: online ? nowIso : staleIso
      };
    });
    return out;
  }

  function buildPingStats() {
    const baseMs = {
      "node-hkg-bgp-01": [14, 17, 12],
      "node-lax-gia-03": [134, 141, 148],
      "node-szx-edge-02": [21, 24, 18],
      "node-tyo-iij-02": [36, 34, 39],
      "node-sgp-cmi-01": [46, 51, 43],
      "node-fra-9929-01": [154, 149, 163]
    };

    const stats = [];
    for (const m of NODES_META) {
      const isOff = sim.scenario === "offline" && m.uuid === "node-szx-edge-02";
      const lat = baseMs[m.uuid] || [35, 38, 32];
      PING_TASKS.forEach((task, tIdx) => {
        // Include GFW task #99 with fake 999ms latency to prove frontend filters it out!
        const ms = task.id === 99 ? 999 : isOff ? -1 : lat[tIdx % 3];
        const loss = task.id === 99 ? 88 : isOff ? 100 : m.uuid === "node-lax-gia-03" && tIdx === 2 ? 1.4 : 0.2;
        stats.push({
          entity_id: m.uuid,
          task_id: task.id,
          task_name: task.name,
          avg: ms,
          loss
        });
      });
    }
    return { stats };
  }

  function buildTimeSeries(uuid, hours = 1) {
    const nodeIdx = Math.max(0, NODES_META.findIndex((n) => n.uuid === uuid));
    const nodeMeta = NODES_META[nodeIdx] || NODES_META[0];
    const ptsCount = 48;
    const nowSec = Math.floor(Date.now() / 1000);
    const stepSec = Math.max(30, Math.floor((hours * 3600) / ptsCount));

    const cpuBase = nodeMeta.uuid === "node-lax-gia-03" ? 84 : 26 + nodeIdx * 8;
    const ramBase = nodeMeta.uuid === "node-lax-gia-03" ? 82 : 42 + nodeIdx * 5;
    const netBase = (nodeMeta.uuid === "node-lax-gia-03" ? 36 : 7 + nodeIdx * 2) * 1024 * 1024;

    const cpuPoints = [];
    const memPoints = [];
    const netInPoints = [];
    const netOutPoints = [];
    const legacyRecords = [];
    const recentReports = [];

    for (let i = 0; i < ptsCount; i++) {
      const ts = nowSec - (ptsCount - 1 - i) * stepSec;
      const isoTime = new Date(ts * 1000).toISOString();
      const w1 = Math.sin(i * 0.32 + nodeIdx) * 9;
      const w2 = Math.cos(i * 0.19 + nodeIdx) * 4;
      const cpu = Number(Math.min(98, Math.max(3, cpuBase + w1 + w2)).toFixed(1));
      const ramPct = Number(Math.min(96, Math.max(15, ramBase + w2 * 0.8)).toFixed(1));
      const ramBytes = Math.round((ramPct / 100) * nodeMeta.mem_total);
      const netIn = Math.round(Math.max(40000, netBase * (0.72 + 0.35 * Math.sin(i * 0.28 + 1))));
      const netOut = Math.round(netIn * 0.42);

      // Exact Komari publicMetricSeries.points schema: { time, value, count }
      cpuPoints.push({ time: isoTime, value: cpu, count: 1 });
      memPoints.push({ time: isoTime, value: ramBytes, count: 1 });
      netInPoints.push({ time: isoTime, value: netIn, count: 1 });
      netOutPoints.push({ time: isoTime, value: netOut, count: 1 });

      legacyRecords.push({
        client: uuid,
        time: isoTime,
        cpu,
        ram: ramBytes,
        ram_total: nodeMeta.mem_total,
        disk: Math.round(0.45 * nodeMeta.disk_total),
        disk_total: nodeMeta.disk_total,
        net_in: netIn,
        net_out: netOut
      });

      // Exact Komari protocol/v2 Report schema returned by public:getClientRecentRecords
      recentReports.push({
        uuid,
        cpu: { usage: cpu },
        ram: { total: nodeMeta.mem_total, used: ramBytes },
        swap: { total: nodeMeta.swap_total, used: Math.round(0.18 * nodeMeta.swap_total) },
        disk: { total: nodeMeta.disk_total, used: Math.round(0.45 * nodeMeta.disk_total) },
        load: { load1: 1.4, load5: 1.2, load15: 1.0 },
        network: { up: netOut, down: netIn, totalUp: 1024 ** 4, totalDown: 2 * 1024 ** 4 },
        connections: { tcp: 320, udp: 45 },
        uptime: 864000,
        process: 142,
        updated_at: isoTime
      });
    }

    return {
      queryMetrics: {
        server_downsample_default: true,
        series: [
          { entity_id: uuid, metric_key: "cpu.usage", unit: "%", downsampled: true, count: cpuPoints.length, points: cpuPoints },
          { entity_id: uuid, metric_key: "memory.used", unit: "bytes", downsampled: true, count: memPoints.length, points: memPoints },
          { entity_id: uuid, metric_key: "net.in.rate", unit: "bytes/s", downsampled: true, count: netInPoints.length, points: netInPoints },
          { entity_id: uuid, metric_key: "net.out.rate", unit: "bytes/s", downsampled: true, count: netOutPoints.length, points: netOutPoints }
        ]
      },
      legacyRecords,
      recentReports
    };
  }

  function buildPingRecords(uuid, taskId, hours = 1) {
    const selectedTasks =
      taskId !== undefined && taskId !== null && String(taskId) !== "" && Number(taskId) !== -1
        ? PING_TASKS.filter((t) => String(t.id) === String(taskId))
        : PING_TASKS;
    const ptsCount = 36;
    const nowMs = Date.now();
    const stepMs = Math.max(30000, Math.floor((Number(hours) * 3600 * 1000) / ptsCount));
    const base = uuid === "node-lax-gia-03" ? 136 : uuid === "node-fra-9929-01" ? 154 : 28;

    const records = [];
    for (const task of selectedTasks) {
      const offset = (Number(task.id) % 5) * 6;
      for (let i = 0; i < ptsCount; i++) {
        const lost = uuid === "node-lax-gia-03" && Number(task.id) === 3 && (i === 11 || i === 25);
        const val =
          task.id === 99
            ? 999
            : lost
            ? -1
            : Math.round(base + offset + Math.sin(i * 0.4 + Number(task.id)) * 7);
        records.push({
          client: uuid,
          task_id: task.id,
          time: new Date(nowMs - (ptsCount - 1 - i) * stepMs).toISOString(),
          value: val
        });
      }
    }
    return { count: records.length, tasks: selectedTasks, records };
  }

  function dispatchRpcMethod(method, params = {}, authed = false) {
    sim.rpcStats.lastMethods.push(method);
    if (sim.rpcStats.lastMethods.length > 40) sim.rpcStats.lastMethods.shift();

    if (sim.private_site && !authed) {
      // Exact Komari pkg/rpc/errors.go PermissionDenied = -32041
      return { error: { code: -32041, message: "Private site enabled, please login first" } };
    }

    switch (method) {
      case "public:getNodesInformation":
      case "common:getNodes":
        return { result: NODES_META };

      case "common:getNodesLatestStatus":
        return { result: buildStatusMap() };

      case "public:getPublicPingTasks":
        return { result: PING_TASKS };

      case "public:getPingMetricStats":
        if (sim.disablePingMetricStats) {
          return { error: { code: -32601, message: "Method not found: public:getPingMetricStats" } };
        }
        return { result: buildPingStats() };

      case "public:getClientRecentRecords": {
        const ts = buildTimeSeries(params.uuid || NODES_META[0].uuid, 0.25);
        return { result: ts.recentReports.slice(-20) };
      }

      case "common:getNodeRecentStatus": {
        const ts = buildTimeSeries(params.uuid || NODES_META[0].uuid, 0.25);
        return { result: { count: 20, records: ts.legacyRecords.slice(-20) } };
      }

      case "public:queryMetrics": {
        if (sim.disableQueryMetrics) {
          return { error: { code: -32601, message: "Method not found: public:queryMetrics" } };
        }
        const keys = Array.isArray(params.metric_keys) ? params.metric_keys : [];
        if (keys.length === 0) {
          return { error: { code: -32602, message: "metric_keys is required" } };
        }
        for (const k of keys) {
          if (!VALID_KOMARI_METRIC_KEYS.has(k)) {
            return { error: { code: -32602, message: `unknown metric key: ${k}` } };
          }
        }
        const uuid = Array.isArray(params.entity_ids) ? params.entity_ids[0] : params.entity_id;
        return { result: buildTimeSeries(uuid, Number(params.hours) || 1).queryMetrics };
      }

      case "public:getRecordsByUUID": {
        if (sim.disableRecordsByUUID) {
          return { error: { code: -32601, message: "Method not found: public:getRecordsByUUID" } };
        }
        // Real Komari public.go:151 binds Hours as Go `string`!
        if (params.hours !== undefined && typeof params.hours !== "string") {
          return {
            error: {
              code: -32602,
              message: "json: cannot unmarshal number into Go struct field .hours of type string"
            }
          };
        }
        const h = Number(params.hours || "4") || 4;
        const recs = buildTimeSeries(params.uuid, h).legacyRecords;
        return { result: { count: recs.length, records: recs } };
      }

      case "common:getRecords": {
        // Real Komari common.record.go:945 binds Hours as Go `int` and groups records by uuid map!
        if (params.hours !== undefined && typeof params.hours !== "number") {
          return {
            error: {
              code: -32602,
              message: "json: cannot unmarshal string into Go struct field .hours of type int"
            }
          };
        }
        const h = Number(params.hours) || 1;
        if (params.type === "ping") {
          return { result: buildPingRecords(params.uuid, params.task_id, h) };
        }
        const uuid = params.uuid || NODES_META[0].uuid;
        const recs = buildTimeSeries(uuid, h).legacyRecords;
        return { result: { count: recs.length, records: { [uuid]: recs } } };
      }

      case "public:getPingRecords": {
        // Real Komari public.go:311 binds Hours as Go `string`!
        if (params.hours !== undefined && typeof params.hours !== "string") {
          return {
            error: {
              code: -32602,
              message: "json: cannot unmarshal number into Go struct field .hours of type string"
            }
          };
        }
        const h = Number(params.hours || "4") || 4;
        return { result: buildPingRecords(params.uuid, params.task_id, h) };
      }

      default:
        return { error: { code: -32601, message: `Method not found: ${method}` } };
    }
  }

  /* ------------------------------------------------------------------------
     HTTP Request Handler
     ------------------------------------------------------------------------ */
  const activeSockets = new Set();

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, "http://127.0.0.1");
    const pathname = decodeURIComponent(urlObj.pathname);

    const readBody = () =>
      new Promise((resolve) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
          } catch {
            resolve({});
          }
        });
      });

    const sendJson = (status, obj, extraHeaders = {}) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...extraHeaders
      });
      res.end(JSON.stringify(obj));
    };

    // Test Control Endpoint for E2E & Managed Theme Settings Hot-Switching
    if (pathname === "/__mock/configure" && req.method === "POST") {
      readBody().then((patch) => {
        if (patch.resetAuth) {
          sim.validSessionTokens.clear();
        }
        if (patch.theme_settings) {
          sim.theme_settings = { ...sim.theme_settings, ...patch.theme_settings };
        }
        for (const k of [
          "sitename",
          "description",
          "custom_head",
          "custom_body",
          "simulateGoHtmlReplacer",
          "private_site",
          "require2fa",
          "disable_password_login",
          "oauth_enable",
          "oauth_provider",
          "disableWs",
          "disableQueryMetrics",
          "disableRecordsByUUID",
          "disablePingMetricStats",
          "publicDelayMs",
          "failNextPublicCount",
          "scenario"
        ]) {
          if (patch[k] !== undefined) sim[k] = patch[k];
        }
        if (patch.disableWs) {
          for (const s of activeSockets) {
            try {
              s.destroy();
            } catch {}
          }
          activeSockets.clear();
        }
        sendJson(200, { ok: true, sim: { ...sim, validSessionTokens: sim.validSessionTokens.size } });
      });
      return;
    }

    if (pathname === "/__mock/stats" && req.method === "GET") {
      sendJson(200, sim.rpcStats);
      return;
    }

    if (pathname === "/favicon.ico" && req.method === "GET") {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="3" fill="#FAF9F5" stroke="#C0362C" stroke-width="2.4"/><path d="M9 19c4-7 10-10 15-8-4 5-9 9-15 8zm0 0l13-7" fill="none" stroke="#171715" stroke-width="2" stroke-linecap="round"/></svg>`;
      res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=3600" });
      res.end(svg);
      return;
    }

    // Komari Core REST APIs
    if (pathname === "/api/public" && req.method === "GET") {
      if (sim.failNextPublicCount > 0) {
        sim.failNextPublicCount -= 1;
        sendJson(503, { status: "error", message: "Simulated temporary /api/public 503" });
        return;
      }
      const sendPublic = () =>
        sendJson(200, {
          status: "success",
          message: "",
          data: {
            allow_cors: true,
            custom_body: sim.custom_body,
            custom_head: sim.custom_head,
            description: sim.description,
            disable_password_login: sim.disable_password_login,
            oauth_enable: sim.oauth_enable,
            oauth_provider: sim.oauth_provider,
            private_site: sim.private_site,
            sitename: sim.sitename,
            theme: "komari-windward",
            theme_settings: sim.theme_settings
          }
        });
      if (sim.publicDelayMs > 0) {
        setTimeout(sendPublic, sim.publicDelayMs);
      } else {
        sendPublic();
      }
      return;
    }

    if (pathname === "/api/me" && req.method === "GET") {
      const authed = isAuthenticated(req);
      sendJson(200, {
        logged_in: authed,
        username: authed ? "admin" : "Guest",
        "2fa_enabled": false,
        sso_id: "",
        sso_type: ""
      });
      return;
    }

    if (pathname === "/api/login" && req.method === "POST") {
      if (sim.disable_password_login) {
        sendJson(403, { status: "error", message: "Password login is disabled" });
        return;
      }
      readBody().then((body) => {
        if (body.username === "admin" && body.password === "windward123") {
          if (sim.require2fa) {
            const code = String(body["2fa_code"] || "").trim();
            if (!code) {
              sendJson(401, {
                status: "error",
                message: "2FA code is required",
                requires_2fa: true
              });
              return;
            }
            if (code !== "654321") {
              sendJson(401, { status: "error", message: "Invalid 2FA code" });
              return;
            }
          }
          const tok = crypto.randomBytes(16).toString("hex");
          sim.validSessionTokens.add(tok);
          sendJson(
            200,
            { status: "success", message: "Login ok" },
            { "Set-Cookie": `session_token=${tok}; Path=/; HttpOnly; SameSite=Lax` }
          );
        } else {
          sendJson(401, { status: "error", message: "用户名或通行密语不正确" });
        }
      });
      return;
    }

    if (sim.legacy) {
      const authed = isAuthenticated(req);
      const uuid = urlObj.searchParams.get("uuid");
      const hours = Number(urlObj.searchParams.get("hours")) || 1;
      if (pathname === "/api/nodes" || pathname.startsWith("/api/recent/") || pathname.startsWith("/api/records/")) {
        if (sim.private_site && !authed) {
          return sendJson(401, { status: "error", message: "Unauthorized: private_site login required" });
        }
      }
      if (pathname === "/api/nodes") return sendJson(200, { status: "success", data: NODES_META });
      if (pathname.startsWith("/api/recent/")) {
        const recUuid = decodeURIComponent(pathname.slice("/api/recent/".length));
        const pts = buildTimeSeries(recUuid, 1).legacyRecords.slice(-15);
        return sendJson(200, { status: "success", data: pts });
      }
      if (pathname === "/api/records/load") {
        return sendJson(200, { status: "success", data: { records: buildTimeSeries(uuid, hours).legacyRecords } });
      }
      if (pathname === "/api/records/ping") {
        return sendJson(200, { status: "success", data: buildPingRecords(uuid, null, hours) });
      }
      if (pathname === "/api/rpc2") return sendJson(404, { status: "error" });
    }

    if (pathname === "/api/rpc2" && req.method === "POST") {
      const authed = isAuthenticated(req);
      readBody().then((rpcReq) => {
        sim.rpcStats.httpCalls += 1;
        const out = dispatchRpcMethod(rpcReq.method, rpcReq.params || {}, authed);
        sendJson(200, {
          jsonrpc: "2.0",
          ...(out.error ? { error: out.error } : { result: out.result }),
          id: rpcReq.id ?? null
        });
      });
      return;
    }

    // Native Komari /admin & /terminal placeholder routes (proves theme doesn't hijack backend routes)
    if (
      pathname === "/admin" ||
      pathname.startsWith("/admin/") ||
      pathname === "/terminal" ||
      pathname.startsWith("/terminal/")
    ) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!DOCTYPE html><html><head><title>Komari Admin</title></head><body><h1>Komari Native Admin Panel</h1></body></html>");
      return;
    }

    const serveIndexHtml = () => {
      const idxPath = path.join(DIST_DIR, "index.html");
      if (!fs.existsSync(idxPath)) {
        res.writeHead(404);
        res.end("Index Missing");
        return;
      }
      let html = fs.readFileSync(idxPath, "utf8");
      if (sim.simulateGoHtmlReplacer) {
        // Simulate server replacement for the theme placeholders
        html = html
          .replaceAll("<title>Komari Monitor</title>", `<title>${sim.sitename}</title>`)
          .replaceAll("A simple server monitor tool.", sim.description)
          .replaceAll("</head>", `${sim.custom_head}</head>`)
          .replaceAll("</body>", `${sim.custom_body}</body>`);
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(html);
    };

    if (pathname === "/" || pathname === "/index.html") {
      serveIndexHtml();
      return;
    }

    // Static Theme Assets from dist/ + Komari noRoute SPA HTML fallback for GET routes (e.g. /instance/<uuid>)
    const filePath = path.join(DIST_DIR, pathname);
    if (
      filePath.startsWith(DIST_DIR) &&
      fs.existsSync(filePath) &&
      !fs.statSync(filePath).isDirectory()
    ) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (req.method === "GET" && !pathname.startsWith("/api/") && !path.extname(pathname)) {
      serveIndexHtml();
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  /* ------------------------------------------------------------------------
     Zero-Dependency RFC 6455 WebSocket Server on WS /api/rpc2
     ------------------------------------------------------------------------ */
  function sendWsTextFrame(socket, text) {
    const payload = Buffer.from(text, "utf8");
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x81; // FIN + Text
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    socket.write(Buffer.concat([header, payload]));
  }

  server.on("upgrade", (req, socket) => {
    const urlObj = new URL(req.url, "http://127.0.0.1");
    const legacy = sim.legacy;
    if (urlObj.pathname !== (legacy ? "/api/clients" : "/api/rpc2") || sim.disableWs) {
      socket.write("HTTP/1.1 503 WebSocket Disabled\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (legacy && sim.private_site && !isAuthenticated(req)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n"
      ].join("\r\n")
    );

    const authed = isAuthenticated(req);
    activeSockets.add(socket);
    socket.on("close", () => activeSockets.delete(socket));
    socket.on("error", () => activeSockets.delete(socket));

    let recvBuf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      while (recvBuf.length >= 2) {
        const first = recvBuf[0];
        const second = recvBuf[1];
        const opcode = first & 0x0f;
        const masked = Boolean(second & 0x80);
        let payloadLen = second & 0x7f;
        let ptr = 2;

        if (payloadLen === 126) {
          if (recvBuf.length < 4) return;
          payloadLen = recvBuf.readUInt16BE(2);
          ptr = 4;
        } else if (payloadLen === 127) {
          if (recvBuf.length < 10) return;
          payloadLen = Number(recvBuf.readBigUInt64BE(2));
          ptr = 10;
        }

        const maskLen = masked ? 4 : 0;
        if (recvBuf.length < ptr + maskLen + payloadLen) return;

        const maskKey = masked ? recvBuf.subarray(ptr, ptr + 4) : null;
        ptr += maskLen;
        const data = Buffer.from(recvBuf.subarray(ptr, ptr + payloadLen));
        recvBuf = recvBuf.subarray(ptr + payloadLen);

        if (masked && maskKey) {
          for (let i = 0; i < data.length; i++) {
            data[i] ^= maskKey[i % 4];
          }
        }

        if (opcode === 0x08) {
          // Close frame
          socket.end();
          return;
        }
        if (opcode === 0x09) {
          // Ping -> Pong
          socket.write(Buffer.from([0x8a, 0x00]));
          continue;
        }
        if (opcode === 0x01) {
          try {
            if (legacy && data.toString("utf8") === "get") {
              const online = [];
              const reports = {};
              for (const [id, st] of Object.entries(buildStatusMap())) {
                if (st.online) online.push(id);
                reports[id] = {
                  updated_at: st.updated_at, cpu: { usage: st.cpu },
                  ram: { used: st.ram, total: st.ram_total }, disk: { used: st.disk, total: st.disk_total },
                  network: { up: st.net_out, down: st.net_in, totalUp: st.net_total_up, totalDown: st.net_total_down }
                };
              }
              sendWsTextFrame(socket, JSON.stringify({ status: "success", data: { online, data: reports } }));
              continue;
            }
            const rpcReq = JSON.parse(data.toString("utf8"));
            sim.rpcStats.wsCalls += 1;
            const out = dispatchRpcMethod(rpcReq.method, rpcReq.params || {}, authed);
            sendWsTextFrame(
              socket,
              JSON.stringify({
                jsonrpc: "2.0",
                ...(out.error ? { error: out.error } : { result: out.result }),
                id: rpcReq.id ?? null
              })
            );
          } catch {}
        }
      }
    });
  });

  return {
    server,
    sim,
    listen(port = 4190, host = "127.0.0.1") {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      for (const s of activeSockets) {
        try {
          s.destroy();
        } catch {}
      }
      return new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4190;
  const app = createMockKomariServer();
  app.listen(port).then(() => {
    console.log(`[Komari Mock RPC2 Server] Running at http://127.0.0.1:${port}`);
  });
}
