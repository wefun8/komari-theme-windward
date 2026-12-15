import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import os from "node:os";

import { buildTheme } from "./build.mjs";
import { createKomariZip } from "./pack-zip.mjs";
import { createMockKomariServer } from "./mock-komari-server.mjs";

import {
  calculateAccountedTraffic,
  computeExpiryInfo,
  formatBytes,
  formatSpeed,
  isInternalGfwPingTask,
  normalizeColorScheme,
  parseBooleanSetting,
  parseRegionDisplay,
  parseTagsList
} from "../src/js/utils.js";
import {
  normalizeLegacyLoadRecords,
  normalizeQueryMetricsResult,
  normalizeSingleStatus
} from "../src/js/rpc-client.js";
import { BeaufortWindCalculator } from "../src/js/wind-engine.js";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "windward-test-"));
const OUT_SCREENSHOTS = path.join(ROOT, "screenshots");
const distDir = path.join(ROOT, "dist");
fs.mkdirSync(OUT_SCREENSHOTS);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ==========================================================================
   PART A: Pure Unit & Edge-Case Tests
   ========================================================================== */
function runUnitTests() {
  console.log("--- [PART A] Running Unit & Boundary Tests ---");

  // 1. traffic_limit_type calculations
  const up = 300 * 1024 ** 3;
  const down = 700 * 1024 ** 3;
  assert.equal(calculateAccountedTraffic(up, down, "sum").used, 1000 * 1024 ** 3);
  assert.equal(calculateAccountedTraffic(up, down, "max").used, 700 * 1024 ** 3);
  assert.equal(calculateAccountedTraffic(up, down, "min").used, 300 * 1024 ** 3);
  assert.equal(calculateAccountedTraffic(up, down, "up").used, 300 * 1024 ** 3);
  assert.equal(calculateAccountedTraffic(up, down, "down").used, 700 * 1024 ** 3);
  assert.equal(calculateAccountedTraffic(-50, 0, "").used, 0);
  assert.equal(calculateAccountedTraffic(50, null, "").used, null);

  // 2. Internal [Komari GFW: ...] ping task filter
  assert.equal(isInternalGfwPingTask("[Komari GFW: TCP-443]"), true);
  assert.equal(isInternalGfwPingTask("[komari gfw: icmp-check]"), true);
  assert.equal(isInternalGfwPingTask("电信 163"), false);
  assert.equal(isInternalGfwPingTask("联通 4837"), false);
  assert.equal(isInternalGfwPingTask(""), false);

  // 3. Managed colorScheme normalizer
  assert.equal(normalizeColorScheme("素笺点朱 (Scheme A)"), "a");
  assert.equal(normalizeColorScheme("纯墨漫画 (Scheme B)"), "b");
  assert.equal(normalizeColorScheme("b"), "b");
  assert.equal(normalizeColorScheme(""), "a");

  // 4. Flag emoji & region parser + semicolon tags parser
  assert.equal(parseRegionDisplay("🇭🇰").code, "HK");
  assert.equal(parseRegionDisplay("🇯🇵").code, "JP");
  assert.equal(parseRegionDisplay("lax").code, "LAX");
  assert.equal(parseRegionDisplay("").code, "UN");
  assert.deepEqual(parseTagsList("CN2;GIA; 主力 ;CN2;"), ["CN2", "GIA", "主力"]);

  // 5. Expiry countdown edge cases (Go zero-time vs <7d expiring soon vs expired)
  const zeroExp = computeExpiryInfo({ expired_at: "0001-01-01T00:00:00Z", price: 0 });
  assert.equal(zeroExp.hasExpiry, false);
  const soonExp = computeExpiryInfo({
    expired_at: new Date(Date.now() + 4 * 86400000).toISOString(),
    price: 38,
    billing_cycle: 30,
    currency: "¥"
  });
  assert.equal(soonExp.hasExpiry, true);
  assert.equal(soonExp.isExpiringSoon, true);
  assert.equal(soonExp.billingText, "¥38/月");

  const overdueExp = computeExpiryInfo({
    expired_at: new Date(Date.now() - 3 * 86400000).toISOString(),
    price: -1
  });
  assert.equal(overdueExp.isExpired, true);
  assert.ok(overdueExp.expiryText.includes("已逾期"));
  assert.equal(overdueExp.billingText, "免费");

  // 5b. Fractional (<1 byte) & PB/EB scale byte/speed formatting + boolean string parser
  assert.ok(!formatBytes(0.42).includes("undefined"), `formatBytes(0.42) returned ${formatBytes(0.42)}`);
  assert.ok(!formatSpeed(0.03).includes("undefined"), `formatSpeed(0.03) returned ${formatSpeed(0.03)}`);
  assert.equal(formatBytes(5 * 1024 ** 5), "5.0 PB");
  assert.equal(parseBooleanSetting("false", true), false);
  assert.equal(parseBooleanSetting("0", true), false);
  assert.equal(parseBooleanSetting("true", false), true);
  assert.equal(parseBooleanSetting(undefined, true), true);

  // 5c. Real Komari Go contract normalizer unit checks (queryMetrics points, common:getRecords map, TCP/UDP split)
  const qmParsed = normalizeQueryMetricsResult(
    {
      series: [
        { entity_id: "u1", metric_key: "cpu.usage", unit: "%", points: [{ time: "2026-01-01T00:00:00Z", value: 42.5 }, { time: "2026-01-01T00:01:00Z", value: null }] },
        { entity_id: "u1", metric_key: "memory.used", unit: "bytes", points: [{ time: "2026-01-01T00:00:00Z", value: 4 * 1024 ** 3 }] },
        { entity_id: "u1", metric_key: "net.in.rate", unit: "bytes/s", points: [{ time: "2026-01-01T00:00:00Z", value: 204800 }] },
        { entity_id: "u1", metric_key: "net.out.rate", unit: "bytes/s", points: [{ time: "2026-01-01T00:00:00Z", value: 102400 }] }
      ]
    },
    "u1",
    { mem_total: 8 * 1024 ** 3 }
  );
  assert.equal(qmParsed.cpu.length, 1);
  assert.equal(qmParsed.cpu[0].value, 42.5);
  assert.equal(qmParsed.ram[0].value, 50);
  assert.equal(qmParsed.netIn[0].value, 204800);
  assert.equal(qmParsed.netOut[0].value, 102400);

  const groupedRecParsed = normalizeLegacyLoadRecords(
    {
      count: 1,
      records: {
        u1: [{ client: "u1", time: "2026-01-01T00:00:00Z", cpu: 31, ram: 2 * 1024 ** 3, ram_total: 8 * 1024 ** 3, net_in: 1024, net_out: 512 }]
      }
    },
    { mem_total: 8 * 1024 ** 3 },
    "u1"
  );
  assert.equal(groupedRecParsed.cpu.length, 1);
  assert.equal(groupedRecParsed.ram[0].value, 25);

  const normConn = normalizeSingleStatus({ connections: 455, connections_udp: 56, online: true });
  assert.equal(normConn.connections, 399, "Flat connections (TCP+UDP) must subtract UDP");
  assert.equal(normConn.connectionsUdp, 56);

  // 6. Beaufort Wind Calculator: empty cluster, <50KB/s heartbeat deadzone, gale, offline decoupling
  const calcEmpty = new BeaufortWindCalculator();
  const resEmpty = calcEmpty.compute([], 85);
  assert.equal(resEmpty.beaufortForce, 0);
  assert.equal(resEmpty.naturalPose, "idle");

  const calcDeadzone = new BeaufortWindCalculator();
  const idleNodes = Array.from({ length: 4 }, (_, i) => ({
    meta: { name: `Idle-${i}` },
    status: { online: true, cpu: 5.5, ramPct: 28, diskPct: 30, netIn: 22 * 1024, netOut: 12 * 1024 }
  }));
  const resIdle = calcDeadzone.compute(idleNodes, 85);
  assert.equal(resIdle.effectiveWindBytes, 0, "Sub-50KB/s heartbeat traffic must be filtered to 0");
  assert.ok(resIdle.beaufortForce <= 1);
  assert.equal(resIdle.naturalPose, "idle");

  const calcGale = new BeaufortWindCalculator();
  const galeNodes = Array.from({ length: 4 }, (_, i) => ({
    meta: { name: `Hot-${i}` },
    status: { online: true, cpu: 91, ramPct: 86, diskPct: 50, netIn: 65 * 1024 * 1024, netOut: 28 * 1024 * 1024 }
  }));
  const resGale = calcGale.compute(galeNodes, 85);
  assert.ok(resGale.beaufortForce >= 8);
  assert.equal(resGale.naturalPose, "gale");

  const calcOffline = new BeaufortWindCalculator();
  const mixedOffline = [
    ...galeNodes,
    { meta: { name: "Lost-Edge" }, status: { online: false, cpu: 0, ramPct: 0, diskPct: 40, netIn: 0, netOut: 0 } }
  ];
  const resOffline = calcOffline.compute(mixedOffline, 85);
  assert.equal(resOffline.naturalPose, "offline", "Offline node must strictly decouple from gale wind");
  assert.deepEqual(resOffline.offlineNames, ["Lost-Edge"]);

  console.log("[UNIT TESTS OK] All pure math, deadzone, traffic_limit_type, GFW filter & parser tests passed.");
}

