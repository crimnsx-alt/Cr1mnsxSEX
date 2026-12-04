#!/usr/bin/env node
/**
 * Telegram Channel & Bot Media Synchronizer (PS5 Screenshots without Sony Web Login)
 * Supports two sanctioned modes for users in regions where Sony web OAuth is unavailable:
 * 1) Public Telegram channel feed (t.me/s/<channel>) - zero tokens needed.
 * 2) Private/Owner Telegram Bot API (TELEGRAM_BOT_TOKEN + optional TELEGRAM_OWNER_ID / TELEGRAM_CHAT_ID).
 * Downloads images into assets/psn/captures/ and merges them into data/psn-captures.json.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { netFetch as fetch } from './net-fetch.mjs';
import {
  ROOT_DIR,
  DATA_DIR,
  CAPTURES_JSON_PATH,
  CAPTURES_ASSETS_DIR,
  hasImageMagicBytes,
  readImageDimensions
} from './sync-local-captures.mjs';

const MAX_STORED_CAPTURES = 120;

export function normalizeTelegramChannelHandle(rawInput) {
  let s = String(rawInput || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\/(s\/)?/i, '');
  s = s.replace(/^@/, '').split(/[/?#]/)[0].trim();
  return /^[a-zA-Z0-9_]{3,64}$/.test(s) ? s : '';
}

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseTelegramChannelHtml(html, channelHandle) {
  const chunks = String(html || '').split('<div class="tgme_widget_message_wrap');
  const items = [];

  for (const chunk of chunks.slice(1)) {
    const postMatch = chunk.match(/data-post="([^"]+)"/);
    const postId = postMatch ? postMatch[1].replace(/[^\w/-]/g, '_') : '';
    if (!postId) continue;

    const timeMatch = chunk.match(/<time[^>]+datetime="([^"]+)"/);
    const takenAt = timeMatch ? new Date(timeMatch[1]).toISOString() : new Date().toISOString();

    const captionMatch = chunk.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const caption = captionMatch ? decodeHtmlEntities(captionMatch[1]).slice(0, 96) : '';

    const isVideo = /tgme_widget_message_video_player|tgme_widget_message_video_thumb/.test(chunk);
    const imgMatches = [...chunk.matchAll(/class="[^"]*(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb)[^"]*"[^>]*style="[^"]*background-image:url\('([^']+)'\)/g)];

    imgMatches.forEach((m, idx) => {
      const imageUrl = String(m[1] || '').trim();
      if (!/^https?:\/\//i.test(imageUrl)) return;
      const safeSlug = postId.replace(/\//g, '_');
      items.push({
        id: imgMatches.length > 1 ? `tg_${safeSlug}_${idx}` : `tg_${safeSlug}`,
        type: isVideo ? 'video' : 'screenshot',
        title: caption || (isVideo ? 'PS5 Video Clip' : 'PS5 Screenshot'),
        gameTitle: caption || `Telegram · @${channelHandle}`,
        takenAt,
        remoteUrl: imageUrl
      });
    });
  }

  return items;
}

function readExistingCaptures() {
  try {
    if (!fs.existsSync(CAPTURES_JSON_PATH)) return { prevManifest: null, existing: [] };
    const parsed = JSON.parse(fs.readFileSync(CAPTURES_JSON_PATH, 'utf8'));
    const list = Array.isArray(parsed?.captures)
      ? parsed.captures.filter((cap) => cap?.id && cap?.localUrl && fs.existsSync(path.join(ROOT_DIR, cap.localUrl)))
      : [];
    return { prevManifest: parsed, existing: list };
  } catch (_) {
    return { prevManifest: null, existing: [] };
  }
}

async function downloadRemoteCapture(remoteUrl, captureId) {
  if (!fs.existsSync(CAPTURES_ASSETS_DIR)) fs.mkdirSync(CAPTURES_ASSETS_DIR, { recursive: true });
  const safeId = String(captureId).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);

  for (const ext of ['jpg', 'png', 'webp']) {
    const existingDisk = path.join(CAPTURES_ASSETS_DIR, `${safeId}.${ext}`);
    if (fs.existsSync(existingDisk) && fs.statSync(existingDisk).size > 0) {
      const existingBuf = fs.readFileSync(existingDisk);
      return {
        localUrl: `assets/psn/captures/${safeId}.${ext}`,
        fileSize: existingBuf.length,
        dims: readImageDimensions(existingBuf),
        fileType: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(remoteUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const fmt = hasImageMagicBytes(buf);
    if (!fmt) return null;

    const ext = fmt === 'png' ? 'png' : fmt === 'webp' ? 'webp' : 'jpg';
    const relPath = `assets/psn/captures/${safeId}.${ext}`;
    fs.writeFileSync(path.join(ROOT_DIR, relPath), buf);
    return {
      localUrl: relPath,
      fileSize: buf.length,
      dims: readImageDimensions(buf),
      fileType: fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg'
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPublicTelegramChannel(channelHandle) {
  const res = await fetch(`https://t.me/s/${encodeURIComponent(channelHandle)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PS5UXGallerySync/1.0)' }
  });
  if (!res.ok) {
    throw new Error(`Telegram web preview returned HTTP ${res.status} for @${channelHandle}`);
  }
  const html = await res.text();
  if (!html.includes('tgme_page_title') && !html.includes('tgme_widget_message')) {
    throw new Error(`Канал @${channelHandle} недоступен или приватный (для приватного канала используйте TELEGRAM_BOT_TOKEN).`);
  }
  return parseTelegramChannelHtml(html, channelHandle);
}

async function fetchTelegramBotCaptures(botToken, { chatId = '', ownerId = '' } = {}) {
  const baseUrl = `https://api.telegram.org/bot${botToken.trim()}`;
  const res = await fetch(`${baseUrl}/getUpdates?limit=100&allowed_updates=${encodeURIComponent('["message","channel_post"]')}`);
  if (!res.ok) throw new Error(`Telegram Bot API HTTP ${res.status}`);
  const payload = await res.json();
  if (!payload?.ok || !Array.isArray(payload.result)) {
    throw new Error(payload?.description || 'Telegram Bot API error');
  }

  const allowedChat = String(chatId || '').trim();
  const allowedOwner = String(ownerId || '').trim();
  const items = [];

  for (const upd of payload.result) {
    const msg = upd.channel_post || upd.message;
    if (!msg) continue;
    if (allowedChat && String(msg.chat?.id) !== allowedChat && `@${msg.chat?.username || ''}` !== allowedChat) {
      continue;
    }
    if (allowedOwner && msg.from && String(msg.from.id) !== allowedOwner) {
      continue;
    }

    let fileId = '';
    let isVideo = false;
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      fileId = msg.photo[msg.photo.length - 1].file_id;
    } else if (msg.document?.file_id && /^image\//i.test(msg.document.mime_type || '')) {
      fileId = msg.document.file_id;
    } else if (msg.video?.thumbnail?.file_id) {
      fileId = msg.video.thumbnail.file_id;
      isVideo = true;
    }
    if (!fileId) continue;

    const fileRes = await fetch(`${baseUrl}/getFile?file_id=${encodeURIComponent(fileId)}`);
    if (!fileRes.ok) continue;
    const fileData = await fileRes.json();
    const filePath = fileData?.result?.file_path;
    if (!filePath) continue;

    const caption = String(msg.caption || msg.text || '').trim().slice(0, 96);
    items.push({
      id: `tg_bot_${msg.chat?.id || 'chat'}_${msg.message_id}`,
      type: isVideo ? 'video' : 'screenshot',
      title: caption || (isVideo ? 'PS5 Video Clip' : 'PS5 Screenshot'),
      gameTitle: caption || (msg.chat?.title || 'PlayStation 5'),
      takenAt: msg.date ? new Date(msg.date * 1000).toISOString() : new Date().toISOString(),
      remoteUrl: `https://api.telegram.org/file/bot${botToken.trim()}/${filePath}`
    });
  }

  return items;
}

export async function syncTelegramCaptures({
  channel = '',
  botToken = '',
  chatId = '',
  ownerId = '',
  onlineId = 'Cr1mnsx'
} = {}) {
  const normalizedChannel = normalizeTelegramChannelHandle(channel || process.env.TELEGRAM_CHANNEL || '');
  const resolvedBotToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const resolvedChatId = String(chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  const resolvedOwnerId = String(ownerId || process.env.TELEGRAM_OWNER_ID || '').trim();

  if (!normalizedChannel && !resolvedBotToken) {
    throw new Error('Укажите TELEGRAM_CHANNEL или TELEGRAM_BOT_TOKEN.');
  }

  const rawItems = resolvedBotToken
    ? await fetchTelegramBotCaptures(resolvedBotToken, { chatId: resolvedChatId, ownerId: resolvedOwnerId })
    : await fetchPublicTelegramChannel(normalizedChannel);

  const { prevManifest, existing } = readExistingCaptures();
  const mergedMap = new Map(existing.map((c) => [c.id, c]));

  let downloadedCount = 0;
  for (const item of rawItems) {
    const dl = await downloadRemoteCapture(item.remoteUrl, item.id);
    if (!dl) continue;
    downloadedCount++;
    mergedMap.set(item.id, {
      id: item.id,
      type: item.type,
      title: item.title,
      gameTitle: item.gameTitle,
      titleId: '',
      npCommId: '',
      takenAt: item.takenAt,
      fileSize: dl.fileSize,
      fileType: dl.fileType,
      width: dl.dims.width,
      height: dl.dims.height,
      isSpoiler: false,
      durationSec: 0,
      localUrl: dl.localUrl
    });
  }

  const captures = Array.from(mergedMap.values())
    .sort((a, b) => new Date(b.takenAt || 0).getTime() - new Date(a.takenAt || 0).getTime())
    .slice(0, MAX_STORED_CAPTURES);

  const screenshotsCount = captures.filter((c) => c.type !== 'video').length;
  const videosCount = captures.filter((c) => c.type === 'video').length;

  const manifest = {
    onlineId: prevManifest?.onlineId || onlineId,
    psnLinked: Boolean(prevManifest?.psnLinked || captures.length > 0),
    source: 'telegram-gallery-sync',
    lastSyncAt: new Date().toISOString(),
    totalCaptures: captures.length,
    screenshotsCount,
    videosCount,
    captures
  };

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CAPTURES_JSON_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`✓ Telegram sync saved ${captures.length} capture(s) (${downloadedCount} synced from Telegram) to ${CAPTURES_JSON_PATH}`);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argChannel = process.argv[2] || '';
  const hasCreds = Boolean(
    normalizeTelegramChannelHandle(argChannel || process.env.TELEGRAM_CHANNEL || '') ||
    process.env.TELEGRAM_BOT_TOKEN?.trim()
  );
  if (!hasCreds) {
    console.log('[NOTICE] TELEGRAM_CHANNEL and TELEGRAM_BOT_TOKEN are not set; skipping Telegram sync.');
    process.exit(0);
  }
  syncTelegramCaptures({ channel: argChannel }).catch((err) => {
    console.error('TELEGRAM SYNC ERROR:', err.message);
    process.exit(1);
  });
}
