import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { netFetch as fetch } from './net-fetch.mjs';
import { syncBrawlProfile } from './sync-brawl-profile.mjs';
import { syncPsnTrophies } from './sync-psn-trophies.mjs';
import {
  syncPsnCapturesWithNpsso,
  syncPsnCapturesAuto
} from './sync-psn-captures.mjs';
import {
  syncLocalCapturesDir,
  hasMediaMagicBytes,
  sanitizeUploadFilename,
  CAPTURES_ASSETS_DIR
} from './sync-local-captures.mjs';
import {
  syncTelegramCaptures,
  normalizeTelegramChannelHandle
} from './sync-telegram-captures.mjs';
import { extractNpssoFromInput, readPsnSession } from './psn-oauth.mjs';

function assertLoopbackOwner(req, res, errorMsg = 'Доступ разрешён только локально владельцу.') {
  const remoteIp = req.socket?.remoteAddress || '';
  const hostHeader = String(req.headers.host || '').split(':')[0].toLowerCase();
  const isLoopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteIp);
  const isLocalHost = hostHeader === '127.0.0.1' || hostHeader === 'localhost';
  if (!isLoopback || !isLocalHost) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: errorMsg }));
    return false;
  }
  return true;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = 8080;
let lastAutoCaptureSyncAt = 0;
let autoCaptureSyncPromise = null;
let lastAutoTrophySyncAt = 0;
let autoTrophySyncPromise = null;
const brawlLiveCache = { tag: '', at: 0, promise: null, data: null };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

