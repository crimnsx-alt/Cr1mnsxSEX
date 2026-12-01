/**
 * Shared Sony PlayStation Network OAuth helpers (server/worker/local sync scripts only).
 */

export const SONY_CLIENT_ID = '09515159-7237-4370-9b40-3806e67c0891';
export const SONY_CLIENT_SECRET_BASIC = 'MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=';
export const SONY_REDIRECT_URI = 'com.scee.psxandroid.scecompcall://redirect';
export const PSN_USER_AGENT = 'PlayStation/23.11.0 CFNetwork/1408.0.4 Darwin/22.5.0';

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
  const errorDesc = redirectUrl.searchParams.get('error_description') || redirectUrl.searchParams.get('error');
  const code = redirectUrl.searchParams.get('code');
  if (!code) {
    throw new Error(`PSN OAuth authorization failed: ${errorDesc || 'missing code'}`);
  }
  return code;
}

export async function exchangeCodeForTokens(code) {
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
  return data.access_token;
}

export async function exchangeNpssoForAccessToken(npsso) {
  const cleanNpsso = String(npsso || '').trim();
  if (!cleanNpsso) throw new Error('PSN NPSSO token is required');
  const code = await exchangeNpssoForCode(cleanNpsso);
  return exchangeCodeForTokens(code);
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