/* ==========================================================================
   CDP Minimal Client Helper
   ========================================================================== */
class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.errors.push(`Exception: ${JSON.stringify(msg.params)}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        const text = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
        this.errors.push(`ConsoleError: ${text}`);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("CDP timeout: " + method));
      }, 15000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error(`CDP Eval Error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result.value;
  }

  async closeBrowser() {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    // Chrome may disconnect before acknowledging Browser.close. Wait for the socket
    // to close, then verify process exit and profile removal in main().
    const closed = new Promise((resolve) => this.ws.addEventListener("close", resolve, { once: true }));
    this.ws.send(JSON.stringify({ id: this.nextId++, method: "Browser.close" }));
    let timer;
    try {
      await Promise.race([closed, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Browser did not disconnect")), 5000);
      })]);
    } finally {
      clearTimeout(timer);
      this.ws.close();
    }
  }
}

async function waitForDebugger(profile, retries = 35) {
  for (let i = 0; i < retries; i++) {
    try {
      const port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(220);
  }
  throw new Error("Timed out waiting for Chrome DevTools target");
}

async function navigateAndWait(cdp, url, conditionExpr = "Boolean(window.__WINDWARD_READY__)", width = 1420, height = 900, mobile = false) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 2,
    mobile
  });
  await cdp.send("Page.navigate", { url });
  for (let i = 0; i < 55; i++) {
    const ok = await cdp.eval(`location.href === ${JSON.stringify(new URL(url).href)} && (${conditionExpr})`).catch(() => false);
    if (ok) return sleep(200);
    await sleep(130);
  }
  throw new Error(`Navigation timeout: ${url} waiting for ${conditionExpr}`);
}

async function saveScreenshot(cdp, width, height, filename, fullPage = true) {
  let clipHeight = height;
  if (fullPage) {
    const docH = await cdp.eval(
      "Math.ceil(Math.max(document.body.scrollHeight, document.documentElement.scrollHeight))"
    );
    clipHeight = Math.max(height, docH);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: clipHeight,
      deviceScaleFactor: 2,
      mobile: width <= 768
    });
    await sleep(160);
  }

  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height: clipHeight, scale: 1 }
  });

  const buf = Buffer.from(shot.data, "base64");
  const pLocal = path.join(OUT_SCREENSHOTS, filename);
  fs.writeFileSync(pLocal, buf);
  if (process.env.WINDWARD_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.WINDWARD_ARTIFACT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.WINDWARD_ARTIFACT_DIR, filename), buf);
  }
  console.log(`[SCREENSHOT SAVED] ${filename} (${width}x${clipHeight} @2x, ${(buf.length / 1024).toFixed(1)} KB)`);
}