const server = http.createServer((req, res) => {
  console.log(`[REQ] ${req.method} ${req.url}`);
  // CORS & No-Cache headers to ensure instant, reliable loading in IDE webview
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let reqPath = decodeURIComponent(req.url.split('?')[0]);

  // Dedicated Brawl Stars profile endpoint (official Supercell API + battlelog merge or configured proxy, with local verified fallback)
  if (reqPath === '/api/brawl/player') {
    const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const tag = (reqUrl.searchParams.get('tag') || '2RGUQJQ0R').replace(/^#/, '').toUpperCase();
    const token = process.env.BRAWL_API_TOKEN?.trim();
    const proxyUrl = process.env.BRAWL_PROXY_URL?.trim();
    const fallbackPath = path.join(ROOT_DIR, 'assets', 'brawl', 'initial_player_data.json');

    const serveFallback = () => {
      if (fs.existsSync(fallbackPath)) {
        const content = fs.readFileSync(fallbackPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(content);
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Profile snapshot not found' }));
      }
    };

    if (proxyUrl) {
      fetch(`${proxyUrl.replace(/\/+$/, '')}/api/brawl/player?tag=${tag}&t=${Date.now()}`)
        .then(async (pRes) => {
          if (!pRes.ok) throw new Error(`Proxy responded with ${pRes.status}`);
          const data = await pRes.json();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(data));
        })
        .catch(serveFallback);
      return;
    }

    if (token) {
      const encodedTag = encodeURIComponent(`#${tag}`);
      const headers = { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' };
      const bases = process.env.BRAWL_API_BASE?.trim()
        ? [process.env.BRAWL_API_BASE.trim().replace(/\/+$/, '')]
        : ['https://api.brawlstars.com/v1', 'https://bsproxy.royaleapi.dev/v1'];

      (async () => {
        for (const base of bases) {
          const pRes = await fetch(`${base}/players/${encodedTag}`, { headers });
          if (pRes.ok) {
            const bRes = await fetch(`${base}/players/${encodedTag}/battlelog`, { headers }).catch(() => null);
            const player = await pRes.json();
            const battlelog = bRes && bRes.ok ? await bRes.json() : null;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ player, battlelog, _liveSource: 'supercell-official' }));
            return;
          }
          if (pRes.status !== 403) throw new Error(`Official API responded with ${pRes.status}`);
        }
        throw new Error('Official Brawl API returned 403');
      })().catch(serveFallback);
      return;
    }

    // Zero-token live fallback: Brawl Time Ninja public telemetry (20s server cache + updates snapshot)
    const now = Date.now();
    if (brawlLiveCache.tag === tag && brawlLiveCache.data && now - brawlLiveCache.at < 20000) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(brawlLiveCache.data));
      return;
    }

    if (!brawlLiveCache.promise || brawlLiveCache.tag !== tag) {
      brawlLiveCache.tag = tag;
      brawlLiveCache.promise = syncBrawlProfile({ tag })
        .then((merged) => {
          brawlLiveCache.data = merged;
          brawlLiveCache.at = Date.now();
          return merged;
        })
        .finally(() => {
          brawlLiveCache.promise = null;
        });
    }

    brawlLiveCache.promise
      .then((merged) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(merged));
      })
      .catch(serveFallback);
    return;
  }

  // Dedicated PSN profile endpoint (serves live proxy, auto-refreshed OAuth session, or synced PSN dataset)
  if (reqPath === '/api/psn/profile') {
    const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const onlineId = reqUrl.searchParams.get('onlineId') || '';
    const psnProxyUrl = process.env.PSN_PROXY_URL?.trim();
    const psnJsonPath = path.join(ROOT_DIR, 'data', 'psn-trophies.json');

    const serveDiskPsn = () => {
      if (fs.existsSync(psnJsonPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(psnJsonPath, 'utf8'));
          if (parsed?.profile?.psnLinked) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(parsed));
            return;
          }
        } catch (_) {}
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ unlinked: true, onlineId }));
    };

    if (psnProxyUrl) {
      const qs = onlineId ? `?onlineId=${encodeURIComponent(onlineId)}` : '';
      fetch(`${psnProxyUrl.replace(/\/+$/, '')}/psn/profile${qs}`)
        .then(async (pRes) => {
          if (!pRes.ok) throw new Error(`PSN proxy responded with ${pRes.status}`);
          const data = await pRes.json();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(data));
        })
        .catch(serveDiskPsn);
      return;
    }

    const envNpsso = process.env.PSN_NPSSO?.trim();
    const envRefresh = process.env.PSN_REFRESH_TOKEN?.trim();
    const localSession = readPsnSession();
    const hasPsnCreds = Boolean(envNpsso || envRefresh || localSession?.refreshToken || localSession?.npsso);
    if (hasPsnCreds && Date.now() - lastAutoTrophySyncAt > 60000) {
      lastAutoTrophySyncAt = Date.now();
      if (!autoTrophySyncPromise) {
        autoTrophySyncPromise = syncPsnTrophies()
          .catch(() => null)
          .finally(() => { autoTrophySyncPromise = null; });
      }
      if (fs.existsSync(psnJsonPath)) {
        serveDiskPsn();
        return;
      }
      autoTrophySyncPromise.then((result) => {
        if (result?.ok && result.payload) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result.payload));
        } else {
          serveDiskPsn();
        }
      });
      return;
    }

    serveDiskPsn();
    return;
  }

  // On-demand local PSN Trophy + Capture sync using NPSSO once (loopback localhost only)
  if (reqPath === '/api/psn/profile/sync' && req.method === 'POST') {
    if (!assertLoopbackOwner(req, res)) return;
    const chunks = [];
    let totalBytes = 0;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes <= 8192) chunks.push(chunk);
    });
    req.on('end', async () => {
      try {
        const npsso = extractNpssoFromInput(Buffer.concat(chunks).toString('utf8'));
        if (!npsso || npsso.length < 20) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Некорректный NPSSO токен' }));
          return;
        }
        const result = await syncPsnTrophies({ npsso });
        lastAutoTrophySyncAt = Date.now();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, payload: result?.payload || null }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // Dedicated PSN Cloud Captures endpoint (live proxy, env PSN_NPSSO auto-refresh, or local snapshot)
  if (reqPath === '/api/psn/captures') {
    const psnProxyUrl = process.env.PSN_PROXY_URL?.trim();
    const capturesJsonPath = path.join(ROOT_DIR, 'data', 'psn-captures.json');

    const serveLocalCaptures = () => {
      try {
        const manifest = syncLocalCapturesDir({ ifMissingOnly: true });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(manifest));
      } catch (_) {
        if (fs.existsSync(capturesJsonPath)) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(fs.readFileSync(capturesJsonPath, 'utf8'));
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ onlineId: 'Cr1mnsx', psnLinked: false, totalCaptures: 0, captures: [] }));
        }
      }
    };

    if (psnProxyUrl) {
      fetch(`${psnProxyUrl.replace(/\/+$/, '')}/psn/captures?t=${Date.now()}`)
        .then(async (pRes) => {
          if (!pRes.ok) throw new Error(`Captures proxy HTTP ${pRes.status}`);
          const data = await pRes.json();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(data));
        })
        .catch(serveLocalCaptures);
      return;
    }

    const envNpsso = process.env.PSN_NPSSO?.trim();
    const envRefresh = process.env.PSN_REFRESH_TOKEN?.trim();
    const envTgChannel = normalizeTelegramChannelHandle(process.env.TELEGRAM_CHANNEL || '');
    const envTgBot = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const localSession = readPsnSession();
    const hasPsnCreds = Boolean(envNpsso || envRefresh || localSession?.refreshToken || localSession?.npsso);
    const hasTgCreds = Boolean(envTgChannel || envTgBot);
    if ((hasPsnCreds || hasTgCreds) && Date.now() - lastAutoCaptureSyncAt > 60000) {
      lastAutoCaptureSyncAt = Date.now();
      if (!autoCaptureSyncPromise) {
        const job = hasTgCreds && !hasPsnCreds
          ? syncTelegramCaptures()
          : syncPsnCapturesAuto().catch(() => (hasTgCreds ? syncTelegramCaptures() : null));
        autoCaptureSyncPromise = job
          .catch(() => null)
          .finally(() => { autoCaptureSyncPromise = null; });
      }
      if (fs.existsSync(capturesJsonPath)) {
        serveLocalCaptures();
        return;
      }
      autoCaptureSyncPromise.then((manifest) => {
        if (manifest) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(manifest));
        } else {
          serveLocalCaptures();
        }
      });
      return;
    }

    serveLocalCaptures();
    return;
  }

  // On-demand local capture upload from Mac/USB/PlayStation App (loopback localhost only)
  if (reqPath === '/api/psn/captures/upload' && req.method === 'POST') {
    if (!assertLoopbackOwner(req, res, 'Загрузка разрешена только локально владельцу.')) return;

    const chunks = [];
    let totalBytes = 0;
    const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes <= MAX_UPLOAD_BYTES) chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        if (totalBytes > MAX_UPLOAD_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Слишком большой пакет файлов (макс. 64 МБ за раз).' }));
          return;
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const files = Array.isArray(parsed?.files) ? parsed.files : [];
        if (files.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Не выбраны медиафайлы.' }));
          return;
        }

        if (!fs.existsSync(CAPTURES_ASSETS_DIR)) fs.mkdirSync(CAPTURES_ASSETS_DIR, { recursive: true });
        let added = 0;
        for (const f of files) {
          const b64Part = String(f?.dataUrl || '').replace(/^data:[^;]+;base64,/, '');
          if (!b64Part) continue;
          const buf = Buffer.from(b64Part, 'base64');
          if (!hasMediaMagicBytes(buf)) continue;
          const safeName = sanitizeUploadFilename(f?.name || `ps5_${Date.now()}_${added}.jpg`);
          const targetPath = path.join(CAPTURES_ASSETS_DIR, safeName);
          if (!targetPath.startsWith(CAPTURES_ASSETS_DIR)) continue;
          fs.writeFileSync(targetPath, buf);
          added++;
        }

        const manifest = syncLocalCapturesDir();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, added, manifest }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // On-demand Telegram channel/bot capture sync (loopback localhost only)
  if (reqPath === '/api/psn/captures/telegram' && req.method === 'POST') {
    if (!assertLoopbackOwner(req, res)) return;
    const chunks = [];
    let totalBytes = 0;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes <= 4096) chunks.push(chunk);
    });
    req.on('end', async () => {
      try {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        const parsed = bodyText.trim().startsWith('{') ? JSON.parse(bodyText) : { channel: bodyText.trim() };
        const channel = normalizeTelegramChannelHandle(parsed?.channel || process.env.TELEGRAM_CHANNEL || '');
        if (!channel && !process.env.TELEGRAM_BOT_TOKEN?.trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Укажите @канал или ссылку t.me/...' }));
          return;
        }
        const manifest = await syncTelegramCaptures({ channel });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, manifest }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // On-demand local capture sync using a user-provided NPSSO token (loopback localhost only)
  if (reqPath === '/api/psn/captures/sync' && req.method === 'POST') {
    if (!assertLoopbackOwner(req, res)) return;
    const chunks = [];
    let totalBytes = 0;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes <= 8192) chunks.push(chunk);
    });
    req.on('end', async () => {
      try {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        let npsso = bodyText.trim();
        if (npsso.startsWith('{')) {
          const parsed = JSON.parse(npsso);
          npsso = String(parsed.npsso || '').trim();
        }
        if (!npsso || npsso.length < 20) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Некорректный NPSSO токен' }));
          return;
        }
        const manifest = await syncPsnCapturesWithNpsso(npsso);
        lastAutoTrophySyncAt = Date.now();
        if (!autoTrophySyncPromise) {
          autoTrophySyncPromise = syncPsnTrophies({ npsso })
            .catch(() => null)
            .finally(() => { autoTrophySyncPromise = null; });
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, manifest }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
  const filePath = path.join(ROOT_DIR, safePath);

  // Prevent path traversal
  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end(`404 Not Found: ${reqPath}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const rangeHeader = req.headers.range;

    if (rangeHeader && stats.size > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (match) {
        const start = match[1] ? Math.min(Number(match[1]), stats.size - 1) : 0;
        const end = match[2] ? Math.min(Number(match[2]), stats.size - 1) : stats.size - 1;
        if (start <= end) {
          res.writeHead(206, {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stats.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': stats.size
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

// Dual-stack: :: binds both IPv6 and IPv4 on macOS
server.listen({ port: PORT, host: '::', ipv6Only: false }, () => {
  console.log(`[PS5 Server] Running at http://localhost:${PORT}/ and http://127.0.0.1:${PORT}/ (IPv4 + IPv6 dual-stack)`);
});
