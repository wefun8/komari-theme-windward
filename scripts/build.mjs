import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const PUBLIC_ASSETS = path.join(ROOT, "public", "assets");

const JS_MODULES_ORDER = [
  "constants.js",
  "utils.js",
  "rpc-client.js",
  "wind-engine.js",
  "charts.js",
  "main.js"
];

function stripEsmSyntax(sourceCode, filename) {
  // Remove import statements (single-line and multi-line)
  let cleaned = sourceCode.replace(
    /^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm,
    ""
  );
  // Strip export modifiers on declarations
  cleaned = cleaned.replace(/^\s*export\s+(async\s+function|function|class|const|let|var)\b/gm, "$1");
  return `\n/* === Module: ${filename} === */\n${cleaned.trim()}\n`;
}

export function buildTheme(outputRoot = ROOT) {
  const DIST = path.join(outputRoot, "dist");
  const DIST_ASSETS = path.join(DIST, "assets");
  // 1. Validate komari-theme.json
  const manifestPath = path.join(ROOT, "komari-theme.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Missing komari-theme.json at project root");
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!manifest.short || manifest.short === "default" || !/^[A-Za-z0-9_-]+$/.test(manifest.short)) {
    throw new Error(`Invalid komari-theme.json 'short': ${manifest.short}`);
  }
  if (!manifest.configuration || manifest.configuration.type !== "managed" || !Array.isArray(manifest.configuration.data)) {
    throw new Error("komari-theme.json must declare configuration.type === 'managed' and data array");
  }
  for (const field of manifest.configuration.data) {
    if (field.type === "title") continue;
    if (!field.key || !field.type) {
      throw new Error(`Managed field missing key or type: ${JSON.stringify(field)}`);
    }
    if (field.type === "select") {
      const opts = String(field.options || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (opts.length < 2 || !opts.includes(field.default)) {
        throw new Error(`Select field '${field.key}' default '${field.default}' not in options '${field.options}'`);
      }
    }
  }

  // 2. Bundle JS modules and verify VM syntax
  const chunks = JS_MODULES_ORDER.map((modName) => {
    const modPath = path.join(SRC, "js", modName);
    const code = fs.readFileSync(modPath, "utf8");
    return stripEsmSyntax(code, modName);
  });

  const bundledJs = `/*! 迎风素笺 (Komari-Windward) v${manifest.version} */\n(function () {\n  "use strict";\n${chunks.join("\n")}\n})();\n`;
  // Compile-check via Node VM to guarantee zero JS syntax errors
  new vm.Script(bundledJs, { filename: "windward.js" });

  // 3. Read and validate all inputs before touching the previous build.
  const cssCode = fs.readFileSync(path.join(SRC, "styles", "main.css"), "utf8");
  const requiredPoses = [
    "pose-idle.jpg",
    "pose-normal.jpg",
    "pose-gale.jpg",
    "pose-offline.jpg",
    "pose-happy.jpg"
  ];
  for (const poseFile of requiredPoses) {
    const srcFile = path.join(PUBLIC_ASSETS, poseFile);
    if (!fs.existsSync(srcFile)) {
      throw new Error(`Missing required posture asset: ${srcFile}`);
    }
  }

  const htmlCode = fs.readFileSync(path.join(SRC, "index.html"), "utf8");
  if (!htmlCode.includes("<title>Komari Monitor</title>")) {
    throw new Error("dist/index.html MUST contain verbatim <title>Komari Monitor</title>");
  }
  if (!htmlCode.includes('<meta name="description" content="A simple server monitor tool." />')) {
    throw new Error('dist/index.html MUST contain verbatim <meta name="description" content="A simple server monitor tool." />');
  }
  if (!htmlCode.includes("Powered by Komari Monitor.")) {
    throw new Error("dist/index.html MUST retain 'Powered by Komari Monitor.' in footer");
  }

  // 4. Only write known outputs. Refuse to package unrelated files.
  const expected = new Set(["assets", "index.html", ...["windward.js", "windward.css", ...requiredPoses]
    .map((name) => path.join("assets", name))]);
  if (fs.existsSync(DIST)) {
    if (fs.lstatSync(DIST).isSymbolicLink()) throw new Error("Unexpected dist symlink");
    for (const entry of fs.readdirSync(DIST, { recursive: true })) {
      if (!expected.has(entry) || fs.lstatSync(path.join(DIST, entry)).isSymbolicLink()) {
        throw new Error("Unexpected dist entry: " + entry);
      }
    }
  }
  fs.mkdirSync(DIST_ASSETS, { recursive: true });
  fs.writeFileSync(path.join(DIST_ASSETS, "windward.js"), bundledJs, "utf8");
  fs.writeFileSync(path.join(DIST_ASSETS, "windward.css"), cssCode, "utf8");
  for (const pose of requiredPoses) {
    fs.copyFileSync(path.join(PUBLIC_ASSETS, pose), path.join(DIST_ASSETS, pose));
  }
  fs.writeFileSync(path.join(DIST, "index.html"), htmlCode, "utf8");

  console.log(`[BUILD OK] dist/ compiled cleanly (${(Buffer.byteLength(bundledJs) / 1024).toFixed(1)} KB JS, ${(Buffer.byteLength(cssCode) / 1024).toFixed(1)} KB CSS, 5 sprites).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildTheme();
}
