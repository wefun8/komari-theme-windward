import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Standard IEEE 802.3 CRC-32 Lookup Table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosDate, dosTime };
}

function collectFilesRecursive(baseDir, relPrefix = "") {
  const out = [];
  for (const item of fs.readdirSync(baseDir, { withFileTypes: true })) {
    const abs = path.join(baseDir, item.name);
    // Strictly enforce POSIX forward slashes for Linux/Docker Go archive/zip compatibility!
    const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      out.push(...collectFilesRecursive(abs, rel));
    } else if (item.isFile()) {
      out.push({ zipPath: rel, absPath: abs });
    }
  }
  return out;
}

export function createKomariZip(outZipPath = path.join(ROOT, "komari-theme-windward.zip"), {
  distDir = path.join(ROOT, "dist"), legacy = false
} = {}) {
  const manifestPath = path.join(ROOT, "komari-theme.json");
  const previewPath = path.join(ROOT, "preview.png");

  if (!fs.existsSync(manifestPath)) throw new Error("Missing komari-theme.json");
  if (!fs.existsSync(previewPath)) throw new Error("Missing preview.png at root (capture real screenshot first!)");
  if (!fs.existsSync(path.join(distDir, "index.html"))) throw new Error("Missing dist/index.html");

  const entries = [
    { zipPath: "komari-theme.json", absPath: manifestPath },
    { zipPath: "preview.png", absPath: previewPath },
    ...collectFilesRecursive(distDir, "dist")
  ];

  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const { dosDate, dosTime } = toDosDateTime(new Date());

  for (const entry of entries) {
    if (entry.zipPath.includes("\\")) {
      throw new Error(`Backslash forbidden in ZIP entry path: ${entry.zipPath}`);
    }
    let rawData = fs.readFileSync(entry.absPath);
    if (legacy && entry.zipPath === "komari-theme.json") {
      // 1.0.5-fix1 uses string fields for both the section and managed items.
      const manifest = JSON.parse(rawData);
      for (const item of [manifest.configuration, ...manifest.configuration.data]) {
        for (const key of ["name", "help"]) {
          if (item[key]?.["zh-CN"]) item[key] = item[key]["zh-CN"];
        }
      }
      rawData = Buffer.from(JSON.stringify(manifest, null, 2));
    }
    if (legacy && entry.zipPath === "dist/index.html") {
      rawData = Buffer.from(rawData.toString().replace("<html ", '<html data-komari-legacy="true" '));
    }
    const nameBuf = Buffer.from(entry.zipPath, "utf8");
    const checksum = crc32(rawData);

    const ext = path.extname(entry.zipPath).toLowerCase();
    const alreadyCompressed = [".jpg", ".jpeg", ".png", ".webp"].includes(ext);
    const deflated = alreadyCompressed ? rawData : zlib.deflateRawSync(rawData, { level: 9 });
    const useStore = alreadyCompressed || deflated.length >= rawData.length;
    const compMethod = useStore ? 0 : 8; // 0 = STORE, 8 = DEFLATE
    const compData = useStore ? rawData : deflated;

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // Signature
    lfh.writeUInt16LE(20, 4); // Version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(compMethod, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // Extra length

    localChunks.push(lfh, nameBuf, compData);

    // Central Directory File Header (46 bytes + filename)
    const cdfh = Buffer.alloc(46);
    cdfh.writeUInt32LE(0x02014b50, 0); // Signature
    cdfh.writeUInt16LE(0x0314, 4); // Version made by: Unix (3) + ZIP 2.0 (20)
    cdfh.writeUInt16LE(20, 6); // Version needed
    cdfh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdfh.writeUInt16LE(compMethod, 10);
    cdfh.writeUInt16LE(dosTime, 12);
    cdfh.writeUInt16LE(dosDate, 14);
    cdfh.writeUInt32LE(checksum, 16);
    cdfh.writeUInt32LE(compData.length, 20);
    cdfh.writeUInt32LE(rawData.length, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt16LE(0, 30); // Extra len
    cdfh.writeUInt16LE(0, 32); // Comment len
    cdfh.writeUInt16LE(0, 34); // Disk start
    cdfh.writeUInt16LE(0, 36); // Internal attrs
    cdfh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // Explicit POSIX 0644 regular file mode
    cdfh.writeUInt32LE(offset, 42); // Local header offset

    centralChunks.push(cdfh, nameBuf);
    offset += lfh.length + nameBuf.length + compData.length;
  }

  const centralSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD Signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuf = Buffer.concat([...localChunks, ...centralChunks, eocd]);
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, zipBuf);

  const verified = verifyZipArchive(outZipPath);
  console.log(
    `[PACK ZIP OK] ${outZipPath} (${(zipBuf.length / 1024).toFixed(1)} KB, ${verified.entries.length} POSIX entries verified)`
  );
  return verified;
}

export function verifyZipArchive(zipPath) {
  const buf = fs.readFileSync(zipPath);
  // Locate EOCD signature 0x06054b50 from end
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error("Invalid ZIP: EOCD not found");

  const entryCount = buf.readUInt16LE(eocdPos + 10);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  let ptr = cdOffset;
  const entries = [];
  for (let i = 0; i < entryCount; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error(`Invalid Central Directory signature at ${ptr}`);
    }
    const method = buf.readUInt16LE(ptr + 10);
    const expectedCrc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);

    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    if (name.includes("\\")) {
      throw new Error(`Windows backslash detected in ZIP entry: ${name}`);
    }

    // Read local header & decompress payload to verify CRC32 integrity
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid Local Header signature for ${name}`);
    }
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compSlice = buf.subarray(dataStart, dataStart + compSize);

    const inflated = method === 0 ? compSlice : zlib.inflateRawSync(compSlice);
    if (inflated.length !== uncompSize) {
      throw new Error(`Size mismatch for ${name}: got ${inflated.length}, expected ${uncompSize}`);
    }
    const actualCrc = crc32(inflated);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC32 mismatch for ${name}`);
    }

    entries.push({ name, size: uncompSize, compressed: compSize });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  const names = entries.map((e) => e.name);
  for (const mustHave of ["komari-theme.json", "preview.png", "dist/index.html", "dist/assets/windward.js", "dist/assets/windward.css"]) {
    if (!names.includes(mustHave)) {
      throw new Error(`ZIP missing required Komari root/dist file: ${mustHave}`);
    }
  }

  return { sizeBytes: buf.length, entries };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createKomariZip();
  createKomariZip(path.join(ROOT, "komari-theme-windward-legacy.zip"), { legacy: true });
}
