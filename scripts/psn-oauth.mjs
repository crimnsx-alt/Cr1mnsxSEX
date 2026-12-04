/**
 * Shared Sony PlayStation Network OAuth helpers (server/worker/local sync scripts only).
 * Supports both long-lived (~60d) refresh_token and short-lived npsso cookie exchange.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { netFetch as fetch } from './net-fetch.mjs';

export const SONY_CLIENT_ID = '09515159-7237-4370-9b40-3806e67c0891';
export const SONY_CLIENT_SECRET_BASIC = 'MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=';
export const SONY_REDIRECT_URI = 'com.scee.psxandroid.scecompcall://redirect';
export const PSN_USER_AGENT = 'PlayStation/23.11.0 CFNetwork/1408.0.4 Darwin/22.5.0';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PSN_SESSION_PATH = path.resolve(__dirname, '..', '.psn-session.json');

export function extractNpssoFromInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      return String(parsed?.npsso || '').trim();
    } catch (_) {
      return '';
    }
  }
  const match = raw.match(/"npsso"\s*:\s*"([^"]+)"/i);
  if (match) return match[1].trim();
  return raw;
}

export async function exchangeNpssoForCode(npsso) {
  const url = new URL('https://ca.account.sony.com/api/authz/v3/oauth/authorize');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('client_id', SONY_CLIENT_ID);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'psn:mobile.v2.core psn:clientapp');
  url.searchParams.set('redirect_uri', SONY_REDIRECT_URI);

  const res = await fetch(url.toString(), {
    headers: {
      Cookie: `npsso=${npsso}`,
      'User-Agent': PSN_USER_AGENT
    },
    redirect: 'manual'
  });

  const location = res.headers.get('location');
  if (!location) {
    const body = await res.text().catch(() => '');
    throw new Error(`NPSSO authorization failed (HTTP ${res.status}): ${body.slice(0, 180)}`);
  }

  const redirectUrl = new URL(location);
  const errorCode = redirectUrl.searchParams.get('error_code');
  const errorDesc = redirectUrl.searchParams.get('error_description') || redirectUrl.searchParams.get('error');
  const code = redirectUrl.searchParams.get('code');
  if (!code) {
    const codeSuffix = errorCode ? ` (error_code=${errorCode})` : '';
    throw new Error(`PSN OAuth authorization failed: ${errorDesc || 'missing code'}${codeSuffix}`);
  }
  return code;
}

export async function exchangeCodeForTokenBundle(code) {
  const params = new URLSearchParams({
    code,
    redirect_uri: SONY_REDIRECT_URI,
    grant_type: 'authorization_code',
    token_format: 'jwt'
  });

  const res = await fetch('https://ca.account.sony.com/api/authz/v3/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${SONY_CLIENT_SECRET_BASIC}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to exchange code for access token (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresIn: Number(data.expires_in || 3600),
    refreshExpiresIn: Number(data.refresh_token_expires_in || 5184000)
  };
}

export async function exchangeRefreshTokenForBundle(refreshToken) {
  const cleanRefresh = String(refreshToken || '').trim();
  if (!cleanRefresh) throw new Error('PSN refresh_token is required');

  const params = new URLSearchParams({
    refresh_token: cleanRefresh,
    grant_type: 'refresh_token',
    scope: 'psn:mobile.v2.core psn:clientapp',
    token_format: 'jwt'
  });

  const res = await fetch('https://ca.account.sony.com/api/authz/v3/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${SONY_CLIENT_SECRET_BASIC}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to refresh PSN access token (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || cleanRefresh,
    expiresIn: Number(data.expires_in || 3600),
    refreshExpiresIn: Number(data.refresh_token_expires_in || 5184000)
  };
}

export async function exchangeCodeForTokens(code) {
  const bundle = await exchangeCodeForTokenBundle(code);
  return bundle.accessToken;
}

export async function exchangeNpssoForAccessToken(npsso) {
  const cleanNpsso = extractNpssoFromInput(npsso);
  if (!cleanNpsso) throw new Error('PSN NPSSO token is required');
  const code = await exchangeNpssoForCode(cleanNpsso);
  return exchangeCodeForTokens(code);
}

export function readPsnSession(sessionPath = DEFAULT_PSN_SESSION_PATH) {
  try {
    if (!sessionPath || !fs.existsSync(sessionPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

export function writePsnSession(sessionData, sessionPath = DEFAULT_PSN_SESSION_PATH) {
  if (!sessionPath) return;
  try {
    fs.writeFileSync(sessionPath, JSON.stringify(sessionData, null, 2), 'utf8');
  } catch (_) {}
}

/**
 * Resolves a fresh Sony OAuth accessToken using any available credential source:
 * 1) Explicit refreshToken or env.PSN_REFRESH_TOKEN
 * 2) Explicit npsso or env.PSN_NPSSO
 * 3) Locally cached .psn-session.json (ignored by git)
 * Persists refreshed 60-day refresh_token back to .psn-session.json when saveSession=true.
 */