async function configureMock(port, patch) {
  const res = await fetch(`http://127.0.0.1:${port}/__mock/configure`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
  assert.equal(res.ok, true);
  return res.json();
}

/* ==========================================================================
   PART B & C: Build -> E2E Chrome Verification + Real Screenshots -> ZIP Pack
   ========================================================================== */
async function main() {
  runUnitTests();

  console.log("--- [BUILD] Compiling dist/ ---");
  buildTheme(ROOT);
  const mockApp = createMockKomariServer({}, distDir);
  const { port: PORT } = await mockApp.listen(0);
  console.log(`[MOCK KOMARI SERVER] Listening at http://127.0.0.1:${PORT}`);

  const userDataDir = path.join(ROOT, ".chrome-e2e-profile");
  fs.mkdirSync(userDataDir, { recursive: true });

  const chromePath = process.env.CHROME_PATH || (process.platform === "win32"
    ? String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe` : "google-chrome");
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-background-networking",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${userDataDir}`,
      "--remote-debugging-port=0",
      "--window-size=1440,940",
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  const exited = new Promise((resolve) => chrome.once("close", resolve));
  let cdp;
  try {
    await new Promise((resolve, reject) => {
      chrome.once("spawn", resolve);
      chrome.once("error", reject);
    });
    // 0. Raw Static HTML Contract Check (Go Template Replacement Compatibility)
    const rawHtml = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
    assert.ok(rawHtml.includes("<title>Komari Monitor</title>"), "Missing verbatim <title>Komari Monitor</title>");
    assert.ok(
      rawHtml.includes('<meta name="description" content="A simple server monitor tool." />'),
      "Missing verbatim Komari meta description"
    );
    assert.ok(rawHtml.includes("Powered by Komari Monitor."), "Missing Powered by Komari Monitor.");

    const wsUrl = await waitForDebugger(userDataDir);
    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    // Ensure Windows Server headless OS reduced-motion flag doesn't mask default telemetry wind gear
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }]
    });

    /* ----------------------------------------------------------------------
       TEST 1: Scheme A Day Mode + Real WS /api/rpc2 + GFW Filter + Feathering
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 1] Scheme A Day Mode + WS /api/rpc2 + GFW Filter + Feathering ---");
    await configureMock(PORT, {
      private_site: false,
      disableWs: false,
      scenario: "steady",
      theme_settings: { colorScheme: "素笺点朱 (Scheme A)", defaultAppearance: "素笺晴风 (Light)" }
    });

    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t1 = await cdp.eval(`(() => {
      const c = document.getElementById("mascotAlphaCanvas");
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let hardBorderPixels = 0;
      for (let x = 0; x < c.width; x++) {
        for (const y of [0, 1, 2, c.height - 3, c.height - 2, c.height - 1]) {
          if (d[(y * c.width + x) * 4 + 3] > 5) hardBorderPixels++;
        }
      }
      for (let y = 0; y < c.height; y++) {
        for (const x of [0, 1, 2, c.width - 3, c.width - 2, c.width - 1]) {
          if (d[(y * c.width + x) * 4 + 3] > 5) hardBorderPixels++;
        }
      }
      return {
        scheme: document.body.getAttribute("data-scheme"),
        theme: document.body.getAttribute("data-theme"),
        pose: document.body.getAttribute("data-pose"),
        rpcText: document.getElementById("rpcStatusText").textContent,
        cardsCount: document.querySelectorAll("#nodesGrid .km-node-card").length,
        pingAvgNum: parseInt(document.getElementById("hmPingAvg").textContent, 10),
        bodyTextHasGfw: document.body.innerText.includes("Komari GFW"),
        expiringTags: document.querySelectorAll(".quota-tag.expiring-soon").length,
        adminHref: document.getElementById("adminEntryLink").getAttribute("href"),
        hardBorderPixels
      };
    })()`);
    console.log("[TEST 1 RESULT]", t1);
    assert.equal(t1.scheme, "a");
    assert.equal(t1.theme, "light");
    assert.equal(t1.pose, "normal");
    assert.ok(t1.rpcText.includes("RPC2 WS"), `Expected WS transport, got ${t1.rpcText}`);
    assert.equal(t1.cardsCount, 6);
    assert.equal(t1.bodyTextHasGfw, false, "[Komari GFW:...] leaked into visible UI!");
    assert.ok(t1.pingAvgNum > 20 && t1.pingAvgNum < 150, `GFW 999ms trap polluted global ping avg: ${t1.pingAvgNum}`);
    assert.equal(t1.expiringTags, 1, "Expected 1 <7d expiring-soon badge");
    assert.equal(t1.adminHref, "/admin");
    assert.equal(t1.hardBorderPixels, 0, "Sprite outer ring has hard border cutoff pixels!");

    await saveScreenshot(cdp, 1420, 900, "windward_prod_scheme_a_day.png", true);

    /* ----------------------------------------------------------------------
       TEST 2: Komari Admin Managed Setting One-Click Switch -> Scheme B (纯墨漫画)
               + Sampled Monochrome Check (CSS + SVG + Canvas)
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 2] Managed Setting Hot-Switch to Scheme B + Sampled Monochrome Check ---");
    await configureMock(PORT, {
      scenario: "offline",
      theme_settings: { colorScheme: "纯墨漫画 (Scheme B)", defaultAppearance: "素笺晴风 (Light)" }
    });

    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t2 = await cdp.eval(`(() => {
      const parseRGB = (str) => {
        const m = str && str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
        return m ? [+m[1], +m[2], +m[3]] : null;
      };
      const props = ["color", "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor", "stroke", "fill"];
      const leaks = [];
      for (const el of document.querySelectorAll("#mainShell *")) {
        const cs = getComputedStyle(el);
        for (const p of props) {
          const rgb = parseRGB(cs[p]);
          if (rgb && Math.max(...rgb) - Math.min(...rgb) > 4) {
            leaks.push({ tag: el.tagName, cls: String(el.className), p, val: cs[p] });
          }
        }
      }
      let canvasColorPixels = 0;
      for (const cv of document.querySelectorAll("#mainShell canvas")) {
        if (cv.width > 0 && cv.height > 0) {
          const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
          for (let i = 0; i < d.length; i += 24) {
            if (d[i + 3] > 15) {
              const sp = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
              if (sp > 4) canvasColorPixels++;
            }
          }
        }
      }
      return {
        scheme: document.body.getAttribute("data-scheme"),
        pose: document.body.getAttribute("data-pose"),
        hasOfflineScreentone: getComputedStyle(document.querySelector(".km-node-card.is-offline")).backgroundImage.includes("radial-gradient"),
        leaksCount: leaks.length,
        sampleLeaks: leaks.slice(0, 5),
        canvasColorPixels
      };
    })()`);
    console.log("[TEST 2 RESULT]", t2);
    assert.equal(t2.scheme, "b", "Managed setting switch to Scheme B failed!");
    assert.equal(t2.pose, "offline", "Offline posture decoupling failed!");
    assert.equal(t2.hasOfflineScreentone, true);
    assert.equal(t2.leaksCount, 0, `Scheme B Day CSS color leaks: ${JSON.stringify(t2.sampleLeaks)}`);
    assert.equal(t2.canvasColorPixels, 0, "Scheme B Day Canvas color pixels detected!");

    await saveScreenshot(cdp, 1420, 900, "windward_prod_scheme_b_day.png", true);

    /* ----------------------------------------------------------------------
       TEST 3: Night Mode ("夜岚银墨") in Scheme B (0-Color Check) & Scheme A (#0F1115 + #F4F4F5)
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 3] Night Mode (夜岚银墨) + localStorage.appearance + Silver-Chalk Sprite ---");
    await cdp.eval(`document.getElementById("appearanceToggle").click()`);
    await sleep(220);

    const t3DarkB = await cdp.eval(`(() => {
      let canvasColorPixels = 0;
      let silverInkPixels = 0;
      const mc = document.getElementById("mascotAlphaCanvas");
      const md = mc.getContext("2d").getImageData(0, 0, mc.width, mc.height).data;
      for (let i = 0; i < md.length; i += 16) {
        if (md[i + 3] > 40) {
          if (md[i] > 220 && md[i + 1] > 220 && md[i + 2] > 220) silverInkPixels++;
          if (Math.max(md[i], md[i + 1], md[i + 2]) - Math.min(md[i], md[i + 1], md[i + 2]) > 4) canvasColorPixels++;
        }
      }
      return {
        storedAppearance: localStorage.getItem("appearance"),
        dataTheme: document.body.getAttribute("data-theme"),
        silverInkPixels,
        canvasColorPixels
      };
    })()`);
    console.log("[TEST 3A SCHEME B NIGHT]", t3DarkB);
    assert.equal(t3DarkB.storedAppearance, "dark");
    assert.equal(t3DarkB.dataTheme, "dark");
    assert.ok(t3DarkB.silverInkPixels > 400, "Night mode mascot did not switch to silver-chalk ink!");
    assert.equal(t3DarkB.canvasColorPixels, 0);

    // Switch to Scheme A Night Mode (#0F1115 + #F4F4F5) & Gale High-Wind State for rich Night screenshot
    await configureMock(PORT, {
      scenario: "gale",
      theme_settings: { colorScheme: "素笺点朱 (Scheme A)" }
    });
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t3DarkA = await cdp.eval(`(() => ({
      scheme: document.body.getAttribute("data-scheme"),
      theme: document.body.getAttribute("data-theme"),
      pose: document.body.getAttribute("data-pose"),
      bgColor: getComputedStyle(document.body).backgroundColor,
      titleColor: getComputedStyle(document.querySelector(".km-brand-text h1")).color
    }))()`);
    console.log("[TEST 3B SCHEME A NIGHT GALE]", t3DarkA);
    assert.equal(t3DarkA.scheme, "a");
    assert.equal(t3DarkA.theme, "dark"); // Persisted via localStorage.appearance!
    assert.equal(t3DarkA.pose, "gale");
    assert.equal(t3DarkA.bgColor, "rgb(15, 17, 21)"); // #0F1115
    assert.equal(t3DarkA.titleColor, "rgb(244, 244, 245)"); // #F4F4F5

    await saveScreenshot(cdp, 1420, 900, "windward_prod_night_inkstone.png", true);

    // Switch back to Day Mode for Detail Drawer & Gatekeeper tests
    await cdp.eval(`localStorage.setItem("appearance", "light")`);
    await configureMock(PORT, {
      scenario: "steady",
      disableQueryMetrics: false,
      theme_settings: { colorScheme: "素笺点朱 (Scheme A)", defaultAppearance: "素笺晴风 (Light)" }
    });

    /* ----------------------------------------------------------------------
       TEST 4: 「速写本」 Slide-Out Node Historical Detail Drawer
               (queryMetrics -> getRecordsByUUID fallback, 1h/6h/24h/7d, Multi-ISP Ping)
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 4] Sketchbook Historical Detail Drawer & queryMetrics Fallback ---");
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`, "Boolean(window.__WINDWARD_READY__)", 1420, 1080);
    await cdp.eval(`document.querySelector('[data-node-uuid="node-lax-gia-03"]').click()`);
    await sleep(450);

    const t4a = await cdp.eval(`(() => {
      const countInk = (id) => {
        const cv = document.getElementById(id);
        const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 32) if (d[i] > 20) n++;
        return n;
      };
      const checkLeftEdgeClear = (id) => {
        const cv = document.getElementById(id);
        const d = cv.getContext("2d").getImageData(0, 0, 6, cv.height).data;
        let edgeHits = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 20) edgeHits++;
        return edgeHits;
      };
      return {
        urlSearch: window.location.search,
        drawerVisible: !document.getElementById("detailDrawer").classList.contains("hidden"),
        drawerTitle: document.getElementById("drawerNodeName").textContent,
        metricSource: document.getElementById("drawerMetricSource").textContent,
        specsText: document.getElementById("drawerSpecsGrid").innerText,
        pingLegendText: document.getElementById("drawerPingLegend").innerText,
        cpuChartPixels: countInk("chartCpuRam"),
        netChartPixels: countInk("chartNetwork"),
        pingChartPixels: countInk("chartPing"),
        netChartLeftEdgeClipPixels: checkLeftEdgeClear("chartNetwork")
      };
    })()`);
    console.log("[TEST 4A DRAWER QUERYMETRICS]", {
      ...t4a,
      specsText: t4a.specsText.slice(0, 120) + "..."
    });
    assert.ok(t4a.urlSearch.includes("node=node-lax-gia-03"));
    assert.equal(t4a.drawerVisible, true);
    assert.equal(t4a.drawerTitle, "洛杉矶 CN2-GIA-03");
    assert.ok(t4a.metricSource.includes("public:queryMetrics"));
    assert.ok(t4a.specsText.includes("[max]"), "Drawer must show node traffic_limit_type [max]");
    assert.ok(t4a.specsText.includes("TCP 399 / UDP 56"), `Expected accurate TCP 399 / UDP 56, got: ${t4a.specsText}`);
    assert.ok(t4a.pingLegendText.includes("电信 163") && !t4a.pingLegendText.includes("Komari GFW"));
    assert.ok(t4a.cpuChartPixels > 200 && t4a.netChartPixels > 200 && t4a.pingChartPixels > 200);
    assert.equal(t4a.netChartLeftEdgeClipPixels, 0, "Network chart Y-axis label clipped against left canvas edge!");

    await saveScreenshot(cdp, 1420, 1080, "windward_prod_detail_drawer.png", false);

    // Test queryMetrics unavailable -> automatic fallback to public:getRecordsByUUID on 24h tab (strictly string hours!)
    await configureMock(PORT, { disableQueryMetrics: true, disableRecordsByUUID: false });
    await cdp.eval(`document.querySelector('#drawerRangeTabs [data-range="24"]').click()`);
    await sleep(400);
    const t4bSource = await cdp.eval(`document.getElementById("drawerMetricSource").textContent`);
    console.log("[TEST 4B FALLBACK SOURCE]", t4bSource);
    assert.ok(t4bSource.includes("public:getRecordsByUUID"), `Expected getRecordsByUUID fallback, got ${t4bSource}`);

    // Test BOTH queryMetrics AND getRecordsByUUID unavailable -> fallback to common:getRecords ({ records: { [uuid]: [...] } })!
    await configureMock(PORT, { disableQueryMetrics: true, disableRecordsByUUID: true });
    await cdp.eval(`document.querySelector('#drawerRangeTabs [data-range="6"]').click()`);
    await sleep(400);
    const t4cSource = await cdp.eval(`document.getElementById("drawerMetricSource").textContent`);
    console.log("[TEST 4C COMMON:GETRECORDS FALLBACK]", t4cSource);
    assert.ok(t4cSource.includes("common:getRecords"), `Expected common:getRecords fallback, got ${t4cSource}`);

    await cdp.eval(`document.querySelector('#drawerRangeTabs [data-range="168"]').click()`);
    await sleep(400);
    assert.match(await cdp.eval("document.getElementById('drawerMetricSource').textContent"), /common:getRecords/);
    assert.match(await cdp.eval("chartCpuRamReadout.textContent"), /CPU .*%/);
    assert.ok(await cdp.eval("drawerPingLegend.children.length > 0"));

    // Test "实时速写" (recent) tab -> public:getClientRecentRecords (v2.Report nested schema)
    await cdp.eval(`document.querySelector('#drawerRangeTabs [data-range="recent"]').click()`);
    await sleep(350);
    const t4dSource = await cdp.eval(`document.getElementById("drawerMetricSource").textContent`);
    console.log("[TEST 4D RECENT TAB SOURCE]", t4dSource);
    assert.ok(t4dSource.includes("public:getClientRecentRecords"), `Expected getClientRecentRecords, got ${t4dSource}`);

    await configureMock(PORT, { disableQueryMetrics: false, disableRecordsByUUID: false });

    /* ----------------------------------------------------------------------
       TEST 5: 《起笔 · 听风》 Three-Act Loading Page & Private Probe Login Gate
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 5] Three-Act Loading Screen & Private-Site Gatekeeper Login ---");
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/?holdLoading=1&pct=76`,
      `!document.getElementById("loadingShell").classList.contains("hidden") && document.getElementById("loadingPctText").textContent === "76%"`
    );
    const t5Load = await cdp.eval(`(() => {
      const wrapRect = document.getElementById("loadingCreatureWrap").getBoundingClientRect();
      const windCv = document.getElementById("loadingWindCanvas");
      const dpr = windCv.width / window.innerWidth;
      const checkMaxX = Math.floor((wrapRect.left + wrapRect.width * 0.35) * dpr);
      const wd = windCv.getContext("2d").getImageData(0, 0, checkMaxX, windCv.height).data;
      let frontWindLeaks = 0;
      for (let i = 3; i < wd.length; i += 16) if (wd[i] > 5) frontWindLeaks++;
      return {
        pct: document.getElementById("loadingPctText").textContent,
        frontWindLeaks
      };
    })()`);
    console.log("[TEST 5A LOADING CHECK]", t5Load);
    assert.equal(t5Load.pct, "76%");
    assert.equal(t5Load.frontWindLeaks, 0, "Wind lines crossed in front of loading mascot face!");
    await saveScreenshot(cdp, 1360, 820, "windward_prod_loading_screen.png", false);

    // Enable private_site=true and clear auth cookies -> verify Gatekeeper Login Card opens cleanly!
    await cdp.send("Network.clearBrowserCookies");
    await configureMock(PORT, { private_site: true, require2fa: true, resetAuth: true });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/`,
      `!document.getElementById("gatekeeperCard").classList.contains("hidden")`
    );
    await saveScreenshot(cdp, 1360, 840, "windward_prod_private_gatekeeper.png", false);

    // Wrong password test -> shows error banner without hanging
    await cdp.eval(`(() => {
      document.getElementById("gkUsername").value = "admin";
      document.getElementById("gkPassword").value = "wrongpass";
      document.getElementById("gatekeeperForm").requestSubmit();
    })()`);
    await sleep(350);
    const errVisible = await cdp.eval(`!document.getElementById("gkErrorMsg").classList.contains("hidden")`);
    assert.equal(errVisible, true, "Gatekeeper wrong password error banner should be visible");

    // 2FA required challenge test -> highlights #gk2faFieldWrap & focuses #gk2fa
    await cdp.eval(`(() => {
      document.getElementById("gkUsername").value = "admin";
      document.getElementById("gkPassword").value = "windward123";
      document.getElementById("gk2fa").value = "";
      document.getElementById("gatekeeperForm").requestSubmit();
    })()`);
    await sleep(350);
    const twoFaPrompted = await cdp.eval(`(() => ({
      needs2faClass: document.getElementById("gk2faFieldWrap").classList.contains("needs-2fa"),
      focusedId: document.activeElement?.id
    }))()`);
    console.log("[TEST 5B 2FA CHALLENGE]", twoFaPrompted);
    assert.equal(twoFaPrompted.needs2faClass, true);
    assert.equal(twoFaPrompted.focusedId, "gk2fa");

    // Valid password + 2FA login -> closes any stale anonymous WS & seamlessly enters dashboard with 6 nodes!
    await cdp.eval(`(() => {
      sessionStorage.removeItem("windward_booted");
      document.getElementById("gk2fa").value = "654321";
      document.getElementById("gatekeeperForm").requestSubmit();
    })()`);
    for (let i = 0; i < 45; i++) {
      const ready = await cdp.eval(`Boolean(window.__WINDWARD_READY__) && document.getElementById("loadingShell").classList.contains("hidden")`).catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    const afterLoginCards = await cdp.eval(`document.querySelectorAll("#nodesGrid .km-node-card").length`);
    console.log("[TEST 5C PRIVATE 2FA LOGIN -> DASHBOARD CARDS]", afterLoginCards);
    assert.equal(afterLoginCards, 6);
    assert.equal(await cdp.eval("window.__WINDWARD_READY__ && loadingShell.classList.contains('hidden')"), true);
    assert.equal(await cdp.eval("gkPassword.value.length + gk2fa.value.length"), 0);

    // Gatekeeper boundary: disable_password_login=true && oauth_enable=false -> shows locked notice!
    await cdp.send("Network.clearBrowserCookies");
    await configureMock(PORT, {
      private_site: true,
      require2fa: false,
      disable_password_login: true,
      oauth_enable: false,
      resetAuth: true
    });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/`,
      `!document.getElementById("gatekeeperCard").classList.contains("hidden")`
    );
    const lockedCheck = await cdp.eval(`(() => ({
      pwHidden: document.getElementById("gkPasswordFields").classList.contains("hidden"),
      oauthHidden: document.getElementById("gkOauthBox").classList.contains("hidden"),
      noticeVisible: !document.getElementById("gkLockedNotice").classList.contains("hidden")
    }))()`);
    console.log("[TEST 5D LOCKED AUTH CHANNELS]", lockedCheck);
    assert.equal(lockedCheck.pwHidden, true);
    assert.equal(lockedCheck.oauthHidden, true);
    assert.equal(lockedCheck.noticeVisible, true);

    // TEST 5E (R1 Regression): Private site with 550ms /api/public delay + clicking #btnSkipLoading at 160ms
    // Gatekeeper MUST NOT be re-hidden when the 460ms skip transition timer expires!
    await cdp.send("Network.clearBrowserCookies");
    await configureMock(PORT, {
      private_site: true,
      require2fa: false,
      disable_password_login: false,
      oauth_enable: true,
      publicDelayMs: 550,
      resetAuth: true
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1360,
      height: 840,
      deviceScaleFactor: 2,
      mobile: false
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/` });
    await sleep(160);
    await cdp.eval(`document.getElementById("btnSkipLoading")?.click()`);
    await sleep(580); // ~740ms total (after 550ms /api/public AND after 160+460=620ms transition!)
    const r1Check740 = await cdp.eval(`(() => ({
      shellClasses: document.getElementById("loadingShell").className,
      shellHidden: document.getElementById("loadingShell").classList.contains("hidden"),
      hasGatekeeper: document.getElementById("loadingShell").classList.contains("has-gatekeeper"),
      submitWidth: document.getElementById("gkSubmitBtn").getBoundingClientRect().width
    }))()`);
    await sleep(800); // ~1540ms total
    const r1Check1540 = await cdp.eval(`(() => ({
      shellHidden: document.getElementById("loadingShell").classList.contains("hidden"),
      hasGatekeeper: document.getElementById("loadingShell").classList.contains("has-gatekeeper"),
      submitWidth: document.getElementById("gkSubmitBtn").getBoundingClientRect().width,
      mainInert: document.getElementById("mainShell").inert
    }))()`);
    console.log("[TEST 5E R1 SKIP-RACE GATEKEEPER]", { r1Check740, r1Check1540 });
    assert.equal(r1Check740.shellHidden, false, "R1: Gatekeeper curtain was hidden at ~740ms by stale skip transition!");
    assert.equal(r1Check740.hasGatekeeper, true);
    assert.ok(r1Check740.submitWidth > 100, `R1: Submit button width should be >100, got ${r1Check740.submitWidth}`);
    assert.equal(r1Check1540.shellHidden, false, "R1: Gatekeeper curtain was hidden at ~1540ms!");
    assert.equal(r1Check1540.mainInert, true, "R1: mainShell must be inert while gatekeeper is active");

    // Also check OAuth-only mode focus & visibility
    await configureMock(PORT, { publicDelayMs: 0, disable_password_login: true, oauth_enable: true });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/`,
      `!document.getElementById("gatekeeperCard").classList.contains("hidden")`
    );
    const oauthOnlyCheck = await cdp.eval(`(() => ({
      pwHidden: document.getElementById("gkPasswordFields").classList.contains("hidden"),
      oauthWidth: document.getElementById("gkOauthLink").getBoundingClientRect().width,
      focusedId: document.activeElement?.id
    }))()`);
    assert.equal(oauthOnlyCheck.pwHidden, true);
    assert.ok(oauthOnlyCheck.oauthWidth > 100);
    assert.equal(oauthOnlyCheck.focusedId, "gkOauthLink");

    // TEST 5F (R2 Regression): Mid-run session expiry -> isolate mainShell, purge stale cards/drawer, trap focus!
    await configureMock(PORT, {
      private_site: true,
      require2fa: true,
      disable_password_login: false,
      oauth_enable: true,
      resetAuth: true,
      theme_settings: { pollingIntervalSec: 1 }
    });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/?transport=http&skipLoading=1`,
      `!document.getElementById("gatekeeperCard").classList.contains("hidden")`
    );
    await cdp.eval(`(() => {
      document.getElementById("gkUsername").value = "admin";
      document.getElementById("gkPassword").value = "windward123";
      document.getElementById("gk2fa").value = "654321";
      document.getElementById("gatekeeperForm").requestSubmit();
    })()`);
    for (let i = 0; i < 40; i++) {
      const ok = await cdp.eval(`Boolean(window.__WINDWARD_READY__) && document.querySelectorAll("#nodesGrid .km-node-card").length === 6`).catch(() => false);
      if (ok) break;
      await sleep(120);
    }
    // Focus first card, then revoke server session!
    await cdp.eval(`document.querySelector("#nodesGrid .km-node-card").focus()`);
    assert.equal(await cdp.eval(`document.activeElement?.tagName`), "ARTICLE");
    await configureMock(PORT, { resetAuth: true });
    for (let i = 0; i < 35; i++) {
      const gkBack = await cdp.eval(`!document.getElementById("gatekeeperCard").classList.contains("hidden")`).catch(() => false);
      if (gkBack) break;
      await sleep(120);
    }
    // Attempt keyboard Enter activation while session is revoked
    const r2Isolation = await cdp.eval(`(() => {
      const activeBeforeKey = document.activeElement?.id || document.activeElement?.tagName;
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return {
        mainInert: document.getElementById("mainShell").inert,
        mainAriaHidden: document.getElementById("mainShell").getAttribute("aria-hidden"),
        activeBeforeKey,
        cardsRemaining: document.querySelectorAll("#nodesGrid .km-node-card").length,
        drawerHidden: document.getElementById("detailDrawer").classList.contains("hidden"),
        drawerSpecsCount: document.getElementById("drawerSpecsGrid").children.length,
        urlHasNode: location.search.includes("node=")
      };
    })()`);
    console.log("[TEST 5F R2 SESSION EXPIRY ISOLATION]", r2Isolation);
    assert.equal(r2Isolation.mainInert, true, "R2: mainShell must be inert after session expiry!");
    assert.equal(r2Isolation.mainAriaHidden, "true");
    assert.equal(r2Isolation.activeBeforeKey, "gkUsername", "R2: focus must move into gatekeeper login input!");
    assert.equal(r2Isolation.cardsRemaining, 0, "R2: stale private node cards must be purged from DOM!");
    assert.equal(r2Isolation.drawerHidden, true, "R2: drawer must NOT open when pressing Enter while unauthenticated!");
    assert.equal(r2Isolation.drawerSpecsCount, 0);
    assert.equal(r2Isolation.urlHasNode, false);

    // Re-authenticate from mid-run gatekeeper -> verify mainShell unlocks & 6 cards return!
    await cdp.eval(`(() => {
      document.getElementById("gkUsername").value = "admin";
      document.getElementById("gkPassword").value = "windward123";
      document.getElementById("gk2fa").value = "654321";
      document.getElementById("gatekeeperForm").requestSubmit();
    })()`);
    for (let i = 0; i < 35; i++) {
      const restored = await cdp.eval(`document.getElementById("loadingShell").classList.contains("hidden") && document.querySelectorAll("#nodesGrid .km-node-card").length === 6`).catch(() => false);
      if (restored) break;
      await sleep(120);
    }
    const r2Restored = await cdp.eval(`(() => ({
      mainInert: document.getElementById("mainShell").inert,
      cardsCount: document.querySelectorAll("#nodesGrid .km-node-card").length
    }))()`);
    assert.equal(r2Restored.mainInert, false, "R2: mainShell must unlock after re-authentication");
    assert.equal(r2Restored.cardsCount, 6);

    await configureMock(PORT, {
      private_site: false,
      require2fa: false,
      disable_password_login: false,
      oauth_enable: true,
      publicDelayMs: 0,
      theme_settings: { pollingIntervalSec: 2 }
    });

    /* ----------------------------------------------------------------------
       TEST 6: WS /api/rpc2 Disabled + Legacy Ping Fallback (s.ping in getNodesLatestStatus)
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 6] WebSocket Failure -> Automatic HTTP POST /api/rpc2 + Legacy Ping Fallback ---");
    await configureMock(PORT, { private_site: false, disableWs: true, disablePingMetricStats: true });
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t6 = await cdp.eval(`(() => ({
      rpcText: document.getElementById("rpcStatusText").textContent,
      cards: document.querySelectorAll("#nodesGrid .km-node-card").length,
      pingAvgNum: parseInt(document.getElementById("hmPingAvg").textContent, 10),
      hasGfwLeak: document.body.innerText.includes("Komari GFW")
    }))()`);
    console.log("[TEST 6 HTTP + LEGACY PING FALLBACK]", t6);
    assert.ok(t6.rpcText.includes("RPC2 HTTP"), `Expected RPC2 HTTP fallback pill, got ${t6.rpcText}`);
    assert.equal(t6.cards, 6);
    assert.ok(t6.pingAvgNum > 20 && t6.pingAvgNum < 150, `Expected legacy s.ping fallback avg, got ${t6.pingAvgNum}`);
    assert.equal(t6.hasGfwLeak, false);
    await configureMock(PORT, { disableWs: false, disablePingMetricStats: false });

    /* ----------------------------------------------------------------------
       TEST 7: Filters (Group/Region/Tag), Search, Multi-Sort, Table View, Mobile 390px
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 7] Filters, Search, Sort, Ledger Table & Mobile 390px Audit ---");
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t7 = await cdp.eval(`(() => {
      // Group filter: 欧美骨干 (2 nodes)
      document.querySelector('#groupFilterPills [data-group="欧美骨干"]').click();
      const westCount = document.querySelectorAll("#nodesGrid .km-node-card").length;

      // Reset & Tag filter: 9929 (2 nodes: LAX & FRA)
      document.getElementById("resetFilterBtn").click();
      const tagSel = document.getElementById("tagSelect");
      tagSel.value = "9929";
      tagSel.dispatchEvent(new Event("change"));
      const tag9929Count = document.querySelectorAll("#nodesGrid .km-node-card").length;

      // Region filter + Search empty state
      document.getElementById("resetFilterBtn").click();
      const regionSelect = document.getElementById("regionSelect");
      regionSelect.value = "HK";
      regionSelect.dispatchEvent(new Event("change"));
      const hkCount = document.querySelectorAll("#nodesGrid .km-node-card").length;
      document.getElementById("resetFilterBtn").click();
      const searchInp = document.getElementById("searchInput");
      searchInp.value = "不存在的星际节点XYZ";
      searchInp.dispatchEvent(new Event("input"));
      const emptyVisible = !document.getElementById("emptyStateBox").classList.contains("hidden");
      document.getElementById("emptyResetBtn").click();

      // Sort by expiry ascending -> node-szx-edge-02 (剩 5 天) must be first!
      const sortSel = document.getElementById("sortBySelect");
      sortSel.value = "expiry";
      sortSel.dispatchEvent(new Event("change"));
      const firstExpiryUuid = document.querySelector("#nodesGrid .km-node-card").getAttribute("data-node-uuid");

      // Switch to Compact Ledger Table View
      document.querySelector('#layoutSwitchBox [data-layout="table"]').click();
      const tableRows = document.querySelectorAll("#nodesTableWrap tbody tr").length;

      // Belly pat interaction
      document.getElementById("mascotStage").click();
      const poseAfterPat = document.body.getAttribute("data-pose");

      return { hkCount, westCount, tag9929Count, emptyVisible, firstExpiryUuid, tableRows, poseAfterPat };
    })()`);
    console.log("[TEST 7 INTERACTION AUDIT]", t7);
    assert.equal(t7.hkCount, 1);
    assert.equal(t7.westCount, 2);
    assert.equal(t7.tag9929Count, 2);
    assert.equal(t7.emptyVisible, true);
    assert.equal(t7.firstExpiryUuid, "node-szx-edge-02");
    assert.equal(t7.tableRows, 6);
    assert.equal(t7.poseAfterPat, "happy");

    // Capture Ledger Table View Screenshot too!
    await cdp.eval(`document.getElementById("resetFilterBtn")?.click()`);
    await sleep(150);
    await saveScreenshot(cdp, 1420, 860, "windward_prod_ledger_table.png", true);

    // TEST 7B (R4 & BUG-030 Regression): True Element Bounding-Box Audit at 390x844 AND 360x800 (Scheme A/B Day/Night + Gatekeeper)
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }]
    });
    for (const vp of [
      { w: 390, h: 844, qs: "?skipLoading=1&scheme=a&theme=light", shot: null },
      { w: 390, h: 844, qs: "?skipLoading=1&scheme=b&theme=dark", shot: null },
      { w: 360, h: 800, qs: "?skipLoading=1&scheme=a&theme=light", shot: "windward_review_mobile_360.png" },
      { w: 360, h: 800, qs: "?skipLoading=1&scheme=b&theme=dark", shot: null }
    ]) {
      await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/${vp.qs}`, "Boolean(window.__WINDWARD_READY__)", vp.w, vp.h, true);
      const boxAudit = await cdp.eval(`(() => {
        const vw = window.innerWidth;
        const selectors = [
          "#nodesGrid .km-node-card",
          "#nodesGrid .nc-status-area",
          "#nodesGrid .meter-val",
          "#nodesGrid .quota-tag",
          ".hero-metric-card",
          "#layoutSwitchBox"
        ];
        const violations = [];
        for (const sel of selectors) {
          document.querySelectorAll(sel).forEach((el, idx) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            if (r.left < -0.5 || r.right > vw + 0.5) {
              violations.push({ sel, idx, left: Number(r.left.toFixed(1)), right: Number(r.right.toFixed(1)), vw });
            }
          });
        }
        return {
          innerWidth: vw,
          scrollWidth: document.documentElement.scrollWidth,
          overflowPx: document.documentElement.scrollWidth - vw,
          windGearUnderReducedMotion: document.body.getAttribute("data-wind-gear"),
          cardsChecked: document.querySelectorAll("#nodesGrid .km-node-card").length,
          violations
        };
      })()`);
      console.log(`[TEST 7B R4 MOBILE ${vp.w}x${vp.h} ${vp.qs}]`, boxAudit);
      assert.equal(boxAudit.cardsChecked, 6);
      assert.ok(boxAudit.overflowPx <= 1, `Mobile horizontal overflow at ${vp.w}px: ${boxAudit.overflowPx}px`);
      assert.deepEqual(boxAudit.violations, [], `R4 mobile clipping violations at ${vp.w}px: ${JSON.stringify(boxAudit.violations)}`);
      assert.equal(boxAudit.windGearUnderReducedMotion, "static", "prefers-reduced-motion must degrade windGear to static");
      if (vp.shot) {
        await saveScreenshot(cdp, vp.w, 980, vp.shot, true);
      }
    }

    // Also audit 360x800 Gatekeeper symmetric margins & zero inner scroll overflow
    await cdp.send("Network.clearBrowserCookies");
    await configureMock(PORT, { private_site: true, resetAuth: true });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/`,
      `!document.getElementById("gatekeeperCard").classList.contains("hidden")`,
      360,
      800,
      true
    );
    const mobileGkAudit = await cdp.eval(`(() => {
      const shell = document.getElementById("loadingShell");
      const cardR = document.getElementById("gatekeeperCard").getBoundingClientRect();
      return {
        vw: window.innerWidth,
        shellScrollW: shell.scrollWidth,
        shellClientW: shell.clientWidth,
        leftGap: Number(cardR.left.toFixed(1)),
        rightGap: Number((window.innerWidth - cardR.right).toFixed(1))
      };
    })()`);
    console.log("[TEST 7C MOBILE 360x800 GATEKEEPER SYMMETRY]", mobileGkAudit);
    assert.ok(mobileGkAudit.shellScrollW <= mobileGkAudit.shellClientW + 1, "Gatekeeper 360px horizontal scroll overflow!");
    assert.ok(Math.abs(mobileGkAudit.leftGap - mobileGkAudit.rightGap) <= 2, "Gatekeeper 360px margins asymmetric!");
    await saveScreenshot(cdp, 360, 760, "windward_review_mobile_gatekeeper_360.png", false);
    await configureMock(PORT, { private_site: false });

    /* ----------------------------------------------------------------------
       TEST 8: Deep SPA Route (/instance/<uuid>), custom_head/custom_body <script>
               Execution & Dedup, allowVisitorSchemeSwitch="false", Keyed DOM Stability
       ---------------------------------------------------------------------- */
    console.log("--- [TEST 8] Deep SPA Route, custom_head/body Scripts & Keyed DOM Preservation ---");
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }]
    });

    // 8A: Client-side custom_head / custom_body <script> activation + deep /instance/<uuid> SPA path + string "false" switch lock
    await configureMock(PORT, {
      custom_head: `<script>window.__HEAD_EXEC__ = (window.__HEAD_EXEC__ || 0) + 1;</script>`,
      custom_body: `<div id="komari-custom-badge" style="display:none">ICP</div><div class='nested'><script>window.__BODY_EXEC__ = (window.__BODY_EXEC__ || 0) + 1;</script></div>`,
      simulateGoHtmlReplacer: false,
      theme_settings: {
        colorScheme: "纯墨漫画 (Scheme B)",
        allowVisitorSchemeSwitch: "false"
      }
    });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/instance/node-lax-gia-03?skipLoading=1&scheme=a`,
      "Boolean(window.__WINDWARD_READY__)",
      1420,
      900,
      false
    );
    await sleep(300);
    const t8a = await cdp.eval(`(() => {
      window.__FIRST_CARD_REF__ = document.querySelector("#nodesGrid .km-node-card");
      window.__FIRST_HEAD__ = window.__FIRST_CARD_REF__.querySelector(".nc-head");
      return {
        headExec: window.__HEAD_EXEC__,
        bodyExec: window.__BODY_EXEC__,
        badgeCount: document.querySelectorAll("#komari-custom-badge").length,
        schemeLockedToB: document.body.getAttribute("data-scheme"),
        schemeToggleHidden: document.getElementById("schemeQuickToggle").classList.contains("hidden"),
        drawerAutoOpened: !document.getElementById("detailDrawer").classList.contains("hidden"),
        drawerTitle: document.getElementById("drawerNodeName").textContent
      };
    })()`);
    console.log("[TEST 8A DEEP ROUTE + CLIENT SCRIPT + LOCK]", t8a);
    assert.equal(t8a.headExec, 1, "custom_head <script> did not execute on client injection!");
    assert.equal(t8a.bodyExec, 1, "custom_body <script> did not execute on client injection!");
    assert.equal(t8a.badgeCount, 1);
    assert.equal(t8a.schemeLockedToB, "b", "allowVisitorSchemeSwitch='false' must lock scheme to B");
    assert.equal(t8a.schemeToggleHidden, true);
    assert.equal(t8a.drawerAutoOpened, true, "/instance/<uuid> deep path must open node drawer");
    assert.equal(t8a.drawerTitle, "洛杉矶 CN2-GIA-03");

    // Wait > 2.1s for 1 background poll tick -> verify <article> DOM element identity is preserved!
    await sleep(2250);
    const cardRefPreserved = await cdp.eval(
      `document.querySelector("#nodesGrid .km-node-card") === window.__FIRST_CARD_REF__ && window.__FIRST_CARD_REF__.querySelector(".nc-head") === window.__FIRST_HEAD__`
    );
    console.log("[TEST 8B KEYED CARD DOM IDENTITY PRESERVED ACROSS POLL]", cardRefPreserved);
    assert.equal(cardRefPreserved, true, "2s poll destroyed & recreated .km-node-card DOM nodes!");

    // 8C: Server-side Go strings.NewReplacer simulation -> verify NO duplicate script/DOM injection!
    await configureMock(PORT, {
      simulateGoHtmlReplacer: true,
      theme_settings: {
        colorScheme: "素笺点朱 (Scheme A)",
        allowVisitorSchemeSwitch: true
      }
    });
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1`);
    const t8c = await cdp.eval(`(() => ({
      headExec: window.__HEAD_EXEC__,
      bodyExec: window.__BODY_EXEC__,
      badgeCount: document.querySelectorAll("#komari-custom-badge").length
    }))()`);
    console.log("[TEST 8C SERVER REPLACER DEDUP]", t8c);
    assert.equal(t8c.headExec, 1, "custom_head <script> ran twice under Go HTML replacer!");
    assert.equal(t8c.bodyExec, 1, "custom_body <script> ran twice under Go HTML replacer!");
    assert.equal(t8c.badgeCount, 1, "custom_body markup duplicated under Go HTML replacer!");
    await configureMock(PORT, { custom_head: "", custom_body: "", simulateGoHtmlReplacer: false });

    // TEST 8D (R5 Regression + Custom Quote Order + UTF-16 Seal + Inactive Layout DOM Release):
    // Initial /api/public returns 503 -> open 1h drawer in default Scheme A -> next poll recovers Scheme B lock
    // WITHOUT resizing the window, #chartCpuRam, #chartNetwork, and #chartPing MUST immediately redraw in 0%-color Scheme B!
    await configureMock(PORT, {
      failNextPublicCount: 1,
      theme_settings: {
        colorScheme: "纯墨漫画 (Scheme B)",
        allowVisitorSchemeSwitch: "false",
        windMotionLevel: "定格纯线稿 (Static)",
        pollingIntervalSec: 1,
        overloadThreshold: 60,
        showAdminEntry: false,
        brandSealText: "𪚥风",
        customMascotQuotes: "甲|乙"
      }
    });
    await navigateAndWait(
      cdp,
      `http://127.0.0.1:${PORT}/?skipLoading=1`,
      "Boolean(window.__WINDWARD_READY__)",
      1420,
      900,
      false
    );
    // Open 1h drawer while still in fallback Scheme A (before 1s retry recovers /api/public)
    await cdp.eval(`document.querySelector('#nodesGrid [data-node-uuid="node-lax-gia-03"]')?.click()`);
    for (let i = 0; i < 35; i++) {
      const recovered = await cdp.eval(
        `document.body.getAttribute("data-scheme") === "b" && document.getElementById("drawerPingLegend").children.length > 0`
      ).catch(() => false);
      if (recovered) break;
      await sleep(120);
    }
    await sleep(180);
    const r5Check = await cdp.eval(`(() => {
      function countChromatic(canvasId) {
        const cv = document.getElementById(canvasId);
        const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
        let colored = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 120 && (Math.abs(d[i] - d[i + 1]) > 20 || Math.abs(d[i] - d[i + 2]) > 20)) {
            colored++;
          }
        }
        return colored;
      }
      return {
        scheme: document.body.getAttribute("data-scheme"),
        adminHidden: document.getElementById("adminEntryLink").classList.contains("hidden"),
        sealText: document.getElementById("brandSeal").textContent,
        cpuRamColored: countChromatic("chartCpuRam"),
        netColored: countChromatic("chartNetwork"),
        pingColored: countChromatic("chartPing")
      };
    })()`);
    console.log("[TEST 8D R5 SETTINGS RECOVERY CHART REDRAW]", r5Check);
    assert.equal(r5Check.scheme, "b");
    assert.equal(r5Check.adminHidden, true);
    assert.equal(r5Check.sealText, "𪚥风", "Supplementary Unicode seal character must not split UTF-16 surrogate pair!");
    assert.equal(r5Check.cpuRamColored, 0, `R5: #chartCpuRam retained ${r5Check.cpuRamColored} Scheme A colored pixels after settings recovery!`);
    assert.equal(r5Check.netColored, 0, `R5: #chartNetwork retained ${r5Check.netColored} colored pixels!`);
    assert.equal(r5Check.pingColored, 0, `R5: #chartPing retained ${r5Check.pingColored} Scheme A colored pixels after settings recovery!`);
    await saveScreenshot(cdp, 1420, 960, "windward_review_r5_drawer_scheme_b.png", false);

    // Close drawer -> verify specs DOM released; check customMascotQuotes "甲|乙" click order & inactive layout DOM release
    const domAndQuoteCheck = await cdp.eval(`(() => {
      document.getElementById("drawerCloseBtn").click();
      const drawerSpecsAfterClose = document.getElementById("drawerSpecsGrid").children.length;
      document.getElementById("mascotStage").click();
      const firstQuote = document.getElementById("bubbleQuote").textContent;
      document.getElementById("mascotStage").click();
      const secondQuote = document.getElementById("bubbleQuote").textContent;
      document.querySelector('#layoutSwitchBox [data-layout="table"]').click();
      const gridChildrenInTableMode = document.getElementById("nodesGrid").children.length;
      document.querySelector('#layoutSwitchBox [data-layout="grid"]').click();
      const tableChildrenInGridMode = document.getElementById("nodesTableWrap").children.length;
      return {
        drawerSpecsAfterClose,
        firstQuote,
        secondQuote,
        gridChildrenInTableMode,
        tableChildrenInGridMode
      };
    })()`);
    console.log("[TEST 8E QUOTE ORDER & INACTIVE DOM CLEANUP]", domAndQuoteCheck);
    assert.equal(domAndQuoteCheck.drawerSpecsAfterClose, 0);
    assert.equal(domAndQuoteCheck.firstQuote, "「甲」", "First belly pat should display first custom quote '甲'");
    assert.equal(domAndQuoteCheck.secondQuote, "「乙」", "Second belly pat should display second custom quote '乙'");
    assert.equal(domAndQuoteCheck.gridChildrenInTableMode, 0, "Grid DOM should be released when viewing Ledger Table");
    assert.equal(domAndQuoteCheck.tableChildrenInGridMode, 0, "Table DOM should be released when viewing Grid");

    await configureMock(PORT, {
      failNextPublicCount: 0,
      theme_settings: {
        colorScheme: "素笺点朱 (Scheme A)",
        allowVisitorSchemeSwitch: true,
        windMotionLevel: "实时遥测风力 (Telemetry)",
        pollingIntervalSec: 2,
        overloadThreshold: 85,
        showAdminEntry: true,
        brandSealText: "风",
        customMascotQuotes: ""
      }
    });

    // Serve the legacy variant only from the private test directory.
    const indexPath = path.join(distDir, "index.html");
    const index = fs.readFileSync(indexPath, "utf8");
    fs.writeFileSync(indexPath, index.replace("<html ", '<html data-komari-legacy="true" '));
    mockApp.sim.legacy = true;
    mockApp.sim.scenario = "offline";
    await navigateAndWait(cdp, `http://127.0.0.1:${PORT}/?skipLoading=1&test=legacy#/instance/node-lax-gia-03`,
      "window.__WINDWARD_READY__ && drawerMetricSource.textContent.includes('/api/records/load') && drawerPingLegend.children.length > 0");
    assert.match(await cdp.eval("rpcStatusText.textContent"), /Clients WS/);
    assert.equal(await cdp.eval("hmOnlineCount.textContent"), "5/6");
    // Verify legacy /api/recent/:uuid route also works cleanly
    await cdp.eval(`document.querySelector('#drawerRangeTabs [data-range="recent"]').click()`);
    await sleep(300);
    assert.match(await cdp.eval("drawerMetricSource.textContent"), /\/api\/recent\//);
    assert.equal(await cdp.eval("drawerCloseBtn.click(); location.hash"), "");
    fs.writeFileSync(indexPath, index);
    mockApp.sim.legacy = false;
    console.log("[TEST 9 LEGACY] clients WS, REST /api/recent & /api/records, Ping and hash routing passed");

    if (cdp.errors.length > 0) {
      throw new Error(`Browser runtime/console errors detected: ${cdp.errors.join(" | ")}`);
    }

    /* ----------------------------------------------------------------------
       PART C: Package Installable komari-theme-windward.zip & Verify Archive
       ---------------------------------------------------------------------- */
    console.log("--- [PART C] Packaging & Verifying komari-theme-windward.zip ---");
    const zipInfo = createKomariZip(path.join(ROOT, "komari-theme-windward.zip"), { distDir });
    createKomariZip(path.join(ROOT, "legacy.zip"), { distDir, legacy: true });
    console.log("[ZIP ENTRIES]", zipInfo.entries.map((e) => `${e.name} (${(e.size / 1024).toFixed(1)} KB)`));

  } finally {
    // Give this test browser time to release Windows profile locks before cleanup.
    try {
      await cdp?.closeBrowser();
    } finally {
      const timeout = setTimeout(() => chrome.kill(), 3000);
      await mockApp.close();
      await exited;
      clearTimeout(timeout);
      await fs.promises.rm(userDataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
  }
  console.log("ALL UNIT, BROWSER AND PACKAGE TESTS PASSED");
}

main().catch((err) => {
  console.error("E2E VERIFICATION FAILED:", err);
  process.exit(1);
});
