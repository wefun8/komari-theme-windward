# 迎风素笺（Komari-Windward Theme）

[![AI Generated](https://img.shields.io/badge/AI_Generated-%E6%9C%AC%E9%A1%B9%E7%9B%AE%E7%94%B1_AI_%E7%94%9F%E6%88%90-C0362C?style=flat-square)](#ai-生成声明ai-generated-disclosure)
[![Komari Monitor](https://img.shields.io/badge/Komari_Monitor-Theme_v1.0.0-2B6E4C?style=flat-square)](https://github.com/komari-monitor/komari)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)

面向 **[Komari Monitor](https://github.com/komari-monitor/komari)** 的留白铅笔素描与纯墨漫画遥测主题包。以「逆风伫立 · 听风守望」为设计意象，将服务器集群的实时算力与网络吞吐映射为动态风场与五态迎风灵兽。

> [!IMPORTANT]
> ### 🤖 AI 生成声明（AI-Generated Disclosure）
> **本项目为 AI 生成（AI-Generated）开源主题项目**：从主题交互架构设计、五态角色线稿延展、原生前端代码（HTML / CSS / Canvas 2D / JSON-RPC 2.0 双通道客户端）、零依赖构建打包脚本到无头浏览器端到端回归测试套件，均基于手绘参考灵感图由 AI 辅助生成与迭代核验完成。生产环境部署前建议结合自身 Komari 版本按需测试验证。

---

## 界面实机预览

| 方案 A · 素笺点朱（95% 素描 + 5% 松烟绿/朱砂红点睛） | 方案 B · 纯墨漫画（100% 纯黑白灰排线与网点纸） |
| :---: | :---: |
| ![方案 A 白昼模式](./screenshots/windward_prod_scheme_a_day.png) | ![方案 B 纯墨白昼模式](./screenshots/windward_prod_scheme_b_day.png) |

| 夜间护眼 · 夜岚银墨（`#0F1115` 砚石黑 + 银白粉笔线） | 速写本 · 滑出式节点历史详情抽屉 |
| :---: | :---: |
| ![夜岚银墨暗色模式](./screenshots/windward_prod_night_inkstone.png) | ![速写本节点详情抽屉](./screenshots/windward_prod_detail_drawer.png) |

| 《起笔 · 听风》三幕动态加载页 | 紧凑账本表格视图 & 拍肚互动简报 |
| :---: | :---: |
| ![三幕动态加载页](./screenshots/windward_prod_loading_screen.png) | ![紧凑账本表格视图](./screenshots/windward_prod_ledger_table.png) |

---

## 核心特性

1. **双色彩笔触方案（后台 `managed` 一键切换 + 访客顶栏体验切换）**：
   - **方案 A · 素笺点朱**：95% 留白铅笔素描 + 5% 松烟竹绿 `#2B6E4C`（在线）/ 朱砂印泥红 `#C0362C`（过载与失联印记）。
   - **方案 B · 纯墨漫画**：100% 纯黑白灰漫画原稿（全屏 0% 彩色饱和度），依靠双圈墨点、45° 钢笔交叉排线、波浪重音线与漫画圆点网点纸区分状态。
2. **昼夜双纸张模式（同步 `localStorage.appearance`）**：
   - **素笺晴风（Light）**：宣纸暖白 `#FAF9F5` / 漫画原稿白 `#FDFDFD` + 浓淡松烟墨线。
   - **夜岚银墨（Dark）**：砚石深灰黑底 `#0F1115` + `#F4F4F5` 银白粉笔墨线与银粉灵兽线稿。
3. **《起笔 · 听风》三幕动态加载页 & 私有探针门扉鉴权**：
   - 绑定真实 `GET /api/public`、`GET /api/me`、`WS /api/rpc2`（自动回退 `POST /api/rpc2`）握手进度。
   - 开启 `private_site` 且未登录时原地展开手绘门扉登录框（支持 `POST /api/login` 含 2FA 及 `GET /api/oauth`，会话失效自动隔离旧看板数据与焦点），杜绝加载卡死。
   - 支持同会话 `sessionStorage` 极速节流跳过与进入主页的共享角色 FLIP 平滑过渡。
4. **蒲福遥测风场引擎 & 五态迎风灵兽**：
   - 过滤 `<50 KB/s` 心跳死区后对数归一化总带宽 + 平均算力阻尼平滑映射 `F0~F10` 蒲福风级。
   - 五态全身姿态与表情：**软风酣眠**、**清风守望**、**疾风死撑**、**风止惊觉**（节点离线独立语义，与全局狂风解耦）、**拍肚展颜**（点击圆肚互动简报）。
   - 支持鼠标划过气流偏转与三档风效开关（`实时遥测风力 / 静谧微风 / 定格纯线稿`，默认遵循 `prefers-reduced-motion`）。
5. **「速写本」滑出式节点历史详情抽屉**：
   - 支持 `实时速写`（`public:getClientRecentRecords`）与 `1h / 6h / 24h / 7d` 历史曲线（优先 `public:queryMetrics` 服务端降采样并自动回退 `public:getRecordsByUUID` / `common:getRecords` / `/api/records/load`）。
   - 多线路延迟与丢包走势图（`public:getPingRecords`，自动过滤 `[Komari GFW:...]` 内部任务，支持部分统计实时补齐）。

---

## 安装方法

1. 从本仓库 [Releases](https://github.com/wefun8/komari-theme-windward/releases) 或仓库根目录下载对应你 Komari 服务端版本的安装包：
   - **标准包 [`komari-theme-windward.zip`](./komari-theme-windward.zip)**：适用于 **Komari `v1.2.6+`**（支持多语言 `managed` 清单与 `/api/rpc2` WebSocket / HTTP POST 双通道）。
   - **旧版兼容包 [`komari-theme-windward-legacy.zip`](./komari-theme-windward-legacy.zip)**：适用于 **Komari `v1.0.5-fix1`**（纯字符串配置清单，清单与历史走 REST，实时流走 `/api/clients` WebSocket）。
2. 登录 Komari 管理后台 `/admin` → **设置（Settings）** → **主题管理（Theme）** → **上传主题（Upload Theme）**，上传对应 `.zip` 包并启用。
3. 在后台 **主题设置（迎风素笺 · 主题设置）** 中即可可视化一键切换 **色彩笔触方案（素笺点朱 / 纯墨漫画）**、默认昼夜模式、风场动效档位、采样间隔、过载阈值与自定义灵兽拍肚台词。

---

## 本地开发与构建命令

本项目为**零第三方运行时依赖**（仅使用 Node.js 内置模块与原生浏览器 Web API）：

```bash
# 编译 dist/ 静态产物
npm run build

# 编译并生成标准包 (komari-theme-windward.zip) 和旧版包 (komari-theme-windward-legacy.zip)
npm run pack

# 启动内置 Komari RPC2 (WS + HTTP) 本地模拟预览服务 (默认 http://127.0.0.1:4190)
npm run dev

# 运行 Node 回归测试、单元测试与无头 Chrome 端到端测试
npm test
```

- 测试使用 Node.js 内置模块与本机 Chrome（可用环境变量 `CHROME_PATH` 指定浏览器可执行文件），测试产物均隔离在系统临时目录 `windward-test-*` 中。

## 开源许可

基于 [MIT License](./LICENSE) 开源发布。
