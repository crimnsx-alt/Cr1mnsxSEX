#!/usr/bin/env node
/**
 * Local PlayStation Screenshot Indexer & USB/Folder Importer
 * Automatically scans assets/psn/captures/ (and an optional source directory like a PS5 USB drive)
 * for JPG/PNG/WebP screenshots, parses PS5/PS4 metadata (game name + timestamp + dimensions),
 * and updates data/psn-captures.json cleanly without requiring ca.account.sony.com web sign-in.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const CAPTURES_JSON_PATH = path.join(DATA_DIR, 'psn-captures.json');
export const CAPTURES_ASSETS_DIR = path.join(ROOT_DIR, 'assets', 'psn', 'captures');
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm']);
const ALLOWED_EXTS = new Set([...ALLOWED_IMAGE_EXTS, ...ALLOWED_VIDEO_EXTS]);
const MAX_STORED_CAPTURES = 120;

export function hasImageMagicBytes(buf) {
  if (!buf || buf.length < 12) return false;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return false;
}

export function hasVideoMagicBytes(buf) {
  if (!buf || buf.length < 12) return false;
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return false;
}

export function hasMediaMagicBytes(buf) {
  return hasImageMagicBytes(buf) || hasVideoMagicBytes(buf);
}

export function readImageDimensions(buf) {
  if (!buf || buf.length < 24) return { width: 0, height: 0 };
  try {
    // PNG: IHDR at bytes 16..23
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG: scan SOF0..SOF3 markers
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) {
          i += 2;
          continue;
        }
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
    // WebP VP8X / VP8L / VP8
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
    }
  } catch (_) {}
  return { width: 0, height: 0 };
}

export function sanitizeUploadFilename(rawName = 'capture.jpg') {
  const base = path.basename(String(rawName || 'capture.jpg'));
  const ext = path.extname(base).toLowerCase();
  const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.jpg';
  const stem = base
    .slice(0, base.length - ext.length)
    .replace(/[^a-zA-Z0-9\u0400-\u04FF._ -]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 72) || `ps5_${Date.now()}`;
  return `${stem}${safeExt}`;
}

export function parsePs5FilenameMeta(filename, mtimeMs) {
  const stem = path.basename(filename, path.extname(filename));
  // Matches Sony PS5/PS4 USB export pattern: "Game Name_20250404154154"
  const ps5Match = stem.match(/^(.+?)_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:_\d+)?$/);
  if (ps5Match) {
    const rawGame = ps5Match[1].replace(/_/g, ' ').trim();
    const iso = `${ps5Match[2]}-${ps5Match[3]}-${ps5Match[4]}T${ps5Match[5]}:${ps5Match[6]}:${ps5Match[7]}Z`;
    const ts = Date.parse(iso);
    return {
      gameTitle: rawGame || 'PlayStation 5',
      title: rawGame ? `${rawGame} · PS5` : 'PS5 Screenshot',
      takenAt: Number.isFinite(ts) ? new Date(ts).toISOString() : new Date(mtimeMs).toISOString()
    };
  }
  const cleanTitle = stem.replace(/[_-]+/g, ' ').trim();
  return {
    gameTitle: 'PlayStation 5',
    title: cleanTitle || 'PS5 Screenshot',
    takenAt: new Date(mtimeMs).toISOString()
  };
}

function readExistingManifest() {
  try {
    if (!fs.existsSync(CAPTURES_JSON_PATH)) return null;
    return JSON.parse(fs.readFileSync(CAPTURES_JSON_PATH, 'utf8'));
  } catch (_) {
    return null;
  }
}

export function importDirectoryCaptures(sourceDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) return 0;
  if (!fs.existsSync(CAPTURES_ASSETS_DIR)) fs.mkdirSync(CAPTURES_ASSETS_DIR, { recursive: true });

  let copied = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_EXTS.has(ext)) continue;
        const buf = fs.readFileSync(fullPath);
        if (!hasMediaMagicBytes(buf)) continue;
        const destName = sanitizeUploadFilename(entry.name);
        const destPath = path.join(CAPTURES_ASSETS_DIR, destName);
        if (!fs.existsSync(destPath)) {
          fs.copyFileSync(fullPath, destPath);
          copied++;
        }
      }
    }
  };
  walk(sourceDir);
  return copied;
}

export function syncLocalCapturesDir({ onlineId = 'Cr1mnsx', sourceDir = '', ifMissingOnly = false } = {}) {
  if (sourceDir) {
    importDirectoryCaptures(sourceDir);
  }
  if (!fs.existsSync(CAPTURES_ASSETS_DIR)) {
    return readExistingManifest() || {
      onlineId,
      psnLinked: false,
      source: 'psn-local-gallery',
      lastSyncAt: null,
      totalCaptures: 0,
      screenshotsCount: 0,
      videosCount: 0,
      captures: []
    };
  }

  const prevManifest = readExistingManifest();
  const prevCaptures = Array.isArray(prevManifest?.captures) ? prevManifest.captures : [];
  const prevByUrl = new Map(prevCaptures.filter((c) => c?.localUrl).map((c) => [c.localUrl, c]));

  const diskFiles = fs.readdirSync(CAPTURES_ASSETS_DIR).filter((name) => {
    if (name.startsWith('.')) return false;
    const ext = path.extname(name).toLowerCase();
    return ALLOWED_EXTS.has(ext);
  });

  if (ifMissingOnly) {
    const allIndexed = diskFiles.every((name) => prevByUrl.has(`assets/psn/captures/${name}`));
    const allPresent = prevCaptures.every((c) => c?.localUrl && fs.existsSync(path.join(ROOT_DIR, c.localUrl)));
    if (allIndexed && allPresent && prevManifest) {
      return prevManifest;
    }
  }

  const nextCaptures = [];
  for (const name of diskFiles) {
    const fullPath = path.join(CAPTURES_ASSETS_DIR, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size === 0) continue;

    const relUrl = `assets/psn/captures/${name}`;
    const existing = prevByUrl.get(relUrl);
    if (existing) {
      nextCaptures.push(existing);
      continue;
    }

    const buf = fs.readFileSync(fullPath);
    const fmt = hasMediaMagicBytes(buf);
    if (!fmt) continue;

    const isVideo = fmt === 'mp4' || fmt === 'webm';
    const dims = isVideo ? { width: 0, height: 0 } : readImageDimensions(buf);
    const parsedMeta = parsePs5FilenameMeta(name, stat.mtimeMs);
    const title = isVideo
      ? parsedMeta.title.replace(/PS5 Screenshot/i, 'PS5 Video Clip')
      : parsedMeta.title;
    nextCaptures.push({
      id: `local_${path.basename(name, path.extname(name))}_${stat.size}`,
      type: isVideo ? 'video' : 'screenshot',
      title,
      gameTitle: parsedMeta.gameTitle,
      titleId: '',
      npCommId: '',
      takenAt: parsedMeta.takenAt,
      fileSize: stat.size,
      fileType: isVideo
        ? (fmt === 'webm' ? 'video/webm' : 'video/mp4')
        : (fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg'),
      width: dims.width,
      height: dims.height,
      isSpoiler: false,
      durationSec: 0,
      localUrl: relUrl,
      ...(isVideo ? { localVideoUrl: relUrl } : {})
    });
  }

  const sorted = nextCaptures
    .sort((a, b) => new Date(b.takenAt || 0).getTime() - new Date(a.takenAt || 0).getTime())
    .slice(0, MAX_STORED_CAPTURES);

  const screenshotsCount = sorted.filter((c) => c.type !== 'video').length;
  const videosCount = sorted.filter((c) => c.type === 'video').length;
  const manifest = {
    onlineId: prevManifest?.onlineId || onlineId,
    psnLinked: Boolean(prevManifest?.psnLinked || sorted.length > 0),
    source: prevManifest?.source === 'psn-cloud-captures' && prevCaptures.length > 0
      ? 'psn-cloud-captures'
      : 'psn-local-gallery',
    lastSyncAt: sorted.length > 0 ? new Date().toISOString() : (prevManifest?.lastSyncAt || null),
    totalCaptures: sorted.length,
    screenshotsCount,
    videosCount,
    captures: sorted
  };

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CAPTURES_JSON_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const srcArg = process.argv[2] ? path.resolve(process.argv[2]) : '';
  const manifest = syncLocalCapturesDir({ sourceDir: srcArg });
  console.log(`✓ Indexed ${manifest.totalCaptures} capture(s) in ${CAPTURES_JSON_PATH}`);
}
