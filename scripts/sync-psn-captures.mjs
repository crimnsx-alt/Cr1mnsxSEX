#!/usr/bin/env node
/**
 * PlayStation Network (PSN) Cloud Media Gallery Synchronizer
 * Fetches screenshots and gameplay clip previews synced from PS5/PS4 Auto-Upload
 * via Sony's Cloud Media Gallery API and caches image assets locally in assets/psn/captures/.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { netFetch as fetch } from './net-fetch.mjs';
import {
  resolvePsnTokens,
  extractNpssoFromInput,
  getAccountIdFromToken,
  buildPsnHeaders
} from './psn-oauth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CAPTURES_JSON_PATH = path.join(DATA_DIR, 'psn-captures.json');
const CAPTURES_ASSETS_DIR = path.join(ROOT_DIR, 'assets', 'psn', 'captures');
const MAX_STORED_CAPTURES = 100;
const MAX_VIDEO_DOWNLOAD_BYTES = 45 * 1024 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sanitizeFileId(rawId) {
  return String(rawId || 'capture')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 96);
}

function inferImageExtension(contentType = '', url = '', buf = null) {
  if (buf && buf.length >= 4) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'webp';
  }
  const ct = String(contentType).toLowerCase();
  if (ct.includes('png') || /\.png(\?|$)/i.test(url)) return 'png';
  if (ct.includes('webp') || /\.webp(\?|$)/i.test(url)) return 'webp';
  return 'jpg';
}

function hasImageMagicBytes(buf) {
  if (!buf || buf.length < 4) return false;
  return (
    (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) || // JPEG
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) || // PNG
    (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) // RIFF/WEBP
  );
}

function readExistingCaptures() {
  try {
    if (!fs.existsSync(CAPTURES_JSON_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(CAPTURES_JSON_PATH, 'utf8'));
    if (!Array.isArray(parsed?.captures)) return [];
    return parsed.captures.filter((cap) => {
      if (!cap || !cap.id || !cap.localUrl) return false;
      const diskPath = path.join(ROOT_DIR, cap.localUrl);
      return fs.existsSync(diskPath) && fs.statSync(diskPath).size > 0;
    });
  } catch (_) {
    return [];
  }
}

export function ensureEmptyCapturesManifest(onlineId = 'Cr1mnsx') {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(CAPTURES_JSON_PATH)) return;
  fs.writeFileSync(
    CAPTURES_JSON_PATH,
    JSON.stringify(
      {
        onlineId,
        psnLinked: false,
        source: 'psn-cloud-captures',
        lastSyncAt: null,
        totalCaptures: 0,
        screenshotsCount: 0,
        videosCount: 0,
        captures: []
      },
      null,
      2
    ),
    'utf8'
  );
}

async function resolveUgcUrls(id, headers) {
  try {
    const res = await fetch(
      `https://m.np.playstation.com/api/gameMediaService/v2/c2s/ugc/${encodeURIComponent(id)}/url`,
      { headers }
    );
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function downloadCaptureImage(imageUrl, captureId) {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return null;
  if (!fs.existsSync(CAPTURES_ASSETS_DIR)) fs.mkdirSync(CAPTURES_ASSETS_DIR, { recursive: true });

  const safeId = sanitizeFileId(captureId);
  for (const ext of ['jpg', 'png', 'webp']) {
    const existingDisk = path.join(CAPTURES_ASSETS_DIR, `${safeId}.${ext}`);
    if (fs.existsSync(existingDisk) && fs.statSync(existingDisk).size > 0) {
      return `assets/psn/captures/${safeId}.${ext}`;
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(imageUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return null;
    if (ct && !ct.toLowerCase().includes('image') && !hasImageMagicBytes(buf)) return null;

    const ext = inferImageExtension(ct, imageUrl, buf);

    const relPath = `assets/psn/captures/${safeId}.${ext}`;
    fs.writeFileSync(path.join(ROOT_DIR, relPath), buf);
    return relPath;
  } catch (_) {
    return null;
  }
}

async function downloadCaptureVideo(videoUrl, captureId) {
  if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) return null;
  if (!fs.existsSync(CAPTURES_ASSETS_DIR)) fs.mkdirSync(CAPTURES_ASSETS_DIR, { recursive: true });

  const safeId = sanitizeFileId(captureId);
  for (const ext of ['mp4', 'webm']) {
    const existingDisk = path.join(CAPTURES_ASSETS_DIR, `${safeId}.${ext}`);
    if (fs.existsSync(existingDisk) && fs.statSync(existingDisk).size > 0) {
      return `assets/psn/captures/${safeId}.${ext}`;
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const res = await fetch(videoUrl, { signal: controller.signal, timeoutMs: 30000 });
    clearTimeout(timer);
    if (!res.ok) return null;
    const lenHdr = Number(res.headers.get('content-length') || 0);
    if (lenHdr > MAX_VIDEO_DOWNLOAD_BYTES) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_VIDEO_DOWNLOAD_BYTES) return null;
    const ext = ct.includes('webm') || /\.webm(\?|$)/i.test(videoUrl) ? 'webm' : 'mp4';
    const relPath = `assets/psn/captures/${safeId}.${ext}`;
    fs.writeFileSync(path.join(ROOT_DIR, relPath), buf);
    return relPath;
  } catch (_) {
    return null;
  }
}

export async function fetchCloudMediaDocuments(accessToken, maxPages = 3) {
  const headers = buildPsnHeaders(accessToken);
  const docs = [];
  let cursor = null;

  for (let page = 0; page < maxPages; page++) {
    const url = new URL('https://m.np.playstation.com/api/gameMediaService/v2/c2s/category/cloudMediaGallery/ugcType/all');
    url.searchParams.set('includeTokenizedUrls', 'true');
    url.searchParams.set('limit', '40');
    if (cursor) url.searchParams.set('cursor', cursor);

    const res = await fetch(url.toString(), { headers });
    if (res.status === 404 || res.status === 204) break;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Cloud Media Gallery API returned ${res.status}: ${txt.slice(0, 180)}`);
    }

    const data = await res.json();
    const batch = Array.isArray(data?.ugcDocument) ? data.ugcDocument : [];
    docs.push(...batch);

    if (!data?.nextCursorMark || batch.length === 0) break;
    cursor = data.nextCursorMark;
    await sleep(180);
  }

  return docs;
}

export async function syncPsnCapturesWithToken(accessToken, { onlineId } = {}) {
  const headers = buildPsnHeaders(accessToken);
  const resolvedOnlineId = onlineId || process.env.PSN_ONLINE_ID?.trim() || 'Cr1mnsx';
  const accountId = getAccountIdFromToken(accessToken);
  console.log(`Fetching PSN Cloud Media Gallery captures (accountId: ${accountId})...`);

  const docs = await fetchCloudMediaDocuments(accessToken);
  console.log(`Found ${docs.length} cloud capture item(s) on Sony servers.`);

  const normalized = [];
  for (const raw of docs) {
    const id = String(raw.id || raw.sourceUgcId || '').trim();
    if (!id) continue;

    const isVideo = Number(raw.ugcType) === 2 || String(raw.fileType || '').toLowerCase().includes('mp4');
    const type = isVideo ? 'video' : 'screenshot';

    let inlineImageUrl =
      raw.screenshotUrl ||
      raw.thumbnailUrl ||
      raw.tokenizedUrls?.screenshotUrl ||
      raw.tokenizedUrls?.thumbnailUrl ||
      raw.tokenizedUrls?.streamingPreviewImage ||
      raw.streamingPreviewImage ||
      (!isVideo ? raw.downloadUrl || raw.url : '') ||
      '';

    let inlineVideoUrl = isVideo
      ? (
          raw.downloadUrl ||
          raw.videoUrl ||
          raw.streamingUrl ||
          raw.tokenizedUrls?.downloadUrl ||
          raw.tokenizedUrls?.videoUrl ||
          raw.tokenizedUrls?.streamingUrl ||
          ''
        )
      : '';

    if (!inlineImageUrl || (isVideo && !inlineVideoUrl)) {
      await sleep(90);
      const urlData = await resolveUgcUrls(id, headers);
      if (urlData) {
        if (!inlineImageUrl) {
          inlineImageUrl =
            urlData.screenshotUrl ||
            urlData.thumbnailUrl ||
            urlData.streamingPreviewImage ||
            (!isVideo ? urlData.downloadUrl : '') ||
            '';
        }
        if (isVideo && !inlineVideoUrl) {
          inlineVideoUrl =
            urlData.downloadUrl ||
            urlData.videoUrl ||
            urlData.streamingUrl ||
            '';
        }
      }
    }

    const localUrl = await downloadCaptureImage(inlineImageUrl, id);
    const localVideoUrl = isVideo ? await downloadCaptureVideo(inlineVideoUrl, id) : null;
    if (!localUrl && !localVideoUrl) continue;

    normalized.push({
      id,
      type,
      title: raw.title || raw.sceTitleName || (isVideo ? 'PS5 Video Clip' : 'PS5 Screenshot'),
      gameTitle: raw.sceTitleName || raw.titleName || 'PlayStation 5',
      titleId: raw.sceTitleId || '',
      npCommId: raw.npCommId || '',
      takenAt: raw.uploadDate || raw.createdDate || new Date().toISOString(),
      fileSize: Number(raw.fileSize || 0),
      fileType: raw.fileType || (isVideo ? 'video/mp4' : 'image/jpeg'),
      width: Number(raw.width || 0),
      height: Number(raw.height || 0),
      isSpoiler: !!raw.isSpoiler,
      durationSec: Number(raw.duration || raw.durationSec || 0),
      localUrl: localUrl || localVideoUrl,
      ...(localVideoUrl ? { localVideoUrl } : {})
    });
  }

  // Merge with previously cached local captures so screenshots survive Sony's 14-day TTL
  const mergedMap = new Map();
  for (const prev of readExistingCaptures()) {
    mergedMap.set(prev.id, prev);
  }
  for (const item of normalized) {
    mergedMap.set(item.id, item);
  }

  const captures = Array.from(mergedMap.values())
    .sort((a, b) => new Date(b.takenAt).getTime() - new Date(a.takenAt).getTime())
    .slice(0, MAX_STORED_CAPTURES);

  const screenshotsCount = captures.filter((c) => c.type === 'screenshot').length;
  const videosCount = captures.filter((c) => c.type === 'video').length;

  const manifest = {
    onlineId: resolvedOnlineId,
    psnLinked: true,
    source: 'psn-cloud-captures',
    lastSyncAt: new Date().toISOString(),
    totalCaptures: captures.length,
    screenshotsCount,
    videosCount,
    captures
  };

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CAPTURES_JSON_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`✓ Saved ${captures.length} PSN capture(s) (${screenshotsCount} screenshots, ${videosCount} videos) to ${CAPTURES_JSON_PATH}`);
  return manifest;
}

export async function syncPsnCapturesWithNpsso(npsso, options = {}) {
  const cleanNpsso = extractNpssoFromInput(npsso);
  const { accessToken } = await resolvePsnTokens({ npsso: cleanNpsso, saveSession: true });
  return syncPsnCapturesWithToken(accessToken, options);
}

export async function syncPsnCapturesAuto(options = {}) {
  const { accessToken } = await resolvePsnTokens({ saveSession: true });
  return syncPsnCapturesWithToken(accessToken, options);
}

async function main() {
  const argToken = extractNpssoFromInput(process.argv[2] || '');
  const npsso = argToken || process.env.PSN_NPSSO?.trim() || '';
  const refreshToken = process.env.PSN_REFRESH_TOKEN?.trim() || '';

  try {
    const bundle = await resolvePsnTokens({ npsso, refreshToken, saveSession: true });
    await syncPsnCapturesWithToken(bundle.accessToken);
  } catch (err) {
    if (!npsso && !refreshToken && /missing|Нет активного PSN токена/i.test(err.message)) {
      console.log('[NOTICE] PSN_NPSSO / PSN_REFRESH_TOKEN not set and no active .psn-session.json found; skipping Cloud Media Gallery fetch.');
      ensureEmptyCapturesManifest();
      return;
    }
    console.error('CAPTURE SYNC ERROR:', err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
