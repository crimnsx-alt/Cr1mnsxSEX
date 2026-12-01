/**
 * Live Profile Synchronization Configuration (Brawl Stars + PlayStation Network)
 * Locked to the site owner's verified profile:
 * Public visitors cannot inspect or alter Live Proxy URLs or Online IDs via UI or localStorage.
 */

import { isOwnerAuthorized } from "./owner-auth.js";

const LS_KEY_BRAWL_PROXY = "ps5_live_brawl_proxy_url";
const LS_KEY_PSN_PROXY = "ps5_live_psn_proxy_url";
const LS_KEY_PSN_ONLINE_ID = "ps5_psn_online_id";

export const DEFAULT_LIVE_CONFIG = Object.freeze({
  brawlProxyUrl: "",
  psnProxyUrl: "",
  psnOnlineId: "Cr1mnsx"
});

export function getLiveSyncSettings() {
  const clean = (s) => (typeof s === "string" ? s.trim().replace(/\/+$/, "") : "");

  // Enforce strict read-only locked defaults for all non-owner visitors
  if (!isOwnerAuthorized()) {
    return {
      brawlProxyUrl: clean(DEFAULT_LIVE_CONFIG.brawlProxyUrl),
      psnProxyUrl: clean(DEFAULT_LIVE_CONFIG.psnProxyUrl),
      psnOnlineId: DEFAULT_LIVE_CONFIG.psnOnlineId
    };
  }

  let lsBrawl = "";
  let lsPsn = "";
  let lsId = "";
  try {
    lsBrawl = localStorage.getItem(LS_KEY_BRAWL_PROXY) || "";
    lsPsn = localStorage.getItem(LS_KEY_PSN_PROXY) || "";
    lsId = localStorage.getItem(LS_KEY_PSN_ONLINE_ID) || "";
  } catch (_) {}

  return {
    brawlProxyUrl: clean(lsBrawl || DEFAULT_LIVE_CONFIG.brawlProxyUrl),
    psnProxyUrl: clean(lsPsn || DEFAULT_LIVE_CONFIG.psnProxyUrl),
    psnOnlineId: (lsId || DEFAULT_LIVE_CONFIG.psnOnlineId || "").trim()
  };
}

export function saveLiveSyncSettings({ brawlProxyUrl, psnProxyUrl, psnOnlineId } = {}) {
  if (!isOwnerAuthorized()) {
    throw new Error("Изменение настроек и ссылок доступно только владельцу сайта.");
  }
  try {
    if (brawlProxyUrl !== undefined) localStorage.setItem(LS_KEY_BRAWL_PROXY, String(brawlProxyUrl).trim().replace(/\/+$/, ""));
    if (psnProxyUrl !== undefined) localStorage.setItem(LS_KEY_PSN_PROXY, String(psnProxyUrl).trim().replace(/\/+$/, ""));
    if (psnOnlineId !== undefined) localStorage.setItem(LS_KEY_PSN_ONLINE_ID, String(psnOnlineId).trim());
  } catch (_) {}
  return getLiveSyncSettings();
}