export async function resolvePsnTokens({
  npsso = '',
  refreshToken = '',
  sessionPath = DEFAULT_PSN_SESSION_PATH,
  saveSession = true
} = {}) {
  const cached = sessionPath ? readPsnSession(sessionPath) : null;
  const candidateRefresh = String(refreshToken || process.env.PSN_REFRESH_TOKEN || cached?.refreshToken || '').trim();
  const candidateNpsso = extractNpssoFromInput(npsso || process.env.PSN_NPSSO || cached?.npsso || '');

  // Prefer fresh access token via explicit NPSSO when explicitly passed in, otherwise try refreshToken first
  const preferNpssoFirst = Boolean(extractNpssoFromInput(npsso || process.env.PSN_NPSSO || ''));

  const attemptNpsso = async () => {
    if (!candidateNpsso) throw new Error('PSN NPSSO token missing');
    const code = await exchangeNpssoForCode(candidateNpsso);
    const bundle = await exchangeCodeForTokenBundle(code);
    if (saveSession && sessionPath) {
      writePsnSession({
        npsso: candidateNpsso,
        refreshToken: bundle.refreshToken,
        updatedAt: new Date().toISOString(),
        refreshExpiresAt: new Date(Date.now() + bundle.refreshExpiresIn * 1000).toISOString()
      }, sessionPath);
    }
    return bundle;
  };

  const attemptRefresh = async () => {
    if (!candidateRefresh) throw new Error('PSN refresh_token missing');
    const bundle = await exchangeRefreshTokenForBundle(candidateRefresh);
    if (saveSession && sessionPath) {
      writePsnSession({
        npsso: candidateNpsso || cached?.npsso || '',
        refreshToken: bundle.refreshToken,
        updatedAt: new Date().toISOString(),
        refreshExpiresAt: new Date(Date.now() + bundle.refreshExpiresIn * 1000).toISOString()
      }, sessionPath);
    }
    return bundle;
  };

  let lastErr = null;
  const order = preferNpssoFirst ? [attemptNpsso, attemptRefresh] : [attemptRefresh, attemptNpsso];
  for (const fn of order) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Нет активного PSN токена (PSN_REFRESH_TOKEN или PSN_NPSSO).');
}

export function getAccountIdFromToken(accessToken) {
  try {
    const b64 = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = typeof Buffer !== 'undefined'
      ? Buffer.from(b64, 'base64').toString('utf8')
      : atob(b64);
    const payload = JSON.parse(jsonStr);
    return payload?.account_id || payload?.sub || 'me';
  } catch (_) {
    return 'me';
  }
}

export function buildPsnHeaders(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Accept-Language': 'ru-RU, ru;q=0.9, en-US;q=0.8',
    'User-Agent': PSN_USER_AGENT
  };
}
