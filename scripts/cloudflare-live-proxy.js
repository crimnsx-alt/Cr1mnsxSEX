/**
 * Cloudflare Worker — Real-Time 25s Live Relay for Cr1mnsx PS5 Profile (GitHub Pages)
 * Keeps API secrets server-side while giving the static GitHub Pages frontend instant live updates.
 *
 * Deploy via Cloudflare Dashboard / Wrangler (`npx wrangler deploy scripts/cloudflare-live-proxy.js`):
 *   Required Cloudflare Worker Secrets:
 *     - BRAWL_API_TOKEN   : Official Supercell Brawl Stars Developer API Bearer token
 *     - PSN_REFRESH_TOKEN : (Recommended, ~60d TTL) Sony OAuth refresh_token
 *     - PSN_NPSSO         : (Optional) 64-char Sony NPSSO token for PlayStation trophies/captures
 *   Optional Env Vars:
 *     - BRAWL_TAG         : Default "2RGUQJQ0R"
 *     - ALLOWED_ORIGIN    : Comma-separated allowed origins (defaults to "https://crimnsx-alt.github.io,http://127.0.0.1:8080,http://localhost:8080")
 *     - OWNER_ACCESS_KEY  : Optional secret key required for /admin/verify and custom tag lookups
 *
 * Supported Endpoints:
 *   GET /api/brawl/player?tag=2RGUQJQ0R   -> Official player + battlelog JSON
 *   GET /psn/profile                      -> Live PSN trophy summary & games
 *   GET /psn/captures                     -> Live PSN Cloud Media Gallery screenshots & clips
 *   GET /psn/capture-asset?id=<ugcId>     -> Streams signed PSN screenshot asset with CORS
 *   POST /admin/verify                    -> Verifies owner secret server-side (X-Owner-Key)
 */

const SONY_AUTH_HEADER = "Basic MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=";
let cachedAccessToken = null;
let cachedTokenExpiresAt = 0;

async function resolveWorkerPsnToken(env) {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }

  const refreshTok = env.PSN_REFRESH_TOKEN?.trim();
  if (refreshTok) {
    const refreshParams = new URLSearchParams({
      refresh_token: refreshTok,
      grant_type: "refresh_token",
      scope: "psn:mobile.v2.core psn:clientapp",
      token_format: "jwt"
    });
    const rRes = await fetch("https://ca.account.sony.com/api/authz/v3/oauth/token", {
      method: "POST",
      headers: {
        Authorization: SONY_AUTH_HEADER,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: refreshParams.toString()
    });
    if (rRes.ok) {
      const rData = await rRes.json();
      if (rData.access_token) {
        cachedAccessToken = rData.access_token;
        cachedTokenExpiresAt = Date.now() + Math.max(60, Number(rData.expires_in || 3600) - 120) * 1000;
        return cachedAccessToken;
      }
    }
  }

  const npsso = env.PSN_NPSSO?.trim();
  if (!npsso) {
    throw new Error("Neither PSN_REFRESH_TOKEN nor PSN_NPSSO secret is configured");
  }

  const authUrl = new URL("https://ca.account.sony.com/api/authz/v3/oauth/authorize");
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("client_id", "09515159-7237-4370-9b40-3806e67c0891");
  authUrl.searchParams.set("redirect_uri", "com.scee.psxandroid.scecompcall://redirect");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "psn:mobile.v2.core psn:clientapp");

  const codeRes = await fetch(authUrl.toString(), {
    method: "GET",
    redirect: "manual",
    headers: { Cookie: `npsso=${npsso}` }
  });
  const loc = codeRes.headers.get("location");
  if (!loc) throw new Error(`NPSSO authorize failed (${codeRes.status})`);
  const code = new URL(loc).searchParams.get("code");
  if (!code) throw new Error("Missing Sony OAuth code");

  const tokenParams = new URLSearchParams({
    code,
    redirect_uri: "com.scee.psxandroid.scecompcall://redirect",
    grant_type: "authorization_code",
    token_format: "jwt"
  });
  const tokRes = await fetch("https://ca.account.sony.com/api/authz/v3/oauth/token", {
    method: "POST",
    headers: {
      Authorization: SONY_AUTH_HEADER,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: tokenParams.toString()
  });
  if (!tokRes.ok) throw new Error(`Sony token exchange failed (${tokRes.status})`);
  const tokData = await tokRes.json();
  cachedAccessToken = tokData.access_token;
  cachedTokenExpiresAt = Date.now() + Math.max(60, Number(tokData.expires_in || 3600) - 120) * 1000;
  return cachedAccessToken;
}

const DEFAULT_ALLOWED_ORIGINS = [
  "https://crimnsx-alt.github.io",
  "http://127.0.0.1:8080",
  "http://localhost:8080"
];

