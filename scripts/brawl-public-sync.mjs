/**
 * Zero-token public Brawl Stars player telemetry parser using Brawl Time Ninja SSR payload.
 * Extracts the embedded `piniaState.brawlstars.player` JSON (1:1 schema with initial_player_data.json)
 * without requiring a fixed-IP Supercell API token.
 */

import { netFetch } from './net-fetch.mjs';

/**
 * Recursively strips Vike hydration sentinel strings ("!undefined", "!Date:...") from parsed JSON.
 */
export function sanitizeVikeValue(value) {
  if (typeof value === 'string') {
    if (value === '!undefined') return undefined;
    if (value.startsWith('!Date:')) return value.slice(6);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeVikeValue).filter((item) => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = sanitizeVikeValue(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

/**
 * Extracts `piniaState.brawlstars.player` JSON from Brawl Time Ninja profile HTML.
 */
export function extractBrawlTimePlayerFromHtml(html) {
  const rawHtml = String(html || '');
  const scriptMatches = rawHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of scriptMatches) {
    const body = match[1];
    if (!body || !body.includes('"piniaState"') || !body.includes('"brawlstars"')) continue;
    try {
      const parsed = JSON.parse(body);
      const rawPlayer = parsed?.piniaState?.brawlstars?.player;
      if (rawPlayer && rawPlayer.tag) {
        return sanitizeVikeValue(rawPlayer);
      }
    } catch (_) {}
  }
  return null;
}

/**
 * Fetches live player telemetry (profile, ranked, fame, all brawlers, 25 battles) from Brawl Time Ninja.
 */
export async function fetchBrawlTimePlayer(tag = '2RGUQJQ0R', { timeoutMs = 15000 } = {}) {
  const cleanTag = String(tag || '2RGUQJQ0R').replace(/^#/, '').toUpperCase();
  const url = `https://brawltime.ninja/profile/${encodeURIComponent(cleanTag)}`;
  const res = await netFetch(url, {
    timeoutMs,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    }
  });
  if (!res.ok) {
    throw new Error(`Brawl Time Ninja returned HTTP ${res.status}`);
  }
  const html = await res.text();
  const player = extractBrawlTimePlayerFromHtml(html);
  if (!player) {
    throw new Error('Could not parse player payload from Brawl Time Ninja HTML');
  }
  return {
    player,
    battlelog: Array.isArray(player.battles) ? player.battles : null,
    _liveSource: 'brawltime-public',
    fetchedAt: new Date().toISOString()
  };
}
