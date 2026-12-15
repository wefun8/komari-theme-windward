// Isolated Node process. No network calls, timers or browser globals escape this test.
import assert from "node:assert/strict";
import { attachDualAreaChart, attachMultiPingChart } from "../src/js/charts.js";
import { computeExpiryInfo } from "../src/js/utils.js";
import {
  KomariRpcClient, normalizeSingleStatus, normalizeLegacyLoadRecords,
  normalizeQueryMetricsResult, enrichPingOverviewFromStatusMap
} from "../src/js/rpc-client.js";

assert.equal(normalizeSingleStatus({}).online, null);
assert.equal(normalizeSingleStatus({}).cpu, null);
assert.equal(normalizeSingleStatus({ cpu: 0 }).cpu, 0);
assert.equal(normalizeSingleStatus({ time: 1700000000 }).online, false);
assert.ok(computeExpiryInfo({ expired_at: Date.now() - 1 }).isExpired);
const other = { records: { other: [{ cpu: 71, time: 1700000000 }] } };
assert.equal(normalizeLegacyLoadRecords(other, {}, "mine").cpu.length, 0);
assert.equal(normalizeLegacyLoadRecords([{ time: "bad", cpu: 99 }]).cpu.length, 0);
const badSeries = { series: [{ metric_key: "cpu", points: [["bad", 5]] }] };
assert.equal(normalizeQueryMetricsResult(badSeries).cpu.length, 0);

const rpc = new KomariRpcClient();
const stats = [{ entity_id: "a", task_id: "1", avg: 30, loss: 0 }, { entity_id: "a", task_id: "2", loss: 100 }];
rpc.call = async (method) => method.includes("Stats") ? { stats } : [];
assert.equal((await rpc.getPublicPingOverview()).globalLossPct, 50);
stats.shift();
const lost = await rpc.getPublicPingOverview();
assert.equal(lost.globalAvgMs, null);
assert.equal(lost.globalLossPct, 100);
let ping;
for (const avg of [12, 98]) {
  ping = enrichPingOverviewFromStatusMap(ping, new Map([["a", { ping: { 1: { avg } } }]]));
  assert.equal(ping.globalAvgMs, avg);
}
rpc.call = async () => [null];
assert.equal((await rpc.getNodeRecentRecords("a")).points.length, 0);
let calls = 0;
rpc.call = async () => { calls++; return []; };
await rpc.getNodePingHistory("a", 168, [{ id: 1 }]);
await rpc.getNodeHistoricalMetrics("a", 168);
assert.equal(calls, 2);

globalThis.window = { location: { protocol: "http:", host: "localhost" }, devicePixelRatio: 1 };
globalThis.WebSocket = class extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  constructor() {
    super();
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  send() {}
  close() { this.readyState = 3; }
};

const ws = new KomariRpcClient();
const connecting = ws.ensureWebSocket();
ws.close();
assert.equal(await connecting, false);
await ws.ensureWebSocket();
const old = ws.ws;
ws.close();
await ws.ensureWebSocket();
const controller = new AbortController();
const read = ws.callViaWebSocket("read", {}, 1000, controller.signal);
old.dispatchEvent(new Event("close"));
assert.equal(ws.pending.size, 1);
controller.abort();
await assert.rejects(read, { name: "AbortError" });
assert.equal(ws.pending.size, 0);
ws.close();

const http = new KomariRpcClient({ forceHttp: true });
globalThis.fetch = async () => new Response("", { status: 404 });
await assert.rejects(http.getNodesLatestStatus());
globalThis.fetch = async (_, options) => Response.json({
  id: JSON.parse(options.body).id, jsonrpc: "2.0", result: { a: { online: true } }
});
assert.equal((await http.getNodesLatestStatus()).size, 1);
for (const body of ["<html>maintenance", "", "null"]) {
  globalThis.fetch = async () => new Response(body);
  await assert.rejects(http.login({}));
  await assert.rejects(http.getNodesLatestStatus());
}

const paths = [];
const arcs = [];
let path;
const ctx = new Proxy({
  measureText: () => ({ width: 20 }),
  createLinearGradient: () => ({ addColorStop: () => {} }),
  beginPath: () => { path = []; },
  moveTo: () => path.push("M"),
  lineTo: () => path.push("L"),
  arc: () => { path.push("A"); arcs.push(1); },
  fill: () => { if (path?.includes("A")) paths.push(path); },
  stroke: () => paths.push(path)
}, { get: (target, key) => target[key] ?? (() => {}) });
const canvas = { getBoundingClientRect: () => ({ width: 560, height: 146 }), getContext: () => ctx };
const points = [25, 26, -1, 50, 51].map((value, i) => ({ ts: i * 1000, value, lost: value < 0 }));
attachMultiPingChart(canvas, {}, null, [{ name: "X", points }]);
assert.ok(paths.some((p) => p.join("") === "MLML"));
attachMultiPingChart(canvas, {}, null, []);
assert.equal(canvas.onpointerleave, null);

// BUG-009: Single-point DualAreaChart & isolated single valid Ping point must render visible arc dots
arcs.length = 0;
attachDualAreaChart(canvas, {}, { primary: [{ ts: 1000, value: 42 }], secondary: [] });
assert.ok(arcs.length >= 1, "Single-point DualAreaChart must draw visible dot via arc()");
arcs.length = 0;
attachMultiPingChart(canvas, {}, null, [{
  name: "Iso",
  points: [
    { ts: 1000, value: null, lost: true },
    { ts: 2000, value: 35, lost: false },
    { ts: 3000, value: null, lost: true }
  ]
}]);
assert.ok(arcs.length >= 1, "Isolated valid Ping sample between losses must draw visible dot");