function getAllowedOrigins(env) {
  if (env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN.trim() && env.ALLOWED_ORIGIN.trim() !== "*") {
    return env.ALLOWED_ORIGIN.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
  }
  return DEFAULT_ALLOWED_ORIGINS;
}

export default {
  async fetch(request, env) {
    const allowedOrigins = getAllowedOrigins(env);
    const reqOrigin = (request.headers.get("Origin") || "").trim().replace(/\/+$/, "");
    const reqReferer = (request.headers.get("Referer") || "").trim();
    const isOriginAllowed = reqOrigin ? allowedOrigins.includes(reqOrigin) : false;
    let isRefererAllowed = false;
    if (reqReferer) {
      try {
        isRefererAllowed = allowedOrigins.includes(new URL(reqReferer).origin);
      } catch (_) {}
    }

    const ownerKeyHeader = (request.headers.get("X-Owner-Key") || "").trim();
    const hasValidOwnerKey = Boolean(env.OWNER_ACCESS_KEY && ownerKeyHeader && ownerKeyHeader === env.OWNER_ACCESS_KEY.trim());

    const corsOrigin = isOriginAllowed ? reqOrigin : allowedOrigins[0];
    const corsHeaders = {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Owner-Key",
      "Vary": "Origin",
      "Cache-Control": "public, max-age=15"
    };

    if (request.method === "OPTIONS") {
      if (reqOrigin && !isOriginAllowed) {
        return new Response("Forbidden Origin", { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const isAssetImgRequest =
      (url.pathname === "/psn/capture-asset" || url.pathname === "/api/psn/capture-asset") &&
      request.headers.get("Sec-Fetch-Dest") === "image";

    // Reject unknown third-party sites and unauthenticated direct scraping unless owner key is provided
    if (!hasValidOwnerKey) {
      if (reqOrigin && !isOriginAllowed) {
        return Response.json({ error: "Forbidden origin" }, { status: 403, headers: corsHeaders });
      }
      if (!reqOrigin && !isRefererAllowed && !isAssetImgRequest && env.ALLOW_DIRECT_ACCESS !== "true") {
        return Response.json({ error: "Access restricted to owner origin" }, { status: 403, headers: corsHeaders });
      }
    }

    // Owner server-side verification endpoint
    if (url.pathname === "/admin/verify" && request.method === "POST") {
      if (!env.OWNER_ACCESS_KEY) {
        return Response.json({ ok: false, configured: false }, { status: 404, headers: corsHeaders });
      }
      if (hasValidOwnerKey) {
        return Response.json({ ok: true }, { status: 200, headers: corsHeaders });
      }
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: corsHeaders });
    }

    // 1. Live Brawl Stars Player + Battlelog (locked to owner tag unless verified)
    if (url.pathname === "/api/brawl/player" || url.pathname === "/brawl/player") {
      if (!env.BRAWL_API_TOKEN) {
        return Response.json({ error: "BRAWL_API_TOKEN secret is not set" }, { status: 500, headers: corsHeaders });
      }
      const ownerTag = (env.BRAWL_TAG || "2RGUQJQ0R").replace(/^#/, "").toUpperCase();
      const requestedTag = (url.searchParams.get("tag") || ownerTag).replace(/^#/, "").toUpperCase();
      const tag = hasValidOwnerKey ? requestedTag : ownerTag;
      const encodedTag = encodeURIComponent(`#${tag}`);
      const headers = {
        Authorization: `Bearer ${env.BRAWL_API_TOKEN.trim()}`,
        Accept: "application/json"
      };
      const bases = env.BRAWL_API_BASE
        ? [env.BRAWL_API_BASE.trim().replace(/\/+$/, "")]
        : ["https://api.brawlstars.com/v1", "https://bsproxy.royaleapi.dev/v1"];

      let playerRes = null;
      let battleRes = null;
      for (const base of bases) {
        playerRes = await fetch(`${base}/players/${encodedTag}`, { headers });
        if (playerRes.ok) {
          battleRes = await fetch(`${base}/players/${encodedTag}/battlelog`, { headers });
          break;
        }
        if (playerRes.status !== 403) break;
      }

      if (!playerRes || !playerRes.ok) {
        return Response.json(
          { error: `Supercell API error ${playerRes?.status || 500}`, detail: playerRes ? await playerRes.text() : "Fetch failed" },
          { status: playerRes?.status || 500, headers: corsHeaders }
        );
      }

      const player = await playerRes.json();
      const battlelog = battleRes.ok ? await battleRes.json() : null;
      return Response.json(
        { player, battlelog, _liveSource: "cloudflare-worker", fetchedAt: new Date().toISOString() },
        { status: 200, headers: corsHeaders }
      );
    }

    // 2. Live PlayStation Network Trophies
    if (url.pathname === "/psn/profile" || url.pathname === "/api/psn/profile") {
      if (!env.PSN_NPSSO && !env.PSN_REFRESH_TOKEN) {
        return Response.json({ unlinked: true, error: "PSN credentials are not configured" }, { status: 200, headers: corsHeaders });
      }
      try {
        const accessToken = await resolveWorkerPsnToken(env);
        const psnHeaders = {
          Authorization: `Bearer ${accessToken}`,
          "Accept-Language": "ru-RU, ru;q=0.9, en-US;q=0.8",
          "User-Agent": "PlayStation/23.11.0 CFNetwork/1408.0.4 Darwin/22.5.0"
        };
        let accountId = "me";
        try {
          const b64 = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
          const payload = JSON.parse(atob(b64));
          accountId = payload?.account_id || payload?.sub || "me";
        } catch (_) {}

        const [profRes, sumRes, titlesRes] = await Promise.all([
          fetch(`https://m.np.playstation.com/api/userProfile/v1/internal/users/${accountId}/profiles`, { headers: psnHeaders }),
          fetch("https://m.np.playstation.com/api/trophy/v1/users/me/trophySummary", { headers: psnHeaders }),
          fetch("https://m.np.playstation.com/api/trophy/v1/users/me/trophyTitles?limit=150", { headers: psnHeaders })
        ]);
        const prof = profRes.ok ? await profRes.json() : {};
        const sum = sumRes.ok ? await sumRes.json() : {};
        const titles = titlesRes.ok ? await titlesRes.json() : {};
        const counts = sum.earnedTrophies || { bronze: 0, silver: 0, gold: 0, platinum: 0 };

        const games = (titles.trophyTitles || []).map((t) => ({
          npCommunicationId: t.npCommunicationId,
          titleName: t.trophyTitleName,
          titleIconUrl: t.trophyTitleIconUrl,
          platform: t.trophyTitlePlatform || "PS5",
          progress: t.progress || 0,
          platinumEarned: (t.earnedTrophies?.platinum || 0) > 0,
          earnedTrophies: t.earnedTrophies || { bronze: 0, silver: 0, gold: 0, platinum: 0 },
          totalTrophiesCount:
            (t.definedTrophies?.bronze || 0) +
            (t.definedTrophies?.silver || 0) +
            (t.definedTrophies?.gold || 0) +
            (t.definedTrophies?.platinum || 0),
          lastUpdatedDateTime: t.lastUpdatedDateTime,
          trophies: []
        }));

        return Response.json(
          {
            profile: {
              onlineId: prof.onlineId || url.searchParams.get("onlineId") || "Cr1mnsx",
              psnOnlineId: prof.onlineId || url.searchParams.get("onlineId") || "Cr1mnsx",
              psnLinked: true,
              confirmedPsnPlatinums: counts.platinum,
              avatarUrl: (
                prof.personalDetail?.profilePictureUrls?.[0]?.profilePictureUrl ||
                prof.avatars?.[0]?.url ||
                prof.avatarUrls?.[0]?.avatarUrl ||
                "assets/brawl/avatars/player_avatar.webp"
              ).replace(/^http:\/\//i, "https://"),
              trophyLevel: sum.trophyLevel || 1,
              levelProgress: sum.progress || 0,
              levelTier: sum.tier || 1,
              platinum: counts.platinum,
              gold: counts.gold,
              silver: counts.silver,
              bronze: counts.bronze,
              totalTrophies: counts.bronze + counts.silver + counts.gold + counts.platinum,
              lastSyncAt: new Date().toISOString()
            },
            recentTrophies: [],
            games
          },
          { status: 200, headers: corsHeaders }
        );
      } catch (err) {
        return Response.json({ unlinked: true, error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // 3. Live PSN Cloud Media Gallery Captures (Screenshots & Video Previews)
    if (url.pathname === "/psn/captures" || url.pathname === "/api/psn/captures") {
      if (!env.PSN_NPSSO && !env.PSN_REFRESH_TOKEN) {
        return Response.json({ unlinked: true, totalCaptures: 0, captures: [], error: "PSN credentials are not configured" }, { status: 200, headers: corsHeaders });
      }
      try {
        const accessToken = await resolveWorkerPsnToken(env);
        const psnHeaders = {
          Authorization: `Bearer ${accessToken}`,
          "Accept-Language": "ru-RU, ru;q=0.9, en-US;q=0.8",
          "User-Agent": "PlayStation/23.11.0 CFNetwork/1408.0.4 Darwin/22.5.0"
        };
        const galRes = await fetch(
          "https://m.np.playstation.com/api/gameMediaService/v2/c2s/category/cloudMediaGallery/ugcType/all?includeTokenizedUrls=true&limit=30",
          { headers: psnHeaders }
        );
        if (galRes.status === 404 || galRes.status === 204) {
          return Response.json(
            { onlineId: env.PSN_ONLINE_ID || "Cr1mnsx", psnLinked: true, source: "cloudflare-worker", lastSyncAt: new Date().toISOString(), totalCaptures: 0, screenshotsCount: 0, videosCount: 0, captures: [] },
            { status: 200, headers: corsHeaders }
          );
        }
        if (!galRes.ok) throw new Error(`Cloud Media Gallery HTTP ${galRes.status}`);
        const galData = await galRes.json();
        const docs = Array.isArray(galData?.ugcDocument) ? galData.ugcDocument : [];
        const captures = docs
          .filter((raw) => raw && (raw.id || raw.sourceUgcId))
          .map((raw) => {
            const id = String(raw.id || raw.sourceUgcId);
            const isVideo = Number(raw.ugcType) === 2 || String(raw.fileType || "").toLowerCase().includes("mp4");
            return {
              id,
              type: isVideo ? "video" : "screenshot",
              title: raw.title || raw.sceTitleName || (isVideo ? "PS5 Video Clip" : "PS5 Screenshot"),
              gameTitle: raw.sceTitleName || raw.titleName || "PlayStation 5",
              titleId: raw.sceTitleId || "",
              npCommId: raw.npCommId || "",
              takenAt: raw.uploadDate || raw.createdDate || new Date().toISOString(),
              fileSize: Number(raw.fileSize || 0),
              fileType: raw.fileType || (isVideo ? "video/mp4" : "image/jpeg"),
              width: Number(raw.width || 0),
              height: Number(raw.height || 0),
              isSpoiler: !!raw.isSpoiler,
              durationSec: Number(raw.duration || raw.durationSec || 0),
              imageUrl: `${url.origin}/psn/capture-asset?id=${encodeURIComponent(id)}`
            };
          });
        const screenshotsCount = captures.filter((c) => c.type === "screenshot").length;
        const videosCount = captures.filter((c) => c.type === "video").length;
        return Response.json(
          {
            onlineId: env.PSN_ONLINE_ID || "Cr1mnsx",
            psnLinked: true,
            source: "cloudflare-worker",
            lastSyncAt: new Date().toISOString(),
            totalCaptures: captures.length,
            screenshotsCount,
            videosCount,
            captures
          },
          { status: 200, headers: corsHeaders }
        );
      } catch (err) {
        return Response.json({ unlinked: true, totalCaptures: 0, captures: [], error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // 4. Signed PSN Capture Asset Relay
    if (url.pathname === "/psn/capture-asset" || url.pathname === "/api/psn/capture-asset") {
      if (!env.PSN_NPSSO && !env.PSN_REFRESH_TOKEN) return new Response("PSN credentials not set", { status: 503, headers: corsHeaders });
      const id = url.searchParams.get("id")?.trim();
      if (!id || !/^[a-zA-Z0-9._:-]+$/.test(id)) return new Response("Invalid id", { status: 400, headers: corsHeaders });
      try {
        const accessToken = await resolveWorkerPsnToken(env);
        const psnHeaders = {
          Authorization: `Bearer ${accessToken}`,
          "Accept-Language": "ru-RU, ru;q=0.9, en-US;q=0.8",
          "User-Agent": "PlayStation/23.11.0 CFNetwork/1408.0.4 Darwin/22.5.0"
        };
        const uRes = await fetch(`https://m.np.playstation.com/api/gameMediaService/v2/c2s/ugc/${encodeURIComponent(id)}/url`, { headers: psnHeaders });
        if (!uRes.ok) return new Response(`UGC URL failed (${uRes.status})`, { status: 502, headers: corsHeaders });
        const uData = await uRes.json();
        const assetUrl = uData.screenshotUrl || uData.thumbnailUrl || uData.streamingPreviewImage || uData.downloadUrl;
        if (!assetUrl) return new Response("No asset URL available", { status: 404, headers: corsHeaders });
        const imgRes = await fetch(assetUrl);
        if (!imgRes.ok) return new Response(`CDN fetch failed (${imgRes.status})`, { status: 502, headers: corsHeaders });
        const headers = new Headers(corsHeaders);
        headers.set("Content-Type", imgRes.headers.get("content-type") || "image/jpeg");
        headers.set("Cache-Control", "public, max-age=3600");
        return new Response(imgRes.body, { status: 200, headers });
      } catch (err) {
        return new Response(err.message, { status: 500, headers: corsHeaders });
      }
    }

    return Response.json({ ok: true, service: "cr1mnsx-live-profile-proxy" }, { status: 200, headers: corsHeaders });
  }
};
