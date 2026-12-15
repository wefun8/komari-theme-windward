/* ==========================================================================
   迎风素笺 (Komari-Windward) — Constants, Beaufort Wind Table & 5 Postures
   ========================================================================== */

export const BEAUFORT_SCALE = [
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

export const POSTURES = {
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

export const DEFAULT_MANAGED_SETTINGS = {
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
export const HEARTBEAT_DEADZONE_BYTES = 50 * 1024;
