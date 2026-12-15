/* ==========================================================================
   迎风素笺 (Komari-Windward) — Main Application Orchestrator
   ========================================================================== */

import { DEFAULT_MANAGED_SETTINGS, POSTURES } from "./constants.js";
import {
  calculateAccountedTraffic,
  clamp,
  computeExpiryInfo,
  escapeHtml,
  formatBytes,
  formatRelativeAgo,
  formatSpeed,
  formatSpeedParts,
  formatUptime,
  normalizeAppearanceSetting,
  normalizeColorScheme,
  normalizeLayoutSetting,
  normalizeSortBySetting,
  normalizeWindGear,
  parseBooleanSetting,
  parseRegionDisplay,
  parseTagsList
} from "./utils.js";
import {
  KomariRpcClient,
  RpcError,
  enrichPingOverviewFromStatusMap,
  normalizeSingleStatus
} from "./rpc-client.js";
import { BeaufortWindCalculator, SketchWindRenderer, SpriteBank } from "./wind-engine.js";
import { attachDualAreaChart, attachMultiPingChart } from "./charts.js";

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