// BUG-011: Both single-gap AND worst-case alternating packet-loss 150k arrays stay O(plotWidth)
paths.length = 0;
const dense = Array.from({ length: 150000 }, (_, ts) => ({ ts, value: ts % 70, lost: ts === 90000 }));
attachMultiPingChart(canvas, {}, null, [{ name: "Dense", points: dense }]);
assert.ok(paths.some((p) => p.length > 100 && p.filter((op) => op === "M").length === 2));
assert.ok(paths.every((p) => p.length < 3000));

paths.length = 0;
const alternatingDense = Array.from({ length: 150000 }, (_, ts) => ({
  ts,
  value: ts % 2 === 0 ? 35 : null,
  lost: ts % 2 === 1
}));
attachMultiPingChart(canvas, {}, null, [{ name: "AltLoss", points: alternatingDense }]);
assert.ok(paths.every((p) => p.length < 3500), "Alternating loss trace must stay bounded to O(plotWidth)");

// R3: Partial Ping statistics & GFW row must never mask 100%-loss public lines; filter deleted tasks & support 0ms
const statusWith2Lines = new Map([
  ["a", {
    ping: {
      1: { name: "电信 163", avg: 30, loss: 0 },
      2: { name: "联通 4837", latest: -1, loss: 100 },
      99: { name: "[Komari GFW: TCP-443]", avg: 999, loss: 80 }
    }
  }]
]);
const visibleA = new Set(["a"]);
// R3 Case 1: Empty stats -> fallback to statusMap -> 30ms / 50% / 2 bars
const r3Empty = enrichPingOverviewFromStatusMap({ tasks: [], stats: [] }, statusWith2Lines, visibleA);
assert.equal(r3Empty.globalAvgMs, 30);
assert.equal(r3Empty.globalLossPct, 50);
assert.equal(r3Empty.nodePingSummary.get("a").bars.length, 2);
assert.equal(r3Empty.partialCoverage, false);

// R3 Case 3: Partial stats (only line 1 in stats; line 2 100% loss only in statusMap) -> 30ms / 50% / 2 bars + partialCoverage
const r3Partial = enrichPingOverviewFromStatusMap(
  { tasks: [], stats: [{ entity_id: "a", task_id: "1", name: "电信 163", avg: 30, loss: 0 }] },
  statusWith2Lines,
  visibleA
);
assert.equal(r3Partial.globalAvgMs, 30);
assert.equal(r3Partial.globalLossPct, 50);
assert.equal(r3Partial.nodePingSummary.get("a").bars.length, 2);
assert.equal(r3Partial.partialCoverage, true);
assert.equal(r3Partial.lineSummaries.length, 2);

// R3 Case 4: Stats only contain internal [Komari GFW:...] row -> must NOT block public line fallback!
const r3OnlyGfw = enrichPingOverviewFromStatusMap(
  { tasks: [], stats: [{ entity_id: "a", task_id: "99", name: "[Komari GFW: TCP]", avg: 800, loss: 50 }] },
  statusWith2Lines,
  visibleA
);
assert.equal(r3OnlyGfw.globalAvgMs, 30);
assert.equal(r3OnlyGfw.globalLossPct, 50);
assert.equal(r3OnlyGfw.nodePingSummary.get("a").bars.length, 2);

// R3 Deleted line & 0ms latency check
const r3DeletedAndZero = enrichPingOverviewFromStatusMap(
  {
    tasks: [{ id: 1, name: "本地回环", clients: ["a"] }],
    stats: [
      { entity_id: "a", task_id: "1", name: "本地回环", avg: 0, loss: 0 },
      { entity_id: "a", task_id: "2", name: "已删除旧线", avg: 200, loss: 100 }
    ]
  },
  statusWith2Lines,
  visibleA
);
assert.equal(r3DeletedAndZero.globalAvgMs, 0);
assert.equal(r3DeletedAndZero.globalLossPct, 0);
assert.equal(r3DeletedAndZero.nodePingSummary.get("a").bars.length, 1);

// BUG-004: Reject conflicting inner client/uuid vs status map key, and reject error envelopes
globalThis.fetch = async (_, options) => Response.json({
  id: JSON.parse(options.body).id, jsonrpc: "2.0", result: { a: { client: "b", online: true } }
});
await assert.rejects(http.getNodesLatestStatus(), /冲突/);
globalThis.fetch = async (_, options) => Response.json({
  id: JSON.parse(options.body).id, jsonrpc: "2.0", result: { status: "fail", data: {} }
});
await assert.rejects(http.getNodesLatestStatus(), /无效/);

// BUG-016: Empty-string Ping value must NOT coerce to 0ms / 0% loss
const rpcPingBlank = new KomariRpcClient();
rpcPingBlank.call = async () => ({
  tasks: [{ id: 1, name: "电信" }],
  records: [{ task_id: 1, client: "a", time: 1700000000, value: "" }]
});
const blankRes = await rpcPingBlank.getNodePingHistory("a", 1, [{ id: 1, name: "电信" }]);
assert.equal(blankRes.tasks.length, 0, "Blank string ping record must be discarded, not coerced to 0ms");

console.log("[REGRESSION OK] R3 partial/GFW/deleted/0ms Ping, BUG-004/009/011/016, cancellation & reconnection");
