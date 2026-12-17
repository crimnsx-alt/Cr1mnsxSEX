/**
 * PlayStation®5 System Software Shell — Master Application Controller
 * 1:1 PS5 OS Architecture:
 * - Top System Bar (Games | Media, Search, Settings, Language RU/EN, Profile, Clock)
 * - Top-Aligned Game Ribbon (70px -> 118px active expansion + adjacent bottom label)
 * - Welcome Hub Bento Grid (Friends, Store, Accessibility, 3D SVG Trophies, Battery Rings, SSD Storage)
 * - Explore View & Game Home Hero -> Level 1 Game Hub (16:9 Activity Cards, News, Trophies)
 * - Control Center (PS Button / Space), Search (/), Settings, Live PSN & Brawl Telemetry
 */

import {
  uiStrings,
  welcomeHubFriends,
  ribbonCatalog,
  settingsSections,
  controlCenterItems,
  searchCatalog,
  defaultProfileTelemetry
} from "./data.js?v=20261202_tw";
import { FriendsService, PRESET_AVATARS, escapeHtml } from "./friends-service.js";
import { psnService } from "./psn-service.js?v=20261201_tg_sync";
import { SoundEngine } from "./sound.js";
import { PS5Icons } from "./icons.js?v=20261202_tw";
import { PS5ParticleEngine } from "./particles.js?v=20261126_eco_m1";
import { twitchService } from "./twitch-service.js?v=20261125_fast_v2";
import { youtubeService } from "./youtube-service.js?v=20261125_fast_v2";
import { brawlService } from "./brawl-service.js?v=20261201_tg_sync";
import { getLiveSyncSettings } from "./live-sync-config.js";
import {
  isOwnerAuthorized,
  verifyOwnerSecret,
  lockOwnerSession,
  getVerifiedOwnerSecret
} from "./owner-auth.js";

// ============================================================
// State
// ============================================================
const state = {
  lang: "ru", // "ru" | "en"
  category: "games", // "games" | "media"
  activeId: "welcome",
  isControlCenterOpen: false,
  particlesEnabled: true,
  settingsSection: "accounts",
  bgFlip: false,
  isMicMuted: false,
  widgetPreset: "default",
  trophyFilter: "all",
  trophySearch: "",
  mediaGalleryFilter: "all",
  activeGameDetailId: null,
  activityCarouselIdx: 0,
  achvFilter: "all",
  achvSearch: "",
  achvScope: "all",
  achvLimit: 60
};

const $ = (sel) => document.querySelector(sel);
let particleEngine = null;

// ============================================================
// Helpers
// ============================================================
function t(objOrVal) {
  if (objOrVal && typeof objOrVal === "object" && ("ru" in objOrVal || "en" in objOrVal)) {
    return objOrVal[state.lang] ?? objOrVal.ru ?? objOrVal.en;
  }
  return objOrVal ?? "";
}

function S(key) {
  return uiStrings[state.lang]?.[key] ?? uiStrings.ru[key] ?? key;
}

function getCurrentList() {
  return ribbonCatalog[state.category] || ribbonCatalog.games;
}

function getActiveItem() {
  const list = getCurrentList();
  return list.find((it) => it.id === state.activeId) || list[0];
}

// ============================================================
// Static SVG Icon Hydration (Zero Emojis)
// ============================================================
function hydrateStaticIcons() {
  if ($("#iconPSBtn")) $("#iconPSBtn").innerHTML = PS5Icons.psLogo;
  if ($("#iconEditWidgetsGlyph")) $("#iconEditWidgetsGlyph").innerHTML = PS5Icons.gamepadSquare;
  $("#iconSearchBtn").innerHTML = PS5Icons.search;
  $("#iconSettingsBtn").innerHTML = PS5Icons.settings;
  $("#iconProfileAvatar").innerHTML = `<div class="ps5-topbar-avatar-circle" style="width:100%; height:100%; border-radius:50%; background:linear-gradient(135deg, #0284c7, #1e3a8a); display:flex; align-items:center; justify-content:center; color:#ffffff;">${PS5Icons.profile}</div>`;
  $("#iconChevronLeft").innerHTML = PS5Icons.chevronLeft;
  if ($("#iconChevronRight")) $("#iconChevronRight").innerHTML = PS5Icons.chevronRight;

  $("#iconFriendsHeader").innerHTML = PS5Icons.gamebase;
  $("#iconStoreMini").innerHTML = PS5Icons.psStoreBag;
  $("#iconAccHeader").innerHTML = PS5Icons.accessibility;
  $("#iconAccEmblem").innerHTML = PS5Icons.accessibilityEmblem;
  $("#iconTrophyHeader").innerHTML = PS5Icons.trophy;
  if ($("#iconStorageHeader")) $("#iconStorageHeader").innerHTML = PS5Icons.storage;
  if ($("#iconTpHeader")) $("#iconTpHeader").innerHTML = PS5Icons.trophy;

  $("#cupPlat").innerHTML = PS5Icons.trophyCup3D("platinum");
  $("#cupGold").innerHTML = PS5Icons.trophyCup3D("gold");
  $("#cupSilver").innerHTML = PS5Icons.trophyCup3D("silver");
  $("#cupBronze").innerHTML = PS5Icons.trophyCup3D("bronze");
  $("#iconLevelCrest").innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#7c2d12" stroke="#f97316" stroke-width="1.6"/><path d="M8 7.5h8v3.2c0 2.2-1.8 4-4 4s-4-1.8-4-4V7.5zm2.5 8h3v2h-3v-2z" fill="#fdba74"/></svg>`;

  $("#iconOptionsDots").innerHTML = PS5Icons.dots;
  $("#iconHeroTrophy").innerHTML = PS5Icons.trophy;
  $("#iconSearchModal").innerHTML = PS5Icons.search;

  $("#ctxIconInfo").innerHTML = PS5Icons.info;
  $("#ctxIconShare").innerHTML = PS5Icons.share;
  $("#ctxIconStar").innerHTML = PS5Icons.star;

  // Store & Wishlist card visual backgrounds
  $("#welcomeStoreCardBg").style.backgroundImage = `url('${PS5Icons.makeSceneArt("store")}')`;
  $("#welcomeWishlistBg").style.backgroundImage = `url('${PS5Icons.makeSceneArt("wishlist")}')`;
  if ($("#welcomeMediaCardBg")) {
    $("#welcomeMediaCardBg").style.backgroundImage = `url('${PS5Icons.makeSceneArt("media-slot")}')`;
  }
  if ($("#welcomePsPlusCardBg")) {
    $("#welcomePsPlusCardBg").style.backgroundImage = `url('${PS5Icons.makeSceneArt("psplus")}')`;
  }

  renderWelcomeFriends();
  renderWelcomeWishlist();
  updateNetworkWidgetStatus();
  renderWelcomeBatteryRings();
  renderControllerHints();
}

let selectedAvatarId = PRESET_AVATARS[0].id;

async function renderWelcomeFriends() {
  const container = $("#welcomeFriendsContent");
  if (!container) return;

  const friends = await FriendsService.getConfirmedFriends();
  const countBadge = $("#lblFriendsCount");
  if (countBadge) {
    countBadge.textContent = friends.length.toString();
  }

  // Update pending request badge if user has one
  const myReq = FriendsService.getMyRequest();
  const reqBadge = $("#reqPendingBadge");
  if (reqBadge) {
    if (myReq && myReq.status === "pending") {
      reqBadge.hidden = false;
      reqBadge.textContent = "1";
    } else {
      reqBadge.hidden = true;
    }
  }

  if (!friends || friends.length === 0) {
    container.innerHTML = `
      <div class="ps5-friends-empty">
        <div class="ps5-fe-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
          </svg>
        </div>
        <p class="ps5-fe-title">Здесь пока нет друзей</p>
        <p class="ps5-fe-desc">Добавь свой первый контакт и играйте вместе</p>
        <button type="button" class="ps5-btn-empty-add" id="btnEmptyAddFriend">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
          <span>Добавить друга</span>
        </button>
      </div>
    `;
    const btnEmpty = $("#btnEmptyAddFriend");
    if (btnEmpty) {
      btnEmpty.onclick = (e) => {
        e.stopPropagation();
        openAddFriendModal();
      };
    }
    return;
  }

  // Render confirmed friends chips
  container.innerHTML = `
    <div class="ps5-friends-avatars">
      ${friends.map((f) => {
        const av = PRESET_AVATARS.find((a) => a.id === f.avatar) || PRESET_AVATARS[0];
        const hasSocials = f.consent_public_contacts && (f.steam || f.telegram || f.vk || f.discord || f.psnId);
        return `
          <div class="ps5-friend-chip" data-id="${f.id}" tabindex="0" role="button" title="${escapeHtml(f.displayName)} (@${escapeHtml(f.nickname)})">
            <div class="ps5-friend-avatar-item" style="background: ${av.bg};">
              <span>${av.icon}</span>
              <span class="ps5-friend-avatar-dot"></span>
            </div>
            <div class="ps5-friend-meta">
              <div class="ps5-friend-name-row">
                <span class="ps5-friend-name">${escapeHtml(f.displayName)}</span>
                <span class="ps5-friend-handle">@${escapeHtml(f.nickname)}</span>
              </div>
              <span class="ps5-friend-game">${escapeHtml(f.currentGame || "PlayStation®5")}</span>
            </div>
            ${hasSocials ? `
              <div class="ps5-friend-socials-badge" title="Есть подтвержденные контакты">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12c0 4.28 2.69 7.93 6.46 9.35l2.42-3.48A4.974 4.974 0 0 1 10 15c0-.62.12-1.22.33-1.77L7.4 11.2a2.49 2.49 0 0 1-1.4.42c-1.38 0-2.5-1.12-2.5-2.5S4.62 6.62 6 6.62s2.5 1.12 2.5 2.5c0 .32-.06.63-.18.91l2.94 2.1c.45-.18.94-.28 1.46-.28.47 0 .91.08 1.33.23l2.84-4.08A4.983 4.983 0 0 1 17 5c2.76 0 5 2.24 5 5s-2.24 5-5 5c-.75 0-1.46-.17-2.1-.47l-3.32 4.77C11.72 19.34 11.86 19.38 12 19.38c4.07 0 7.38-3.31 7.38-7.38S16.07 2 12 2z"/></svg>
              </div>
            ` : ""}
          </div>
        `;
      }).join("")}
    </div>
  `;

  // Click on a friend chip opens their public profile popup
  container.querySelectorAll(".ps5-friend-chip").forEach((chip) => {
    chip.onclick = (e) => {
      e.stopPropagation();
      const fid = chip.dataset.id;
      const fr = friends.find((item) => item.id === fid);
      if (fr) openFriendProfileModal(fr);
    };
  });
}

// ============================================================
// PATTERN 1: Dynamic Ambient Glow Palette Engine
// ============================================================
const AMBIENT_THEMES = {
  welcome: { primary: "#0070d1", secondary: "#38bdf8", ambientA: "rgba(0, 112, 209, 0.28)", ambientB: "rgba(56, 189, 248, 0.16)" },
  store: { primary: "#00439c", secondary: "#0070d1", ambientA: "rgba(0, 67, 156, 0.30)", ambientB: "rgba(0, 112, 209, 0.18)" },
  "brawl-stars": { primary: "#eab308", secondary: "#38bdf8", ambientA: "rgba(234, 179, 8, 0.28)", ambientB: "rgba(249, 115, 22, 0.16)" },
  "gta-vc": { primary: "#f43f5e", secondary: "#06b6d4", ambientA: "rgba(244, 63, 94, 0.30)", ambientB: "rgba(6, 182, 212, 0.18)" },
  "gta-v": { primary: "#16a34a", secondary: "#f59e0b", ambientA: "rgba(22, 163, 74, 0.28)", ambientB: "rgba(245, 158, 11, 0.18)" },
  "nfs-u2": { primary: "#06b6d4", secondary: "#8b5cf6", ambientA: "rgba(6, 182, 212, 0.30)", ambientB: "rgba(139, 92, 246, 0.22)" },
  simpsons: { primary: "#eab308", secondary: "#3b82f6", ambientA: "rgba(234, 179, 8, 0.28)", ambientB: "rgba(59, 130, 246, 0.18)" },
  "doom-classic": { primary: "#dc2626", secondary: "#ea580c", ambientA: "rgba(220, 38, 38, 0.32)", ambientB: "rgba(234, 88, 12, 0.22)" },
  library: { primary: "#6366f1", secondary: "#38bdf8", ambientA: "rgba(99, 102, 241, 0.28)", ambientB: "rgba(56, 189, 248, 0.18)" },
  "media-gallery": { primary: "#06b6d4", secondary: "#3b82f6", ambientA: "rgba(6, 182, 212, 0.28)", ambientB: "rgba(59, 130, 246, 0.18)" },
  youtube: { primary: "#ff164a", secondary: "#f43f5e", ambientA: "rgba(255, 22, 74, 0.28)", ambientB: "rgba(244, 63, 94, 0.16)" },
  twitch: { primary: "#9146ff", secondary: "#a855f7", ambientA: "rgba(145, 70, 255, 0.30)", ambientB: "rgba(168, 85, 247, 0.18)" }
};

function updateAmbientGlowTheme(tileId) {
  const theme = AMBIENT_THEMES[tileId] || AMBIENT_THEMES.welcome;
  const root = document.documentElement;
  root.style.setProperty("--scene-primary", theme.primary);
  root.style.setProperty("--scene-secondary", theme.secondary);
  root.style.setProperty("--scene-ambient-a", theme.ambientA);
  root.style.setProperty("--scene-ambient-b", theme.ambientB);
}

const _activeCrossfadeAnims = new WeakMap();
function triggerContentCrossfade() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const targets = [
    document.getElementById("ps5WelcomeView"),
    document.getElementById("ps5ExploreView"),
    document.getElementById("ps5GameHeroView"),
    document.getElementById("ps5TwitchView"),
    document.getElementById("ps5YoutubeView"),
    document.getElementById("ps5BrawlStarsView")
  ].filter((el) => el && !el.hidden);

  targets.forEach((el) => {
    const prevAnim = _activeCrossfadeAnims.get(el);
    if (prevAnim) prevAnim.cancel();
    if (typeof el.animate === "function") {
      const anim = el.animate(
        [
          { opacity: 0.08, transform: "translate3d(0, 12px, 0) scale(0.994)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }
        ],
        {
          duration: 360,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "both"
        }
      );
      _activeCrossfadeAnims.set(el, anim);
      anim.onfinish = () => {
        if (_activeCrossfadeAnims.get(el) === anim) {
          anim.cancel();
          _activeCrossfadeAnims.delete(el);
        }
      };
    }
  });
}

// ============================================================
// PATTERN 2: Floating Tabs Slider (Framer layoutId Pill)
// ============================================================
function updateNavTabIndicator() {
  const nav = document.querySelector(".ps5-nav-tabs");
  const activeTab = nav?.querySelector(".ps5-tab.is-active");
  const indicator = document.getElementById("navTabIndicator");
  if (!nav || !activeTab || !indicator) return;

  const navRect = nav.getBoundingClientRect();
  const tabRect = activeTab.getBoundingClientRect();
  const left = tabRect.left - navRect.left;
  const width = tabRect.width;

  indicator.style.transform = `translateX(${left}px)`;
  indicator.style.width = `${width}px`;
}

function updateTrophyFilterIndicator() {
  const container = document.getElementById("tcFilterPills");
  const activePill = container?.querySelector(".tc-filter-pill.is-active");
  const indicator = document.getElementById("tcPillIndicator");
  if (!container || !activePill || !indicator) return;

  const contRect = container.getBoundingClientRect();
  const pillRect = activePill.getBoundingClientRect();
  const left = pillRect.left - contRect.left;
  const width = pillRect.width;

  indicator.style.transform = `translateX(${left}px)`;
  indicator.style.width = `${width}px`;
}

// ============================================================
// PATTERN 7: Mobile Touch Gestures (Swipe Nav & Vaul Drawer)
// ============================================================
function initMobileTouchGestures() {
  let startX = 0;
  let startY = 0;
  let startTime = 0;

  window.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length === 0) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startTime = performance.now();
  }, { passive: true });

  window.addEventListener("touchend", (e) => {
    if (!e.changedTouches || e.changedTouches.length === 0) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const dx = endX - startX;
    const dy = endY - startY;
    const dt = performance.now() - startTime;

    if (dt > 600) return;

    // Horizontal Swipe on Ribbon / Stage
    if (Math.abs(dx) > 50 && Math.abs(dy) < 60) {
      const list = getCurrentList();
      const idx = list.findIndex((it) => it.id === state.activeId);
      if (idx !== -1) {
        if (dx < 0) {
          const next = list[(idx + 1) % list.length];
          selectTile(next.id, true);
        } else {
          const prev = list[(idx - 1 + list.length) % list.length];
          selectTile(prev.id, true);
        }
      }
      return;
    }

    // Vertical Swipe: Swipe up from bottom edge opens Control Center
    if (dy < -65 && startY > window.innerHeight - 120 && !state.isControlCenterOpen) {
      toggleControlCenter();
      return;
    }

    // Swipe down while Control Center is open closes it
    if (dy > 65 && state.isControlCenterOpen) {
      closeControlCenter();
      return;
    }
  }, { passive: true });
}

// ============================================================
// ELITE UI MASTER: NumberFlow Odometer & Spring Animations
// ============================================================
function animateNumberFlow(element, targetValue, options = {}) {
  if (!element) return;
  const target = Number(targetValue) || 0;
  const duration = options.duration || 950;
  const prefix = options.prefix || "";
  const suffix = options.suffix || "";
  const formatter = options.formatter;

  const prev = typeof element._numFlowVal === "number" ? element._numFlowVal : null;
  element._numFlowVal = target;

  if (prev === null || prev === target) {
    element.textContent = formatter ? formatter(target) : `${prefix}${target.toLocaleString()}${suffix}`;
    return;
  }

  const startVal = prev;
  const startTime = performance.now();

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    // Framer spring-like exponential deceleration:
    const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
    const curr = Math.round(startVal + (target - startVal) * ease);

    element.textContent = formatter ? formatter(curr) : `${prefix}${curr.toLocaleString()}${suffix}`;

    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      element.textContent = formatter ? formatter(target) : `${prefix}${target.toLocaleString()}${suffix}`;
    }
  }

  requestAnimationFrame(step);
}

// ============================================================
// ELITE UI MASTER: 21st.dev Spotlight & Subtle 3D Tilt Suite
// ============================================================
function initSpotlightAndTilt() {
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (isTouch || reducedMotion) return;

  const selector = ".ps5-widget, .ps5-welcome-featured-game, .tc-recent-card, .ps5-hero-trophy-card, .series-ep-card, .series-cast-card, .series-photo-card, .series-hero-card, .brawler-grid-card, .brawl-spotlight-inner, .brawl-battle-card, .yt-in-card, .twitch-in-card, .yt-series-drawer-spotlight, .lib-card-poster, .lib-card-list-item";
  document.querySelectorAll(selector).forEach((card) => {
    if (!card.classList.contains("tilt-card")) {
      card.classList.add("tilt-card");
      let rect = null;
      let rafPending = false;
      let lastX = 0;
      let lastY = 0;

      const isLargeCard = card.classList.contains("brawl-spotlight-inner") || card.classList.contains("series-hero-card");
      const maxTilt = isLargeCard ? 2.0 : 4.2;

      card.addEventListener("mouseenter", () => {
        rect = card.getBoundingClientRect();
        card.classList.add("is-tilting");
      }, { passive: true });

      card.addEventListener("mousemove", (e) => {
        lastX = e.clientX;
        lastY = e.clientY;
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          if (!rect || rect.width === 0) rect = card.getBoundingClientRect();
          const x = lastX - rect.left;
          const y = lastY - rect.top;

          card.style.setProperty("--mouse-x", `${x.toFixed(1)}px`);
          card.style.setProperty("--mouse-y", `${y.toFixed(1)}px`);

          const centerX = rect.width / 2 || 1;
          const centerY = rect.height / 2 || 1;
          const rotateX = (((y - centerY) / centerY) * -maxTilt);
          const rotateY = (((x - centerX) / centerX) * maxTilt);

          card.style.transform = `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translate3d(0, -4px, 0) scale3d(1.012, 1.012, 1.012)`;
        });
      }, { passive: true });

      card.addEventListener("mouseleave", () => {
        rafPending = false;
        rect = null;
        card.classList.remove("is-tilting");
        card.style.transform = "";
      }, { passive: true });
    }
  });

  // Magnetic Pull on Main Action Buttons (3-5px attraction) with RAF and cached rect
  const magneticButtons = document.querySelectorAll(".ps5-btn-play, .btn-primary, .ps5-top-tips-btn, #btnContinuePlaying, .series-action-btn, .yt-mode-tab, .series-filter-pill, .series-ep-btn, .twitch-cb-btn, .youtube-cb-btn, .yt-in-btn-series-spotlight, .showcase-hero-play-btn");
  magneticButtons.forEach((btn) => {
    if (!btn._hasMagnet) {
      btn._hasMagnet = true;
      let btnRect = null;
      let rafPending = false;
      let lastX = 0;
      let lastY = 0;

      btn.addEventListener("mouseenter", () => {
        btnRect = btn.getBoundingClientRect();
        btn.classList.add("is-magnet-active");
      }, { passive: true });

      btn.addEventListener("mousemove", (e) => {
        lastX = e.clientX;
        lastY = e.clientY;
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          if (!btnRect || btnRect.width === 0) btnRect = btn.getBoundingClientRect();
          const x = lastX - (btnRect.left + btnRect.width / 2);
          const y = lastY - (btnRect.top + btnRect.height / 2);
          btn.style.transform = `translate3d(${(x * 0.14).toFixed(1)}px, ${(y * 0.14).toFixed(1)}px, 0) scale(1.025)`;
        });
      }, { passive: true });

      btn.addEventListener("mouseleave", () => {
        rafPending = false;
        btnRect = null;
        btn.classList.remove("is-magnet-active");
        btn.style.transform = "";
      }, { passive: true });
    }
  });
}
window.initSpotlightAndTilt = initSpotlightAndTilt;

function initScrollReveal() {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        }
      });
    },
    {
      threshold: 0.01,
      rootMargin: "120px 260px 120px 260px"
    }
  );

  const targets = document.querySelectorAll(".ps5-widget, .ps5-media-card, .ps5-hero-trophy-card, .ps5-scroll-reveal");
  targets.forEach((el, idx) => {
    el.classList.add("ps5-scroll-reveal");
    el.style.setProperty("--reveal-index", idx % 6);
    observer.observe(el);
  });

  // Safety guarantee: ensure horizontally-scrolled Bento widgets never remain invisible
  setTimeout(() => {
    targets.forEach((el) => el.classList.add("is-revealed"));
  }, 450);
}

function initDynamicTopbar() {
  const topbar = document.querySelector(".ps5-topbar");
  if (!topbar) return;

  let ticking = false;
  const handleScroll = (scroller) => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = scroller ? scroller.scrollTop : window.scrollY;
      topbar.classList.toggle("scrolled", y > 10);
      ticking = false;
    });
  };

  window.addEventListener("scroll", () => handleScroll(null), { passive: true });
  document.getElementById("viewportStage")?.addEventListener("scroll", (e) => handleScroll(e.target), { passive: true });
  document.getElementById("ps5WelcomeView")?.addEventListener("scroll", (e) => handleScroll(e.target), { passive: true });
}

function initSpotlightCards() {
  initSpotlightAndTilt();
}

function renderWelcomeBatteryRings() {
  const box = $("#welcomeBatteryRings");
  if (!box) return;
  const devices = [
    { label: "DualSense 1", pct: 86, bars: 3, colorClass: "ps5-ring-progress--green", stroke: "#22c55e", icon: PS5Icons.dualsenseSilhouette },
    { label: "DualSense 2", pct: 32, bars: 2, colorClass: "ps5-ring-progress--amber", stroke: "#f59e0b", icon: PS5Icons.dualsenseSilhouette },
    { label: "PULSE 3D", pct: 91, bars: 3, colorClass: "ps5-ring-progress--blue", stroke: "#38bdf8", icon: PS5Icons.earbudsSilhouette }
  ];
  const circumference = 2 * Math.PI * 31; // 194.78

  box.innerHTML = devices
    .map((d) => {
      const offset = (circumference * (1 - d.pct / 100)).toFixed(1);
      return `
        <div class="ps5-battery-card" title="${d.label}: ${d.pct}%">
          <div class="ps5-battery-ring-item">
            <svg class="ps5-ring-svg" viewBox="0 0 72 72">
              <circle cx="36" cy="36" r="31" class="ps5-ring-bg" />
              <circle cx="36" cy="36" r="31" class="ps5-ring-track" />
              <circle cx="36" cy="36" r="31" class="ps5-ring-progress ${d.colorClass}"
                style="stroke: ${d.stroke};"
                stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${circumference.toFixed(1)}"
                data-target-offset="${offset}" />
            </svg>
            <div class="ps5-ring-inner">
              <span class="ps5-ring-pct">${d.pct}%</span>
              <span class="ps5-ring-icon-slot">${d.icon}</span>
            </div>
          </div>
          <span class="ps5-battery-dev-label">${d.label}</span>
        </div>
      `;
    })
    .join("");

  // Staggered sweep animation
  requestAnimationFrame(() => {
    const rings = box.querySelectorAll(".ps5-ring-progress");
    rings.forEach((ring, idx) => {
      setTimeout(() => {
        const target = ring.getAttribute("data-target-offset");
        if (target) ring.style.strokeDashoffset = target;
      }, 60 + idx * 100);
    });
  });
}

function renderControllerHints() {
  const el = $("#ps5ControllerHints");
  if (!el) return;
  const isRu = state.lang === "ru";
  el.innerHTML = `
    <div class="hints-group">
      <span class="c-hint hint-item" data-action="nav" title="Стрелки влево/вправо"><span class="hint-key">←</span><span class="hint-key">→</span> ${isRu ? "Навигация" : "Navigate"}</span>
      <span class="c-hint hint-item" data-action="select" title="Нажмите для выбора/запуска"><kbd class="c-glyph">${PS5Icons.gamepadCross}</kbd> <span class="hint-key">Enter</span> ${S("hintSelect")}</span>
      <span class="c-hint hint-item" data-action="cc" title="Центр управления"><kbd class="c-glyph">PS</kbd> <span class="hint-key">Space</span> ${S("hintCC")}</span>
      <span class="c-hint hint-item" data-action="search" title="Поиск"><kbd class="c-glyph">${PS5Icons.gamepadTriangle}</kbd> <span class="hint-key">⌘K</span> ${S("hintSearch")}</span>
      <span class="c-hint hint-item" data-action="tab" title="Вкладка"><span class="hint-key">Tab</span> ${S("hintTab")}</span>
      <span class="c-hint hint-item" data-action="back" title="Назад"><kbd class="c-glyph">${PS5Icons.gamepadCircle}</kbd> <span class="hint-key">Esc</span> ${S("hintBack")}</span>
    </div>
    <span class="spatial-ui-badge">SPATIAL UI // V2.0</span>
  `;
}

// ============================================================
// Background Crossfade Engine (With Safe Fallback & Cache)
// ============================================================
let currentAppliedBgUrl = "";
function setBackground(url, fallbackUrl = "") {
  const bgA = $("#bgLayerA");
  const bgB = $("#bgLayerB");
  if (!url) {
    bgA.classList.remove("is-visible");
    bgB.classList.remove("is-visible");
    currentAppliedBgUrl = "";
    return;
  }
  if (url === currentAppliedBgUrl) return;

  const incoming = state.bgFlip ? bgA : bgB;
  const outgoing = state.bgFlip ? bgB : bgA;
  state.bgFlip = !state.bgFlip;

  const applyUrl = (finalUrl) => {
    currentAppliedBgUrl = finalUrl;
    incoming.style.backgroundImage = `url('${finalUrl}')`;
    incoming.classList.add("is-visible");
    outgoing.classList.remove("is-visible");
  };

  if (url.startsWith("data:")) {
    applyUrl(url);
  } else {
    const probe = new Image();
    probe.decoding = "async";
    probe.onload = () => applyUrl(url);
    probe.onerror = () => applyUrl(fallbackUrl || PS5Icons.makeSceneArt("ps5-eco"));
    probe.src = url;
  }
}

// ============================================================
// Localization & Telemetry Application
// ============================================================
function applyLanguageAndTelemetry() {
  document.documentElement.lang = state.lang;
  $("#btnLangToggle").textContent = state.lang.toUpperCase();

  $("#tabGames").textContent = S("tabGames");
  $("#tabMedia").textContent = S("tabMedia");
  const tipsSpan = $("#btnSberTips")?.querySelector("span");
  if (tipsSpan) {
    tipsSpan.textContent = state.lang === "ru" ? "Донат" : "Donate";
  }
  if ($("#btnSberTips")) {
    $("#btnSberTips").title = state.lang === "ru" ? "DonationAlerts · Поддержать автора" : "DonationAlerts · Support Project";
  }
  $("#lblOnlineFriends").textContent = S("onlineFriends");
  $("#lblAccessibility").textContent = S("accessibility");
  $("#lblAccessibilityDesc").textContent = S("accessibilityDesc");
  $("#lblTrophies").textContent = S("trophies");
  $("#lblStoreShowcaseTitle").textContent = S("storeFeaturedTitle");
  $("#lblStoreShowcaseSub").textContent = S("storeFeaturedSub");
  if ($("#lblConsoleStorage")) $("#lblConsoleStorage").textContent = S("consoleStorage");
  if ($("#lblStorageFree")) $("#lblStorageFree").textContent = S("storageFreeHint");
  if ($("#lblWishlistTitle")) $("#lblWishlistTitle").textContent = S("wishlistTitle");
  const wlItems = getWishlistItems();
  if ($("#lblWishlistCount")) $("#lblWishlistCount").textContent = formatGamePlural(wlItems.length, state.lang === "ru");
  if ($("#lblWishlistHint")) $("#lblWishlistHint").textContent = S("wishlistDiscountHint");
  if ($("#lblTrophyProgressTitle")) $("#lblTrophyProgressTitle").textContent = S("trophyProgressTitle");
  const libTitleEl = document.querySelector(".lib-main-title");
  if (libTitleEl) {
    libTitleEl.innerHTML = `${state.lang === "ru" ? "Библиотека игр" : "Game Library"} <span style="font-size: 18px; color: rgba(255, 255, 255, 0.5); font-weight: 500; margin-left: 8px;">(${playableGames.length})</span>`;
  }
  $("#lblFriendActivityTitle").textContent = S("friendActivityTitle");
  $("#lblCcCurrentTag").textContent = S("ccCurrentTag");
  $("#ccBtnResume").textContent = S("ccResumeBtn");
  $("#lblCcNetworkTag").textContent = S("ccNetworkTag");
  $("#lblCcNetworkSub").textContent = S("ccNetworkSub");
  $("#ccBtnProfile").textContent = S("ccProfileBtn");
  $("#searchInput").placeholder = S("searchPlaceholder");
  $("#lblSettingsTag").textContent = S("settingsTag");
  $("#lblSettingsTitle").textContent = S("settingsTitle");
  if ($("#lblEditWidgets")) $("#lblEditWidgets").textContent = S("editWidgets");

  // System PS5 & Live Brawl Profile Telemetry into Welcome Hub Trophies Card
  const prof = psnService.profile;
  const summary = typeof psnService.getAggregatedSummary === "function" ? psnService.getAggregatedSummary() : null;
  const total = summary ? summary.totalTrophies : defaultProfileTelemetry.totalTrophies;
  const pct = summary ? summary.levelProgress : defaultProfileTelemetry.progressPct;
  const plat = summary ? summary.platinum : defaultProfileTelemetry.trophies.platinum;
  const gold = summary ? summary.gold : defaultProfileTelemetry.trophies.gold;
  const silver = summary ? summary.silver : defaultProfileTelemetry.trophies.silver;
  const bronze = summary ? summary.bronze : defaultProfileTelemetry.trophies.bronze;

  animateNumberFlow($("#ps5TrophiesTotal"), total, { prefix: `${S("totalPrefix")}: ` });
  animateNumberFlow($("#ps5CountPlat"), plat);
  animateNumberFlow($("#ps5CountGold"), gold);
  animateNumberFlow($("#ps5CountSilver"), silver);
  animateNumberFlow($("#ps5CountBronze"), bronze);

  if (summary?.psnLinked && summary?.trophyLevel) {
    animateNumberFlow($("#ps5TrophyLevel"), summary.trophyLevel, { prefix: `${S("levelPrefix")} ` });
  } else if ($("#ps5TrophyLevel")) {
    const earned = summary?.brawlEarnedCount || 0;
    const totalBrawl = summary?.brawlTotalCount || 0;
    $("#ps5TrophyLevel").textContent = state.lang === "ru"
      ? (totalBrawl ? `Brawl ${earned}/${totalBrawl} · PSN` : "Brawl + PSN")
      : (totalBrawl ? `Brawl ${earned}/${totalBrawl} · PSN` : "Brawl + PSN");
  }
  animateNumberFlow($("#ps5TrophyPct"), pct, { suffix: "%" });
  if ($("#ps5TrophyBarFill")) {
    $("#ps5TrophyBarFill").style.transition = "width 0.85s var(--framer-spring)";
    $("#ps5TrophyBarFill").style.width = `${pct}%`;
  }

  // Profile Identity & Greeting on Welcome Hub
  const onlineId = summary?.onlineId || prof?.onlineId || "Cr1mnsx";
  if ($("#lblWelcomeHeroTitle")) {
    $("#lblWelcomeHeroTitle").textContent = state.lang === "ru" ? `С возвращением, ${onlineId}` : `Welcome back, ${onlineId}`;
  }
  if (prof?.avatarUrl && $("#iconProfileAvatar")) {
    const avatarBtn = $("#btnProfile");
    if (avatarBtn) {
      avatarBtn.title = state.lang === "ru" ? `Профиль ${onlineId}` : `Profile ${onlineId}`;
    }
    const avatarWrap = $("#iconProfileAvatar");
    const existingAvatarImg = avatarWrap.querySelector("img");
    if (!existingAvatarImg || existingAvatarImg.dataset.avatarSrc !== prof.avatarUrl) {
      const img = document.createElement("img");
      img.src = prof.avatarUrl;
      img.dataset.avatarSrc = prof.avatarUrl;
      img.alt = onlineId;
      img.referrerPolicy = "no-referrer";
      img.className = "ps5-topbar-avatar";
      img.addEventListener("error", () => {
        avatarWrap.innerHTML = PS5Icons.avatarSvg;
      }, { once: true });
      avatarWrap.innerHTML = "";
      avatarWrap.appendChild(img);
    }
  }

  renderControllerHints();
  renderRibbon();
  renderActiveView();
  renderControlCenter();
  renderWelcomeWishlist();
  renderWelcomeActivityWidget();
  renderWelcomeTrophyProgressWidget();
  updateNetworkWidgetStatus();
  if ($("#welcomeMediaCardBg")) {
    const latestShot = psnService.getLatestScreenshot?.();
    const mediaBg = latestShot?.imageUrl || PS5Icons.makeSceneArt("media-slot");
    $("#welcomeMediaCardBg").style.backgroundImage = `url('${mediaBg}')`;
  }
  updateClock();
}

// ============================================================
// Top-Aligned Game Ribbon Renderer (Optimized with zero-DOM re-render on tile switch)
// ============================================================
function centerRibbonTile(activeBtn) {
  const wrap = document.querySelector(".ps5-ribbon-wrap");
  if (!wrap || !activeBtn) return;
  const targetLeft = activeBtn.offsetLeft - wrap.clientWidth / 2 + activeBtn.offsetWidth / 2;
  wrap.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
}

function renderRibbon(forceRebuild = false) {
  const ribbonEl = $("#ps5GamesRibbon");
  if (!ribbonEl) return;
  const items = getCurrentList();

  // Fast path: if ribbon already holds the current category tiles, just update classes and scroll
  if (!forceRebuild && ribbonEl.dataset.renderedCat === state.category) {
    const tiles = ribbonEl.querySelectorAll(".ps5-tile");
    if (tiles.length === items.length) {
      tiles.forEach((btn) => {
        const isActive = btn.dataset.tileId === state.activeId;
        btn.classList.toggle("is-active", isActive);
        if (btn.dataset.tileId === "media-gallery") {
          const tileImg = btn.querySelector("img");
          const dynThumb = psnService.getLatestScreenshot?.()?.imageUrl || items.find((i) => i.id === "media-gallery")?.thumb;
          if (tileImg && dynThumb && tileImg.dataset.captureThumb !== dynThumb) {
            tileImg.src = dynThumb;
            tileImg.dataset.captureThumb = dynThumb;
          }
        }
      });
      const activeBtn = ribbonEl.querySelector(`.ps5-tile[data-tile-id="${state.activeId}"]`);
      if (activeBtn) {
        centerRibbonTile(activeBtn);
        if (document.activeElement && document.activeElement.classList.contains("ps5-tile")) {
          activeBtn.focus({ preventScroll: true });
        }
      }
      return;
    }
  }

  // Full DOM build (category switch or initial render)
  ribbonEl.dataset.renderedCat = state.category;
  ribbonEl.innerHTML = "";
  const frag = document.createDocumentFragment();

  items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.tileId = item.id;
    const isActive = item.id === state.activeId;
    btn.className = `ps5-tile${item.isPeekLeft ? " ps5-tile--peek-left" : ""}${isActive ? " is-active" : ""}`;
    btn.setAttribute("aria-label", t(item.title));

    const artClass = item.tileStyle ? `ps5-tile-art ps5-tile-art--${item.tileStyle}` : "ps5-tile-art";
    const artWrap = document.createElement("div");
    artWrap.className = artClass;

    if (item.iconSvg) {
      artWrap.innerHTML = item.iconSvg;
    } else {
      const latestCaptureThumb = item.id === "media-gallery" ? psnService.getLatestScreenshot?.()?.imageUrl : null;
      const safeThumb = latestCaptureThumb || item.thumb || PS5Icons.makeSceneArt("ps5-eco", t(item.title));
      const fb = item.fallbackBg || item.thumb || PS5Icons.makeSceneArt("ps5-eco", t(item.title));
      const img = document.createElement("img");
      img.src = safeThumb;
      if (item.id === "media-gallery") img.dataset.captureThumb = safeThumb;
      img.alt = t(item.title);
      img.loading = idx < 5 ? "eager" : "lazy";
      img.decoding = "async";
      img.addEventListener("error", () => { img.src = fb; }, { once: true });
      artWrap.appendChild(img);
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "ps5-tile-active-label";
    labelSpan.textContent = t(item.title);

    btn.appendChild(artWrap);
    btn.appendChild(labelSpan);

    btn.addEventListener("pointerenter", () => {
      if (state.activeId !== item.id) {
        SoundEngine.focusMove();
      }
    }, { passive: true });

    btn.addEventListener("click", () => {
      if (state.activeId !== item.id) {
        selectTile(item.id, true);
      } else if (item.id === "library") {
        handleAction("modal:library");
      } else if (item.btnAction) {
        handleAction(item.btnAction);
      }
    });

    frag.appendChild(btn);
  });

  ribbonEl.appendChild(frag);

  const activeBtn = ribbonEl.querySelector(".ps5-tile.is-active");
  if (activeBtn) {
    centerRibbonTile(activeBtn);
    if (document.activeElement && document.activeElement.classList.contains("ps5-tile")) {
      activeBtn.focus({ preventScroll: true });
    }
  }
}

function selectTile(tileId, withSound = true) {
  const items = getCurrentList();
  const target = items.find((it) => it.id === tileId);
  if (!target) return;

  if (withSound && state.activeId !== tileId) {
    SoundEngine.navigate();
  }
  state.activeId = tileId;

  updateAmbientGlowTheme(tileId);
  triggerContentCrossfade();

  renderRibbon();
  renderActiveView();
}
window.selectTile = selectTile;
window.switchCategory = switchCategory;

// ============================================================
// View Stage Switcher (Welcome Hub | Explore | Game Home)
// ============================================================
function renderActiveView() {
  const item = getActiveItem();
  if (!item) return;

  const welcomeEl = $("#ps5WelcomeView");
  const exploreEl = $("#ps5ExploreView");
  const heroEl = $("#ps5GameHeroView");
  const twitchEl = $("#ps5TwitchView");
  const youtubeEl = $("#ps5YoutubeView");
  const brawlEl = $("#ps5BrawlStarsView");

  $("#ccCardTitle").textContent = t(item.title);
  $("#ccCardSub").textContent = item.publisher || "PlayStation®5 System Shell";

  document.body.classList.remove("view-welcome", "view-explore", "view-game", "view-twitch", "view-youtube", "view-brawl");
  document.body.classList.add(`view-${item.id === "twitch" ? "twitch" : (item.id === "youtube" ? "youtube" : (item.id === "brawl-stars" ? "brawl" : (item.viewType || "game")))}`);

  if (item.viewType === "welcome") {
    welcomeEl.hidden = false;
    exploreEl.hidden = true;
    heroEl.hidden = true;
    if (twitchEl) twitchEl.hidden = true;
    twitchService.stopInlineStage();
    if (youtubeEl) youtubeEl.hidden = true;
    youtubeService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = true;
    brawlService.stopInlineStage();
    setBackground(item.bg || "assets/bg_monica.jpg");
    initSpotlightAndTilt();
  } else if (item.viewType === "explore") {
    welcomeEl.hidden = true;
    exploreEl.hidden = false;
    heroEl.hidden = true;
    if (twitchEl) twitchEl.hidden = true;
    twitchService.stopInlineStage();
    if (youtubeEl) youtubeEl.hidden = true;
    youtubeService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = true;
    brawlService.stopInlineStage();
    setBackground(item.bg, item.fallbackBg);
    renderExploreView(item);
    initSpotlightAndTilt();
  } else if (item.id === "twitch") {
    welcomeEl.hidden = true;
    exploreEl.hidden = true;
    heroEl.hidden = true;
    if (youtubeEl) youtubeEl.hidden = true;
    youtubeService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = true;
    brawlService.stopInlineStage();
    if (twitchEl) twitchEl.hidden = false;
    setBackground("assets/bg_twitch_squad_gta.jpg", item.fallbackBg);
    twitchService.renderInlineStage();
    initSpotlightAndTilt();
  } else if (item.id === "youtube") {
    welcomeEl.hidden = true;
    exploreEl.hidden = true;
    heroEl.hidden = true;
    if (twitchEl) twitchEl.hidden = true;
    twitchService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = true;
    brawlService.stopInlineStage();
    if (youtubeEl) youtubeEl.hidden = false;
    setBackground(item.bg, item.fallbackBg);
    youtubeService.renderInlineStage();
    initSpotlightAndTilt();
  } else if (item.id === "brawl-stars") {
    welcomeEl.hidden = true;
    exploreEl.hidden = true;
    heroEl.hidden = true;
    if (twitchEl) twitchEl.hidden = true;
    twitchService.stopInlineStage();
    if (youtubeEl) youtubeEl.hidden = true;
    youtubeService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = false;
    setBackground(item.bg || "assets/brawl/brawl_bg.jpg", item.fallbackBg);
    brawlService.renderInlineStage();
    initSpotlightAndTilt();
  } else {
    welcomeEl.hidden = true;
    exploreEl.hidden = true;
    heroEl.hidden = false;
    if (twitchEl) twitchEl.hidden = true;
    twitchService.stopInlineStage();
    if (youtubeEl) youtubeEl.hidden = true;
    youtubeService.stopInlineStage();
    if (brawlEl) brawlEl.hidden = true;
    brawlService.stopInlineStage();
    const mediaBgUrl = item.id === "media-gallery" ? psnService.getLatestScreenshot?.()?.imageUrl : null;
    setBackground(mediaBgUrl || item.bg, item.fallbackBg || item.bg);
    renderGameHeroView(item);
    initSpotlightAndTilt();
  }

  if (particleEngine) {
    if (particleEngine.isOverlayActive() || !document.hasFocus()) {
      particleEngine.stop();
    } else if (state.particlesEnabled) {
      particleEngine.start();
    }
  }
}

function renderExploreView(item) {
  $("#exploreKicker").textContent = t(item.kicker);
  $("#exploreTitle").textContent = t(item.title);
  $("#exploreDesc").textContent = t(item.desc);

  const row = $("#ps5MediaCardsRow");
  row.innerHTML = "";
  (item.cards || []).forEach((c) => {
    const card = document.createElement("article");
    card.className = "ps5-media-card";
    card.tabIndex = 0;
    card.innerHTML = `
      <img src="${c.img}" alt="${t(c.title)}" />
      <div class="ps5-media-card-caption">
        <span class="ps5-media-card-title">${t(c.title)}</span>
        <span class="ps5-media-card-tag">${t(c.tag)}</span>
      </div>
    `;
    card.addEventListener("click", () => handleAction(c.action));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleAction(c.action);
    });
    row.appendChild(card);
  });
}

function renderGameHeroView(item) {
  const heroView = $("#ps5GameHeroView");
  if (heroView) {
    heroView.classList.remove("ps5-hero-anim-in");
    void heroView.offsetWidth;
    heroView.classList.add("ps5-hero-anim-in");
  }

  const pubEl = $("#heroPublisher");
  if (pubEl) {
    pubEl.textContent = item.publisher || "";
    pubEl.hidden = !item.publisher;
  }

  const kickerEl = $("#heroKicker");
  if (kickerEl) {
    const kickerText = t(item.kicker);
    kickerEl.textContent = kickerText || "";
    kickerEl.hidden = !kickerText;
  }

  const titleEl = $("#heroTitle");
  if (titleEl) {
    titleEl.textContent = t(item.title) || "";
  }

  const descEl = $("#heroDesc");
  if (descEl) {
    const descText = t(item.desc);
    descEl.textContent = descText || "";
    descEl.hidden = !descText;
  }

  const primaryBtn = $("#heroBtn");
  if (primaryBtn) {
    const cta = t(item.ctaText) || S("playCta") || "Играть";
    const btnTextEl = $("#heroBtnText");
    if (btnTextEl) btnTextEl.textContent = cta;
    else primaryBtn.textContent = cta;
    primaryBtn.setAttribute("aria-label", `${cta}: ${t(item.title)}`);
    primaryBtn.onclick = () => handleAction(item.btnAction || "launch:gta-vc");
  }

  const secBtn = $("#heroSecondaryBtn");
  if (secBtn) {
    if (item.secText) {
      secBtn.hidden = false;
      const secLabel = t(item.secText);
      const secTextEl = $("#heroSecBtnText");
      if (secTextEl) secTextEl.textContent = secLabel;
      else secBtn.textContent = secLabel;
      secBtn.setAttribute("aria-label", `${secLabel}: ${t(item.title)}`);
      secBtn.onclick = () => {
        if (item.secAction) handleAction(item.secAction);
        else if (item.secLink) window.open(item.secLink, "_blank", "noopener");
        else openLibraryModal();
      };
    } else {
      secBtn.hidden = true;
    }
  }

  const copyBtn = $("#btnCopyGameLink");
  if (copyBtn) {
    copyBtn.onclick = () => {
      const active = item;
      const url = active?.externalUrl || active?.playUrl || window.location.href;
      const title = t(active?.title) || "Проект";
      copyTextFallback(url);
      showToast(state.lang === "ru" ? "Ссылка" : "Link", state.lang === "ru" ? `Ссылка «${title}» скопирована` : `Link "${title}" copied`, PS5Icons.check);
      SoundEngine.confirm();
    };
  }

  // Right-bottom Trophy Summary (or PSN Captures counter on Media Gallery)
  const trophyCard = $("#heroTrophySummary");
  if (trophyCard) {
    if (item.id === "media-gallery") {
      trophyCard.hidden = false;
      const allCaps = psnService.getCaptures?.("all") || [];
      const shots = allCaps.filter((c) => c.type === "screenshot");
      const clips = allCaps.filter((c) => c.type === "video");
      const isPsnCapLinked = Boolean(psnService.capturesMeta?.psnLinked || psnService.profile?.psnLinked);
      $("#heroTrophyLabel").textContent = "PSN Cloud Captures";
      $("#heroTrophyPct").textContent = String(allCaps.length);
      if (allCaps.length > 0) {
        $("#heroTrophyCounts").textContent = state.lang === "ru"
          ? `${shots.length} скрин. · ${clips.length} видео`
          : `${shots.length} shots · ${clips.length} clips`;
      } else {
        $("#heroTrophyCounts").textContent = state.lang === "ru"
          ? (isPsnCapLinked ? "PSN подключён · 0 в облаке" : "ожидает NPSSO")
          : (isPsnCapLinked ? "PSN linked · 0 in cloud" : "awaiting NPSSO");
      }
      $("#heroTrophyBar").style.width = allCaps.length > 0 ? "100%" : "0%";
      trophyCard.setAttribute("aria-label", state.lang === "ru" ? "Открыть галерею скриншотов PSN" : "Open PSN Captures Gallery");
    } else if (item.trophies) {
      trophyCard.hidden = false;
      const tr = item.trophies;
      const totalTr = (tr.platinum || 0) + (tr.gold || 0) + (tr.silver || 0) + (tr.bronze || 0);
      const pct = item.progressPct ?? 100;
      $("#heroTrophyLabel").textContent = item.playTime || S("trophies") || "Призы";
      $("#heroTrophyPct").textContent = `${pct}%`;
      $("#heroTrophyCounts").textContent = `${totalTr} ${S("trophies").toLowerCase()}`;
      $("#heroTrophyBar").style.width = `${pct}%`;
      trophyCard.setAttribute("aria-label", state.lang === "ru" ? "Прогресс трофеев" : "Trophy Progress");
    } else {
      trophyCard.hidden = true;
    }
  }

  renderHeroCapturesStrip(item);
}

function formatCaptureDate(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(state.lang === "ru" ? "ru-RU" : "en-US", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).format(new Date(iso));
  } catch (_) {
    return String(iso).slice(0, 10);
  }
}

function renderHeroCapturesStrip(item) {
  const strip = $("#heroCapturesStrip");
  if (!strip) return;
  if (!item || item.id !== "media-gallery") {
    strip.hidden = true;
    strip.innerHTML = "";
    return;
  }

  const isRu = state.lang === "ru";
  const captures = psnService.getCaptures?.("all") || [];
  const isPsnCapLinked = Boolean(psnService.capturesMeta?.psnLinked || psnService.profile?.psnLinked);
  strip.hidden = false;

  if (captures.length === 0) {
    strip.innerHTML = `
      <div class="ps5-hc-empty">
        <div class="ps5-hc-empty-info">
          <span class="ps5-hc-dot"></span>
          <div>
            <div class="ps5-hc-empty-title">${isRu ? "Автосинхронизация скриншотов и видео PS5" : "PS5 Screenshots & Video Auto-Sync"}</div>
            <div class="ps5-hc-empty-sub">${isRu
              ? (isPsnCapLinked
                  ? "PSN подключён (в облаке Sony пока 0 снимков за последние 14 дней). Включите «Автоотправка» на PS5 и сделайте скрин/клип до 3 мин, либо загрузите файлы вручную."
                  : "Включите «Автоотправка» клипов на PS5 и укажите актуальный PSN_NPSSO для автопоявления снимков во вкладке Медиа.")
              : (isPsnCapLinked
                  ? "PSN is linked (0 captures currently on Sony cloud in the last 14 days). Enable PS5 Auto-Upload and capture a shot/clip (<3 min), or upload files directly."
                  : "Enable PS5 Auto-Upload and configure an active PSN_NPSSO secret to stream your screenshots here automatically.")}</div>
          </div>
        </div>
        <div class="ps5-hc-empty-actions">
          <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnHeroSyncPsnCaptures">${isRu ? "Открыть галерею" : "Open Gallery"}</button>
          <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnHeroRefreshCaptures">${isRu ? "Обновить" : "Refresh"}</button>
        </div>
      </div>
    `;
    $("#btnHeroSyncPsnCaptures")?.addEventListener("click", () => openMediaGalleryModal());
    $("#btnHeroRefreshCaptures")?.addEventListener("click", async () => {
      await psnService.loadCaptures({ silent: false });
      showToast("PSN Captures", isRu ? "Статус галереи обновлён" : "Gallery status refreshed", PS5Icons.star);
    });
    return;
  }

  const recent = captures.slice(0, 6);
  strip.innerHTML = `
    <div class="ps5-hc-header">
      <div class="ps5-hc-title-wrap">
        <span class="ps5-hc-live-pill">PSN CLOUD · AUTO</span>
        <span class="ps5-hc-title">${isRu ? `Ваши снимки PlayStation Network (${captures.length})` : `Your PlayStation Network Captures (${captures.length})`}</span>
      </div>
      <div class="ps5-hc-header-actions">
        <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnHeroRefreshCaptures">${isRu ? "Обновить" : "Refresh"}</button>
        <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnHeroOpenAllCaptures">${isRu ? "Вся галерея" : "View All"}</button>
      </div>
    </div>
    <div class="ps5-hc-grid">
      ${recent.map((cap, idx) => `
        <button type="button" class="ps5-hc-card" data-hc-idx="${idx}" title="${escapeHtml(cap.title)} · ${escapeHtml(cap.gameTitle)}">
          ${cap.type === "video" && (!cap.imageUrl || /\.(mp4|webm)$/i.test(cap.imageUrl))
            ? `<video src="${escapeHtml(cap.videoUrl || cap.localVideoUrl || cap.imageUrl)}" muted playsinline preload="metadata" style="width:100%; height:100%; object-fit:cover;"></video>`
            : `<img src="${escapeHtml(cap.imageUrl)}" alt="${escapeHtml(cap.title)}" loading="eager" decoding="async" />`}
          <div class="ps5-hc-scrim"></div>
          <div class="ps5-hc-meta">
            <span class="ps5-hc-game">${escapeHtml(cap.gameTitle)}</span>
            <span class="ps5-hc-date">${escapeHtml(formatCaptureDate(cap.takenAt))}</span>
          </div>
          ${cap.type === "video" ? `<span class="ps5-mg-play-badge" aria-hidden="true">▶</span>` : ""}
        </button>
      `).join("")}
    </div>
  `;

  strip.querySelectorAll(".ps5-hc-card").forEach((card) => {
    card.addEventListener("click", () => {
      const idx = parseInt(card.dataset.hcIdx, 10);
      const cap = recent[idx];
      if (cap) openMediaLightbox(cap);
    });
  });
  $("#btnHeroOpenAllCaptures")?.addEventListener("click", () => openMediaGalleryModal());
  $("#btnHeroRefreshCaptures")?.addEventListener("click", async () => {
    await psnService.loadCaptures({ silent: false });
    showToast("PSN Captures", isRu ? "Галерея PSN обновлена" : "PSN Gallery refreshed", PS5Icons.star);
  });
}

// ============================================================
// Tabs Switching (Games | Media)
// ============================================================
function switchCategory(cat) {
  if (cat === state.category) return;
  state.category = cat;
  const list = getCurrentList();
  state.activeId = cat === "games" ? "welcome" : list[0].id;

  $("#tabGames").classList.toggle("is-active", cat === "games");
  $("#tabMedia").classList.toggle("is-active", cat === "media");

  updateNavTabIndicator();
  updateAmbientGlowTheme(state.activeId);
  triggerContentCrossfade();

  SoundEngine.changePanel();
  renderRibbon(true);
  renderActiveView();
}

// ============================================================
// Control Center (PS Button / Space)
// ============================================================
function renderControlCenter() {
  const track = $("#controlCenterTrack");
  if (!track) return;
  track.innerHTML = "";
  const layout = dockLayout();
  layout.forEach((it) => {
    if (it.hidden) return;
    const btn = document.createElement("button");
    btn.className = "cc-item-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", t(it.label));
    btn.dataset.action = it.action;

    let icon = it.icon;
    if (it.action === "mic") {
      if (state.isMicMuted) {
        btn.classList.add("is-mic-muted");
        icon = PS5Icons.micMuted;
      }
    }

    btn.innerHTML = `<span class="cc-tooltip">${t(it.label)}</span>${icon}`;
    btn.addEventListener("click", () => handleControlCenterAction(it.action));
    track.appendChild(btn);
  });
  const edit = eventButton(track, "", () => {
    selectedCard=edit;
    editDock();
  });
  edit.className="cc-item-btn";
  edit.title=copyFor("Настроить центр управления","Customize Control Center");
  edit.setAttribute("aria-label",edit.title);
  edit.innerHTML=PS5Icons.settings;

}

function dockLayout() {
  const saved=localValue("dock",[]);
  const order=new Map(saved.map((entry,i)=>[entry.id,i]));
  return controlCenterItems.map(item=>({
    ...item, fixed:["home","power"].includes(item.action),
    hidden:!["home","power"].includes(item.action) && saved.some(entry=>entry.id===item.id && entry.hidden)
  })).sort((a,b)=>(order.get(a.id)??100)-(order.get(b.id)??100));
}
function editDock() {
  eventPage(copyFor("Центр управления","Control Center"));
  const layout=dockLayout();
  function save(index,buttonIndex) {
    rememberValue("dock",layout.map(({id,hidden})=>({id,hidden})));
    renderControlCenter();
    selectedCard=$("#controlCenterTrack").lastElementChild;
    editDock();
    sheet.querySelectorAll(".dock-setting")[index]?.querySelectorAll("button")[buttonIndex]?.focus();
  }
  layout.forEach((item,i)=>{
    const row=document.createElement("div");
    row.className="dock-setting";
    const text=document.createElement("span");
    text.textContent=t(item.label);
    row.append(text);
    sheet.append(row);
    [-1,1].forEach((delta,j)=>{
      const dest=(i+delta+layout.length)%layout.length;
      const button=eventButton(row,delta<0?"↑":"↓",()=>{
        [layout[i],layout[dest]]=[layout[dest],layout[i]];
        save(dest,j);
      });
      button.title=copyFor(delta<0?"Выше":"Ниже",delta<0?"Move up":"Move down");
    });
    if (!item.fixed) {
      const toggle=eventButton(row,item.hidden?"+":"✓",()=>{
        item.hidden=!item.hidden;
        save(i,2);
      });
      toggle.title=item.hidden?copyFor("Показать","Show"):copyFor("Скрыть","Hide");
      toggle.setAttribute("aria-pressed",String(!item.hidden));
    }
  });
  eventButton(sheet,copyFor("Восстановить порядок","Reset layout"),()=>{
    rememberValue("dock",[]);
    renderControlCenter();
    selectedCard=$("#controlCenterTrack").lastElementChild;
    editDock();
  });
}

function toggleControlCenter() {
  if (state.isControlCenterOpen) return closeControlCenter();
  buildEvents();
  state.isControlCenterOpen = !state.isControlCenterOpen;
  const overlay = $("#controlCenterOverlay");
  overlay.classList.toggle("active", state.isControlCenterOpen);
  overlay.setAttribute("aria-hidden", String(!state.isControlCenterOpen));
  document.body.classList.toggle("cc-open", state.isControlCenterOpen);
  SoundEngine.controlCenter(state.isControlCenterOpen);
}

function closeControlCenter() {
  if (!state.isControlCenterOpen) return;
  state.isControlCenterOpen = false;
  const overlay = $("#controlCenterOverlay");
  overlay.classList.remove("active");
  overlay.setAttribute("aria-hidden", "true");
  document.body.classList.remove("cc-open");
  exitEvents();
  SoundEngine.controlCenter(false);
}

function toggleMic() {
  state.isMicMuted = !state.isMicMuted;
  SoundEngine.micMute(state.isMicMuted);
  renderControlCenter();
  if (state.isMicMuted) {
    showToast(state.lang === "ru" ? "Микрофон DualSense" : "DualSense Mic", state.lang === "ru" ? "Микрофон отключен (Muted)" : "Microphone muted", PS5Icons.micMuted);
  } else {
    showToast(state.lang === "ru" ? "Микрофон DualSense" : "DualSense Mic", state.lang === "ru" ? "Микрофон включен" : "Microphone active", PS5Icons.mic);
  }
}

function handleControlCenterAction(action) {
  if (action !== "mic" && isGameRunning) $("#inGameWindow").classList.remove("active");
  if (action === "home") {
    closeControlCenter();
    SoundEngine.openHome();
    if (state.category !== "games") switchCategory("games");
    selectTile("welcome", true);
  } else if (action === "switcher") {
    closeControlCenter();
    openSwitcherModal();
  } else if (action === "notifications") {
    closeControlCenter();
    openNotificationsModal();
  } else if (action === "gamebase") {
    closeControlCenter();
    openGameBaseModal();
  } else if (action === "mic") {
    toggleMic();
    $("#controlCenterTrack [data-action=mic]")?.focus();
  } else if (action === "accessories") {
    closeControlCenter();
    openAccessoriesModal();
  } else if (action === "power") {
    closeControlCenter();
    openPowerModal();
  } else if (action === "modal:psn") {
    closeControlCenter();
    profileMenu();
  } else if (action.startsWith("modal:")) {
    closeControlCenter();
    handleAction(action);
  }
}

function openPowerModal() {
  const isRu = state.lang === "ru";
  const html = `
    <div class="ps5-power-list">
      <button class="ps5-power-opt" data-power="rest" type="button">
        <span class="ps5-power-icon">${PS5Icons.powerRest}</span>
        <div class="ps5-power-text">
          <strong>${isRu ? "Перейти в режим покоя" : "Enter Rest Mode"}</strong>
          <p>${isRu ? "Вернуться к текущему сеансу через выбор профиля." : "Resume this session after selecting your profile."}</p>
        </div>
      </button>

      <button class="ps5-power-opt" data-power="off" type="button">
        <span class="ps5-power-icon">${PS5Icons.powerOff}</span>
        <div class="ps5-power-text">
          <strong>${isRu ? "Закрыть игру и выключить экран" : "Close game and turn off display"}</strong>
          <p>${isRu ? "Нажми PS или пробел, чтобы снова открыть сайт." : "Press PS or Space to return."}</p>
        </div>
      </button>

      <button class="ps5-power-opt" data-power="restart" type="button">
        <span class="ps5-power-icon">${PS5Icons.powerRestart}</span>
        <div class="ps5-power-text">
          <strong>${isRu ? "Перезагрузить систему PS5" : "Restart PS5"}</strong>
          <p>${isRu ? "Перезагрузить страницу и выбрать профиль." : "Reload this page and select your profile."}</p>
        </div>
      </button>
    </div>
  `;

  openModal({
    tag: isRu ? "СИСТЕМА PS5" : "PS5 SYSTEM",
    title: isRu ? "Питание" : "Power Options",
    subtitle: isRu ? "Выберите параметр питания для этой консоли PS5." : "Select a power option for this PS5 console.",
    content: html,
    actions: []
  });

  const modalBody = $("#modalBody");
  modalBody.querySelectorAll(".ps5-power-opt").forEach((btn) => {
    btn.addEventListener("click", () => {
      const type = btn.dataset.power;
      closeModal();
      if (type === "rest" || type === "off") {
        SoundEngine.logOut();
      } else {
        SoundEngine.confirm();
      }
      if (type === "restart") location.reload();
      else {
        if (type === "off" && isGameRunning) closeInGameWindow();
        sleepShell(type === "rest");
      }
    });
  });
}

function openAccessoriesModal() {
  const isRu = state.lang === "ru";
  const html = `
    <div style="display:flex; flex-direction:column; gap:12px; margin-top:12px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; align-items:center; gap:14px;">
          <span style="color:#ffffff;">${PS5Icons.controller}</span>
          <div>
            <div style="font-weight:600; font-size:14px;">DualSense 1 (${isRu ? "Белый" : "White"})</div>
            <div style="font-size:12.5px; color:var(--ps5-text-muted);">${isRu ? "Беспроводной контроллер · В сети" : "Wireless Controller · Active"}</div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <span style="font-size:13px; font-weight:600; color:var(--ps5-green);">85%</span>
          ${PS5Icons.miniBattery(3)}
        </div>
      </div>

      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; align-items:center; gap:14px;">
          <span style="color:#ffffff;">${PS5Icons.controller}</span>
          <div>
            <div style="font-weight:600; font-size:14px;">DualSense 2 (${isRu ? "Черный Midnight" : "Midnight Black"})</div>
            <div style="font-size:12.5px; color:var(--ps5-text-muted);">${isRu ? "Беспроводной контроллер · Ожидание" : "Wireless Controller · Standby"}</div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <span style="font-size:13px; font-weight:600; color:var(--ps5-amber);">32%</span>
          ${PS5Icons.miniBattery(1)}
        </div>
      </div>

      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; align-items:center; gap:14px;">
          <span style="color:#ffffff;">${PS5Icons.earbudsSilhouette}</span>
          <div>
            <div style="font-weight:600; font-size:14px;">PULSE Explore™ Earbuds</div>
            <div style="font-size:12.5px; color:var(--ps5-text-muted);">${isRu ? "Беспроводные наушники-вкладыши" : "Wireless Earbuds"}</div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <span style="font-size:13px; font-weight:600; color:var(--ps5-green);">90%</span>
          ${PS5Icons.miniBattery(3)}
        </div>
      </div>
    </div>
  `;

  openModal({
    tag: isRu ? "АКСЕССУАРЫ PS5" : "PS5 ACCESSORIES",
    title: isRu ? "Аксессуары" : "Accessories",
    subtitle: isRu ? "Состояние подключенных устройств и уровень заряда" : "Connected devices and battery status",
    content: html,
    actions: [
      {
        text: isRu ? "Настройки контроллеров" : "Controller Settings",
        primary: true,
        action: "open:settings"
      }
    ]
  });
}

async function openGameBaseModal(initialTab = "friends") {
  const isRu = state.lang === "ru";
  const friends = await FriendsService.getConfirmedFriends();
  let currentTab = initialTab;

  function buildContent(activeTab, searchResults = null, searchQuery = "") {
    return `
      <div class="ps5-gb-shell">
        <div class="ps5-gb-nav-row">
          <div class="ps5-gb-tabs">
            <button type="button" class="ps5-gb-tab ${activeTab === 'parties' ? 'active' : ''}" data-gbtab="parties">
              <span class="ps5-gb-dot ps5-gb-dot--blue"></span>
              <span>${isRu ? "Партии" : "Parties"} · 2</span>
            </button>
            <button type="button" class="ps5-gb-tab ${activeTab === 'friends' ? 'active' : ''}" data-gbtab="friends">
              <span class="ps5-gb-dot ps5-gb-dot--green"></span>
              <span>${isRu ? "Друзья" : "Friends"} · ${friends.length}</span>
            </button>
            <button type="button" class="ps5-gb-tab ${activeTab === 'requests' ? 'active' : ''}" data-gbtab="requests">
              <span>${isRu ? "Заявки" : "Friend Requests"}</span>
            </button>
            <button type="button" class="ps5-gb-tab ${activeTab === 'search' ? 'active' : ''}" data-gbtab="search">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <span>${isRu ? "Поиск" : "Search"}</span>
            </button>
          </div>
          <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnGbCreateParty" style="font-size:12px; padding:5px 14px;">
            ▲ ${isRu ? "Начать тусовку" : "Create Party"}
          </button>
        </div>

        ${activeTab === 'friends' ? `
          <div class="ps5-gb-subbar">
            <span>${isRu ? `Всего друзей: ${friends.length}` : `All friends: ${friends.length}`}</span>
            <span>${isRu ? "Сортировка: В сети - Не в сети" : "Sort by: Online - Offline"}</span>
          </div>

          ${friends.length === 0 ? `
            <div class="ps5-friends-empty" style="padding:28px 16px;">
              <div class="ps5-fe-icon">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
              </div>
              <p class="ps5-fe-title">${isRu ? "Здесь пока нет друзей" : "No friends here yet"}</p>
              <p class="ps5-fe-desc">${isRu ? "Добавь свой первый контакт и играйте вместе в PlayStation®5" : "Add your first friend and play together on PlayStation®5"}</p>
              <button type="button" class="ps5-btn-play ps5-btn-play--sm" id="btnGbAddFriendEmpty" style="margin-top:8px;">
                ${isRu ? "Добавить друга" : "Add Friend"}
              </button>
            </div>
          ` : `
            <div class="ps5-gb-grid">
              ${friends.map(f => {
                const av = PRESET_AVATARS.find(a => a.id === f.avatar) || PRESET_AVATARS[0];
                return `
                  <div class="ps5-gb-friend-card" data-fid="${f.id}">
                    <div class="ps5-gb-avatar-wrap" style="background:${av.bg};">
                      <span>${av.icon}</span>
                      <span class="ps5-gb-avatar-dot"></span>
                    </div>
                    <div class="ps5-gb-card-name">
                      <span>${escapeHtml(f.displayName)}</span>
                      <span class="ps5-gb-plus-icon">+</span>
                    </div>
                    <div class="ps5-gb-card-status">${escapeHtml(f.currentGame || "PlayStation®5 System")}</div>
                  </div>
                `;
              }).join("")}
            </div>
          `}
        ` : ''}

        ${activeTab === 'parties' ? `
          <div style="display:flex; flex-direction:column; gap:10px; padding:6px 0;">
            <div style="display:flex; align-items:center; justify-content:space-between; padding:16px 20px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
              <div style="display:flex; align-items:center; gap:14px;">
                <div style="width:42px; height:42px; border-radius:50%; background:linear-gradient(135deg, #38bdf8, #818cf8); display:flex; align-items:center; justify-content:center; color:#fff; font-weight:800;">🎙</div>
                <div>
                  <div style="font-weight:600; font-size:14.5px;">${isRu ? "Тусовка Cr1mnsx & Friends" : "Cr1mnsx & Friends Party"}</div>
                  <div style="font-size:12px; color:var(--ps5-text-muted); margin-top:2px;">2 ${isRu ? "участника в голосовом чате · Открытая" : "members in voice chat · Open"}</div>
                </div>
              </div>
              <button class="ps5-btn-play ps5-btn-play--sm" type="button" id="btnJoinGbParty">${isRu ? "Присоединиться" : "Join"}</button>
            </div>
          </div>
        ` : ''}

        ${activeTab === 'requests' ? `
          <div style="display:flex; flex-direction:column; gap:12px; padding:6px 0; text-align:center;">
            <p style="font-size:13.5px; color:rgba(255,255,255,0.7);">${isRu ? "Управление входящими и исходящими заявками в друзья:" : "Manage incoming and outgoing friend requests:"}</p>
            <div style="display:flex; justify-content:center; gap:12px; margin-top:4px;">
              <button type="button" class="ps5-btn-play ps5-btn-play--sm" id="btnGbGoRequests">${isRu ? "Открыть «Мои заявки»" : "Open Friend Requests"}</button>
              <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnGbGoAdd">${isRu ? "Добавить нового друга" : "Add New Friend"}</button>
            </div>
          </div>
        ` : ''}

        ${activeTab === 'search' ? `
          <div style="display:flex; flex-direction:column; gap:12px;">
            <div class="ps5-store-search-bar">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <input type="text" class="ps5-store-search-input" id="inputGbSearch" placeholder="${isRu ? "Введите никнейм игрока для поиска..." : "Search players by gamertag or nickname..."}" value="${escapeHtml(searchQuery)}" autocomplete="off" />
            </div>

            <div id="gbSearchResults" class="ps5-gb-grid">
              ${searchResults === null ? `
                <div style="grid-column:1/-1; text-align:center; padding:24px; color:rgba(255,255,255,0.4); font-size:13px;">
                  ${isRu ? "Начните вводить никнейм, чтобы найти профиль игрока в базе" : "Type a gamertag to find player profiles in the directory"}
                </div>
              ` : (searchResults.length === 0 ? `
                <div style="grid-column:1/-1; text-align:center; padding:24px; color:rgba(255,255,255,0.4); font-size:13px;">
                  ${isRu ? "Игроков с таким никнеймом не найдено" : "No players found matching this nickname"}
                </div>
              ` : searchResults.map(p => {
                const av = PRESET_AVATARS.find(a => a.id === p.avatar) || PRESET_AVATARS[0];
                return `
                  <div class="ps5-gb-friend-card" data-search-fid="${p.id}">
                    <div class="ps5-gb-avatar-wrap" style="background:${av.bg};">
                      <span>${av.icon}</span>
                    </div>
                    <div class="ps5-gb-card-name">
                      <span>${escapeHtml(p.displayName)}</span>
                    </div>
                    <div class="ps5-gb-card-status">@${escapeHtml(p.nickname)}</div>
                    <button type="button" class="ps5-btn-sec ps5-btn-sec--sm btn-view-found-profile" data-profile-nick="${escapeHtml(p.nickname)}" style="margin-top:8px; font-size:11px; padding:3px 10px;">
                      ${isRu ? "Профиль" : "View"}
                    </button>
                  </div>
                `;
              }).join(''))}
            </div>
          </div>
        ` : ''}

        <div class="ps5-gb-footer-cue">
          <span class="ps5-gb-cue-key">L1 / R1</span>
          <span>${isRu ? "Переключение вкладок" : "Switch Tabs"}</span>
        </div>
      </div>
    `;
  }

  function attachGbEvents() {
    const cardEl = $("#modalOverlay .modal-card");
    if (cardEl) cardEl.classList.add("ultra-wide");

    $("#modalOverlay")?.querySelectorAll("[data-gbtab]").forEach(btn => {
      btn.onclick = () => {
        SoundEngine.changePanel();
        currentTab = btn.dataset.gbtab;
        refreshGbModal();
      };
    });

    const addBtnEmpty = $("#btnGbAddFriendEmpty");
    if (addBtnEmpty) addBtnEmpty.onclick = () => { closeModal(); openAddFriendModal(); };

    const btnGoReq = $("#btnGbGoRequests");
    if (btnGoReq) btnGoReq.onclick = () => { closeModal(); openFriendRequestsModal(); };

    const btnGoAdd = $("#btnGbGoAdd");
    if (btnGoAdd) btnGoAdd.onclick = () => { closeModal(); openAddFriendModal(); };

    const btnParty = $("#btnGbCreateParty");
    if (btnParty) btnParty.onclick = () => {
      SoundEngine.joinParty();
      showToast(isRu ? "Тусовка PS5" : "PS5 Party", isRu ? "Голосовая тусовка создана · Микрофон активен" : "Voice party created · Mic live", PS5Icons.controller);
    };

    const btnJoinParty = $("#btnJoinGbParty");
    if (btnJoinParty) btnJoinParty.onclick = () => {
      SoundEngine.joinParty();
      showToast(isRu ? "Тусовка" : "Party", isRu ? "Вы присоединились к голосовому чату" : "Joined voice party", PS5Icons.controller);
    };

    $("#modalOverlay")?.querySelectorAll(".ps5-gb-friend-card[data-fid]").forEach(card => {
      card.onclick = () => {
        const fid = card.dataset.fid;
        const fr = friends.find(f => f.id === fid);
        if (fr) { closeModal(); openFriendProfileModal(fr); }
      };
    });

    const inputSearch = $("#inputGbSearch");
    if (inputSearch) {
      inputSearch.focus();
      inputSearch.oninput = async () => {
        const q = inputSearch.value.trim();
        if (!q) {
          refreshGbModal(null, "");
          return;
        }
        const res = await FriendsService.searchFriends(q);
        refreshGbModal(res, q);
      };
    }

    $("#modalOverlay")?.querySelectorAll(".btn-view-found-profile").forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const nick = btn.dataset.profileNick;
        const res = await FriendsService.searchFriends(nick);
        if (res && res[0]) {
          closeModal();
          openFriendProfileModal(res[0]);
        }
      };
    });
  }

  function refreshGbModal(searchResults = null, query = "") {
    const body = $("#modalBody");
    if (!body) return;
    body.innerHTML = buildContent(currentTab, searchResults, query);
    attachGbEvents();
  }

  openModal({
    tag: "GAME BASE",
    title: "Game Base",
    subtitle: isRu ? "Друзья, тусовки, поиск игроков и голосовой чат PS5" : "Friends, parties, player search and voice chat",
    content: buildContent(currentTab),
    isWide: true,
    actions: []
  });

  attachGbEvents();
}

function refreshBell() {
  const count=localValue("notices",[]).filter(n=>!n.read).length;
  const badge=$("#btnNotifications .ps5-notif-badge");
  badge.hidden=!count;
  badge.textContent=String(count);
}
function openNotificationsModal() {
  const notices=localValue("notices",[]);
  openModal({tag:"",title:copyFor("Уведомления","Notifications"),subtitle:"",
    content:"",actions:[]});
  const body=$("#modalBody");
  if (!notices.length) body.textContent=copyFor("Уведомлений пока нет","No notifications yet");
  for (const n of notices) {
    const row=document.createElement("article");
    row.className="notice-row";
    const title=document.createElement("strong"), time=document.createElement("small");
    title.textContent=n.title;
    time.textContent=new Date(n.at).toLocaleString(state.lang==="ru"?"ru-RU":"en-US");
    row.append(title,document.createTextNode(n.message),time);
    body.append(row);
    n.read=true;
  }
  rememberValue("notices",notices);
  refreshBell();
  if (notices.length) eventButton(body,copyFor("Очистить все","Clear all"),()=>{
    rememberValue("notices",[]);
    closeModal();
  }).className="ps5-btn-sec";
}

function openSwitcherModal() {
  const games=localValue("recent",[]).map(id=>playableGames.find(g=>g.id===id)).filter(Boolean);
  openModal({tag:"",title:copyFor("Переключатель","Switcher"),
    subtitle:games.length?copyFor("Недавно запущенные игры","Recently played"):copyFor("Здесь появятся запущенные игры","Recent games will appear here"),
    content:"",actions:[]});
  const body=$("#modalBody");
  for (const game of games) {
    const running=isGameRunning && game.id===currentGameId;
    const button=eventButton(body,game.title,()=>{
      closeModal();
      launchPlayableGame(game.id);
    });
    button.className="recent-game";
    const img=new Image();
    img.src=game.art;
    img.alt="";
    button.prepend(img);
    const action=document.createElement("small");
    action.textContent=running?copyFor("Продолжить","Resume"):copyFor("Играть","Play");
    button.append(action);
    if (running) eventButton(body,copyFor("Закрыть игру","Close game"),()=>{
      closeInGameWindow();
      openSwitcherModal();
    }).className="ps5-btn-sec";
  }
  eventButton(body,copyFor("Библиотека игр","Game Library"),()=>{
    closeModal();
    openLibraryModal();
  }).className="ps5-btn-play";
}

function openEditWidgetsModal() {
  const isRu = state.lang === "ru";
  const presets = [
    { id: "default", name: isRu ? "По умолчанию" : "Default", desc: isRu ? "Сбалансированная сетка: друзья, призы, батарея контроллеров и память" : "Balanced grid: friends, trophies, battery, and SSD storage" },
    { id: "social", name: isRu ? "Социальный" : "Social", desc: isRu ? "Максимум внимания друзьям в сети, активностям и Game Base" : "Focus on online friends, activity cards, and Game Base" },
    { id: "gaming", name: isRu ? "Игровой" : "Gaming", desc: isRu ? "Акцент на призах PSN, витрине PlayStation Store и памяти SSD" : "Emphasis on PSN trophies, PS Store showcase, and console storage" },
    { id: "media", name: isRu ? "Мультимедиа" : "Media", desc: isRu ? "Галерея снимков экрана 4K HDR и видеоклипов" : "Gallery of 4K HDR screenshots and captured clips" }
  ];

  const html = `
    <div style="display:flex; flex-direction:column; gap:10px; margin-top:12px;">
      ${presets.map(p => `
        <button class="ps5-power-opt" data-preset="${p.id}" type="button" style="justify-content:space-between;">
          <div style="text-align:left;">
            <div style="font-weight:600; font-size:14.5px; color:#ffffff;">${p.name}</div>
            <div style="font-size:12px; color:var(--ps5-text-muted); margin-top:2px;">${p.desc}</div>
          </div>
          <span class="c-glyph" style="border-radius:50%; width:24px; height:24px;">${state.widgetPreset === p.id ? "✓" : "○"}</span>
        </button>
      `).join("")}
    </div>
  `;

  openModal({
    tag: isRu ? "ЦЕНТР ПРИВЕТСТВИЯ" : "WELCOME HUB",
    title: isRu ? "Настройка виджетов" : "Customize Widgets",
    subtitle: isRu ? "Выберите готовый пресет компоновки Welcome Hub (Обновление 2024)" : "Select a layout preset for the Welcome Hub (2024 Update)",
    content: html,
    actions: []
  });

  const modalBody = $("#modalBody");
  modalBody.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
      const pid = btn.dataset.preset;
      state.widgetPreset = pid;
      closeModal();
      SoundEngine.confirm();
      showToast(isRu ? "Центр приветствия" : "Welcome Hub", isRu ? `Применен пресет: ${presets.find(p=>p.id===pid).name}` : `Preset applied: ${pid}`, PS5Icons.welcomeGlyphs);
    });
  });
}

// ============================================================
// Search & Settings Overlays
// ============================================================
function openSearch() {
  closeControlCenter();
  const overlay = $("#searchOverlay");
  overlay.classList.add("active");
  overlay.setAttribute("aria-hidden", "false");
  $("#searchInput").value = "";
  renderSearchResults("");
  $("#searchInput").focus();
  SoundEngine.openDialog();
}

function closeSearch() {
  const overlay = $("#searchOverlay");
  if (!overlay.classList.contains("active")) return;
  overlay.classList.remove("active");
  overlay.setAttribute("aria-hidden", "true");
  SoundEngine.cancel();
}

function renderSearchResults(q = "") {
  const clean = q.trim().toLowerCase();
  const matches = clean
    ? searchCatalog.filter(
        (it) =>
          it.title.toLowerCase().includes(clean) ||
          it.desc.toLowerCase().includes(clean) ||
          it.category.toLowerCase().includes(clean)
      )
    : searchCatalog;

  const listEl = $("#searchResults");
  listEl.innerHTML = "";
  if (!matches.length) {
    listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--ps5-text-muted);">Ничего не найдено</div>`;
    return;
  }
  matches.forEach((it) => {
    const row = document.createElement("div");
    row.className = "search-result-card";
    row.innerHTML = `
      <div class="sr-info">
        <span class="sr-title">${it.title}</span>
        <span class="sr-desc">${it.desc}</span>
      </div>
      <span class="sr-cat">${it.category}</span>
    `;
    row.addEventListener("click", () => {
      closeSearch();
      handleAction(it.action);
    });
    listEl.appendChild(row);
  });
}

function openSettings() {
  closeControlCenter();
  const overlay = $("#settingsOverlay");
  overlay.classList.add("active");
  overlay.setAttribute("aria-hidden", "false");
  renderSettingsNav();
  renderSettingsDetail(state.settingsSection);
  SoundEngine.openDialog();
}

function closeSettings() {
  const overlay = $("#settingsOverlay");
  if (!overlay.classList.contains("active")) return;
  overlay.classList.remove("active");
  overlay.setAttribute("aria-hidden", "true");
  SoundEngine.cancel();
}

function renderSettingsNav() {
  const nav = $("#settingsNav");
  nav.innerHTML = "";
  settingsSections.forEach((sec) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `settings-nav-btn${sec.id === state.settingsSection ? " active" : ""}`;
    btn.innerHTML = `${sec.icon}<span>${t(sec.title)}</span>`;
    btn.addEventListener("click", () => {
      state.settingsSection = sec.id;
      renderSettingsNav();
      renderSettingsDetail(sec.id);
      SoundEngine.changePanel();
    });
    nav.appendChild(btn);
  });
}

function renderSettingsDetail(secId) {
  const sec = settingsSections.find((s) => s.id === secId) || settingsSections[0];
  const box = $("#settingsDetail");
  if (!box) return;

  const secTitle = t(sec.title) || (state.lang === "ru" ? "Параметры" : "Settings");
  box.innerHTML = `
    <h3 style="font-size:20px;font-weight:400;display:flex;align-items:center;gap:10px;">${sec.icon || ""}<span>${secTitle}</span></h3>
    <p style="font-size:13px;color:var(--ps5-text-muted);margin-bottom:6px;">${S("settingsSub")}</p>
  `;

  sec.items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "settings-item-card";

    let btnHtml = "";
    if (item.action) {
      btnHtml = `<button class="ps5-btn-sec ps5-btn-sec--sm" data-act="${item.action}" type="button">${S("openCta")}</button>`;
    } else if (item.toggle === "lang") {
      btnHtml = `<button class="ps5-btn-sec ps5-btn-sec--sm" data-toggle="lang" type="button">${state.lang === "ru" ? "Switch to EN" : "Переключить на RU"}</button>`;
    } else if (item.toggle === "particles") {
      btnHtml = `<button class="ps5-btn-sec ps5-btn-sec--sm" data-toggle="particles" type="button">${state.particlesEnabled ? "ON" : "OFF"}</button>`;
    }

    row.innerHTML = `
      <div>
        <div class="settings-item-label">${t(item.label)}</div>
        <div class="settings-item-val">${t(item.val)}</div>
      </div>
      ${btnHtml}
    `;

    const btn = row.querySelector("button");
    if (btn) {
      btn.addEventListener("click", () => {
        if (btn.dataset.act) {
          closeSettings();
          handleAction(btn.dataset.act);
        } else if (btn.dataset.toggle === "lang") {
          state.lang = state.lang === "ru" ? "en" : "ru";
          applyLanguageAndTelemetry();
          renderSettingsNav();
          renderSettingsDetail(state.settingsSection);
        } else if (btn.dataset.toggle === "particles") {
          state.particlesEnabled = !state.particlesEnabled;
          particleEngine?.setPaused(!state.particlesEnabled);
          btn.textContent = state.particlesEnabled ? "ON" : "OFF";
        }
      });
    }
    box.appendChild(row);
  });
}

// ============================================================
// Universal Modals (PSN Telemetry, Brawl Stars, Library, Portfolio)
// ============================================================
function openModal({ tag, title, subtitle, content, actions = [], isWide = false, rcBackdrop = "", achvVideoBg = false }) {
  closeControlCenter();
  const overlay = $("#modalOverlay");
  const card = overlay.querySelector(".modal-card");
  card.classList.toggle("wide", !!isWide);
  card.classList.toggle("is-rc-modal", Boolean(rcBackdrop));
  card.classList.toggle("is-achv-ps5-modal", Boolean(achvVideoBg));
  if (!achvVideoBg) card.classList.remove("ultra-wide");
  const rcBg = $("#modalRcBackdrop");
  if (rcBg) {
    rcBg.style.backgroundImage = rcBackdrop ? `url('${rcBackdrop}')` : "";
  }
  const achvVideo = $("#modalAchvBgVideo");
  if (achvVideo) {
    if (achvVideoBg) {
      if (!achvVideo.dataset.loaded) {
        achvVideo.src = "assets/video123.mp4";
        achvVideo.dataset.loaded = "1";
      }
      achvVideo.play().catch(() => {});
    } else {
      achvVideo.pause();
    }
  }

  const tagEl = $("#modalTag");
  if (tagEl) {
    const showTag = tag !== "" && tag !== false;
    tagEl.textContent = showTag ? (tag || "PLAYSTATION®5") : "";
    tagEl.style.display = showTag ? "block" : "none";
  }
  const titleEl = $("#modalTitle");
  if (titleEl) {
    titleEl.textContent = title || "";
    titleEl.style.display = title ? "block" : "none";
  }
  const subEl = $("#modalSubtitle");
  if (subEl) {
    subEl.textContent = subtitle || "";
    subEl.style.display = subtitle ? "block" : "none";
  }
  $("#modalBody").innerHTML = content || "";

  const actionsEl = $("#modalActions");
  actionsEl.innerHTML = "";
  actions.forEach((act) => {
    if (act.link) {
      const a = document.createElement("a");
      a.className = act.primary ? "ps5-btn-play ps5-btn-play--sm" : "ps5-btn-sec ps5-btn-sec--sm";
      a.href = act.link;
      a.target = "_blank";
      a.rel = "noopener";
      a.style.textDecoration = "none";
      a.textContent = act.text;
      actionsEl.appendChild(a);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.primary ? "ps5-btn-play ps5-btn-play--sm" : "ps5-btn-sec ps5-btn-sec--sm";
      btn.textContent = act.text;
      btn.addEventListener("click", () => {
        if (typeof act.onClick === "function") act.onClick();
        else handleAction(act.action);
      });
      actionsEl.appendChild(btn);
    }
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ps5-btn-sec ps5-btn-sec--sm";
  closeBtn.textContent = state.lang === "ru" ? "Закрыть" : "Close";
  closeBtn.addEventListener("click", closeModal);
  actionsEl.appendChild(closeBtn);

  overlay.classList.add("active");
  overlay.setAttribute("aria-hidden", "false");
  SoundEngine.openDialog();
}

function closeModal() {
  const overlay = $("#modalOverlay");
  if (!overlay.classList.contains("active")) return;
  overlay.classList.remove("active");
  overlay.setAttribute("aria-hidden", "true");
  const card = overlay.querySelector(".modal-card");
  card?.classList.remove("is-rc-modal", "is-achv-ps5-modal", "ultra-wide");
  const rcBg = $("#modalRcBackdrop");
  if (rcBg) rcBg.style.backgroundImage = "";
  const achvVideo = $("#modalAchvBgVideo");
  if (achvVideo) achvVideo.pause();
  const titleEl = $("#modalTitle");
  if (titleEl) {
    titleEl.style.display = "none";
    titleEl.textContent = "";
  }
  SoundEngine.cancel();
}

/* =========================================================================
   TASK 05: AUTHENTIC PS5 WELCOME HUB WIDGET CONTROLLERS
   - Trophies 1:1 screen (Image 2)
   - Store 1:1 screen (Image 3)
   - Media Gallery 1:1 screen & Lightbox (Image 4)
   - Interactive Wishlist with localStorage
   - Live Network Status & Diagnostics
   - Remote Play Setup Guide
   ========================================================================= */

/* =========================================================================
   TASK 10: REAL PSN TROPHY SYNC & TROPHY COLLECTION ENGINE
   ========================================================================= */

function formatTrophyDate(isoDate, isRu) {
  if (!isoDate) return isRu ? "Не получено" : "Not earned";
  try {
    const d = new Date(isoDate);
    return d.toLocaleDateString(isRu ? "ru-RU" : "en-US", {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  } catch {
    return isoDate;
  }
}

function openTrophyCollectionModal() {
  const modal = $("#modalTrophyCollection");
  if (!modal) return;
  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");
  SoundEngine.openDialog();

  const scrollBody = modal.querySelector(".tc-scrollable-body");
  if (scrollBody && scrollBody.animate) {
    scrollBody.animate(
      [
        { opacity: 0, transform: "translate3d(0, 10px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" }
      ],
      { duration: 380, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" }
    );
  }

  // Reset odometer counters and level bar so modal entrance animates values cleanly
  ["#tcTotalCount", "#tcPlatCount", "#tcGoldCount", "#tcSilverCount", "#tcBronzeCount"].forEach((sel) => {
    const el = $(sel);
    if (el) el._numFlowVal = 0;
  });
  const bar = $("#tcLevelProgressBar");
  if (bar) {
    bar.classList.remove("is-animating");
    void bar.offsetWidth;
  }

  if (!psnService.profile && !psnService.isLoading) {
    psnService.loadData();
  }
  renderTrophyCollectionModal();
  setTimeout(updateTrophyFilterIndicator, 60);
}

function closeTrophyCollectionModal() {
  const modal = $("#modalTrophyCollection");
  if (!modal || !modal.classList.contains("active")) return;
  modal.classList.remove("active");
  modal.setAttribute("aria-hidden", "true");
  SoundEngine.cancel();
}

const _preloadedTrophyIconUrls = new Set();
const _trophyIconCache = [];
let _trophyPreloadRunning = false;
let _lastTcRenderSig = "";
let _lastTcGridSig = "";

function _preloadUrlsBatch(urls = [], concurrency = 16) {
  const queue = urls.filter((u) => u && !_preloadedTrophyIconUrls.has(u));
  if (queue.length === 0) return;

  let idx = 0;
  const worker = () => {
    if (idx >= queue.length) return;
    const url = queue[idx++];
    _preloadedTrophyIconUrls.add(url);

    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    img.src = url;
    _trophyIconCache.push(img);

    const next = () => worker();
    if (img.decode) {
      img.decode().then(next).catch(next);
    } else {
      img.onload = next;
      img.onerror = next;
    }
  };

  for (let i = 0; i < Math.min(concurrency, queue.length); i++) {
    worker();
  }
}

function preloadTrophyAssets(games = [], recentTrophies = [], avatarUrl = "") {
  if (_trophyPreloadRunning) return;
  const urls = [];
  if (avatarUrl) urls.push(avatarUrl);
  (recentTrophies || []).forEach((t) => {
    if (t?.trophyIconUrl) urls.push(t.trophyIconUrl);
  });
  (games || []).forEach((g) => {
    const thumb = g?.titleIconUrl || g?.trophyTitleIconUrl;
    if (thumb) urls.push(thumb);
  });

  if (urls.every((u) => !u || _preloadedTrophyIconUrls.has(u))) return;
  _trophyPreloadRunning = true;
  _preloadUrlsBatch(urls, 16);
  setTimeout(() => { _trophyPreloadRunning = false; }, 4000);
}

function preloadGameTrophyIcons(game) {
  if (!game || !Array.isArray(game.trophies)) return;
  const urls = game.trophies.map((t) => t?.trophyIconUrl).filter(Boolean);
  _preloadUrlsBatch(urls, 16);
}

function renderTrophyCollectionModal({ preserveScroll = false } = {}) {
  const isRu = state.lang === "ru";
  const { profile, summary, recentTrophies, games } = psnService.getData();
  if (!profile) return;

  const stats = summary || psnService.getAggregatedSummary();
  preloadTrophyAssets(games, recentTrophies, profile.avatarUrl);

  const resolvedPsnId = stats.psnOnlineId || stats.onlineId || profile.onlineId || "Cr1mnsx";
  const nextSig = [
    state.lang,
    resolvedPsnId,
    stats.psnLinked ? 1 : 0,
    stats.trophyLevel || 0,
    stats.levelProgress || 0,
    stats.totalTrophies || 0,
    stats.platinum || 0,
    stats.gold || 0,
    stats.silver || 0,
    stats.bronze || 0,
    games.length,
    recentTrophies[0]?.earnedDateTime || ""
  ].join("|");

  // Always update identity timestamp in place without full DOM wipe when data unchanged
  const tsEl = $("#tcSyncTimestamp");
  if (tsEl) {
    if (stats.lastSyncAt) {
      const syncDate = new Date(stats.lastSyncAt);
      tsEl.textContent = `${isRu ? "Обновлено:" : "Synced:"} ${syncDate.toLocaleDateString(isRu ? "ru-RU" : "en-US", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    } else {
      tsEl.textContent = isRu ? "Обновлено недавно" : "Recently updated";
    }
  }

  if (preserveScroll && _lastTcRenderSig === nextSig && $("#tcGamesGrid")?.querySelector(".tc-game-card")) {
    return;
  }
  _lastTcRenderSig = nextSig;

  // Profile Identity
  const avatarEl = $("#tcProfileAvatar");
  if (avatarEl && profile.avatarUrl && avatarEl.dataset.src !== profile.avatarUrl) {
    avatarEl.dataset.src = profile.avatarUrl;
    avatarEl.src = profile.avatarUrl;
  }
  if ($("#tcProfileOnlineId")) $("#tcProfileOnlineId").textContent = resolvedPsnId;
  if ($("#tcDialogTitle")) $("#tcDialogTitle").textContent = isRu ? "Призы" : "Trophies";
  if ($("#tcNextLevelLbl")) $("#tcNextLevelLbl").textContent = isRu ? "След. уровень" : "Next Level";
  if ($("#tcTotalLbl")) $("#tcTotalLbl").textContent = isRu ? "Всего" : "Total";
  const searchInputEl = $("#tcGamesSearchInput");
  if (searchInputEl) searchInputEl.placeholder = isRu ? "Поиск игры..." : "Search games...";

  // Honest Level & Progress
  const levelLabelEl = $("#tcLevelLabel");
  const hintLabelEl = $("#tcProgressHint");
  if (stats.psnLinked && stats.trophyLevel) {
    if (levelLabelEl) levelLabelEl.textContent = isRu ? "УРОВЕНЬ PSN" : "PSN LEVEL";
    if (hintLabelEl) hintLabelEl.textContent = isRu ? "До следующего уровня" : "Progress to next level";
    if ($("#tcTrophyLevel")) $("#tcTrophyLevel").textContent = String(stats.trophyLevel);
  } else {
    if (levelLabelEl) levelLabelEl.textContent = isRu ? "НАВЫКИ BRAWL" : "BRAWL SKILLS";
    if (hintLabelEl) hintLabelEl.textContent = isRu
      ? `Выполнено наград (PSN платины: ${stats.confirmedPsnPlatinums})`
      : `Profile awards unlocked (PSN Plats: ${stats.confirmedPsnPlatinums})`;
    if ($("#tcTrophyLevel")) {
      $("#tcTrophyLevel").textContent = stats.brawlTotalCount
        ? `${stats.brawlEarnedCount}/${stats.brawlTotalCount}`
        : "Live";
    }
  }
  const levelBar = $("#tcLevelProgressBar");
  const targetPct = Math.max(0, Math.min(100, Number(stats.levelProgress) || 0));
  if (levelBar) {
    levelBar.style.transition = "";
    levelBar.style.width = `${targetPct}%`;
    levelBar.classList.add("is-animating");
  }
  $("#tcLevelProgressPct").textContent = `${targetPct}%`;

  // 3D Cup Icons
  $("#tcCupPlatSvg").innerHTML = PS5Icons.trophyCup3D("platinum");
  $("#tcCupGoldSvg").innerHTML = PS5Icons.trophyCup3D("gold");
  $("#tcCupSilverSvg").innerHTML = PS5Icons.trophyCup3D("silver");
  $("#tcCupBronzeSvg").innerHTML = PS5Icons.trophyCup3D("bronze");

  // Honest Aggregated Counters with NumberFlow Odometer
  const fmtRu = (n) => Number(n || 0).toLocaleString("ru-RU");
  animateNumberFlow($("#tcTotalCount"), Number(stats.totalTrophies || 0), { duration: 680, formatter: fmtRu });
  animateNumberFlow($("#tcPlatCount"), Number(stats.platinum || 0), { duration: 520, formatter: fmtRu });
  animateNumberFlow($("#tcGoldCount"), Number(stats.gold || 0), { duration: 600, formatter: fmtRu });
  animateNumberFlow($("#tcSilverCount"), Number(stats.silver || 0), { duration: 640, formatter: fmtRu });
  animateNumberFlow($("#tcBronzeCount"), Number(stats.bronze || 0), { duration: 700, formatter: fmtRu });

  // Section 1: Recent Trophies
  const recentListEl = $("#tcRecentTrophiesList");
  if (recentListEl) {
    if (!recentTrophies || recentTrophies.length === 0) {
      recentListEl.innerHTML = `<div style="padding:14px; color:rgba(255,255,255,0.4); font-size:13px;">${isRu ? "Нет недавних призов" : "No recent trophies"}</div>`;
    } else {
      const gradeLabels = {
        platinum: isRu ? "Платина" : "Platinum",
        gold: isRu ? "Золото" : "Gold",
        silver: isRu ? "Серебро" : "Silver",
        bronze: isRu ? "Бронза" : "Bronze"
      };
      recentListEl.innerHTML = recentTrophies.map((t, idx) => {
        const iconSrc = t.trophyIconUrl || "assets/covers/gta_vc.jpg";
        const grade = String(t.trophyType || "bronze").toLowerCase();
        const gradeLabel = gradeLabels[grade] || grade;
        const staggerAttr = idx < 10 ? `style="--tc-stagger: ${idx * 32}ms"` : "";
        return `
          <div class="tc-recent-card is-grade-${grade} ${idx < 10 ? "is-stagger-enter" : ""}" data-comm-id="${t.npCommunicationId || ''}" role="button" tabindex="0" ${staggerAttr}>
            <div class="tc-recent-icon-wrap">
              <img src="${iconSrc}" alt="${escapeHtml(t.trophyName)}" class="tc-recent-icon" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'">
              <span class="tc-recent-grade-dot is-grade-${grade}" title="${escapeHtml(gradeLabel)}">${PS5Icons.trophyMini(grade)}</span>
            </div>
            <div class="tc-recent-info">
              <span class="tc-recent-trophy-name">${escapeHtml(t.trophyName)}</span>
              <span class="tc-recent-game-title">${escapeHtml(t.gameTitle || 'PlayStation 5')}</span>
              <div class="tc-recent-meta-row">
                <span class="tc-recent-date">${formatTrophyDate(t.earnedDateTime, isRu)}</span>
                <span class="tc-recent-tier-tag is-grade-${grade}">${escapeHtml(gradeLabel)}</span>
              </div>
            </div>
          </div>
        `;
      }).join("");

      recentListEl.querySelectorAll(".tc-recent-card").forEach(card => {
        const openDetail = () => {
          const cid = card.dataset.commId;
          if (cid) openGameTrophiesDetail(cid);
        };
        card.addEventListener("click", openDetail);
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDetail();
          }
        });
      });
    }
  }

  // Section 2: My Games
  renderTrophyGamesList();
}

function renderTrophyGamesList() {
  const isRu = state.lang === "ru";
  const gamesGrid = $("#tcGamesGrid");
  const countBadge = $("#tcGamesCount");
  if (!gamesGrid) return;

  const filteredGames = psnService.getGames(state.trophyFilter, state.trophySearch);
  if (countBadge) {
    countBadge.textContent = formatGamePlural(filteredGames.length, isRu);
  }

  if (filteredGames.length === 0) {
    _lastTcGridSig = "";
    gamesGrid.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 36px 20px; text-align: center; color: rgba(255, 255, 255, 0.4); font-size: 14px;">
        ${isRu ? "Игры не найдены по текущему запросу" : "No games found matching your search"}
      </div>
    `;
    return;
  }

  const gridSig = `${isRu ? "ru" : "en"}|${state.trophyFilter}|${state.trophySearch}|${filteredGames.map((g) => `${g.npCommunicationId}:${g.progress}`).join(",")}`;
  if (_lastTcGridSig === gridSig && gamesGrid.querySelector(".tc-game-card")) {
    return;
  }
  _lastTcGridSig = gridSig;

  gamesGrid.innerHTML = filteredGames.map((g, idx) => {
    const thumb = g.titleIconUrl || g.trophyTitleIconUrl || "assets/covers/gta_vc.jpg";
    const counts = g.earnedTrophies || { bronze: 0, silver: 0, gold: 0, platinum: 0 };
    const hasPlat = g.platinumEarned || counts.platinum > 0;
    const pct = Math.max(0, Math.min(100, Number(g.progress) || 0));
    const isComplete = pct >= 100;
    const isEmpty = pct === 0 && !hasPlat;
    const platformRaw = String(g.platform || "PS5").trim();
    const isPs4Only = /^ps4$/i.test(platformRaw);
    const platformClass = isPs4Only ? "is-ps4" : "is-ps5";
    const stateClasses = [
      hasPlat ? "is-platinum" : "",
      isComplete ? "is-complete" : "",
      isEmpty ? "is-empty" : "",
      idx === 0 ? "is-ps5-focus" : "",
      idx < 14 ? "is-stagger-enter" : ""
    ].filter(Boolean).join(" ");
    const staggerStyle = idx < 14 ? `style="--tc-stagger: ${idx * 16}ms"` : "";

    return `
      <div class="tc-game-card tc-ps5-row ${stateClasses}" data-comm-id="${g.npCommunicationId}" role="button" tabindex="0" ${staggerStyle}>
        <div class="tc-ps5-row-art">
          <img src="${thumb}" alt="${escapeHtml(g.titleName)}" class="tc-game-thumb" loading="eager" decoding="async" referrerpolicy="no-referrer" onload="if(this.naturalWidth>this.naturalHeight*1.2)this.classList.add('is-wide')" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'">
        </div>
        <div class="tc-ps5-row-main">
          <span class="tc-game-title tc-ps5-row-title" title="${escapeHtml(g.titleName)}">${escapeHtml(g.titleName)}</span>
          <div class="tc-ps5-row-badges">
            <span class="tc-platform-badge tc-ps5-plat-tag ${platformClass}">${escapeHtml(platformRaw)}</span>
          </div>
        </div>
        <div class="tc-ps5-row-plat-slot">
          ${hasPlat ? `<span class="tc-ps5-row-plat-cup" title="${isRu ? "Платина получена" : "Platinum Earned"}">${PS5Icons.trophyCup3D("platinum")}</span>` : ""}
        </div>
        <div class="tc-ps5-row-pct-col">
          <span class="tc-game-progress-val tc-ps5-row-pct">${pct}%</span>
          <div class="tc-game-progress-track tc-ps5-row-track">
            <div class="tc-game-progress-fill tc-ps5-row-fill" style="--fill-scale: ${(pct / 100).toFixed(3)}; width: ${pct}%;"></div>
          </div>
        </div>
        <div class="tc-ps5-row-cups">
          <span class="tc-ps5-row-cup">${PS5Icons.trophyCup3D("gold")}<span>${counts.gold || 0}</span></span>
          <span class="tc-ps5-row-cup">${PS5Icons.trophyCup3D("silver")}<span>${counts.silver || 0}</span></span>
          <span class="tc-ps5-row-cup">${PS5Icons.trophyCup3D("bronze")}<span>${counts.bronze || 0}</span></span>
        </div>
      </div>
    `;
  }).join("");

  gamesGrid.querySelectorAll(".tc-game-thumb").forEach((imgEl) => {
    if (imgEl.complete && imgEl.naturalWidth > imgEl.naturalHeight * 1.2) {
      imgEl.classList.add("is-wide");
    }
  });

  const rows = [...gamesGrid.querySelectorAll(".tc-game-card")];
  const setFocusedRow = (target) => {
    rows.forEach((r) => r.classList.toggle("is-ps5-focus", r === target));
  };

  rows.forEach((card, rowIdx) => {
    const openDetail = () => {
      const cid = card.dataset.commId;
      if (cid) openGameTrophiesDetail(cid);
    };
    card.addEventListener("mouseenter", () => setFocusedRow(card));
    card.addEventListener("focus", () => setFocusedRow(card));
    card.addEventListener("click", openDetail);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDetail();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = rows[Math.min(rows.length - 1, rowIdx + 1)];
        if (next) {
          SoundEngine.focusMove();
          next.focus();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = rows[Math.max(0, rowIdx - 1)];
        if (prev) {
          SoundEngine.focusMove();
          prev.focus();
        }
      }
    });
  });
}

function renderGameDetailTrophiesRows(trophies, thumb, isRu) {
  if (!Array.isArray(trophies) || trophies.length === 0) {
    return `
      <div style="padding:32px; text-align:center; color:rgba(255,255,255,0.45); font-size:14px;">
        ${isRu ? "Загрузка списка призов..." : "Loading trophies..."}
      </div>
    `;
  }
  return trophies.map((t, idx) => {
    const isEarned = !!t.earned;
    const iconSrc = t.trophyIconUrl || thumb;
    const tier = String(t.trophyType || 'bronze').toLowerCase();
    const gradeClass = `tc-trophy-grade-badge--${tier}`;
    const itemStagger = idx < 18 ? `style="--tc-stagger: ${idx * 16}ms"` : "";

    return `
      <div class="tc-trophy-item ${isEarned ? 'is-earned' : 'is-locked'} ${idx < 18 ? 'is-stagger-enter' : ''}" ${itemStagger}>
        <img src="${iconSrc}" alt="${escapeHtml(t.trophyName)}" class="tc-trophy-thumb" loading="eager" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${thumb}'">
        <div class="tc-trophy-content">
          <div class="tc-trophy-name-row">
            <span class="tc-trophy-name">${escapeHtml(t.trophyName)}</span>
            <span class="tc-trophy-grade-badge ${gradeClass}">${PS5Icons.trophyMini(tier)}<span>${tier.toUpperCase()}</span></span>
          </div>
          <span class="tc-trophy-desc">${escapeHtml(t.trophyDetail || '')}</span>
        </div>
        <div class="tc-trophy-status-col">
          ${isEarned
            ? `<span class="tc-earned-date">${PS5Icons.checkMini}<span>${formatTrophyDate(t.earnedDateTime, isRu)}</span></span>`
            : `<span class="tc-locked-text">${PS5Icons.lockMini}<span>${isRu ? "Не получено" : "Locked"}</span></span>`
          }
        </div>
      </div>
    `;
  }).join("");
}

function openGameTrophiesDetail(commId) {
  const isRu = state.lang === "ru";
  const game = psnService.getGame(commId);
  if (!game) return;

  state.activeGameDetailId = commId;
  preloadGameTrophyIcons(game);
  const modal = $("#modalGameTrophiesDetail");
  const body = $("#gameDetailBody");
  if (!modal || !body) return;

  SoundEngine.openDialog();

  const thumb = game.titleIconUrl || game.trophyTitleIconUrl || "assets/covers/gta_vc.jpg";
  const counts = game.earnedTrophies || { bronze: 0, silver: 0, gold: 0, platinum: 0 };
  const trophies = game.trophies || [];

  body.innerHTML = `
    <!-- Game Hero Banner -->
    <div class="tc-game-hero-banner">
      <div class="tc-game-hero-ambience" style="background-image: url('${thumb}')" aria-hidden="true"></div>
      <img src="${thumb}" alt="${escapeHtml(game.titleName)}" class="tc-game-hero-thumb" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'">
      <div class="tc-game-hero-info">
        <h2 class="tc-game-hero-title">${escapeHtml(game.titleName)}</h2>
        <div class="tc-game-hero-meta">
          <span class="tc-platform-badge">${escapeHtml(game.platform || 'PS5')}</span>
          <span class="tc-game-hero-total">${isRu ? "Всего призов:" : "Total trophies:"} ${game.totalTrophiesCount || trophies.length}</span>
        </div>
        <div class="tc-game-progress-row" style="max-width:420px;">
          <div class="tc-game-progress-track">
            <div class="tc-game-progress-fill" style="width:${game.progress}%;"></div>
          </div>
          <span class="tc-game-progress-val">${game.progress}%</span>
        </div>
        <div class="tc-game-cups-mini" style="margin-top:10px;">
          <span class="tc-mini-cup tc-mini-cup--plat">${PS5Icons.trophyMini("platinum")}<span>${counts.platinum || 0}</span></span>
          <span class="tc-mini-cup tc-mini-cup--gold">${PS5Icons.trophyMini("gold")}<span>${counts.gold || 0}</span></span>
          <span class="tc-mini-cup tc-mini-cup--silver">${PS5Icons.trophyMini("silver")}<span>${counts.silver || 0}</span></span>
          <span class="tc-mini-cup tc-mini-cup--bronze">${PS5Icons.trophyMini("bronze")}<span>${counts.bronze || 0}</span></span>
        </div>
      </div>
    </div>

    <!-- Trophies List -->
    <div class="tc-trophy-list" id="tcGameDetailTrophiesList">
      ${renderGameDetailTrophiesRows(trophies, thumb, isRu)}
    </div>
  `;

  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");

  if (trophies.length === 0 && typeof psnService.loadGameDetails === "function") {
    psnService.loadGameDetails(commId).then((loadedGame) => {
      if (!loadedGame || state.activeGameDetailId !== commId) return;
      const listEl = $("#tcGameDetailTrophiesList");
      if (listEl) {
        const list = loadedGame.trophies || [];
        listEl.innerHTML = list.length > 0
          ? renderGameDetailTrophiesRows(list, thumb, isRu)
          : `<div style="padding:32px; text-align:center; color:rgba(255,255,255,0.45); font-size:14px;">${isRu ? "Нет данных о призах для этой игры" : "No trophies available for this title"}</div>`;
      }
      preloadGameTrophyIcons(loadedGame);
    });
  }
}

function closeGameTrophiesDetail() {
  const modal = $("#modalGameTrophiesDetail");
  if (!modal || !modal.classList.contains("active")) return;
  modal.classList.remove("active");
  modal.setAttribute("aria-hidden", "true");
  SoundEngine.cancel();
}

function openPsnJsonImportModal() {
  if (!isOwnerAuthorized()) {
    SoundEngine.error();
    showToast(
      state.lang === "ru" ? "Доступ ограничен" : "Owner Only",
      state.lang === "ru" ? "Импорт и изменение данных доступны только владельцу." : "Only the site owner can import data.",
      PS5Icons.warning
    );
    return;
  }
  closeSettings();
  const modal = $("#modalPsnJsonImport");
  const txt = $("#txtJsonImport");
  const err = $("#jsonImportError");
  if (!modal) return;
  if (txt) txt.value = "";
  if (err) err.style.display = "none";

  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");
  SoundEngine.openDialog();
}

function closePsnJsonImportModal() {
  const modal = $("#modalPsnJsonImport");
  if (!modal || !modal.classList.contains("active")) return;
  modal.classList.remove("active");
  modal.setAttribute("aria-hidden", "true");
  SoundEngine.cancel();
}

function submitPsnJsonImport() {
  const txtEl = $("#txtJsonImport");
  const errEl = $("#jsonImportError");
  if (!txtEl || !errEl) return;

  const val = txtEl.value.trim();
  if (!val) {
    errEl.textContent = state.lang === "ru" ? "Вставьте JSON с данными" : "Please paste JSON data";
    errEl.style.display = "block";
    return;
  }

  const res = psnService.importFromJSON(val);
  if (!res.success) {
    errEl.textContent = res.error;
    errEl.style.display = "block";
    SoundEngine.error();
    return;
  }

  closePsnJsonImportModal();
  SoundEngine.trophyToast();
  showToast(
    state.lang === "ru" ? "Импорт призов PSN" : "PSN Trophy Import",
    state.lang === "ru" ? `✓ Успешно импортировано ${res.count} игр` : `✓ Successfully imported ${res.count} games`,
    PS5Icons.trophy
  );
  applyLanguageAndTelemetry();
}

function openPsnSyncDetailsModal() {
  const isRu = state.lang === "ru";
  const { profile, summary, games } = psnService.getData();
  const stats = summary || psnService.getAggregatedSummary();
  const liveCfg = getLiveSyncSettings();
  const onlineId = stats.onlineId || profile?.onlineId || "Cr1mnsx";
  const psnLookupId = liveCfg.psnOnlineId || stats.psnOnlineId || onlineId;
  const total = stats.totalTrophies || 0;
  const levelText = stats.psnLinked && stats.trophyLevel
    ? `Level ${stats.trophyLevel}`
    : `Brawl ${stats.brawlEarnedCount}/${stats.brawlTotalCount}`;
  const allCaptures = psnService.getCaptures?.("all") || [];
  const capMeta = psnService.capturesMeta || {};
  const capTimeText = capMeta.lastSyncAt
    ? formatCaptureDate(capMeta.lastSyncAt)
    : (isRu ? "ожидание токена PSN" : "awaiting PSN token");

  const statusCardHtml = `
    <div style="padding:14px 16px; background:rgba(255,255,255,0.03); border:1px solid rgba(56,189,248,0.22); border-radius:14px; display:flex; flex-direction:column; gap:8px;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <span style="font-weight:700; font-size:13.5px; color:#ffffff;">
          ${isRu ? "Автосинхронизация PSN & Скриншотов" : "PSN & Captures Auto-Sync"}
        </span>
        <span style="font-size:12px; font-weight:600; color:${allCaptures.length > 0 ? '#4ade80' : '#38bdf8'};">
          ${allCaptures.length > 0
            ? (isRu ? `Загружено снимков: ${allCaptures.length}` : `${allCaptures.length} captures loaded`)
            : (isRu ? "Только чтение (защищено)" : "Read-only (protected)")}
        </span>
      </div>
      <div style="font-size:12px; color:rgba(255,255,255,0.68); line-height:1.5;">
        ${isRu
          ? `Профиль <strong>${escapeHtml(psnLookupId)}</strong> и ссылки синхронизации зафиксированы в системе и защищены от изменений посетителями. Последняя проверка галереи: ${escapeHtml(capTimeText)}.`
          : `Profile <strong>${escapeHtml(psnLookupId)}</strong> and sync endpoints are fixed and protected against visitor edits. Last gallery check: ${escapeHtml(capTimeText)}.`}
      </div>
    </div>
  `;

  const html = `
    <div style="display:flex; flex-direction:column; gap:14px; margin-top:6px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; align-items:center; gap:14px;">
          <img src="${profile?.avatarUrl || 'assets/brawl/avatars/player_avatar.webp'}" style="width:44px; height:44px; border-radius:50%; object-fit:cover;" alt="Avatar" onerror="this.src='assets/brawl/avatars/player_avatar.webp'">
          <div>
            <div style="font-weight:700; font-size:15px; color:#ffffff;">${escapeHtml(psnLookupId)}</div>
            <div style="font-size:12.5px; color:rgba(255,255,255,0.5);">PlayStation Network & Brawl Stars (#2RGUQJQ0R)</div>
          </div>
        </div>
        <span style="padding:4px 10px; border-radius:999px; background:${stats.psnLinked ? 'rgba(34,197,94,0.16)' : 'rgba(56,189,248,0.15)'}; color:${stats.psnLinked ? '#22c55e' : '#38bdf8'}; font-size:12px; font-weight:700; white-space:nowrap;">
          ${stats.psnLinked ? (isRu ? '● PSN Live Эфир' : '● PSN Live') : (isRu ? '● Автосинхронизация' : '● Auto Sync')}
        </span>
      </div>

      <div class="modal-spec-grid">
        <div class="spec-cell">
          <span class="spec-label">${isRu ? "Статус / Навыки" : "Status / Skills"}</span>
          <span class="spec-value" style="color:#f59e0b;">${escapeHtml(levelText)}</span>
        </div>
        <div class="spec-cell">
          <span class="spec-label">${isRu ? "Реальных наград" : "Verified Awards"}</span>
          <span class="spec-value">${Number(total).toLocaleString()}</span>
        </div>
        <div class="spec-cell">
          <span class="spec-label">${isRu ? "Игр в коллекции" : "Tracked Games"}</span>
          <span class="spec-value">${games.length}</span>
        </div>
        <div class="spec-cell">
          <span class="spec-label">${isRu ? "Платины PlayStation" : "PS Platinums"}</span>
          <span class="spec-value" style="color:#38bdf8;">🏆 ${stats.platinum}</span>
        </div>
      </div>

      ${statusCardHtml}
    </div>
  `;

  const modalActions = [
    { text: isRu ? "Обновить всё сейчас" : "Sync All Now", primary: true, action: "act:psn_sync_now" },
    { text: isRu ? "Галерея скринов" : "Captures Gallery", primary: false, action: "modal:media-gallery" }
  ];

  openModal({
    tag: "PLAYSTATION NETWORK",
    title: isRu ? "Синхронизация профиля" : "Profile Sync",
    subtitle: isRu ? "Статус подключения и автообновление" : "Connection status and auto-updates",
    content: html,
    isWide: true,
    actions: modalActions
  });
}

function openTrophiesModal(gameId = "gta-vc") {
  openTrophyCollectionModal();
}

function openPSNModal() {
  openTrophyCollectionModal();
}

function openStoreModal() {
  const isRu = state.lang === "ru";
  SoundEngine.confirm();

  const trending = [
    { id: "re-req", title: "Resident Evil Requiem", price: "$69.99", badge: "PS5", thumb: "assets/covers/cyberpunk.jpg" },
    { id: "gta-6", title: "Grand Theft Auto VI", price: isRu ? "Скоро" : "Just announced", badge: "PS5", thumb: "assets/covers/gta_vc.jpg" },
    { id: "marathon", title: "Marathon", price: "$39.99", badge: "PS5", thumb: "assets/covers/doom.jpg" },
    { id: "cod", title: "Call of Duty®", price: isRu ? "В библиотеке" : "In library", badge: "PS5 | PS4", thumb: "assets/covers/quake3.jpg" },
    { id: "wolverine", title: "Marvel's Wolverine", price: isRu ? "Скоро" : "Just announced", badge: "PS5", thumb: "assets/covers/nfs_u2.jpg" },
    { id: "gtav", title: "Grand Theft Auto V", price: isRu ? "В библиотеке" : "In library", badge: "PS5 | PS4", thumb: "assets/covers/gta_v.jpg" }
  ];

  const html = `
    <div class="ps5-store-shell">
      <div class="ps5-store-top-tabs">
        <span class="ps5-store-top-tab active">${isRu ? "Игры" : "Games"}</span>
        <span class="ps5-store-top-tab">${isRu ? "Мультимедиа" : "Media"}</span>
        <span class="ps5-store-top-tab">${isRu ? "Игроки" : "Players"}</span>
      </div>

      <div class="ps5-store-search-bar">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input type="text" class="ps5-store-search-input" id="inputStoreModalSearch" placeholder="${isRu ? "Поиск игр, дополнений и приложений..." : "Search for games, add-ons, and apps..."}" autocomplete="off" />
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
      </div>

      <div style="display:flex; flex-direction:column; gap:12px;">
        <span class="ps5-store-section-title">${isRu ? "Популярные игры (Trending)" : "Trending games"}</span>
        <div class="ps5-store-trending-grid">
          ${trending.map(g => `
            <div class="ps5-store-game-tile" data-store-gid="${g.id}">
              <img src="${g.thumb}" class="ps5-store-tile-thumb" alt="${g.title}" />
              <div class="ps5-store-tile-body">
                <div class="ps5-store-tile-badges">
                  <span class="ps5-badge-plat">${g.badge}</span>
                </div>
                <span class="ps5-store-tile-name">${g.title}</span>
                <span class="ps5-store-tile-price">${g.price}</span>
              </div>
            </div>
          `).join("")}
        </div>
      </div>

      <div style="display:flex; flex-direction:column; gap:12px; margin-top:4px;">
        <span class="ps5-store-section-title">${isRu ? "Подписки PlayStation Plus и сервисы" : "PlayStation Plus and other subscriptions"}</span>
        <div class="ps5-store-subs-row">
          <div class="ps5-store-sub-card" id="cardSubPsPlus">
            <div class="ps5-store-sub-logo psplus">+</div>
            <div>
              <div class="ps5-store-sub-name">PlayStation Plus</div>
              <div class="ps5-store-sub-hint">${isRu ? "Каталог 400+ игр, онлайн мультиплеер" : "400+ games catalog, online multiplayer"}</div>
            </div>
          </div>

          <div class="ps5-store-sub-card" id="cardSubEaPlay">
            <div class="ps5-store-sub-logo eaplay">EA</div>
            <div>
              <div class="ps5-store-sub-name">EA Play</div>
              <div class="ps5-store-sub-hint">${isRu ? "Ранний доступ, 10% скидки в Store" : "Early access trials, 10% member discount"}</div>
            </div>
          </div>

          <div class="ps5-store-sub-card" id="cardSubGtaPlus">
            <div class="ps5-store-sub-logo gtaplus">GTA+</div>
            <div>
              <div class="ps5-store-sub-name">GTA+</div>
              <div class="ps5-store-sub-hint">${isRu ? "$500,000 каждый месяц, эксклюзивные авто" : "$500,000 monthly, exclusive vehicles"}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  openModal({
    tag: "PLAYSTATION®STORE",
    title: "PlayStation™Store",
    subtitle: isRu ? "Официальная витрина цифровых игр, предзаказов и подписок PS5" : "Official digital games, pre-orders and subscription hub",
    content: html,
    isWide: true,
    actions: []
  });

  const cardEl = $("#modalOverlay .modal-card");
  if (cardEl) cardEl.classList.add("ultra-wide");

  $("#modalOverlay")?.querySelectorAll(".ps5-store-game-tile").forEach(tile => {
    tile.onclick = () => {
      SoundEngine.purchaseUniversalCheckout();
      const gid = tile.dataset.storeGid;
      const g = trending.find(x => x.id === gid);
      if (g) {
        addWishlistItem({ id: g.id, title: g.title, sub: "PS Store" });
      }
    };
  });

  $("#modalOverlay")?.querySelectorAll(".ps5-store-sub-card").forEach(card => {
    card.onclick = () => {
      SoundEngine.purchaseUniversalCheckout();
      showToast("PlayStation Store", isRu ? "Информация о подписке загружена" : "Subscription details loaded", PS5Icons.star);
    };
  });
}

function openMediaGalleryModal(options = {}) {
  const isRu = state.lang === "ru";
  if (!options.silentRefresh) SoundEngine.confirm();

  const filter = options.filter || state.mediaGalleryFilter || "all";
  state.mediaGalleryFilter = filter;

  const allCaptures = psnService.getCaptures?.("all") || [];
  const filteredItems = psnService.getCaptures?.(filter) || [];
  const meta = psnService.capturesMeta || {};
  const isLocalHost = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";

  const gridHtml = filteredItems.length > 0
    ? `
      <div class="ps5-mg-grid">
        ${filteredItems.map((item, idx) => `
          <div class="ps5-mg-card" data-mg-idx="${idx}" title="${escapeHtml(item.title)} (${escapeHtml(item.gameTitle)})">
            ${item.type === "video" && (!item.imageUrl || /\.(mp4|webm)$/i.test(item.imageUrl))
              ? `<video src="${escapeHtml(item.videoUrl || item.localVideoUrl || item.imageUrl)}" muted playsinline preload="metadata" style="width:100%; height:100%; object-fit:cover;"></video>`
              : `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="${idx < 6 ? "eager" : "lazy"}" decoding="async" />`}
            <div class="ps5-mg-trophy-badge">${escapeHtml(item.gameTitle)}</div>
            <div class="ps5-mg-date-badge">${escapeHtml(formatCaptureDate(item.takenAt))}</div>
            ${item.type === "video" ? `<div class="ps5-mg-play-badge">▶</div>` : ""}
          </div>
        `).join("")}
      </div>
    `
    : `
      <div class="ps5-mg-empty">
        <div class="ps5-mg-empty-title">
          ${allCaptures.length === 0
            ? (meta.psnLinked
                ? (isRu ? "В облаке Sony пока нет снимков (0)" : "No captures in Sony Cloud yet (0)")
                : (isRu ? "Снимки PSN ещё не синхронизированы" : "No PSN screenshots synced yet"))
            : (isRu ? "Нет элементов в выбранном фильтре" : "No captures in selected filter")}
        </div>
        <p class="ps5-mg-empty-desc">
          ${isLocalHost
            ? (isRu
                ? "На PS5 включите «Автоотправка» (Настройки → Снимки и трансляции → Снимки) или выберите/перетащите скрины (.jpg/.png/.webp) и видео (.mp4/.webm) с Mac или USB прямо сюда."
                : "Enable PS5 Auto-Upload (Settings → Captures and Broadcasts → Captures) or drop/pick screenshots & clips (.mp4/.webm) here.")
            : (isRu
                ? "На PS5 включите «Автоотправка» (хранит скрины и клипы до 3 мин в течение 14 дней) — новые снимки появятся здесь автоматически."
                : "Enable PS5 Auto-Upload (stores screenshots & clips up to 3 min for 14 days) — new captures will appear here automatically.")}
        </p>
        ${isLocalHost && allCaptures.length === 0 ? `
          <div style="display:flex; gap:10px; flex-wrap:wrap; justify-content:center;">
            <button type="button" id="btnMgPickFiles" class="ps5-btn-primary" style="padding:9px 18px; border-radius:999px; font-size:13px;">${isRu ? "Выбрать скрины и видео (Mac / USB / PS App)" : "Pick Screenshots & Videos"}</button>
            <button type="button" id="btnMgRefreshEmpty" class="ps5-btn-sec ps5-btn-sec--sm">${isRu ? "Проверить обновления" : "Check Updates"}</button>
          </div>
          <div class="ps5-mg-local-sync" style="margin-top:6px;">
            <input id="inputLocalNpssoSync" type="text" autocomplete="off" placeholder="${isRu ? '@telegram_канал, t.me/... или PSN npsso' : '@telegram_channel, t.me/... or PSN npsso'}" />
            <button type="button" id="btnLocalNpssoSync" class="ps5-btn-sec ps5-btn-sec--sm">${isRu ? "Синхронизировать" : "Sync"}</button>
          </div>
          <div id="localNpssoSyncStatus" style="font-size:12px; color:#94a3b8;"></div>
        ` : `
          <div style="display:flex; gap:10px; flex-wrap:wrap; justify-content:center;">
            <button type="button" id="btnMgRefreshEmpty" class="ps5-btn-sec ps5-btn-sec--sm">${isRu ? "Проверить обновления" : "Check Updates"}</button>
          </div>
        `}
      </div>
    `;

  const syncTimeLabel = meta.lastSyncAt ? formatCaptureDate(meta.lastSyncAt) : (isRu ? "Ожидание" : "Pending");

  const html = `
    <div class="ps5-mg-shell" id="ps5MgDropZone">
      ${isLocalHost ? `<input id="inputLocalFilesUpload" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" multiple hidden />` : ""}
      <div class="ps5-mg-tabs-row">
        <div class="ps5-mg-tabs">
          <button type="button" class="ps5-mg-tab${filter === "all" ? " active" : ""}" data-mg-filter="all">${isRu ? `Все (${allCaptures.length})` : `All (${allCaptures.length})`}</button>
          <button type="button" class="ps5-mg-tab${filter === "screenshot" ? " active" : ""}" data-mg-filter="screenshot">${isRu ? "Скриншоты" : "Screenshots"}</button>
          <button type="button" class="ps5-mg-tab${filter === "video" ? " active" : ""}" data-mg-filter="video">${isRu ? "Видеоклипы" : "Video Clips"}</button>
        </div>
        <div class="ps5-mg-toolbar">
          <span style="font-size:12px; color:rgba(255,255,255,0.55);">${isRu ? `Синк: ${syncTimeLabel}` : `Sync: ${syncTimeLabel}`}</span>
          ${isLocalHost && allCaptures.length > 0 ? `<button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnMgPickFilesToolbar">${isRu ? "+ Добавить" : "+ Add"}</button>` : ""}
          <button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnMgSyncNow">${isRu ? "Обновить" : "Refresh"}</button>
        </div>
      </div>
      ${gridHtml}
    </div>
  `;

  openModal({
    tag: "PSN MEDIA GALLERY",
    title: isRu ? "Галерея мультимедиа PSN" : "PSN Media Gallery",
    subtitle: isRu
      ? `Снимки экрана PlayStation Network (${escapeHtml(meta.onlineId || "Cr1mnsx")})`
      : `PlayStation Network Captures (${escapeHtml(meta.onlineId || "Cr1mnsx")})`,
    content: html,
    isWide: true,
    actions: []
  });

  const cardEl = $("#modalOverlay .modal-card");
  if (cardEl) cardEl.classList.add("ultra-wide");

  $("#modalOverlay")?.querySelectorAll(".ps5-mg-tab[data-mg-filter]").forEach((btn) => {
    btn.onclick = () => openMediaGalleryModal({ filter: btn.dataset.mgFilter, silentRefresh: true });
  });

  const handleLocalFiles = async (fileList) => {
    const statusEl = $("#localNpssoSyncStatus");
    if (statusEl) {
      statusEl.style.color = "#94a3b8";
      statusEl.textContent = isRu ? "Сохранение скриншотов в галерею..." : "Saving screenshots...";
    }
    try {
      const res = await psnService.uploadLocalCaptures(fileList);
      applyLanguageAndTelemetry();
      openMediaGalleryModal({ filter: "all", silentRefresh: true });
      showToast("PSN Media Gallery", isRu ? `Добавлено скриншотов: ${res.added}` : `Added ${res.added} screenshots`, PS5Icons.check);
    } catch (err) {
      if (statusEl) {
        statusEl.style.color = "#f87171";
        statusEl.textContent = err.message;
      } else {
        showToast("PSN Media Gallery", err.message, PS5Icons.warning);
      }
    }
  };

  const fileInput = $("#inputLocalFilesUpload");
  $("#btnMgPickFiles")?.addEventListener("click", () => fileInput?.click());
  $("#btnMgPickFilesToolbar")?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", (e) => {
    if (e.target?.files?.length) handleLocalFiles(e.target.files);
  });

  if (isLocalHost) {
    const dropZone = $("#ps5MgDropZone");
    dropZone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.style.outline = "2px dashed rgba(56,189,248,0.65)";
    });
    dropZone?.addEventListener("dragleave", () => {
      dropZone.style.outline = "none";
    });
    dropZone?.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.style.outline = "none";
      if (e.dataTransfer?.files?.length) handleLocalFiles(e.dataTransfer.files);
    });
  }

  $("#btnMgSyncNow")?.addEventListener("click", async () => {
    await psnService.loadCaptures({ silent: false });
    openMediaGalleryModal({ filter: state.mediaGalleryFilter, silentRefresh: true });
    showToast("PSN Media Gallery", isRu ? "Список снимков обновлён" : "Captures refreshed", PS5Icons.star);
  });

  $("#btnMgRefreshEmpty")?.addEventListener("click", async () => {
    await psnService.loadCaptures({ silent: false });
    openMediaGalleryModal({ filter: state.mediaGalleryFilter, silentRefresh: true });
  });

  $("#btnLocalNpssoSync")?.addEventListener("click", async () => {
    const val = $("#inputLocalNpssoSync")?.value?.trim() || "";
    const statusEl = $("#localNpssoSyncStatus");
    if (!val) {
      if (statusEl) statusEl.textContent = isRu ? "Укажите @telegram_канал, t.me/... или PSN npsso." : "Enter @telegram_channel, t.me/... or PSN npsso.";
      return;
    }
    const isTelegram = val.startsWith("@") || /(^|\/)(t\.me|telegram\.me)\//i.test(val) || /^[a-zA-Z0-9_]{3,32}$/.test(val);
    if (statusEl) {
      statusEl.style.color = "#94a3b8";
      statusEl.textContent = isTelegram
        ? (isRu ? "Загрузка скринов из Telegram..." : "Syncing captures from Telegram...")
        : (isRu ? "Синхронизация с Sony PSN..." : "Syncing with Sony PSN...");
    }
    try {
      const m = isTelegram
        ? await psnService.syncCapturesFromTelegram(val)
        : await psnService.syncCapturesFromNpsso(val);
      applyLanguageAndTelemetry();
      openMediaGalleryModal({ filter: "all", silentRefresh: true });
      showToast("PSN Media Gallery", isRu ? `Загружено снимков: ${m.totalCaptures}` : `Fetched ${m.totalCaptures} captures`, PS5Icons.check);
    } catch (err) {
      if (statusEl) {
        statusEl.style.color = "#f87171";
        statusEl.textContent = err.message;
      }
    }
  });

  $("#modalOverlay")?.querySelectorAll(".ps5-mg-card").forEach((card) => {
    card.onclick = () => {
      const idx = parseInt(card.dataset.mgIdx, 10);
      const it = filteredItems[idx];
      if (it) openMediaLightbox(it);
    };
  });
}

function openMediaLightbox(item) {
  const isRu = state.lang === "ru";
  SoundEngine.takeScreenshot();

  const imgSrc = item.imageUrl || item.localUrl || "";
  const videoSrc = item.type === "video" ? (item.videoUrl || item.localVideoUrl || (/\.(mp4|webm)$/i.test(imgSrc) ? imgSrc : "")) : "";
  const mediaSrc = videoSrc || imgSrc;
  const gameTitle = item.gameTitle || item.game || "PlayStation 5";
  const resText = item.width && item.height ? `${item.width}×${item.height}` : "PSN Cloud HD/4K";
  const sizeKb = item.fileSize ? `${(item.fileSize / 1024 / 1024).toFixed(2)} MB` : "—";
  const dateText = formatCaptureDate(item.takenAt || item.date);

  const playerHtml = videoSrc
    ? `<video src="${escapeHtml(videoSrc)}" ${imgSrc && !/\.(mp4|webm)$/i.test(imgSrc) ? `poster="${escapeHtml(imgSrc)}"` : ""} controls autoplay playsinline loop style="width:100%; height:100%; object-fit:contain;"></video>`
    : `<img src="${escapeHtml(imgSrc)}" style="width:100%; height:100%; object-fit:contain;" alt="${escapeHtml(item.title)}" />`;

  const html = `
    <div style="display:flex; flex-direction:column; gap:14px; width:100%;">
      <div style="position:relative; width:100%; aspect-ratio:16/9; border-radius:14px; overflow:hidden; background:#000; box-shadow:0 14px 40px rgba(0,0,0,0.8);">
        ${playerHtml}
        <div style="position:absolute; bottom:12px; left:12px; padding:4px 10px; border-radius:6px; background:rgba(0,0,0,0.8); color:#ffffff; font-size:12px; font-weight:600; border:1px solid rgba(255,255,255,0.2); pointer-events:none;">
          ${escapeHtml(gameTitle)}
        </div>
      </div>

      <div class="modal-spec-grid">
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Игра" : "Game"}</span><span class="spec-val">${escapeHtml(gameTitle)}</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Разрешение" : "Resolution"}</span><span class="spec-val">${escapeHtml(resText)}</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Дата снимка" : "Date"}</span><span class="spec-val">${escapeHtml(dateText)}</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Размер / Тип" : "Size / Format"}</span><span class="spec-val">${escapeHtml(`${sizeKb} · ${item.fileType || (videoSrc ? "video/mp4" : "image/jpeg")}`)}</span></div>
      </div>
    </div>
  `;

  openModal({
    tag: videoSrc ? "PSN VIDEO CLIP" : "PSN CAPTURE PREVIEW",
    title: item.title || gameTitle,
    subtitle: gameTitle,
    content: html,
    isWide: true,
    actions: [
      {
        text: videoSrc ? (isRu ? "Скачать видео" : "Download Video") : (isRu ? "Скачать снимок" : "Download Image"),
        primary: false,
        onClick: () => {
          const a = document.createElement("a");
          a.href = mediaSrc;
          const ext = videoSrc ? (/\.webm/i.test(videoSrc) ? "webm" : "mp4") : "jpg";
          a.download = `${(item.title || "psn_capture").replace(/[^a-z0-9_-]/gi, "_")}.${ext}`;
          a.click();
        }
      },
      {
        text: isRu ? "Назад в галерею" : "Back to Gallery",
        primary: true,
        action: "modal:back_gallery"
      }
    ]
  });
}

function openNetworkDiagnosticsModal() {
  const isRu = state.lang === "ru";
  const isOnline = navigator.onLine;
  const conn = navigator.connection || {};
  const effType = conn.effectiveType ? conn.effectiveType.toUpperCase() : "Wi-Fi 6 (802.11ax)";
  const rtt = conn.rtt ? `${conn.rtt} ms` : "22 ms";

  const html = `
    <div style="display:flex; flex-direction:column; gap:14px; margin-top:8px;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 18px; border-radius:14px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex; align-items:center; gap:12px;">
          <span style="width:10px; height:10px; border-radius:50%; background:#94a3b8; box-shadow:0 0 10px rgba(148, 163, 184, 0.7);"></span>
          <span style="font-weight:600; font-size:14.5px;">${isRu ? "Состояние подключения к сети" : "Network Connection Status"}</span>
        </div>
        <span style="font-size:13px; font-weight:700; color:#94a3b8;">${isRu ? "Статус не проверен" : "Status unverified"}</span>
      </div>

      <div class="modal-spec-grid">
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Тип соединения" : "Connection Type"}</span><span class="spec-val">${effType}</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Задержка (Ping)" : "Round Trip Latency"}</span><span class="spec-val">${rtt}</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Шифрование" : "Security"}</span><span class="spec-val">WPA3-Personal</span></div>
        <div class="modal-spec-box"><span class="spec-label">NAT Type</span><span class="spec-val">Type 2 (Moderate)</span></div>
      </div>

      <div style="display:flex; flex-direction:column; gap:8px; margin-top:6px;">
        <span style="font-size:13px; font-weight:600; color:rgba(255,255,255,0.7);">${isRu ? "Службы PlayStation Network:" : "PlayStation Network Services:"}</span>
        <div style="display:flex; justify-content:space-between; font-size:12.5px; padding:8px 12px; background:rgba(255,255,255,0.03); border-radius:8px;">
          <span>${isRu ? "Управление учетной записью" : "Account Management"}</span>
          <span style="color:#94a3b8; font-weight:600;">● ${isRu ? "Статус не проверен" : "Status unverified"}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:12.5px; padding:8px 12px; background:rgba(255,255,255,0.03); border-radius:8px;">
          <span>${isRu ? "Игры и социальные сети" : "Gaming and Social"}</span>
          <span style="color:#94a3b8; font-weight:600;">● ${isRu ? "Статус не проверен" : "Status unverified"}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:12.5px; padding:8px 12px; background:rgba(255,255,255,0.03); border-radius:8px;">
          <span>${isRu ? "PlayStation Store" : "PlayStation Store"}</span>
          <span style="color:#94a3b8; font-weight:600;">● ${isRu ? "Статус не проверен" : "Status unverified"}</span>
        </div>
      </div>
    </div>
  `;

  openModal({
    tag: "PLAYSTATION®NETWORK",
    title: isRu ? "Диагностика сети PS5" : "PS5 Network Diagnostics",
    subtitle: isRu ? "Проверка сетевого оборудования и служб PlayStation Network" : "Network status and PlayStation Network services check",
    content: html,
    isWide: true,
    actions: [
      {
        text: isRu ? "Повторить проверку" : "Test Connection",
        primary: true,
        action: "modal:test_network"
      }
    ]
  });
}

function openRemotePlayModal() {
  const isRu = state.lang === "ru";
  const pin = Math.floor(10000000 + Math.random() * 90000000);
  const html = `
    <div style="display:flex; flex-direction:column; gap:16px; margin-top:8px;">
      <p style="font-size:14px; color:rgba(255,255,255,0.8); line-height:1.5;">
        ${isRu ? "Транслируйте игры с консоли PlayStation®5 на ваш ПК, Mac, смартфон iOS / Android или устройство PlayStation Portal с разрешением до 1080p и 60 FPS с поддержкой DualSense." : "Stream games from your PlayStation®5 console to your PC, Mac, iOS/Android device or PlayStation Portal with up to 1080p 60 FPS and full DualSense haptics."}
      </p>

      <div style="display:flex; align-items:center; justify-content:space-between; padding:18px 22px; border-radius:14px; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.25);">
        <div>
          <span style="font-size:12px; font-weight:600; color:#38bdf8; letter-spacing:0.06em; text-transform:uppercase;">${isRu ? "Одноразовый код сопряжения" : "Pairing PIN"}</span>
          <div style="font-size:28px; font-weight:800; letter-spacing:0.18em; color:#ffffff; font-family:monospace; margin-top:4px;">${pin}</div>
        </div>
        <span style="font-size:11.5px; color:rgba(255,255,255,0.5);">${isRu ? "Действителен 300 сек" : "Expires in 300s"}</span>
      </div>

      <div class="modal-spec-grid">
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Рекомендуемая сеть" : "Recommended Network"}</span><span class="spec-val">5 GHz Wi-Fi / LAN 1 Gbps</span></div>
        <div class="modal-spec-box"><span class="spec-label">${isRu ? "Качество потока" : "Stream Quality"}</span><span class="spec-val">1080p 60 FPS HDR</span></div>
      </div>
    </div>
  `;

  openModal({
    tag: "PS REMOTE PLAY",
    title: isRu ? "Дистанционная игра PS Remote Play" : "PlayStation Remote Play",
    subtitle: isRu ? "Подключение портативных устройств и ПК к вашей PlayStation®5" : "Connect portable devices and PCs to your PlayStation®5",
    content: html,
    isWide: true,
    actions: []
  });
}

// ============================================================
// Recent Played Games Carousel (15-min Auto-Rotation + Modal)
// & Real PSN Achievements (Widget + All Achievements Modal)
// ============================================================
const ACTIVITY_ROTATE_INTERVAL_MS = 2800; // 2.8 seconds auto-rotation
let activityRotateTimer = null;
let _achvAllCacheSig = "";
let _achvAllCacheList = [];
let _achvLoadingPromise = null;

function getGradeLabel(grade, isRu) {
  const g = String(grade || "bronze").toLowerCase();
  const ru = { platinum: "Платина", gold: "Золото", silver: "Серебро", bronze: "Бронза" };
  const en = { platinum: "Platinum", gold: "Gold", silver: "Silver", bronze: "Bronze" };
  return (isRu ? ru : en)[g] || g;
}

function formatShortActivityDate(iso, isRu) {
  if (!iso) return isRu ? "Недавно" : "Recently";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return isRu ? "Недавно" : "Recently";
  return d.toLocaleDateString(isRu ? "ru-RU" : "en-US", { day: "numeric", month: "short", year: "numeric" });
}

function getRecentPlayedPsnGames(limit = 12) {
  const all = psnService.getData()?.games || [];
  const psnOnly = all.filter((g) => g && !g.isBrowserGame && (g.lastUpdatedDateTime || g.progress > 0 || g.totalTrophiesCount > 0));
  const pool = psnOnly.length > 0 ? psnOnly : all;
  return [...pool]
    .sort((a, b) => new Date(b.lastUpdatedDateTime || 0).getTime() - new Date(a.lastUpdatedDateTime || 0).getTime())
    .slice(0, limit);
}

function renderWelcomeActivityWidget(dir = 0) {
  const recentGames = getRecentPlayedPsnGames(12);
  if (recentGames.length === 0) return;

  const isRu = state.lang === "ru";
  const safeIdx = ((state.activityCarouselIdx % recentGames.length) + recentGames.length) % recentGames.length;
  state.activityCarouselIdx = safeIdx;
  const game = recentGames[safeIdx];

  const coverUrl = game.titleIconUrl || game.trophyTitleIconUrl || "assets/covers/gta_vc.jpg";
  const earned = game.earnedTrophies || {};
  const earnedCount = Number(earned.bronze || 0) + Number(earned.silver || 0) + Number(earned.gold || 0) + Number(earned.platinum || 0);
  const pct = Math.max(0, Math.min(100, Number(game.progress) || 0));
  const dateText = formatShortActivityDate(game.lastUpdatedDateTime, isRu);
  const dirClass = dir < 0 ? "is-switching-prev" : "is-switching-next";

  const bgEl = $("#welcomeActivityBg");
  const changed = bgEl && bgEl.dataset.actBg !== coverUrl;
  if (bgEl && changed) {
    bgEl.dataset.actBg = coverUrl;
    bgEl.style.backgroundImage = `url('${coverUrl}')`;
    bgEl.classList.remove("is-switching", "is-switching-next", "is-switching-prev");
    void bgEl.offsetWidth;
    bgEl.classList.add("is-switching", dirClass);
  }

  const bottomEl = $("#welcomeActivityInner .ps5-activity-bottom");
  if (bottomEl && changed) {
    bottomEl.classList.remove("is-switching", "is-switching-next", "is-switching-prev");
    void bottomEl.offsetWidth;
    bottomEl.classList.add("is-switching", dirClass);
  }

  const thumbEl = $("#welcomeActivityThumb");
  if (thumbEl && thumbEl.dataset.actSrc !== coverUrl) {
    thumbEl.dataset.actSrc = coverUrl;
    thumbEl.src = coverUrl;
    thumbEl.alt = game.titleName || "PS5";
    thumbEl.onerror = () => { thumbEl.src = "assets/covers/gta_vc.jpg"; };
  }

  if ($("#welcomeActivityBarFill")) {
    $("#welcomeActivityBarFill").style.width = `${pct}%`;
  }
  if ($("#lblFriendActivityGame")) {
    $("#lblFriendActivityGame").textContent = game.titleName || "PlayStation 5";
  }
  if ($("#lblFriendActivityStats")) {
    $("#lblFriendActivityStats").textContent = isRu
      ? `Прогресс ${pct}% · Призов: ${earnedCount}`
      : `Progress ${pct}% · Trophies: ${earnedCount}`;
  }
  if ($("#lblFriendActivitySub")) {
    $("#lblFriendActivitySub").textContent = safeIdx === 0
      ? (isRu ? `Последняя игра · ${dateText}` : `Last played · ${dateText}`)
      : (isRu ? `Недавняя игра · ${dateText}` : `Recent · ${dateText}`);
  }

  const dotsEl = $("#welcomeActivityDots");
  if (dotsEl) {
    const dotCount = Math.min(recentGames.length, 6);
    const activeDot = safeIdx % dotCount;
    if (dotsEl.children.length !== dotCount) {
      dotsEl.innerHTML = Array.from(
        { length: dotCount },
        (_, i) => `<button type="button" class="ps5-activity-dot" data-act-dot="${i}" aria-label="${isRu ? `Игра ${i + 1}` : `Game ${i + 1}`}"></button>`
      ).join("");
      dotsEl.querySelectorAll(".ps5-activity-dot").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const targetIdx = parseInt(btn.dataset.actDot, 10);
          if (!Number.isFinite(targetIdx)) return;
          const prevIdx = state.activityCarouselIdx || 0;
          const dirSign = targetIdx >= (prevIdx % dotCount) ? 1 : -1;
          state.activityCarouselIdx = targetIdx;
          SoundEngine.focusMove();
          renderWelcomeActivityWidget(dirSign);
          resetActivityCarouselTimer();
        });
      });
    }
    Array.from(dotsEl.children).forEach((dot, i) => {
      const active = i === activeDot;
      dot.classList.toggle("is-active", active);
      if (active) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
  }
}

function resetActivityCarouselTimer() {
  if (activityRotateTimer) clearInterval(activityRotateTimer);
  activityRotateTimer = setInterval(() => {
    if ($("#modalOverlay")?.classList.contains("active")) return;
    stepWelcomeActivity(1, { restartTimer: false, silentSound: true });
  }, ACTIVITY_ROTATE_INTERVAL_MS);
}

function stepWelcomeActivity(delta, { restartTimer = true, silentSound = false } = {}) {
  const recentGames = getRecentPlayedPsnGames(12);
  if (recentGames.length === 0) return;
  state.activityCarouselIdx = (state.activityCarouselIdx + delta + recentGames.length) % recentGames.length;
  renderWelcomeActivityWidget(delta);
  if (!silentSound) SoundEngine.focusMove();
  if ($("#modalOverlay")?.classList.contains("active") && $("#ps5RecentCarouselShell")) {
    openRecentActivityCarouselModal({ index: state.activityCarouselIdx, dir: delta, silent: true });
  }
  if (restartTimer) resetActivityCarouselTimer();
}

function buildRecentCarouselCardHtml(g, isRu, dir = 0) {
  const cover = g.titleIconUrl || g.trophyTitleIconUrl || "assets/covers/gta_vc.jpg";
  const earned = g.earnedTrophies || { platinum: 0, gold: 0, silver: 0, bronze: 0 };
  const pct = Math.max(0, Math.min(100, Number(g.progress) || 0));
  const dateText = formatShortActivityDate(g.lastUpdatedDateTime, isRu);
  const animClass = dir > 0 ? "is-entering-next" : dir < 0 ? "is-entering-prev" : "is-entering";

  return `
    <div class="ps5-rc-card ${animClass}">
      <div class="ps5-rc-card-bg" style="background-image:url('${escapeHtml(cover)}');"></div>
      <div class="ps5-rc-cover-wrap">
        <img src="${escapeHtml(cover)}" alt="${escapeHtml(g.titleName)}" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'" />
      </div>
      <div class="ps5-rc-body">
        <div class="ps5-rc-meta-row">
          <span class="ps5-rc-platform">${escapeHtml(g.platform || "PS5")}</span>
          <span class="ps5-rc-date">${escapeHtml(dateText)}</span>
        </div>
        <h3 class="ps5-rc-title">${escapeHtml(g.titleName)}</h3>
        <div class="ps5-rc-progress-row">
          <div class="ps5-rc-progress-top">
            <span>${isRu ? "Прогресс трофеев" : "Trophy Progress"}</span>
            <span class="ps5-rc-progress-pct">${pct}%</span>
          </div>
          <div class="ps5-rc-bar-track">
            <div class="ps5-rc-bar-fill" style="width:${pct}%;"></div>
          </div>
        </div>
        <div class="ps5-rc-cups-grid">
          <div class="ps5-rc-cup-box ps5-rc-cup-box--platinum">
            <span class="ps5-rc-cup-icon">${PS5Icons.trophyCup3D("platinum")}</span>
            <div><div class="ps5-rc-cup-num">${Number(earned.platinum || 0)}</div><div class="ps5-rc-cup-lbl">${isRu ? "Платина" : "Plat"}</div></div>
          </div>
          <div class="ps5-rc-cup-box ps5-rc-cup-box--gold">
            <span class="ps5-rc-cup-icon">${PS5Icons.trophyCup3D("gold")}</span>
            <div><div class="ps5-rc-cup-num">${Number(earned.gold || 0)}</div><div class="ps5-rc-cup-lbl">${isRu ? "Золото" : "Gold"}</div></div>
          </div>
          <div class="ps5-rc-cup-box ps5-rc-cup-box--silver">
            <span class="ps5-rc-cup-icon">${PS5Icons.trophyCup3D("silver")}</span>
            <div><div class="ps5-rc-cup-num">${Number(earned.silver || 0)}</div><div class="ps5-rc-cup-lbl">${isRu ? "Серебро" : "Silver"}</div></div>
          </div>
          <div class="ps5-rc-cup-box ps5-rc-cup-box--bronze">
            <span class="ps5-rc-cup-icon">${PS5Icons.trophyCup3D("bronze")}</span>
            <div><div class="ps5-rc-cup-num">${Number(earned.bronze || 0)}</div><div class="ps5-rc-cup-lbl">${isRu ? "Бронза" : "Bronze"}</div></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function syncRecentStripScroll(idx, smooth = true) {
  const strip = $("#ps5RcMiniStrip");
  if (!strip) return;
  let activeBtn = null;
  strip.querySelectorAll("[data-rc-idx]").forEach((btn) => {
    const active = parseInt(btn.dataset.rcIdx, 10) === idx;
    btn.classList.toggle("is-active", active);
    if (active) activeBtn = btn;
  });
  if (activeBtn) {
    const targetLeft = activeBtn.offsetLeft - (strip.clientWidth - activeBtn.clientWidth) / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: smooth ? "smooth" : "auto" });
  }
  const card = $("#modalOverlay .modal-card");
  if (card && card.scrollLeft !== 0) card.scrollLeft = 0;
  const body = $("#modalBody");
  if (body && body.scrollLeft !== 0) body.scrollLeft = 0;
}

function openRecentActivityCarouselModal(options = {}) {
  const isRu = state.lang === "ru";
  const recentGames = getRecentPlayedPsnGames(12);
  if (!options.silent) SoundEngine.openDialog();

  const prevIdx = state.activityCarouselIdx || 0;
  if (typeof options.index === "number" && recentGames.length > 0) {
    state.activityCarouselIdx = ((options.index % recentGames.length) + recentGames.length) % recentGames.length;
    renderWelcomeActivityWidget(options.dir || 0);
  }

  const idx = recentGames.length > 0
    ? ((state.activityCarouselIdx % recentGames.length) + recentGames.length) % recentGames.length
    : 0;
  const g = recentGames[idx];

  if (!g) {
    return openTrophyCollectionModal();
  }

  const coverUrl = g.titleIconUrl || g.trophyTitleIconUrl || "assets/covers/gta_vc.jpg";
  const dir = typeof options.dir === "number" ? options.dir : (idx >= prevIdx ? 1 : -1);

  const existingShell = $("#ps5RecentCarouselShell");
  if (existingShell && $("#modalOverlay")?.classList.contains("active")) {
    const rcBg = $("#modalRcBackdrop");
    if (rcBg) rcBg.style.backgroundImage = `url('${coverUrl}')`;
    const wrap = $("#ps5RecentCarouselCardWrap");
    if (wrap) wrap.innerHTML = buildRecentCarouselCardHtml(g, isRu, dir);
    syncRecentStripScroll(idx, true);
    return;
  }

  const html = `
    <div class="ps5-rc-shell" id="ps5RecentCarouselShell">
      <div class="ps5-rc-stage">
        <button type="button" class="ps5-rc-arrow" id="btnRcPrev" aria-label="${isRu ? "Предыдущая игра" : "Previous game"}">‹</button>
        <div class="ps5-rc-card-wrap" id="ps5RecentCarouselCardWrap">
          ${buildRecentCarouselCardHtml(g, isRu, 0)}
        </div>
        <button type="button" class="ps5-rc-arrow" id="btnRcNext" aria-label="${isRu ? "Следующая игра" : "Next game"}">›</button>
      </div>

      <div class="ps5-rc-strip" id="ps5RcMiniStrip">
        ${recentGames.map((item, i) => `
          <button type="button" class="ps5-rc-mini${i === idx ? " is-active" : ""}" data-rc-idx="${i}">
            <img src="${escapeHtml(item.titleIconUrl || "assets/covers/gta_vc.jpg")}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'" />
            <div style="min-width:0; flex:1;">
              <span class="ps5-rc-mini-name">${escapeHtml(item.titleName)}</span>
              <span class="ps5-rc-mini-meta">${escapeHtml(item.platform || "PS5")} · ${Number(item.progress || 0)}%</span>
            </div>
          </button>
        `).join("")}
      </div>
    </div>
  `;

  openModal({
    tag: "",
    title: isRu ? "Последние игры в PSN" : "Recent PSN Games",
    subtitle: "",
    content: html,
    isWide: true,
    rcBackdrop: coverUrl,
    actions: [
      { text: isRu ? "Призы этой игры" : "Game Trophies", primary: true, action: "rc:active_game_trophies" }
    ]
  });

  syncRecentStripScroll(idx, false);

  $("#btnRcPrev")?.addEventListener("click", () => stepWelcomeActivity(-1));
  $("#btnRcNext")?.addEventListener("click", () => stepWelcomeActivity(1));
  $("#ps5RcMiniStrip")?.querySelectorAll("[data-rc-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetIdx = parseInt(btn.dataset.rcIdx, 10);
      if (Number.isFinite(targetIdx)) {
        const navDir = targetIdx >= (state.activityCarouselIdx || 0) ? 1 : -1;
        SoundEngine.focusMove();
        openRecentActivityCarouselModal({ index: targetIdx, dir: navDir, silent: true });
        resetActivityCarouselTimer();
      }
    });
  });
}

function renderWelcomeTrophyProgressWidget() {
  const isRu = state.lang === "ru";
  const { recentTrophies, summary } = psnService.getData();
  const latest = recentTrophies?.[0] || null;
  const totalCount = summary?.totalTrophies || recentTrophies?.length || 0;

  const badgeEl = $("#tpGameBadge");
  const iconWrap = $("#tpRecentIconWrap");
  const nameEl = $("#tpRecentName");
  const tierEl = $("#tpRecentTier");

  if (!latest) {
    if (badgeEl) badgeEl.textContent = "PSN";
    if (iconWrap) iconWrap.innerHTML = PS5Icons.trophyMini("platinum");
    if (nameEl) nameEl.textContent = isRu ? "Последние достижения" : "Recent Achievements";
    if (tierEl) tierEl.textContent = isRu ? `Всего наград: ${totalCount}` : `Total awards: ${totalCount}`;
    return;
  }

  const grade = String(latest.trophyType || "bronze").toLowerCase();
  const gradeLabel = getGradeLabel(grade, isRu);
  const dateText = formatShortActivityDate(latest.earnedDateTime, isRu);

  if (badgeEl) {
    badgeEl.textContent = latest.gameTitle || "PSN";
    badgeEl.title = latest.gameTitle || "PSN";
  }
  if (iconWrap) {
    if (latest.trophyIconUrl) {
      iconWrap.innerHTML = `<img src="${escapeHtml(latest.trophyIconUrl)}" alt="${escapeHtml(latest.trophyName)}" referrerpolicy="no-referrer" />`;
      const img = iconWrap.querySelector("img");
      if (img) {
        img.onerror = () => { iconWrap.innerHTML = PS5Icons.trophyMini(grade); };
      }
    } else {
      iconWrap.innerHTML = PS5Icons.trophyMini(grade);
    }
  }
  if (nameEl) {
    nameEl.textContent = latest.trophyName || "Trophy";
    nameEl.title = latest.trophyName || "";
  }
  if (tierEl) {
    tierEl.textContent = `${gradeLabel} · ${dateText} · ${isRu ? `Всего ${totalCount}` : `${totalCount} total`}`;
  }
}

function isBrawlOrBrowserTitle(item, gamesById) {
  const commId = String(item?.npCommunicationId || "");
  if (!commId && /brawl/i.test(String(item?.gameTitle || ""))) return true;
  if (commId === "NPWR_BRAWL_STARS_2RGUQJQ0R" || /brawl/i.test(commId)) return true;
  const g = gamesById?.get(commId);
  if (g && g.isBrowserGame) return true;
  if (/brawl\s*stars/i.test(String(item?.gameTitle || g?.titleName || ""))) return true;
  return false;
}

async function ensureAllEarnedAchievementsLoaded() {
  const data = psnService.getData();
  const games = (data.games || []).filter((g) => g && !g.isBrowserGame);
  const gamesById = new Map(games.map((g) => [g.npCommunicationId, g]));
  const sig = `psn_only|${data.profile?.lastSyncAt || ""}|${games.length}|${data.recentTrophies?.length || 0}`;
  if (_achvAllCacheSig === sig && _achvAllCacheList.length > 0) {
    return _achvAllCacheList;
  }
  if (_achvLoadingPromise) return _achvLoadingPromise;

  _achvLoadingPromise = (async () => {
    const earnedGames = games.filter((g) => {
      const e = g.earnedTrophies || {};
      return (Number(e.bronze || 0) + Number(e.silver || 0) + Number(e.gold || 0) + Number(e.platinum || 0)) > 0;
    });

    const batchSize = 12;
    for (let i = 0; i < earnedGames.length; i += batchSize) {
      await Promise.allSettled(
        earnedGames.slice(i, i + batchSize).map((g) => psnService.loadGameDetails(g.npCommunicationId))
      );
    }

    const byKey = new Map();
    const pushItem = (t, fallbackCommId = "", fallbackTitle = "") => {
      if (!t || t.earned === false) return;
      const commId = t.npCommunicationId || fallbackCommId || "";
      if (isBrawlOrBrowserTitle({ ...t, npCommunicationId: commId }, gamesById)) return;
      const key = `${commId}::${t.trophyId || t.trophyName || ""}`;
      if (byKey.has(key)) return;
      const gameObj = gamesById.get(commId);
      byKey.set(key, {
        trophyId: t.trophyId,
        trophyType: String(t.trophyType || "bronze").toLowerCase(),
        trophyName: t.trophyName || "Achievement",
        trophyDetail: t.trophyDetail || "",
        trophyIconUrl: t.trophyIconUrl || "",
        earnedDateTime: t.earnedDateTime || null,
        gameTitle: gameObj?.titleName || t.gameTitle || fallbackTitle || "PlayStation",
        gameIconUrl: gameObj?.titleIconUrl || gameObj?.trophyTitleIconUrl || "assets/covers/gta_vc.jpg",
        platform: gameObj?.platform || "PS5",
        npCommunicationId: commId
      });
    };

    (data.recentTrophies || []).forEach((t) => pushItem(t));
    for (const g of earnedGames) {
      const detailGame = psnService.getGame(g.npCommunicationId);
      const list = Array.isArray(detailGame?.trophies) ? detailGame.trophies : [];
      list.forEach((tr) => {
        if (tr.earned) pushItem(tr, g.npCommunicationId, g.titleName);
      });
    }

    const sorted = Array.from(byKey.values()).sort(
      (a, b) => new Date(b.earnedDateTime || 0).getTime() - new Date(a.earnedDateTime || 0).getTime()
    );
    _achvAllCacheSig = sig;
    _achvAllCacheList = sorted;
    return sorted;
  })().finally(() => {
    _achvLoadingPromise = null;
  });

  return _achvLoadingPromise;
}

function getPsnOnlyHeaderSummary(data) {
  const games = (data?.games || []).filter((g) => g && !g.isBrowserGame);
  const rawProf = psnService.profile || {};
  let platinum = Number(rawProf.platinum || 0);
  let gold = Number(rawProf.gold || 0);
  let silver = Number(rawProf.silver || 0);
  let bronze = Number(rawProf.bronze || 0);
  if (platinum + gold + silver + bronze === 0) {
    games.forEach((g) => {
      const e = g.earnedTrophies || {};
      platinum += Number(e.platinum || 0);
      gold += Number(e.gold || 0);
      silver += Number(e.silver || 0);
      bronze += Number(e.bronze || 0);
    });
  }
  const total = platinum + gold + silver + bronze;
  const level = Number(rawProf.trophyLevel || data?.summary?.trophyLevel || 200);
  return { platinum, gold, silver, bronze, total, level };
}

function buildAchvListAndControlsHtml(isRu) {
  const data = psnService.getData();
  const games = (data.games || []).filter((g) => g && !g.isBrowserGame);
  const gamesById = new Map(games.map((g) => [g.npCommunicationId, g]));

  const psnRecent = (data.recentTrophies || [])
    .filter((t) => !isBrawlOrBrowserTitle(t, gamesById))
    .map((t) => {
      const g = gamesById.get(t.npCommunicationId);
      return {
        ...t,
        gameTitle: g?.titleName || t.gameTitle || "PlayStation",
        gameIconUrl: g?.titleIconUrl || g?.trophyTitleIconUrl || "assets/covers/gta_vc.jpg",
        platform: g?.platform || "PS5"
      };
    });

  const baseList = _achvAllCacheList.length > 0 ? _achvAllCacheList : psnRecent;
  const filterGrade = state.achvFilter || "all";
  const q = (state.achvSearch || "").trim().toLowerCase();

  let list = baseList.filter((it) => !isBrawlOrBrowserTitle(it, gamesById));
  if (filterGrade !== "all") {
    list = list.filter((it) => String(it.trophyType || "bronze").toLowerCase() === filterGrade);
  }
  if (q) {
    list = list.filter((it) =>
      String(it.trophyName || "").toLowerCase().includes(q) ||
      String(it.trophyDetail || "").toLowerCase().includes(q) ||
      String(it.gameTitle || "").toLowerCase().includes(q)
    );
  }

  const visibleList = list.slice(0, state.achvLimit || 60);
  const hasMore = list.length > visibleList.length;

  const filterButtons = [
    { id: "all", label: isRu ? `Все (${list.length})` : `All (${list.length})` },
    { id: "platinum", label: isRu ? "Платина" : "Platinum" },
    { id: "gold", label: isRu ? "Золото" : "Gold" },
    { id: "silver", label: isRu ? "Серебро" : "Silver" },
    { id: "bronze", label: isRu ? "Бронза" : "Bronze" }
  ];

  const psnStats = getPsnOnlyHeaderSummary(data);

  return `
    <div class="ps5-achv-toolbar">
      <div class="ps5-achv-filters">
        ${filterButtons.map((f) => `
          <button type="button" class="ps5-achv-filter-btn${filterGrade === f.id ? " is-active" : ""}" data-achv-grade="${f.id}">${f.label}</button>
        `).join("")}
      </div>
      <div class="ps5-achv-toolbar-right">
        <span class="ps5-achv-status-text" id="achvLoadStatus">${_achvAllCacheList.length > 0 ? (isRu ? `Показано ${visibleList.length} из ${psnStats.total}` : `${visibleList.length} / ${psnStats.total}`) : (isRu ? "Загрузка игр PSN..." : "Loading PSN...")}</span>
        <input type="search" id="inputAchvSearch" class="ps5-achv-search" value="${escapeHtml(state.achvSearch || "")}" placeholder="${isRu ? "Поиск ачивки или игры..." : "Search trophy or game..."}" autocomplete="off" />
      </div>
    </div>

    <div class="ps5-achv-grid" id="ps5AchvGrid">
      ${visibleList.length > 0
        ? visibleList.map((it, idx) => {
            const g = String(it.trophyType || "bronze").toLowerCase();
            const gLbl = getGradeLabel(g, isRu);
            const dt = formatShortActivityDate(it.earnedDateTime, isRu);
            const gameLogo = it.gameIconUrl || "assets/covers/gta_vc.jpg";
            const trophyIcon = it.trophyIconUrl || gameLogo;
            const platRaw = String(it.platform || "PS5").trim();
            const platCls = /^ps4$/i.test(platRaw) ? "is-ps4" : "is-ps5";
            const staggerAttr = idx < 18 ? `style="--achv-i:${idx}"` : "";
            return `
              <button type="button" class="ps5-achv-item${idx === 0 ? " is-ps5-focus" : ""}${idx < 18 ? " is-row-enter" : ""}" data-comm-id="${escapeHtml(it.npCommunicationId || "")}" ${staggerAttr}>
                <span class="ps5-achv-game-cell" title="${escapeHtml(it.gameTitle)}">
                  <img class="ps5-achv-game-logo" src="${escapeHtml(gameLogo)}" alt="" loading="${idx < 16 ? "eager" : "lazy"}" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'" />
                  <span class="ps5-achv-game-meta">
                    <span class="ps5-achv-game-name">${escapeHtml(it.gameTitle)}</span>
                    <span class="ps5-achv-plat-chip ${platCls}">${escapeHtml(platRaw)}</span>
                  </span>
                </span>
                <span class="ps5-achv-main-cell">
                  <img class="ps5-achv-icon" src="${escapeHtml(trophyIcon)}" alt="" loading="${idx < 16 ? "eager" : "lazy"}" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='assets/covers/gta_vc.jpg'" />
                  <span class="ps5-achv-text-line">
                    <span class="ps5-achv-name">${escapeHtml(it.trophyName)}</span>
                    ${it.trophyDetail ? `<span class="ps5-achv-detail">${escapeHtml(it.trophyDetail)}</span>` : ""}
                  </span>
                </span>
                <span class="ps5-achv-grade-cell is-${g}">
                  <span class="ps5-achv-cup-svg">${PS5Icons.trophyCup3D(g)}</span>
                  <span class="ps5-achv-grade-lbl">${escapeHtml(gLbl)}</span>
                </span>
                <span class="ps5-achv-date-cell">${escapeHtml(dt)}</span>
              </button>
            `;
          }).join("")
        : `<div class="ps5-achv-empty">${isRu ? "Достижения не найдены" : "No achievements found"}</div>`}
    </div>

    ${hasMore ? `<div class="ps5-achv-more-wrap"><button type="button" class="ps5-btn-sec ps5-btn-sec--sm" id="btnAchvShowMore">${isRu ? `Показать ещё (${list.length - visibleList.length})` : `Show more (${list.length - visibleList.length})`}</button></div>` : ""}
  `;
}

function bindAchvModalEvents() {
  const modal = $("#modalOverlay");
  if (!modal) return;

  modal.querySelectorAll("[data-achv-grade]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.achvFilter = btn.dataset.achvGrade || "all";
      state.achvLimit = 60;
      SoundEngine.focusMove();
      openAllAchievementsModal({ silent: true });
    });
  });

  const searchInput = $("#inputAchvSearch");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.achvSearch = e.target.value || "";
      state.achvLimit = 60;
      openAllAchievementsModal({ silent: true });
      const reFocused = $("#inputAchvSearch");
      if (reFocused) {
        reFocused.focus();
        reFocused.setSelectionRange(reFocused.value.length, reFocused.value.length);
      }
    });
  }

  $("#btnAchvShowMore")?.addEventListener("click", () => {
    state.achvLimit = (state.achvLimit || 60) + 80;
    SoundEngine.focusMove();
    openAllAchievementsModal({ silent: true });
  });

  const rows = [...modal.querySelectorAll("#ps5AchvGrid .ps5-achv-item")];
  const setFocus = (target) => rows.forEach((r) => r.classList.toggle("is-ps5-focus", r === target));
  rows.forEach((card) => {
    card.addEventListener("mouseenter", () => setFocus(card));
    card.addEventListener("focus", () => setFocus(card));
    card.addEventListener("click", () => {
      const cid = card.dataset.commId;
      if (cid) {
        closeModal();
        openGameTrophiesDetail(cid);
      }
    });
  });
}

function openAllAchievementsModal(options = {}) {
  const isRu = state.lang === "ru";
  if (!options.silent) {
    SoundEngine.openDialog();
    state.achvLimit = 60;
  }

  const existingDynamic = $("#ps5AchvDynamic");
  if (existingDynamic && $("#modalOverlay")?.classList.contains("active") && $("#ps5AchvShell")) {
    existingDynamic.innerHTML = buildAchvListAndControlsHtml(isRu);
    bindAchvModalEvents();
    return;
  }

  const data = psnService.getData();
  const psnStats = getPsnOnlyHeaderSummary(data);

  const html = `
    <div class="ps5-achv-shell" id="ps5AchvShell">
      <div class="ps5-achv-ps5-header">
        <div class="ps5-achv-h-title">${isRu ? "Достижения PS5" : "PS5 Achievements"}</div>
        <div class="ps5-achv-h-level">
          <span class="tc-ps5-shield" aria-hidden="true">
            <svg viewBox="0 0 36 38" width="28" height="30" fill="none">
              <path d="M18 2L32 7.5V19C32 27.6 25.8 33.8 18 36.5C10.2 33.8 4 27.6 4 19V7.5L18 2Z" fill="#94a3b8" fill-opacity="0.35" stroke="rgba(255,255,255,0.45)" stroke-width="1.3"/>
              <path d="M13 13H23V16.8C23 19.6 20.8 21.8 18 21.8C15.2 21.8 13 19.6 13 16.8V13ZM17 21.8H19V25.5H21.5V27.5H14.5V25.5H17V21.8Z" fill="#e2e8f0" />
            </svg>
          </span>
          <span class="ps5-achv-h-lvlnum">${psnStats.level}</span>
        </div>
        <div class="ps5-achv-h-total">
          <span class="ps5-achv-h-lbl">${isRu ? "Всего PSN" : "Total PSN"}</span>
          <span class="ps5-achv-h-totnum">${psnStats.total}</span>
        </div>
        <div class="ps5-achv-h-cups">
          <span class="ps5-achv-h-cup">${PS5Icons.trophyCup3D("platinum")}<span>${psnStats.platinum}</span></span>
          <span class="ps5-achv-h-cup">${PS5Icons.trophyCup3D("gold")}<span>${psnStats.gold}</span></span>
          <span class="ps5-achv-h-cup">${PS5Icons.trophyCup3D("silver")}<span>${psnStats.silver}</span></span>
          <span class="ps5-achv-h-cup">${PS5Icons.trophyCup3D("bronze")}<span>${psnStats.bronze}</span></span>
        </div>
      </div>

      <div id="ps5AchvDynamic" class="ps5-achv-dynamic">
        ${buildAchvListAndControlsHtml(isRu)}
      </div>
    </div>
  `;

  openModal({
    tag: "",
    title: "",
    subtitle: "",
    content: html,
    isWide: true,
    achvVideoBg: true,
    actions: [
      { text: isRu ? "Коллекция игр" : "All Games", primary: true, action: "modal:trophy_collection" }
    ]
  });

  bindAchvModalEvents();

  if (_achvAllCacheList.length === 0) {
    ensureAllEarnedAchievementsLoaded().then(() => {
      if ($("#modalOverlay")?.classList.contains("active") && $("#ps5AchvShell")) {
        openAllAchievementsModal({ silent: true });
      }
    });
  }
}

const DEFAULT_WISHLIST = [
  { id: "gta-6", title: "GTA VI", sub: "Rockstar Games" },
  { id: "ds2", title: "Death Stranding 2", sub: "Kojima Productions" },
  { id: "wolverine", title: "Marvel's Wolverine", sub: "PlayStation Studios" }
];

function getWishlistItems() {
  try {
    const raw = localStorage.getItem("ps5_wishlist_items");
    if (!raw) {
      localStorage.setItem("ps5_wishlist_items", JSON.stringify(DEFAULT_WISHLIST));
      return DEFAULT_WISHLIST;
    }
    const items = JSON.parse(raw);
    return Array.isArray(items)
      ? items.map(i => i.id === "wolverine" ? { ...i, sub: "PlayStation Studios" } : i)
      : DEFAULT_WISHLIST;
  } catch (e) {
    return DEFAULT_WISHLIST;
  }
}

function saveWishlistItems(items) {
  try {
    localStorage.setItem("ps5_wishlist_items", JSON.stringify(items));
  } catch (e) {}
}

function formatGamePlural(n, isRu) {
  if (!isRu) return `${n} ${n === 1 ? 'game' : 'games'}`;
  const rem10 = n % 10;
  const rem100 = n % 100;
  if (rem10 === 1 && rem100 !== 11) return `${n} игра`;
  if (rem10 >= 2 && rem10 <= 4 && (rem100 < 10 || rem100 >= 20)) return `${n} игры`;
  return `${n} игр`;
}

function renderWelcomeWishlist() {
  const container = $("#welcomeWishlistItems");
  const countBadge = $("#lblWishlistCount");
  if (!container) return;
  const items = getWishlistItems();
  const isRu = state.lang === "ru";

  if (countBadge) {
    countBadge.textContent = formatGamePlural(items.length, isRu);
  }

  if (!items || items.length === 0) {
    container.innerHTML = `<span class="ps5-wtag-empty">${isRu ? "Список желаемого пуст. Добавляйте игры из PS Store." : "Wishlist is empty. Add games from PS Store."}</span>`;
    return;
  }

  container.innerHTML = items.map(it => `
    <span class="ps5-wtag" data-id="${it.id}">
      <span>${escapeHtml(it.title)}</span>
      <button type="button" class="ps5-wtag-del" data-del-id="${it.id}" title="${isRu ? "Удалить из списка" : "Remove"}">×</button>
    </span>
  `).join("");

  container.querySelectorAll(".ps5-wtag-del").forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const delId = btn.dataset.delId;
      removeWishlistItem(delId);
    };
  });
}

function removeWishlistItem(id) {
  const isRu = state.lang === "ru";
  const items = getWishlistItems().filter(i => i.id !== id);
  saveWishlistItems(items);
  SoundEngine.back();
  renderWelcomeWishlist();
  showToast(isRu ? "Список желаемого" : "Wishlist", isRu ? "Игра удалена из списка желаемого" : "Game removed from wishlist", PS5Icons.heart);
}

function addWishlistItem(item) {
  const isRu = state.lang === "ru";
  const items = getWishlistItems();
  if (items.some(i => i.id === item.id)) {
    showToast(isRu ? "Список желаемого" : "Wishlist", isRu ? `«${item.title}» уже в списке желаемого` : `"${item.title}" is already in wishlist`, PS5Icons.heart);
    return;
  }
  items.push(item);
  saveWishlistItems(items);
  SoundEngine.confirm();
  renderWelcomeWishlist();
  showToast(isRu ? "Список желаемого" : "Wishlist", isRu ? `«${item.title}» добавлена в список желаемого` : `"${item.title}" added to wishlist`, PS5Icons.heart);
}

function updateNetworkWidgetStatus() {
  const isRu = state.lang === "ru";
  const subEl = $("#lblNetworkStatusSub");
  const dotEl = $("#widgetNetworkStatus .ps5-green-dot");

  if (subEl) {
    subEl.textContent = isRu ? "Статус не проверен" : "Status unverified";
  }
  if (dotEl) {
    dotEl.style.background = "#94a3b8";
    dotEl.style.boxShadow = "0 0 8px rgba(148, 163, 184, 0.7)";
  }
}

window.addEventListener("online", updateNetworkWidgetStatus);
window.addEventListener("offline", updateNetworkWidgetStatus);

/* =========================================================================
   PS5 PLAYABLE GAME LIBRARY & IN-GAME VIEWPORT CONTROLLER
   ========================================================================= */
const playableGames = [
  {
    id: 'gta-vc',
    title: 'Grand Theft Auto: Vice City',
    sub: 'reVC WebAssembly Engine · 1986 Vice City',
    desc: 'Культовая классика Rockstar Games в браузере: Томми Версетти, неоновый особняк, пляжи Вайс-Сити и легендарные радиостанции Flash FM и Wave 103 на движке reVC.',
    type: 'web',
    badge: 'WASM PORT',
    badgeClass: 'wasm',
    art: 'assets/covers/gta_vc.jpg',
    banner: 'assets/wallpapers/gta_vc_bg.jpg',
    url: 'https://joncodeofficial.github.io/gta-vice-city-wasm/',
    embedMode: 'direct'
  },
  {
    id: 'gta-v',
    title: 'Grand Theft Auto V',
    sub: 'WebGPU & WebAssembly RAGE Port · Los Santos',
    desc: 'Масштабный мир Лос-Сантоса и округа Блейн: Майкл, Франклин и Тревор с оптимизацией шейдеров и текстур под современные браузеры.',
    type: 'web',
    badge: 'WASM / WEBGPU',
    badgeClass: 'webgpu',
    art: 'assets/covers/gta_v.jpg',
    banner: 'assets/wallpapers/gta_v_bg.jpg',
    url: 'https://wasmarcade.com/gta-5',
    embedMode: 'hub'
  },
  {
    id: 'nfs-u2',
    title: 'Need for Speed: Underground 2',
    sub: 'NFSU2Recomp WebAssembly / WebGPU Port · Bayview',
    desc: 'Ночной Бэйвью, культовый саундтрек Riders on the Storm, неоновый тюнинг легендарного Nissan 350Z и уличные гонки прямо в окне консоли.',
    type: 'web',
    badge: 'WASM RACING',
    badgeClass: 'racing',
    art: 'assets/covers/nfs_u2.jpg',
    banner: 'assets/wallpapers/nfs_u2_bg.jpg',
    url: 'https://nfsu2.xyz',
    embedMode: 'hub'
  },
  {
    id: 'gta-3',
    title: 'Grand Theft Auto III',
    sub: 're3 WebAssembly Engine · Liberty City',
    desc: 'Революционная трехмерная игра серии в Либерти-Сити: Клод, криминальные кварталы Портленда и аутентичный движок RenderWare на WebAssembly.',
    type: 'web',
    badge: 'WASM PORT',
    badgeClass: 'wasm',
    art: 'assets/covers/gta_3.jpg',
    banner: 'assets/covers/gta_3.jpg',
    url: 'https://wasmarcade.com/gta-3',
    embedMode: 'hub'
  },
  {
    id: 'simpsons',
    title: 'The Simpsons: Hit & Run',
    sub: 'Springfield WebAssembly Sandbox · Radical Ent.',
    desc: 'Знаменитый открытый мир Спрингфилда: Гомер, Мардж, Барт и Лиза выполняют безумные миссии на культовых машинах города.',
    type: 'web',
    badge: 'WASM SANDBOX',
    badgeClass: 'wasm',
    art: 'assets/covers/simpsons.png',
    banner: 'assets/wallpapers/simpsons_bg.jpg',
    url: 'https://wasmarcade.com/simpsons',
    embedMode: 'hub'
  },
  {
    id: 'doom-classic',
    title: 'DOOM (1993)',
    sub: 'id Software Classical WebAssembly FPS Engine',
    desc: 'Легендарный шутер от первого лица, определивший жанр: космический десантник, адские легионы на Фобосе и канонический саундтрек E1M1.',
    type: 'web',
    badge: 'CLASSIC FPS',
    badgeClass: 'wasm',
    art: 'assets/covers/doom.jpg',
    banner: 'assets/wallpapers/doom_bg.jpg',
    url: 'https://archive.org/embed/msdos_DOOM_1993',
    embedMode: 'direct'
  },
  {
    id: 'quake-arena',
    title: 'Quake III Arena',
    sub: 'WebGL Arena Shooter · id Software',
    desc: 'Молниеносный соревновательный сетевой арена-шутер с ракетницами, рельсотронами и поддержкой 120 FPS через браузерный WebGL.',
    type: 'web',
    badge: 'WEBGL 120FPS',
    badgeClass: 'webgpu',
    art: 'assets/covers/quake3.jpg',
    banner: 'assets/covers/quake3.jpg',
    url: 'https://lrusso.github.io/Quake3/Quake3.htm',
    embedMode: 'direct'
  },
  {
    id: 'minecraft',
    title: 'Minecraft (EaglercraftX 1.8.8)',
    sub: 'WebAssembly & WebGL Voxel Sandbox',
    desc: 'Полноценный клиент классического Майнкрафта на WebGL: выживание, крафт, мультиплеерные серверы и генерация бесконечного мира.',
    type: 'web',
    badge: 'VOXEL SANDBOX',
    badgeClass: 'wasm',
    art: 'assets/covers/minecraft.png',
    banner: 'assets/covers/minecraft.png',
    url: 'https://classic.minecraft.net/',
    embedMode: 'direct'
  }
];

let currentLibView = 'posters'; // 'posters' | 'showcase' | 'list'
let currentShowcaseGameId = 'gta-vc';
let isGameRunning = false;
let isFullscreenMode = false;
let currentGameId = null;

function updateShowcaseHero(game) {
  const libShowcaseHero = document.getElementById('libShowcaseHero');
  const showcaseHeroBadgeRow = document.getElementById('showcaseHeroBadgeRow');
  const showcaseHeroTitle = document.getElementById('showcaseHeroTitle');
  const showcaseHeroDesc = document.getElementById('showcaseHeroDesc');
  const showcaseHeroPlayBtn = document.getElementById('showcaseHeroPlayBtn');
  if (!game || !libShowcaseHero) return;

  const heroBg = game.banner || game.art;
  libShowcaseHero.style.backgroundImage = `url('${heroBg}')`;
  if (libShowcaseHero.animate) {
    libShowcaseHero.animate(
      [{ opacity: 0.75, transform: 'scale(0.992)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }
  if (showcaseHeroBadgeRow) {
    showcaseHeroBadgeRow.innerHTML = `
      <span class="poster-badge ${game.badgeClass || 'wasm'}">${game.badge}</span>
      <span class="poster-badge" style="background: rgba(0,0,0,0.6);">БРАУЗЕРНЫЙ ПОРТ 60 FPS</span>
    `;
  }
  if (showcaseHeroTitle) showcaseHeroTitle.textContent = game.title;
  if (showcaseHeroDesc) showcaseHeroDesc.textContent = game.desc || game.sub;
  if (showcaseHeroPlayBtn) {
    showcaseHeroPlayBtn.onclick = () => {
      SoundEngine.confirm();
      launchPlayableGame(game.id);
    };
  }
}

function renderPlayableLibrary(searchQuery = '') {
  const libGrid = document.getElementById('libGrid');
  const libShowcaseContainer = document.getElementById('libShowcaseContainer');
  const libShowcaseRibbon = document.getElementById('libShowcaseRibbon');
  const libListContainer = document.getElementById('libListContainer');

  const filtered = playableGames.filter(g => {
    return !searchQuery || 
      g.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
      g.sub.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (g.desc && g.desc.toLowerCase().includes(searchQuery.toLowerCase()));
  });

  // VIEW 1: PS5 Vertical Posters Grid (2:3 Box Art)
  if (currentLibView === 'posters') {
    if (libGrid) libGrid.style.display = 'grid';
    if (libShowcaseContainer) libShowcaseContainer.style.display = 'none';
    if (libListContainer) libListContainer.style.display = 'none';

    if (libGrid) {
      libGrid.innerHTML = '';
      filtered.forEach(game => {
        const card = document.createElement('div');
        card.className = 'lib-card-poster';
        card.style.backgroundImage = `url('${game.art}')`;
        card.tabIndex = 0;
        card.innerHTML = `
          <div class="poster-top-row">
            <span class="poster-badge ${game.badgeClass || 'wasm'}">${game.badge}</span>
            <span class="poster-badge" style="background: rgba(0,0,0,0.5); font-size: 9px;">60 FPS</span>
          </div>
          <div class="poster-bottom-content">
            <div class="poster-title">${game.title}</div>
            <div class="poster-sub">${game.sub}</div>
            <div class="poster-play-pill">
              <span>▶</span> <span>Запустить</span>
            </div>
          </div>
        `;
        const launch = () => {
          SoundEngine.confirm();
          launchPlayableGame(game.id);
        };
        card.addEventListener('click', launch);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            launch();
          }
        });
        libGrid.appendChild(card);
      });
    }
  }

  // VIEW 2: PS5 Showcase Spotlight & Horizontal Carousel
  else if (currentLibView === 'showcase') {
    if (libGrid) libGrid.style.display = 'none';
    if (libShowcaseContainer) libShowcaseContainer.style.display = 'flex';
    if (libListContainer) libListContainer.style.display = 'none';

    let heroGame = filtered.find(g => g.id === currentShowcaseGameId) || filtered[0] || playableGames[0];
    if (heroGame) {
      currentShowcaseGameId = heroGame.id;
      updateShowcaseHero(heroGame);
    }

    if (libShowcaseRibbon) {
      libShowcaseRibbon.innerHTML = '';
      filtered.forEach(game => {
        const tile = document.createElement('div');
        tile.className = `showcase-ribbon-tile ${game.id === currentShowcaseGameId ? 'selected' : ''}`;
        tile.style.backgroundImage = `url('${game.art}')`;
        tile.title = `${game.title} (${game.badge})`;
        tile.tabIndex = 0;

        const previewGame = () => {
          currentShowcaseGameId = game.id;
          SoundEngine.navigate();
          updateShowcaseHero(game);
          document.querySelectorAll('.showcase-ribbon-tile').forEach(t => t.classList.remove('selected'));
          tile.classList.add('selected');
        };
        tile.addEventListener('mouseenter', previewGame);
        tile.addEventListener('focus', previewGame);

        tile.addEventListener('click', () => {
          currentShowcaseGameId = game.id;
          SoundEngine.confirm();
          launchPlayableGame(game.id);
        });
        tile.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            currentShowcaseGameId = game.id;
            SoundEngine.confirm();
            launchPlayableGame(game.id);
          }
        });
        libShowcaseRibbon.appendChild(tile);
      });
    }
  }

  // VIEW 3: PS5 Detailed Catalog Studio List
  else if (currentLibView === 'list') {
    if (libGrid) libGrid.style.display = 'none';
    if (libShowcaseContainer) libShowcaseContainer.style.display = 'none';
    if (libListContainer) libListContainer.style.display = 'grid';

    if (libListContainer) {
      libListContainer.innerHTML = '';
      filtered.forEach(game => {
        const item = document.createElement('div');
        item.className = 'lib-card-list-item';
        item.tabIndex = 0;
        item.innerHTML = `
          <div class="list-poster-img" style="background-image: url('${game.art}')"></div>
          <div class="list-info-col">
            <div>
              <div class="list-title">${game.title}</div>
              <div class="list-sub">${game.sub}</div>
              <p style="font-size: 11.5px; color: rgba(255,255,255,0.7); line-height: 1.35; margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${game.desc || ''}</p>
            </div>
            <div class="list-meta-row">
              <span class="poster-badge ${game.badgeClass || 'wasm'}">${game.badge}</span>
              <div class="poster-play-pill" style="opacity: 1; transform: none; padding: 4px 14px; font-size: 11.5px; margin-top: 0;">
                <span>▶</span> <span>Запустить</span>
              </div>
            </div>
          </div>
        `;
        const launch = () => {
          SoundEngine.confirm();
          launchPlayableGame(game.id);
        };
        item.addEventListener('click', launch);
        item.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            launch();
          }
        });
        libListContainer.appendChild(item);
      });
    }
  }

  initSpotlightAndTilt();
}

function openLibraryModal() {
  SoundEngine.openDialog();
  const modalGameLibrary = document.getElementById('modalGameLibrary');
  const libSearchInput = document.getElementById('libSearchInput');
  if (modalGameLibrary) {
    renderPlayableLibrary(libSearchInput ? libSearchInput.value : '');
    modalGameLibrary.classList.add('active');
  }
}

function closeLibraryModal() {
  SoundEngine.back();
  const modalGameLibrary = document.getElementById('modalGameLibrary');
  if (modalGameLibrary) {
    modalGameLibrary.classList.remove('active');
  }
}

function launchPlayableGame(gameId) {
  const game = playableGames.find(g => g.id === gameId);
  if (!game) return;

  if (isGameRunning && currentGameId === gameId) {
    $("#inGameWindow").classList.add("active");
    closeLibraryModal();
    return;
  }
  rememberValue("recent",[gameId,...localValue("recent",[]).filter(id=>id!==gameId)].slice(0,6));
  currentGameId = gameId;
  const gwGameTitle = document.getElementById('gwGameTitle');
  const gwBtnExternal = document.getElementById('gwBtnExternal');
  const gwHelperExternalLink = document.getElementById('gwHelperExternalLink');
  const genericGameFrame = document.getElementById('genericGameFrame');
  const inGameWindow = document.getElementById('inGameWindow');
  const gwHubDeck = document.getElementById('gwHubDeck');
  const gwHubBackdrop = document.getElementById('gwHubBackdrop');
  const gwHubTitle = document.getElementById('gwHubTitle');
  const gwHubDesc = document.getElementById('gwHubDesc');
  const gwHubBtnPlayExternal = document.getElementById('gwHubBtnPlayExternal');

  if (gwGameTitle) gwGameTitle.textContent = `${game.title} — ${game.sub}`;

  const targetUrl = game.url || 'https://joncodeofficial.github.io/gta-vice-city-wasm/';
  if (gwBtnExternal) gwBtnExternal.href = targetUrl;
  if (gwHelperExternalLink) gwHelperExternalLink.href = targetUrl;

  if (game.embedMode === 'hub') {
    // Show PS5 In-Game Hub Deck (avoids ERR_BLOCKED_BY_RESPONSE / X-Frame-Options)
    if (genericGameFrame) {
      genericGameFrame.src = '';
      genericGameFrame.style.display = 'none';
    }
    if (gwHubDeck) {
      gwHubDeck.style.display = 'flex';
      if (gwHubBackdrop) gwHubBackdrop.style.backgroundImage = `url('${game.art}')`;
      if (gwHubTitle) gwHubTitle.textContent = game.title;
      if (gwHubDesc) gwHubDesc.textContent = game.desc || game.sub;
      if (gwHubBtnPlayExternal) gwHubBtnPlayExternal.href = targetUrl;
      const tryBtn = document.getElementById('gwHubBtnTryIframe');
      if (tryBtn) tryBtn.style.display = game.allowIframeFallback ? '' : 'none';
    }
  } else {
    // Direct seamless iframe embed (Vice City, DOOM, Quake, Minecraft)
    if (gwHubDeck) gwHubDeck.style.display = 'none';
    if (genericGameFrame) {
      genericGameFrame.style.display = 'block';
      genericGameFrame.src = targetUrl;
    }
  }

  closeLibraryModal();
  if (inGameWindow) inGameWindow.classList.add('active');
  isGameRunning = true;
  SoundEngine.launch();
}

function closeInGameWindow() {
  SoundEngine.back();
  const inGameWindow = document.getElementById('inGameWindow');
  const genericGameFrame = document.getElementById('genericGameFrame');
  const gwBtnFullscreen = document.getElementById('gwBtnFullscreen');
  const gwHubDeck = document.getElementById('gwHubDeck');

  if (inGameWindow) {
    inGameWindow.classList.remove('active');
    inGameWindow.classList.remove('fullscreen');
  }
  isFullscreenMode = false;
  if (gwBtnFullscreen) gwBtnFullscreen.textContent = '⛶';
  isGameRunning = false;
  if (genericGameFrame) genericGameFrame.src = '';
  if (gwHubDeck) gwHubDeck.style.display = 'none';
}

function toggleGameFullscreen() {
  const inGameWindow = document.getElementById('inGameWindow');
  const gwBtnFullscreen = document.getElementById('gwBtnFullscreen');
  isFullscreenMode = !isFullscreenMode;
  if (inGameWindow) inGameWindow.classList.toggle('fullscreen', isFullscreenMode);
  if (gwBtnFullscreen) gwBtnFullscreen.textContent = isFullscreenMode ? '❐' : '⛶';
  SoundEngine.confirm();
}

// Wire Global Listeners for Game Library & In-Game Viewport
document.addEventListener('DOMContentLoaded', () => {
  const btnLibClose = document.getElementById('btnLibClose');
  if (btnLibClose) btnLibClose.addEventListener('click', closeLibraryModal);

  const modalGameLibrary = document.getElementById('modalGameLibrary');
  if (modalGameLibrary) {
    modalGameLibrary.addEventListener('click', (e) => {
      if (e.target === modalGameLibrary) closeLibraryModal();
    });
  }

  document.querySelectorAll('.lib-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.lib-view-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentLibView = btn.dataset.view;
      SoundEngine.changePanel();
      const libSearchInput = document.getElementById('libSearchInput');
      renderPlayableLibrary(libSearchInput ? libSearchInput.value : '');
    });
  });

  const libSearchInput = document.getElementById('libSearchInput');
  if (libSearchInput) {
    libSearchInput.addEventListener('input', (e) => {
      renderPlayableLibrary(e.target.value);
    });
  }

  const gwBtnClose = document.getElementById('gwBtnClose');
  if (gwBtnClose) gwBtnClose.addEventListener('click', closeInGameWindow);

  const gwBtnFullscreen = document.getElementById('gwBtnFullscreen');
  if (gwBtnFullscreen) gwBtnFullscreen.addEventListener('click', toggleGameFullscreen);

  const gwHubBtnTryIframe = document.getElementById('gwHubBtnTryIframe');
  if (gwHubBtnTryIframe) {
    gwHubBtnTryIframe.addEventListener('click', () => {
      const game = playableGames.find(g => g.id === currentGameId);
      const genericGameFrame = document.getElementById('genericGameFrame');
      const gwHubDeck = document.getElementById('gwHubDeck');
      if (game && genericGameFrame) {
        if (gwHubDeck) gwHubDeck.style.display = 'none';
        genericGameFrame.style.display = 'block';
        genericGameFrame.src = game.url;
      }
    });
  }

  window.addEventListener('keydown', (e) => {
    if (state.isControlCenterOpen || e.defaultPrevented) return;
    if ($('#inGameWindow').classList.contains('active')) {
      const k = e.key.toLowerCase();
      if (k === 'f') {
        e.preventDefault();
        toggleGameFullscreen();
      } else if (k === 'escape') {
        e.preventDefault();
        closeInGameWindow();
      }
    } else {
      const modalGameLibrary = document.getElementById('modalGameLibrary');
      if (modalGameLibrary && modalGameLibrary.classList.contains('active')) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeLibraryModal();
        }
      }
    }
  });
});

// ============================================================
// Action Dispatcher, Clipboard & Toasts
// ============================================================
function showToast(title, message, icon = PS5Icons.controller) {
  const container = $("#toastContainer");
  if (!container) return;
  rememberValue("notices",[{title,message,at:Date.now(),read:false},...localValue("notices",[])].slice(0,20));
  refreshBell();
  const toast = document.createElement("div");
  toast.className = "ps5-toast";
  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div>
      <span class="toast-title">${title}</span>
      <span class="toast-msg">${message}</span>
    </div>
  `;
  container.appendChild(toast);
  SoundEngine.informativeToasts();
  setTimeout(() => {
    toast.classList.add("hide");
    setTimeout(() => toast.remove(), 260);
  }, 3400);
}

function copyTextFallback(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  return ok;
}

async function copyToClipboard(text, label) {
  try {
    copyTextFallback(text);
    showToast("PlayStation®5", `${label} скопировано в буфер обмена`, PS5Icons.check);
  } catch {
    showToast("Контакт", text, PS5Icons.info);
  }
}

function handleAction(action) {
  if (!action) return;
  if (action === "home_reset") {
    closeModal();
    if (state.category !== "games") switchCategory("games");
    return selectTile("welcome", true);
  }
  if (action === "open:settings") return openSettings();
  if (action === "open:cc") return toggleControlCenter();
  if (action === "power") return openPowerModal();
  if (action === "mic") return toggleMic();
  if (action === "accessories") return openAccessoriesModal();
  if (action === "gamebase") return openGameBaseModal();
  if (action === "notifications") return openNotificationsModal();
  if (action === "switcher") return openSwitcherModal();
  if (action === "edit_widgets") return openEditWidgetsModal();
  if (action === "open:explore") {
    closeModal();
    if (state.category !== "games") switchCategory("games");
    return selectTile("explore", true);
  }
  if (action === "open:brawl-stars" || action === "open:brawl") {
    closeModal();
    if (state.category !== "games") switchCategory("games");
    return selectTile("brawl-stars", true);
  }
  if (action === "brawl:sync") {
    SoundEngine.enter();
    return brawlService.fetchLiveProfile(true);
  }
  if (action === "brawl:add-friend" || action === "open:brawl-friends") {
    closeModal();
    if (state.category !== "games") switchCategory("games");
    selectTile("brawl-stars", true);
    setTimeout(() => {
      brawlService.openAddFriendDialog();
    }, 120);
    return;
  }
  if (action === "rc:active_game_trophies") {
    const recentGames = getRecentPlayedPsnGames(12);
    const active = recentGames[state.activityCarouselIdx] || recentGames[0];
    closeModal();
    return active?.npCommunicationId ? openGameTrophiesDetail(active.npCommunicationId) : openTrophyCollectionModal();
  }
  if (action.startsWith("rc:game_trophies:")) {
    const cid = action.slice("rc:game_trophies:".length);
    closeModal();
    return openGameTrophiesDetail(cid);
  }
  if (action === "modal:trophy_collection" || action === "modal:trophies") return openTrophyCollectionModal();
  if (action === "modal:psn_sync_details") return openPsnSyncDetailsModal();
  if (action === "modal:psn_json_import") return openPsnJsonImportModal();
  if (action === "act:psn_sync_now") {
    closeModal();
    SoundEngine.enter();
    showToast(
      state.lang === "ru" ? "Синхронизация профиля" : "Profile Live Sync",
      state.lang === "ru" ? "Обновление Brawl Stars и PlayStation Network..." : "Updating Brawl Stars and PlayStation Network...",
      PS5Icons.trophy
    );
    Promise.allSettled([brawlService.fetchLiveProfile(false), psnService.syncNow()]).then(([, psnRes]) => {
      const data = psnRes.status === "fulfilled" ? psnRes.value : psnService.getData();
      const totalAwards = data.summary?.totalTrophies ?? data.profile?.totalTrophies ?? 0;
      SoundEngine.trophyToast();
      showToast(
        state.lang === "ru" ? "Данные обновлены" : "Profile Updated",
        state.lang === "ru"
          ? `✓ Синхронизировано ${data.games?.length || 0} игр и ${totalAwards} наград`
          : `✓ Synced ${data.games?.length || 0} games and ${totalAwards} awards`,
        PS5Icons.trophy
      );
      applyLanguageAndTelemetry();
    }).catch(() => {
      SoundEngine.error();
      showToast(
        state.lang === "ru" ? "Ошибка синхронизации" : "Sync Error",
        state.lang === "ru" ? "Не удалось связаться с сервером" : "Could not reach sync server",
        PS5Icons.error
      );
    });
    return;
  }
  if (action === "act:psn_disconnect") {
    if (!isOwnerAuthorized()) {
      SoundEngine.error();
      showToast(
        state.lang === "ru" ? "Доступ ограничен" : "Owner Only",
        state.lang === "ru" ? "Сброс кэша доступен только владельцу сайта." : "Only the site owner can reset data.",
        PS5Icons.warning
      );
      return;
    }
    closeModal();
    psnService.disconnect();
    SoundEngine.cancel();
    showToast(
      state.lang === "ru" ? "PSN Профиль" : "PSN Profile",
      state.lang === "ru" ? "Локальные данные сброшены" : "Local data reset to defaults",
      PS5Icons.info
    );
    applyLanguageAndTelemetry();
    return;
  }
  if (action === "modal:psn") return openPSNModal();
  if (action === "modal:trophies") return openTrophiesModal();
  if (action === "modal:store") return openStoreModal();
  if (action === "modal:remote_play") return openRemotePlayModal();
  if (action === "modal:media-gallery" || action === "modal:back_gallery") return openMediaGalleryModal();
  if (action === "modal:test_network") return openNetworkDiagnosticsModal();
  if (action === "modal:library") return openLibraryModal();
  if (action.startsWith("select:")) {
    const tileId = action.slice(7);
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    if (state.category !== "games") switchCategory("games");
    return selectTile(tileId, true);
  }
  if (action === "launch:gtavc") return launchPlayableGame("gta-vc");
  if (action.startsWith("launch:")) {
    const gameId = action.slice(7);
    return launchPlayableGame(gameId);
  }
  if (action === "series:vlad" || action === "open:vlad_series") {
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    if (state.category !== "media") switchCategory("media");
    selectTile("youtube", false);
    return youtubeService.switchMode("series");
  }
  if (action === "modal:youtube-hub" || action === "open:youtube_hub") {
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    return youtubeService.openHub();
  }
  if (action.startsWith("youtube-video:")) {
    const vid = action.slice(14);
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    return youtubeService.openHub(vid);
  }
  if (action === "open:youtube") return window.open("https://youtube.com/gaming", "_blank", "noopener");
  if (action === "modal:twitch-hub" || action === "open:twitch") {
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    return twitchService.openHub();
  }
  if (action.startsWith("stream:")) {
    const channel = action.slice(7);
    closeModal();
    if ($("#searchOverlay")?.classList.contains("active")) closeSearch();
    return twitchService.openHub(channel);
  }
  if (action === "open:twitch_external") return window.open("https://twitch.tv", "_blank", "noopener");

  const mapByAction = {
    "modal:slot-1": "slot-01",
    "modal:slot-2": "slot-02",
    "modal:slot-3": "slot-03",
    "modal:media-slot-1": "media-slot-1",
    "modal:media-slot-2": "media-slot-2"
  };
  const allItems = [...ribbonCatalog.games, ...ribbonCatalog.media];
  const found = allItems.find((i) => i.id === mapByAction[action]) || getActiveItem();
  if (found?.modalData) {
    openModal({
      tag: found.modalData.badge,
      title: found.modalData.title,
      subtitle: found.modalData.subtitle,
      content: found.modalData.content,
      actions: found.modalData.actions
    });
  } else {
    openPSNModal();
  }
}

function updateClock() {
  const now = new Date();
  const clockEl = $("#ps5Clock");
  if (!clockEl) return;
  if (state.lang === "en") {
    clockEl.textContent = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  } else {
    clockEl.textContent = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
}

// ============================================================
// Keyboard, Wheel & Context Events
// ============================================================
function toggleContextMenu() {
  const menu = $("#contextMenu");
  const willBeActive = !menu.classList.contains("active");
  menu.classList.toggle("active", willBeActive);
  menu.setAttribute("aria-hidden", String(!willBeActive));
  if (willBeActive) {
    SoundEngine.openOptionMenu();
  } else {
    SoundEngine.closeOptionMenu();
  }
}

function closeContextMenu() {
  const menu = $("#contextMenu");
  if (!menu.classList.contains("active")) return;
  menu.classList.remove("active");
  menu.setAttribute("aria-hidden", "true");
  SoundEngine.closeOptionMenu();
}

function getTopbarItems() {
  return [
    $("#tabGames"),
    $("#tabMedia"),
    $("#btnSberTips"),
    $("#btnLangToggle"),
    $("#btnPS"),
    $("#btnSearch"),
    $("#btnNotifications"),
    $("#btnSettings"),
    $("#btnProfile")
  ].filter(Boolean);
}

function handleKeydown(e) {
  if ($("#userGate").open || $("#accountMenu").open) return shellDialogKey(e);
  if (state.isControlCenterOpen) return eventsKey(e);
  if (e.target?.closest?.("#eventPin, #btnPS, #gwPS") && e.key === "Enter") return;
  if ($("#inGameWindow").classList.contains("active") && e.key === " " && !e.repeat) {
    e.preventDefault();
    return toggleControlCenter();
  }
  const sberOpen = $("#modalSberTips") && $("#modalSberTips").classList.contains("active");
  const brawlInviteOpen = $("#modalBrawlInvite") && $("#modalBrawlInvite").classList.contains("active");
  const friendAddOpen = $("#modalAddFriend") && $("#modalAddFriend").classList.contains("active");
  const friendReqOpen = $("#modalFriendRequests") && $("#modalFriendRequests").classList.contains("active");
  const modalOpen = $("#modalOverlay") && $("#modalOverlay").classList.contains("active");
  const searchOpen = $("#searchOverlay") && $("#searchOverlay").classList.contains("active");
  const settingsOpen = $("#settingsOverlay") && $("#settingsOverlay").classList.contains("active");
  const libOpen = $("#modalGameLibrary") && $("#modalGameLibrary").classList.contains("active");
  const inGameOpen = $("#inGameWindow") && $("#inGameWindow").classList.contains("active");
  const tcOpen = $("#modalTrophyCollection") && $("#modalTrophyCollection").classList.contains("active");
  const tcDetailOpen = $("#modalGameTrophiesDetail") && $("#modalGameTrophiesDetail").classList.contains("active");
  const twitchOpen = $("#modalTwitchHub") && $("#modalTwitchHub").classList.contains("active");
  const youtubeOpen = $("#modalYoutubeHub") && $("#modalYoutubeHub").classList.contains("active");
  const trailerOpen = $("#modalSeriesTrailer") && $("#modalSeriesTrailer").classList.contains("active");

  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) {
    if (e.key === "Backspace") {
      SoundEngine.backspace();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      SoundEngine.textInput();
    }
  }

  if (e.key === "Escape" || e.key === "o" || e.key === "O") {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") && e.key !== "Escape") {
      return;
    }
    e.preventDefault();
    if (twitchOpen) {
      twitchService.closeHub();
      return;
    }
    if (youtubeOpen) {
      youtubeService.closeHub();
      return;
    }
    if (trailerOpen) {
      youtubeService.closeTrailer();
      return;
    }
    if (tcDetailOpen) return closeGameTrophiesDetail();
    if (tcOpen) return closeTrophyCollectionModal();
    if (inGameOpen) return closeInGameWindow();
    if (libOpen) return closeLibraryModal();
    if (friendAddOpen) return closeAddFriendModal();
    if (brawlInviteOpen) return brawlService.closeAddFriendDialog();
    if (friendReqOpen) return closeFriendRequestsModal();
    if (sberOpen) return closeSberTips();
    if (modalOpen) return closeModal();
    if (searchOpen) return closeSearch();
    if (settingsOpen) return closeSettings();
    if (state.isControlCenterOpen) return closeControlCenter();
    return selectTile("welcome", true);
  }

  if (modalOpen && $("#ps5RecentCarouselShell")) {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      return stepWelcomeActivity(-1);
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      return stepWelcomeActivity(1);
    }
  }

  if (sberOpen || brawlInviteOpen || modalOpen || searchOpen || settingsOpen || friendAddOpen || friendReqOpen || libOpen || inGameOpen || tcOpen || tcDetailOpen || twitchOpen || youtubeOpen || trailerOpen) return;

  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;

  if (e.key === " ") {
    e.preventDefault();
    return toggleControlCenter();
  }
  if (e.key === "/" || ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    return openSearch();
  }
  if (e.key === "Tab") {
    e.preventDefault();
    return switchCategory(state.category === "games" ? "media" : "games");
  }

  const topbarItems = getTopbarItems();
  const currentFocused = document.activeElement;
  const topbarIndex = topbarItems.indexOf(currentFocused);

  // If focus is inside the Top Navigation / System Bar
  if (topbarIndex !== -1) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const nextIndex = Math.min(topbarItems.length - 1, topbarIndex + 1);
      topbarItems[nextIndex].focus();
      SoundEngine.navigate();
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prevIndex = Math.max(0, topbarIndex - 1);
      topbarItems[prevIndex].focus();
      SoundEngine.navigate();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const activeTile = document.querySelector(".ps5-tile.is-active");
      if (activeTile) {
        activeTile.focus({ preventScroll: true });
        SoundEngine.navigate();
      }
      return;
    }
    if (e.key === "Enter" || e.key === "x" || e.key === "X") {
      e.preventDefault();
      currentFocused.click();
      return;
    }
  }

  // If focus is in Game Carousel / Main Stage
  const list = getCurrentList();
  const idx = list.findIndex((it) => it.id === state.activeId);

  if (e.key === "ArrowRight") {
    e.preventDefault();
    const nextId = list[(idx + 1) % list.length].id;
    selectTile(nextId, true);
    const nextTile = document.querySelector(`.ps5-tile[data-tile-id="${nextId}"]`);
    if (nextTile) nextTile.focus({ preventScroll: true });
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    const prevId = list[(idx - 1 + list.length) % list.length].id;
    selectTile(prevId, true);
    const prevTile = document.querySelector(`.ps5-tile[data-tile-id="${prevId}"]`);
    if (prevTile) prevTile.focus({ preventScroll: true });
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    const active = getActiveItem();
    if (active?.id === "brawl-stars") {
      const brawlEl = document.getElementById("ps5BrawlStarsView");
      if (brawlEl && brawlEl.scrollTop > 10) {
        brawlEl.scrollBy({ top: -160, behavior: "smooth" });
        return;
      }
    }
    const tabTarget = state.category === "games" ? $("#tabGames") : $("#tabMedia");
    if (tabTarget) {
      tabTarget.focus();
      SoundEngine.navigate();
    }
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    const active = getActiveItem();
    if (active?.id === "twitch" || active?.id === "youtube") return;
    if (active?.id === "brawl-stars") {
      const brawlEl = document.getElementById("ps5BrawlStarsView");
      if (brawlEl) {
        brawlEl.scrollBy({ top: 160, behavior: "smooth" });
      }
      return;
    }
    if (active?.viewType === "welcome") {
      const firstWidget = $("#widgetFriends") || $(".ps5-widget");
      if (firstWidget) {
        firstWidget.focus();
        SoundEngine.navigate();
      }
    }
  } else if (e.key === "Enter" || e.key === "x" || e.key === "X") {
    const active = getActiveItem();
    if (active) {
      e.preventDefault();
      if (active.id === "library") {
        handleAction("modal:library");
      } else if (active.btnAction) {
        handleAction(active.btnAction);
      }
    }
  }
}

function setupWelcomeHubScroll() {
  const track = $("#ps5BentoTrack");
  const leftBtn = $("#ps5ChevronLeft");
  const rightBtn = $("#ps5ChevronRight");
  if (!track || !leftBtn || !rightBtn) return;

  const cols = Array.from(track.querySelectorAll(".ps5-bento-col"));

  const getColsPerPage = () => {
    if (window.innerWidth <= 768) return 1;
    if (window.innerWidth <= 1180) return 2;
    return 3;
  };

  const getColTarget = (index) => {
    if (!cols[index]) return 0;
    return Math.max(0, cols[index].offsetLeft);
  };

  const getColPositions = () => cols.map((_, i) => getColTarget(i));

  const updateUI = () => {
    const sl = track.scrollLeft;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const isAtStart = sl <= 12;
    const isAtEnd = sl >= maxScroll - 16;

    leftBtn.classList.toggle("is-disabled", isAtStart);
    rightBtn.classList.toggle("is-disabled", isAtEnd);
  };

  // Chevron Right: Advance to next page of columns (1:1 PS5 System Carousel)
  rightBtn.addEventListener("click", () => {
    SoundEngine.navigate();
    const sl = track.scrollLeft;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const perPage = getColsPerPage();
    const positions = getColPositions();
    const currIdx = positions.findIndex((pos) => pos >= sl - 12);
    const targetIdx = Math.min(cols.length - 1, (currIdx >= 0 ? currIdx : 0) + perPage);
    const nextPos = getColTarget(targetIdx);
    if (nextPos < maxScroll - 16) {
      track.scrollTo({ left: nextPos, behavior: "smooth" });
    } else {
      track.scrollTo({ left: maxScroll, behavior: "smooth" });
    }
  });

  // Chevron Left: Retreat to previous page of columns (1:1 PS5 System Carousel)
  leftBtn.addEventListener("click", () => {
    SoundEngine.navigate();
    const sl = track.scrollLeft;
    const perPage = getColsPerPage();
    const positions = getColPositions();
    const currIdx = positions.findIndex((pos) => pos >= sl - 12);
    const targetIdx = Math.max(0, (currIdx >= 0 ? currIdx : 0) - perPage);
    const prevPos = getColTarget(targetIdx);
    if (prevPos > 16) {
      track.scrollTo({ left: prevPos, behavior: "smooth" });
    } else {
      track.scrollTo({ left: 0, behavior: "smooth" });
    }
  });

  track.addEventListener("scroll", updateUI, { passive: true });
  window.addEventListener("resize", updateUI);

  // Mouse Drag-to-Scroll with Direct 1:1 Movement & Momentum
  let isDown = false;
  let startX = 0;
  let scrollStart = 0;
  let dragDistance = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocity = 0;

  track.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    isDown = true;
    dragDistance = 0;
    startX = e.pageX;
    scrollStart = track.scrollLeft;
    lastX = e.pageX;
    lastTime = performance.now();
    velocity = 0;
  });

  window.addEventListener("mousemove", (e) => {
    if (!isDown) return;
    const now = performance.now();
    const dt = now - lastTime;
    const dx = e.pageX - lastX;
    if (dt > 8) {
      velocity = dx / dt;
      lastX = e.pageX;
      lastTime = now;
    }

    const deltaX = e.pageX - startX;
    dragDistance = Math.abs(deltaX);
    if (dragDistance > 6) {
      track.classList.add("is-dragging");
    }
    track.scrollLeft = scrollStart - deltaX;
  });

  window.addEventListener("mouseup", () => {
    if (!isDown) return;
    isDown = false;
    track.classList.remove("is-dragging");

    if (dragDistance > 15 && Math.abs(velocity) > 0.35) {
      const sl = track.scrollLeft;
      const positions = getColPositions();
      if (velocity < 0) {
        const next = positions.find((p) => p > sl + 20);
        if (next !== undefined) track.scrollTo({ left: next, behavior: "smooth" });
      } else {
        const prev = [...positions].reverse().find((p) => p < sl - 20);
        if (prev !== undefined) track.scrollTo({ left: prev, behavior: "smooth" });
      }
    }

    setTimeout(() => {
      dragDistance = 0;
    }, 60);
  });

  // Prevent widget click during swipe
  track.querySelectorAll(".ps5-widget").forEach((w) => {
    w.addEventListener(
      "click",
      (e) => {
        if (dragDistance > 8) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
  });

  // Wheel & Trackpad: Pass through native horizontal gestures; translate pure vertical mouse wheel to column scroll
  const welcomeView = $("#ps5WelcomeView");
  if (welcomeView) {
    welcomeView.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaX) > 2) {
          return;
        }
        if (Math.abs(e.deltaY) > 6 && track.scrollWidth > track.clientWidth) {
          e.preventDefault();
          const sl = track.scrollLeft;
          const maxScroll = track.scrollWidth - track.clientWidth;
          const positions = getColPositions();
          if (e.deltaY > 0 && sl < maxScroll - 4) {
            const next = positions.find((p) => p > sl + 15);
            if (next !== undefined) track.scrollTo({ left: next, behavior: "smooth" });
            else track.scrollBy({ left: 320, behavior: "smooth" });
          } else if (e.deltaY < 0 && sl > 4) {
            const prev = [...positions].reverse().find((p) => p < sl - 15);
            if (prev !== undefined) track.scrollTo({ left: prev, behavior: "smooth" });
            else track.scrollBy({ left: -320, behavior: "smooth" });
          }
        }
      },
      { passive: false }
    );
  }

  updateUI();
}

/* =========================================================================
   DONATIONALERTS CONTROLLER & LIVE NOTIFICATIONS LISTENER
   ========================================================================= */
let sberConfig = {
  service: 'donationalerts',
  widget_token: '32rEFTeFPQ0WB6FEWKyo',
  target_url: 'https://www.donationalerts.com/r/cr1mnsx',
  nickname: 'cr1mnsx',
  dynamic_url: window.location.origin + '/donate'
};

class DonationAlertsLiveListener {
  constructor(token) {
    this.token = token;
    this.ws = null;
    this.pingTimer = null;
    this.connected = false;
  }

  connect() {
    if (!this.token || this.connected) return;
    try {
      this.ws = new WebSocket('wss://socket7.donationalerts.com/socket.io/?EIO=3&transport=websocket');
      this.ws.onopen = () => {
        this.connected = true;
      };
      this.ws.onmessage = (event) => {
        const msg = event.data;
        if (typeof msg !== 'string') return;
        if (msg.startsWith('0{')) {
          this.ws.send('2probe');
        } else if (msg === '3probe') {
          this.ws.send('5');
          this.ws.send('42["add-user",{"token":"' + this.token + '","type":"alert_widget"}]');
          this.startPing();
        } else if (msg.startsWith('42["donation"')) {
          try {
            const parsed = JSON.parse(msg.slice(2));
            const data = typeof parsed[1] === 'string' ? JSON.parse(parsed[1]) : parsed[1];
            const name = data.username || 'Аноним';
            const amount = data.amount || '';
            const currency = data.currency || 'RUB';
            const text = data.message ? ` — "${data.message}"` : '';
            showToast("🎁 Донат DonationAlerts!", `${name}: ${amount} ${currency}${text}`, PS5Icons.star);
          } catch (e) {
            console.warn('Donation parse error:', e);
          }
        }
      };
      this.ws.onclose = () => {
        this.connected = false;
        clearInterval(this.pingTimer);
        setTimeout(() => this.connect(), 20000);
      };
      this.ws.onerror = () => {
        try { this.ws.close(); } catch (_) {}
      };
    } catch (e) {
      console.warn('DA WS error:', e);
    }
  }

  startPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send('2');
      }
    }, 20000);
  }
}

let daLiveListener = null;

function renderSberQr(url) {
  const container = $("#sberQrContainer");
  if (!container) return;
  try {
    if (typeof qrcode === 'function') {
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      container.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    } else {
      container.innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(url)}" alt="QR Code" style="width:100%;height:100%;border-radius:8px;">`;
    }
  } catch (e) {
    console.error('QR generation error:', e);
  }
}

async function loadSberConfig() {
  try {
    let res = await fetch('/api/donate-config');
    if (!res.ok) {
      res = await fetch('./donate_config.json');
    }
    if (res.ok) {
      const data = await res.json();
      sberConfig = Object.assign(sberConfig, data);
    }
  } catch (e) {
    try {
      const resFallback = await fetch('./donate_config.json');
      if (resFallback.ok) {
        const data = await resFallback.json();
        sberConfig = Object.assign(sberConfig, data);
      }
    } catch (_) {}
  }

  let localSavedUrl = null;
  if (isOwnerAuthorized()) {
    try {
      localSavedUrl = localStorage.getItem('ps5_donate_url');
    } catch (_) {}
  }
  if (localSavedUrl && typeof localSavedUrl === 'string') {
    const trimmed = localSavedUrl.trim();
    if (trimmed.startsWith('http') && !trimmed.includes('ваш_никнейм') && !trimmed.includes('your_nickname')) {
      sberConfig.target_url = trimmed;
      const match = trimmed.match(/\/r\/([a-zA-Z0-9_-]+)/);
      if (match) {
        sberConfig.nickname = match[1];
      }
    }
  }

  const sberDrawer = $("#sberSettingsDrawer");
  if (sberDrawer) {
    sberDrawer.hidden = !isOwnerAuthorized();
  }
  if (!isOwnerAuthorized() && $("#sberSettingsPanel")) {
    $("#sberSettingsPanel").style.display = "none";
  }

  // Ensure target_url is valid and persistent
  if (!sberConfig.target_url || !sberConfig.target_url.startsWith('http') || sberConfig.target_url.includes('ваш_никнейм') || sberConfig.target_url.includes('your_nickname')) {
    sberConfig.target_url = 'https://www.donationalerts.com/r/cr1mnsx';
    sberConfig.nickname = 'cr1mnsx';
  }

  const input = $("#inputSberUrl");
  if (input) input.value = sberConfig.target_url;
  const author = $("#sberAuthorName");
  if (author && sberConfig.nickname) {
    author.textContent = `Получатель: @${sberConfig.nickname} (DonationAlerts)`;
  }

  const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.port === '8090';
  const qrTarget = (isLocalHost && sberConfig.dynamic_url) ? sberConfig.dynamic_url : (sberConfig.target_url || 'https://www.donationalerts.com/r/cr1mnsx');
  renderSberQr(qrTarget);

  const directBtn = $("#btnSberPayDirect");
  if (directBtn) {
    directBtn.href = sberConfig.target_url || '#';
  }

  if (sberConfig.widget_token && !daLiveListener) {
    daLiveListener = new DonationAlertsLiveListener(sberConfig.widget_token);
    daLiveListener.connect();
  }
}

export function openSberTips() {
  SoundEngine.openDialog();
  const modal = $("#modalSberTips");
  if (modal) {
    modal.classList.add("active");
    modal.setAttribute("aria-hidden", "false");
  }
  loadSberConfig();
}

export function closeSberTips() {
  SoundEngine.cancel();
  const modal = $("#modalSberTips");
  if (modal) {
    modal.classList.remove("active");
    modal.setAttribute("aria-hidden", "true");
  }
}

function initSberTips() {
  const btn = $("#btnSberTips");
  if (btn) btn.addEventListener("click", openSberTips);

  const closeBtn = $("#btnSberClose");
  if (closeBtn) closeBtn.addEventListener("click", closeSberTips);

  const backdrop = $("#sberTipsBackdrop");
  if (backdrop) backdrop.addEventListener("click", closeSberTips);

  const presetsRow = $("#sberPresetsRow");
  if (presetsRow) {
    presetsRow.addEventListener("click", (e) => {
      const b = e.target.closest(".sber-preset-btn");
      if (!b) return;
      presetsRow.querySelectorAll(".sber-preset-btn").forEach(item => item.classList.remove("active"));
      b.classList.add("active");
      const amount = b.dataset.amount;
      const directBtn = $("#btnSberPayDirect");
      if (directBtn) {
        const base = sberConfig.target_url || "https://www.donationalerts.com/r/cr1mnsx";
        directBtn.href = `${base}?amount=${amount}`;
      }
      SoundEngine.tick();
    });
  }

  const copyBtn = $("#btnSberCopyLink");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const donateUrl = sberConfig.target_url || "https://www.donationalerts.com/r/cr1mnsx";
      try {
        await navigator.clipboard.writeText(donateUrl);
        SoundEngine.confirm();
        const copyText = $("#sberCopyBtnText");
        if (copyText) copyText.textContent = "✓ Скопировано!";
        setTimeout(() => {
          if (copyText) copyText.textContent = "Скопировать ссылку";
        }, 2400);
      } catch (err) {
        prompt("Ссылка для доната:", donateUrl);
      }
    });
  }

  const toggleSettings = $("#btnToggleSberSettings");
  const panel = $("#sberSettingsPanel");
  const caret = $("#sberSettingsCaret");
  if (toggleSettings && panel) {
    toggleSettings.addEventListener("click", () => {
      const isOpen = panel.style.display !== "none";
      panel.style.display = isOpen ? "none" : "block";
      if (caret) caret.classList.toggle("open", !isOpen);
      SoundEngine.tick();
    });
  }

  const saveBtn = $("#btnSaveSberUrl");
  const urlInput = $("#inputSberUrl");
  const statusEl = $("#sberSaveStatus");
  if (saveBtn && urlInput) {
    saveBtn.addEventListener("click", async () => {
      if (!isOwnerAuthorized()) {
        SoundEngine.error();
        showToast("Доступ ограничен", "Изменять ссылку может только владелец сайта.", PS5Icons.warning);
        return;
      }
      const newUrl = urlInput.value.trim();
      if (!newUrl || !newUrl.startsWith("http") || newUrl.includes("ваш_никнейм") || newUrl.includes("your_nickname")) {
        SoundEngine.errorInTextBox();
        if (statusEl) {
          statusEl.style.display = "block";
          statusEl.style.color = "#ef4444";
          statusEl.textContent = "Пожалуйста, укажите рабочую ссылку DonationAlerts (например: https://www.donationalerts.com/r/cr1mnsx)";
          setTimeout(() => { statusEl.style.display = "none"; }, 3500);
        }
        return;
      }
      SoundEngine.enter();
      try {
        localStorage.setItem('ps5_donate_url', newUrl);
      } catch (_) {}
      sberConfig.target_url = newUrl;
      const match = newUrl.match(/\/r\/([a-zA-Z0-9_-]+)/);
      if (match) {
        sberConfig.nickname = match[1];
        const author = $("#sberAuthorName");
        if (author) author.textContent = `Получатель: @${sberConfig.nickname} (DonationAlerts)`;
      }
      const directBtn = $("#btnSberPayDirect");
      if (directBtn) directBtn.href = newUrl;
      renderSberQr(newUrl);

      try {
        await fetch('/api/donate-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target_url: newUrl })
        });
      } catch (_) {}

      if (statusEl) {
        statusEl.style.display = "block";
        statusEl.style.color = "#22c55e";
        statusEl.textContent = "✓ Ссылка сохранена! Перенаправление обновлено.";
        setTimeout(() => { statusEl.style.display = "none"; }, 3000);
      }
    });
  }

  const directPayBtn = $("#btnSberPayDirect");
  if (directPayBtn) {
    directPayBtn.addEventListener("click", (e) => {
      if (!sberConfig.target_url || sberConfig.target_url === "#" || sberConfig.target_url.includes("ваш_никнейм")) {
        e.preventDefault();
        const panel = $("#sberSettingsPanel");
        const caret = $("#sberSettingsCaret");
        if (panel) panel.style.display = "block";
        if (caret) caret.classList.add("open");
        const urlInput = $("#inputSberUrl");
        if (urlInput) urlInput.focus();
        SoundEngine.errorInTextBox();
        showToast("DonationAlerts", "Укажите вашу ссылку на страницу донатов", PS5Icons.cross);
      }
    });
  }
}

/* =========================================================================
   PLAYSTATION 5 REAL FRIENDS SYSTEM & MODALS CONTROLLER
   ========================================================================= */
export function openAddFriendModal() {
  SoundEngine.openDialog();
  const modal = $("#modalAddFriend");
  if (!modal) return;

  const grid = $("#avatarPickerGrid");
  if (grid) {
    grid.innerHTML = PRESET_AVATARS.map((av) => `
      <button type="button" class="ps5-avatar-btn ${av.id === selectedAvatarId ? "selected" : ""}" data-avatar-id="${av.id}" title="${av.name}" style="background: ${av.bg};">
        ${av.icon}
      </button>
    `).join("");

    grid.querySelectorAll(".ps5-avatar-btn").forEach((btn) => {
      btn.onclick = () => {
        selectedAvatarId = btn.dataset.avatarId;
        grid.querySelectorAll(".ps5-avatar-btn").forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
        SoundEngine.focus();
      };
    });
  }

  const status = FriendsService.getBackendStatus();
  const statusEl = $("#txtBackendMode");
  if (statusEl) {
    statusEl.textContent = status.isLive ? "Supabase Live" : "Локальный режим";
  }

  const alertBox = $("#friendFormAlert");
  if (alertBox) {
    alertBox.hidden = true;
    alertBox.textContent = "";
    alertBox.className = "ps5-form-alert";
  }

  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");
}

export function closeAddFriendModal() {
  SoundEngine.cancel();
  const modal = $("#modalAddFriend");
  if (modal) {
    modal.classList.remove("active");
    modal.setAttribute("aria-hidden", "true");
  }
}

export function openFriendRequestsModal() {
  SoundEngine.openDialog();
  const modal = $("#modalFriendRequests");
  if (!modal) return;

  const status = FriendsService.getBackendStatus();
  const statusEl = $("#txtRequestsBackendMode");
  if (statusEl) {
    statusEl.textContent = status.isLive ? "Supabase Live" : "Локальный режим";
  }

  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");

  switchRequestsTab("my");
}

export function closeFriendRequestsModal() {
  SoundEngine.cancel();
  const modal = $("#modalFriendRequests");
  if (modal) {
    modal.classList.remove("active");
    modal.setAttribute("aria-hidden", "true");
  }
}

function switchRequestsTab(tab) {
  SoundEngine.changePanel();
  const tabMy = $("#tabBtnMyRequest");
  const tabOwner = $("#tabBtnOwnerManage");
  const panelMy = $("#panelMyRequest");
  const panelOwner = $("#panelOwnerManage");

  if (tab === "my") {
    tabMy.classList.add("active");
    tabOwner.classList.remove("active");
    panelMy.hidden = false;
    panelOwner.hidden = true;
    renderMyRequestTab();
  } else {
    tabOwner.classList.add("active");
    tabMy.classList.remove("active");
    panelMy.hidden = true;
    panelOwner.hidden = false;
    renderOwnerTab();
  }
}

function renderMyRequestTab() {
  const container = $("#myRequestContent");
  if (!container) return;

  const myReq = FriendsService.getMyRequest();
  if (!myReq) {
    container.innerHTML = `
      <div class="ps5-friends-empty">
        <p class="ps5-fe-title">Вы пока не отправляли заявку в друзья</p>
        <p class="ps5-fe-desc">Заполните анкету профиля, чтобы отправить заявку владельцу консоли.</p>
        <button type="button" class="ps5-btn-empty-add" id="btnMyReqAdd">
          <span>Отправить заявку</span>
        </button>
      </div>
    `;
    const btn = $("#btnMyReqAdd");
    if (btn) {
      btn.onclick = () => {
        closeFriendRequestsModal();
        openAddFriendModal();
      };
    }
    return;
  }

  const av = PRESET_AVATARS.find((a) => a.id === myReq.avatar) || PRESET_AVATARS[0];
  let statusBadge = "";
  if (myReq.status === "pending") {
    statusBadge = `<span class="ps5-status-tag status-pending">Ожидает подтверждения</span>`;
  } else if (myReq.status === "accepted") {
    statusBadge = `<span class="ps5-status-tag status-accepted">Принята (Вы в друзьях!)</span>`;
  } else if (myReq.status === "rejected") {
    statusBadge = `<span class="ps5-status-tag status-rejected">Отклонена</span>`;
  } else {
    statusBadge = `<span class="ps5-status-tag status-rejected">Заблокировано</span>`;
  }

  container.innerHTML = `
    <div class="ps5-my-request-card">
      <div class="ps5-mrc-top">
        <div class="ps5-mrc-user">
          <div class="ps5-friend-avatar-item" style="background: ${av.bg}; width: 44px; height: 44px;">
            <span>${av.icon}</span>
          </div>
          <div>
            <div class="ps5-friend-name" style="font-size: 15px;">${escapeHtml(myReq.displayName)}</div>
            <div class="ps5-friend-handle">@${escapeHtml(myReq.nickname)}</div>
          </div>
        </div>
        ${statusBadge}
      </div>
      ${myReq.bio ? `<p class="ps5-fe-desc" style="max-width: 100%;">${escapeHtml(myReq.bio)}</p>` : ""}
      <div style="font-size: 11px; color: rgba(255,255,255,0.4);">
        Дата отправки: ${new Date(myReq.createdAt).toLocaleString("ru-RU")}
      </div>
      <div style="display: flex; gap: 8px; margin-top: 6px;">
        <button type="button" class="sber-btn-secondary" style="font-size: 12px; height: 32px;" id="btnCancelMyRequest">Отозвать заявку</button>
      </div>
    </div>
  `;

  const btnCancel = $("#btnCancelMyRequest");
  if (btnCancel) {
    btnCancel.onclick = () => {
      FriendsService.deleteMyRequest();
      showToast("Заявка", "Ваша заявка отозвана", PS5Icons.star);
      renderMyRequestTab();
      renderWelcomeFriends();
    };
  }
}

async function renderOwnerTab() {
  const authBox = $("#ownerAuthBox");
  const feedBox = $("#ownerRequestsFeed");
  const list = $("#ownerRequestsList");

  if (!isOwnerAuthorized()) {
    authBox.hidden = false;
    feedBox.hidden = true;
    return;
  }

  authBox.hidden = true;
  feedBox.hidden = false;

  const pin = $("#inputOwnerPin")?.value || getVerifiedOwnerSecret() || "";
  try {
    const requests = await FriendsService.getFriendRequests(pin);
    if (!requests || requests.length === 0) {
      list.innerHTML = `<div class="ps5-friends-empty"><p class="ps5-fe-title">Нет входящих заявок</p></div>`;
      return;
    }

    list.innerHTML = requests.map((req) => {
      const av = PRESET_AVATARS.find((a) => a.id === req.avatar) || PRESET_AVATARS[0];
      const hasConsent = req.consent_public_contacts;
      return `
        <div class="ps5-request-item" data-req-id="${req.id}">
          <div class="ps5-req-meta-row">
            <div class="ps5-req-user-info">
              <div class="ps5-friend-avatar-item" style="background: ${av.bg}; width: 36px; height: 36px;">
                <span>${av.icon}</span>
              </div>
              <div>
                <span class="ps5-friend-name">${escapeHtml(req.displayName)}</span>
                <span class="ps5-friend-handle">@${escapeHtml(req.nickname)}</span>
              </div>
            </div>
            <span class="ps5-status-tag status-${req.status}">
              ${req.status === "pending" ? "Ожидает" : req.status === "accepted" ? "Принята" : "Отклонена"}
            </span>
          </div>

          ${req.bio ? `<p style="font-size: 12px; color: rgba(255,255,255,0.75); margin: 2px 0;">${escapeHtml(req.bio)}</p>` : ""}

          ${hasConsent ? `
            <div class="ps5-req-socials-chips">
              ${req.steam ? `<a class="ps5-social-chip" href="${req.steam.startsWith("http") ? req.steam : "https://steamcommunity.com/id/" + req.steam}" target="_blank" rel="noopener">Steam</a>` : ""}
              ${req.telegram ? `<a class="ps5-social-chip" href="${req.telegram.startsWith("http") ? req.telegram : "https://t.me/" + req.telegram.replace("@", "")}" target="_blank" rel="noopener">Telegram</a>` : ""}
              ${req.vk ? `<a class="ps5-social-chip" href="${req.vk.startsWith("http") ? req.vk : "https://vk.com/" + req.vk}" target="_blank" rel="noopener">VK</a>` : ""}
              ${req.discord ? `<span class="ps5-social-chip" title="Discord: ${escapeHtml(req.discord)}">Discord: ${escapeHtml(req.discord)}</span>` : ""}
              ${req.psnId ? `<span class="ps5-social-chip" title="PSN ID: ${escapeHtml(req.psnId)}">PSN: ${escapeHtml(req.psnId)}</span>` : ""}
              ${req.otherPlatforms ? `<span class="ps5-social-chip">${escapeHtml(req.otherPlatforms)}</span>` : ""}
            </div>
          ` : `<div style="font-size: 11px; color: rgba(255,255,255,0.4);">Контакты скрыты пользователем</div>`}

          <div class="ps5-req-actions-row">
            ${req.status === "pending" ? `
              <button type="button" class="ps5-btn-accept btn-act-accept" data-id="${req.id}">✓ Принять</button>
              <button type="button" class="ps5-btn-reject btn-act-reject" data-id="${req.id}">Отклонить</button>
            ` : req.status === "accepted" ? `
              <span style="font-size: 12px; color: #4ade80;">В друзьях</span>
            ` : `
              <span style="font-size: 12px; color: #fb7185;">Отклонена</span>
            `}
            <button type="button" class="ps5-btn-danger-sub btn-act-block" data-nick="${escapeHtml(req.nickname)}" title="Заблокировать пользователя">Блок</button>
          </div>
        </div>
      `;
    }).join("");

    list.querySelectorAll(".btn-act-accept").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await FriendsService.acceptRequest(btn.dataset.id, pin);
          SoundEngine.launch();
          showToast("Друзья", "Заявка принята! Друг добавлен.", PS5Icons.star);
          renderOwnerTab();
          renderWelcomeFriends();
        } catch (err) {
          alert(err.message);
        }
      };
    });

    list.querySelectorAll(".btn-act-reject").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await FriendsService.rejectRequest(btn.dataset.id, pin);
          SoundEngine.modalClose();
          showToast("Заявка", "Заявка отклонена.", PS5Icons.close);
          renderOwnerTab();
          renderWelcomeFriends();
        } catch (err) {
          alert(err.message);
        }
      };
    });

    list.querySelectorAll(".btn-act-block").forEach((btn) => {
      btn.onclick = async () => {
        if (confirm(`Заблокировать пользователя ${btn.dataset.nick}?`)) {
          await FriendsService.blockUser(btn.dataset.nick, pin);
          showToast("Безопасность", "Пользователь заблокирован.", PS5Icons.warning);
          renderOwnerTab();
          renderWelcomeFriends();
        }
      };
    });

  } catch (err) {
    lockOwnerSession();
    authBox.hidden = false;
    feedBox.hidden = true;
    const errEl = $("#ownerAuthError");
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = err.message || "Ошибка авторизации";
    }
  }
}

function openFriendProfileModal(friend) {
  const av = PRESET_AVATARS.find((a) => a.id === friend.avatar) || PRESET_AVATARS[0];
  const hasConsent = friend.consent_public_contacts;

  let socialsHtml = "";
  if (hasConsent) {
    const s = [];
    if (friend.steam) s.push(`<a class="ps5-social-chip" href="${friend.steam.startsWith("http") ? friend.steam : "https://steamcommunity.com/id/" + friend.steam}" target="_blank" rel="noopener">Steam ↗</a>`);
    if (friend.telegram) s.push(`<a class="ps5-social-chip" href="${friend.telegram.startsWith("http") ? friend.telegram : "https://t.me/" + friend.telegram.replace("@", "")}" target="_blank" rel="noopener">Telegram ↗</a>`);
    if (friend.vk) s.push(`<a class="ps5-social-chip" href="${friend.vk.startsWith("http") ? friend.vk : "https://vk.com/" + friend.vk}" target="_blank" rel="noopener">VK ↗</a>`);
    if (friend.discord) s.push(`<span class="ps5-social-chip">Discord: ${escapeHtml(friend.discord)}</span>`);
    if (friend.psnId) s.push(`<span class="ps5-social-chip">PSN: ${escapeHtml(friend.psnId)}</span>`);
    if (friend.otherPlatforms) s.push(`<span class="ps5-social-chip">${escapeHtml(friend.otherPlatforms)}</span>`);
    socialsHtml = s.length ? `<div class="ps5-req-socials-chips" style="margin-top: 14px;">${s.join("")}</div>` : "<p class=\"modal-p\">Пользователь не указал дополнительных ссылок.</p>";
  } else {
    socialsHtml = "<p class=\"modal-p\" style=\"opacity: 0.6;\">Пользователь скрыл контактные данные в настройках приватности.</p>";
  }

  openModal({
    tag: "ПРОФИЛЬ ДРУГА",
    title: `${escapeHtml(friend.displayName)} (@${escapeHtml(friend.nickname)})`,
    subtitle: `${friend.status || "Online"} · ${escapeHtml(friend.currentGame || "PlayStation®5")}`,
    content: `
      <div style="display: flex; gap: 14px; align-items: center; margin-bottom: 12px;">
        <div class="ps5-friend-avatar-item" style="background: ${av.bg}; width: 52px; height: 52px; font-size: 22px;">
          <span>${av.icon}</span>
          <span class="ps5-friend-avatar-dot"></span>
        </div>
        <div>
          <h3 style="margin: 0; color: #fff; font-size: 17px;">${escapeHtml(friend.displayName)}</h3>
          <span style="color: #38bdf8; font-size: 13px;">@${escapeHtml(friend.nickname)}</span>
        </div>
      </div>
      ${friend.bio ? `<p class="modal-p">${escapeHtml(friend.bio)}</p>` : ""}
      <div class="modal-spec-grid" style="margin-top: 12px;">
        <div class="modal-spec-box"><span class="spec-label">Статус</span><span class="spec-val" style="color: #4ade80;">В сети</span></div>
        <div class="modal-spec-box"><span class="spec-label">Платформа</span><span class="spec-val">PlayStation®5 System</span></div>
      </div>
      <div style="margin-top: 14px;">
        <span class="spec-label" style="display: block; margin-bottom: 6px;">Связь с игроком:</span>
        ${socialsHtml}
      </div>
    `,
    actions: []
  });
}

function initFriendsSystem() {
  $("#btnOpenAddFriend")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openAddFriendModal();
  });
  $("#btnOpenFriendRequests")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openFriendRequestsModal();
  });
  $("#widgetFriends")?.addEventListener("click", (e) => {
    if (e.target.closest("#btnOpenAddFriend") || e.target.closest("#btnOpenFriendRequests") || e.target.closest(".ps5-friend-chip") || e.target.closest("#btnEmptyAddFriend")) {
      return;
    }
    openFriendRequestsModal();
  });

  $("#btnCloseAddFriend")?.addEventListener("click", closeAddFriendModal);
  $("#btnCancelAddFriend")?.addEventListener("click", closeAddFriendModal);
  $("#backdropAddFriend")?.addEventListener("click", closeAddFriendModal);

  $("#btnCloseRequests")?.addEventListener("click", closeFriendRequestsModal);
  $("#backdropFriendRequests")?.addEventListener("click", closeFriendRequestsModal);
  $("#tabBtnMyRequest")?.addEventListener("click", () => switchRequestsTab("my"));
  $("#tabBtnOwnerManage")?.addEventListener("click", () => switchRequestsTab("owner"));
  $("#btnReloadRequests")?.addEventListener("click", renderOwnerTab);

  $("#btnUnlockOwner")?.addEventListener("click", async () => {
    const pin = $("#inputOwnerPin")?.value || "";
    try {
      const ok = await verifyOwnerSecret(pin);
      if (!ok) throw new Error("Неверный код владельца");
      await FriendsService.getFriendRequests(pin);
      $("#ownerAuthError").hidden = true;
      SoundEngine.confirm();
      loadSberConfig();
      renderOwnerTab();
    } catch (err) {
      const errEl = $("#ownerAuthError");
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = err.message || "Неверный код владельца";
      }
      SoundEngine.errorInTextBox();
    }
  });

  const form = $("#formAddFriend");
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const alertBox = $("#friendFormAlert");
      const btnSubmit = $("#btnSubmitFriendRequest");

      alertBox.hidden = true;
      alertBox.className = "ps5-form-alert";

      const formData = {
        nickname: $("#inputFriendNick").value,
        displayName: $("#inputFriendName").value,
        bio: $("#inputFriendBio").value,
        avatar: selectedAvatarId,
        steam: $("#inputFriendSteam").value,
        telegram: $("#inputFriendTelegram").value,
        vk: $("#inputFriendVk").value,
        discord: $("#inputFriendDiscord").value,
        psnId: $("#inputFriendPsn").value,
        otherPlatforms: $("#inputFriendOther").value,
        consent: $("#checkFriendConsent").checked
      };

      try {
        btnSubmit.disabled = true;
        btnSubmit.innerHTML = `<span>Отправка…</span>`;

        await FriendsService.submitFriendRequest(formData);
        SoundEngine.launch();

        alertBox.hidden = false;
        alertBox.className = "ps5-form-alert success";
        alertBox.textContent = "✓ Заявка успешно отправлена! Статус: Ожидает подтверждения владельцем.";

        setTimeout(() => {
          closeAddFriendModal();
          openFriendRequestsModal();
          renderWelcomeFriends();
          form.reset();
        }, 1200);

      } catch (err) {
        SoundEngine.errorInTextBox();
        SoundEngine.error();
        alertBox.hidden = false;
        alertBox.className = "ps5-form-alert error";
        alertBox.textContent = `Ошибка: ${err.message}`;
      } finally {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = `
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          <span>Отправить заявку</span>
        `;
      }
    });
  }
}

const padHeld = new Set();
let lastGamepadPoll = 0;
let isGamepadPolling = false;

function pollGamepads() {
  if (!isGamepadPolling) return;
  const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
  let anyConnected = false;

  if (gamepads && gamepads.length) {
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (gp && gp.connected) {
        anyConnected = true;
        const now = performance.now();
        if (now - lastGamepadPoll > 180) {
          const dLeft = gp.buttons[14]?.pressed || (gp.axes[0] && gp.axes[0] < -0.5);
          const dRight = gp.buttons[15]?.pressed || (gp.axes[0] && gp.axes[0] > 0.5);
          const dUp = gp.buttons[12]?.pressed || (gp.axes[1] && gp.axes[1] < -0.5);
          const dDown = gp.buttons[13]?.pressed || (gp.axes[1] && gp.axes[1] > 0.5);

          const btnCross = gp.buttons[0]?.pressed;
          const btnCircle = gp.buttons[1]?.pressed;
          const btnTriangle = gp.buttons[3]?.pressed;
          const btnL1 = gp.buttons[4]?.pressed;
          const btnR1 = gp.buttons[5]?.pressed;
          const btnPS = gp.buttons[16]?.pressed;

          const held = btnCross || btnCircle || btnPS;
          if (held && padHeld.has(gp.index)) continue;
          if (held) padHeld.add(gp.index);
          else padHeld.delete(gp.index);
          if (btnCross) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "Enter" }));
          } else if (btnCircle) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
          } else if (btnTriangle) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "/" }));
          } else if (btnPS) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: " " }));
          } else if (btnL1 && !gate.open && !account.open && !state.isControlCenterOpen) {
            lastGamepadPoll = now;
            switchCategory("games");
          } else if (btnR1 && !gate.open && !account.open && !state.isControlCenterOpen) {
            lastGamepadPoll = now;
            switchCategory("media");
          } else if (dLeft) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
          } else if (dRight) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "ArrowRight" }));
          } else if (dUp) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "ArrowUp" }));
          } else if (dDown) {
            lastGamepadPoll = now;
            handleKeydown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
          }
        }
      }
    }
  }

  if (anyConnected) {
    requestAnimationFrame(pollGamepads);
  } else {
    isGamepadPolling = false;
  }
}

function tryStartGamepadPolling() {
  if (isGamepadPolling) return;
  isGamepadPolling = true;
  requestAnimationFrame(pollGamepads);
}

window.addEventListener("gamepadconnected", () => {
  tryStartGamepadPolling();
  showToast("DualSense Controller", "Беспроводной контроллер подключен", PS5Icons.dualsenseSilhouette);
});

window.addEventListener("gamepaddisconnected", () => {
  const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
  const anyRemaining = Array.from(gamepads).some((g) => g && g.connected);
  if (!anyRemaining) {
    isGamepadPolling = false;
  }
});

function init() {
  particleEngine = new PS5ParticleEngine($("#ps5Particles"));
  particleEngine.start();

  // Eco-Pause: freeze ambient GPU loops whenever the user focuses IDE/other apps
  const syncWindowFocusEco = () => {
    const idle = document.hidden || !document.hasFocus();
    document.documentElement.classList.toggle("ps5-window-unfocused", idle);
    if (particleEngine) {
      if (idle || particleEngine.isOverlayActive()) particleEngine.stop();
      else if (state.particlesEnabled) particleEngine.start();
    }
  };
  window.addEventListener("blur", syncWindowFocusEco, { passive: true });
  window.addEventListener("focus", syncWindowFocusEco, { passive: true });
  document.addEventListener("visibilitychange", syncWindowFocusEco, { passive: true });
  syncWindowFocusEco();

  hydrateStaticIcons();
  applyLanguageAndTelemetry();
  setupWelcomeHubScroll();

  $("#tabGames").addEventListener("click", () => switchCategory("games"));
  $("#tabMedia").addEventListener("click", () => switchCategory("media"));

  $("#btnLangToggle").addEventListener("click", () => {
    state.lang = state.lang === "ru" ? "en" : "ru";
    SoundEngine.changePanel();
    applyLanguageAndTelemetry();
  });

  $("#gwPS").addEventListener("click", toggleControlCenter);
  $("#btnPS")?.addEventListener("click", toggleControlCenter);
  $("#btnEditWidgets")?.addEventListener("click", openEditWidgetsModal);
  $("#ps5ControllerHints")?.addEventListener("click", (e) => {
    const hint = e.target.closest(".c-hint");
    if (!hint) return;
    const act = hint.dataset.action;
    if (act === "cc") toggleControlCenter();
    else if (act === "search") openSearch();
    else if (act === "select") {
      const active = getActiveItem();
      if (active?.id === "library") handleAction("modal:library");
      else if (active?.btnAction) handleAction(active.btnAction);
    } else if (act === "back") {
      if (state.isControlCenterOpen) closeControlCenter();
      else closeModal();
    } else if (act === "tab") {
      switchCategory(state.category === "games" ? "media" : "games");
    }
  });
  $("#btnSearch").addEventListener("click", openSearch);
  $("#btnNotifications").addEventListener("click", openNotificationsModal);
  refreshBell();
  $("#btnContinuePlaying")?.addEventListener("click", () => {
    SoundEngine.playStart();
    selectTile("gta-vc", true);
  });
  $("#btnSettings").addEventListener("click", openSettings);
  $("#btnProfile").addEventListener("click", () => profileMenu());

  // Welcome Hub Bento Widget Clicks (Authentic 1:1 PS5 Modals & Diagnostics)
  $("#widgetStore")?.addEventListener("click", () => openStoreModal());
  $("#widgetAccessibility")?.addEventListener("click", () => {
    state.settingsSection = "language";
    openSettings();
  });
  $("#widgetTrophies")?.addEventListener("click", () => openTrophyCollectionModal());
  $("#widgetBattery")?.addEventListener("click", () => {
    state.settingsSection = "accessories";
    openSettings();
  });
  $("#widgetStorage")?.addEventListener("click", () => {
    state.settingsSection = "storage";
    openSettings();
  });
  $("#widgetWishlist")?.addEventListener("click", () => openStoreModal());
  $("#btnWelcomeActPrev")?.addEventListener("click", (e) => {
    e.stopPropagation();
    stepWelcomeActivity(-1);
  });
  $("#btnWelcomeActNext")?.addEventListener("click", (e) => {
    e.stopPropagation();
    stepWelcomeActivity(1);
  });
  $("#widgetFriendActivity")?.addEventListener("click", (e) => {
    if (e.target.closest(".ps5-activity-nav-btn")) return;
    openRecentActivityCarouselModal();
  });
  $("#widgetFriendActivity")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openRecentActivityCarouselModal();
    }
  });
  $("#widgetNetworkStatus")?.addEventListener("click", () => openNetworkDiagnosticsModal());
  $("#widgetMediaGallery")?.addEventListener("click", () => openMediaGalleryModal());
  $("#widgetPsPlus")?.addEventListener("click", () => openStoreModal());
  $("#widgetRemotePlay")?.addEventListener("click", () => openRemotePlayModal());
  $("#widgetTrophyProgress")?.addEventListener("click", () => openAllAchievementsModal());
  $("#widgetTrophyProgress")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openAllAchievementsModal();
    }
  });

  // PSN & Live Brawl Service Reactive Updates
  const handleTelemetryRefresh = () => {
    const snap = psnService.getData();
    preloadTrophyAssets(snap.games, snap.recentTrophies, snap.profile?.avatarUrl);
    applyLanguageAndTelemetry();
    if ($("#modalTrophyCollection")?.classList.contains("active")) {
      renderTrophyCollectionModal({ preserveScroll: true });
    }
    if ($("#modalOverlay")?.classList.contains("active")) {
      if ($("#modalOverlay .ps5-mg-shell")) {
        openMediaGalleryModal({ filter: state.mediaGalleryFilter, silentRefresh: true });
      } else if ($("#ps5RecentCarouselShell")) {
        openRecentActivityCarouselModal({ index: state.activityCarouselIdx, silent: true });
      } else if ($("#ps5AchvShell")) {
        openAllAchievementsModal({ silent: true });
      }
    }
  };
  psnService.onUpdate(handleTelemetryRefresh);
  window.addEventListener("brawl:updated", handleTelemetryRefresh);

  // Trophy Collection Modal Event Listeners
  $("#btnTcClose")?.addEventListener("click", closeTrophyCollectionModal);
  $("#tcBackdrop")?.addEventListener("click", closeTrophyCollectionModal);

  $("#tcGamesSearchInput")?.addEventListener("input", (e) => {
    state.trophySearch = e.target.value;
    renderTrophyGamesList();
  });

  $("#tcFilterPills")?.querySelectorAll(".tc-filter-pill")?.forEach((pill) => {
    pill.addEventListener("click", () => {
      $("#tcFilterPills")?.querySelectorAll(".tc-filter-pill")?.forEach((p) => p.classList.remove("is-active"));
      pill.classList.add("is-active");
      state.trophyFilter = pill.dataset.filter || "all";
      updateTrophyFilterIndicator();
      SoundEngine.focusMove();
      renderTrophyGamesList();
    });
  });

  // Single Game Trophy Details Modal Event Listeners
  $("#btnGameDetailClose")?.addEventListener("click", closeGameTrophiesDetail);
  $("#btnGameDetailBack")?.addEventListener("click", closeGameTrophiesDetail);
  $("#gameDetailBackdrop")?.addEventListener("click", closeGameTrophiesDetail);

  // PSN JSON Import Modal Event Listeners
  $("#btnJsonImportClose")?.addEventListener("click", closePsnJsonImportModal);
  $("#btnCancelJsonImport")?.addEventListener("click", closePsnJsonImportModal);
  $("#jsonImportBackdrop")?.addEventListener("click", closePsnJsonImportModal);
  $("#btnSubmitJsonImport")?.addEventListener("click", submitPsnJsonImport);

  // Game Hero / Hub Interactions
  $("#heroTrophySummary").addEventListener("click", () => {
    if (getActiveItem()?.id === "media-gallery") openMediaGalleryModal();
    else openPSNModal();
  });
  $("#btnOptionsMenu").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleContextMenu();
  });

  $("#contextMenu")
    .querySelectorAll(".ps5-context-item")
    .forEach((btn) =>
      btn.addEventListener("click", () => {
        closeContextMenu();
        const act = btn.dataset.action;
        const active = getActiveItem();
        if (act === "info") handleAction(active.btnAction || "modal:psn");
        else if (act === "share") copyToClipboard(window.location.href, "Ссылка");
        else if (act === "fav") showToast("Избранное", `Закреплено: ${t(active.title)}`, PS5Icons.star);
      })
    );

  // Control Center cards
  $("#ccBtnResume").addEventListener("click", () => {
    closeControlCenter();
    if (isGameRunning) $("#genericGameFrame").focus();
  });
  $("#ccBtnProfile").addEventListener("click", () => { closeControlCenter(); handleAction("modal:psn"); });

  // Overlays Close
  $("#searchCloseBtn").addEventListener("click", closeSearch);
  $("#searchInput").addEventListener("input", (e) => renderSearchResults(e.target.value));
  $("#settingsCloseBtn").addEventListener("click", closeSettings);
  $("#modalCloseBtn").addEventListener("click", closeModal);

  ["#modalOverlay", "#searchOverlay", "#settingsOverlay"].forEach((sel) => {
    $(sel).addEventListener("click", (e) => {
      if (e.target === $(sel)) {
        closeModal();
        closeSearch();
        closeSettings();
      }
    });
  });

  $("#controlCenterOverlay").addEventListener("click", (e) => {
    if (e.target === $("#controlCenterOverlay")) closeControlCenter();
  });

  window.addEventListener("click", (e) => {
    if (!$("#contextMenu").contains(e.target) && e.target !== $("#btnOptionsMenu")) {
      closeContextMenu();
    }
  });

  window.addEventListener("keydown", handleKeydown);

  initSpotlightCards();
  initDynamicTopbar();
  initMobileTouchGestures();
  initScrollReveal();
  updateNavTabIndicator();
  updateAmbientGlowTheme(state.activeId);

  // Immediately hydrate PSN telemetry (0ms from cache + parallel slim 60KB network fetch)
  psnService.init().then(() => {
    applyLanguageAndTelemetry();
    const snap = psnService.getData();
    preloadTrophyAssets(snap.games, snap.recentTrophies, snap.profile?.avatarUrl);
  });
  resetActivityCarouselTimer();

  // Register offline/media cache Service Worker & warm secondary tab assets right after first paint
  const scheduleIdle = window.requestIdleCallback || ((cb) => setTimeout(cb, 40));
  scheduleIdle(() => {
    if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    _preloadUrlsBatch([
      "assets/twitch/sbomba3131.png",
      "assets/twitch/mafanyaking.png",
      "assets/twitch/kussia88.png",
      "assets/twitch/5opka.png",
      "assets/twitch/lenyapudge.png",
      "assets/twitch/bugorpro.png",
      "assets/youtube/nr5Hy2uwrc4.jpg",
      "assets/youtube/Z9A2LxrRjuk.jpg",
      "assets/youtube/lHYHXugAZF4.jpg",
      "assets/youtube/R-ILS0pketc.jpg",
      "assets/youtube/FGy7KWr7BrM.jpg",
      "assets/bg_twitch_squad_gta.jpg",
      "assets/bg_mafanya_vlad.webp",
      "assets/series/vlad_poster.webp"
    ], 6);
    initSberTips();
    initFriendsSystem();
    twitchService.setToastHandler((title, msg, icon) => showToast(title, msg, icon || PS5Icons.star));
    twitchService.init();
    youtubeService.setToastHandler((title, msg, icon) => showToast(title, msg, icon || PS5Icons.star));
    youtubeService.init();
  });

  const initialHash = window.location.hash.replace("#", "");
  if (initialHash) {
    if (initialHash === "twitch" || initialHash === "twitch-hub") {
      switchCategory("media");
      selectTile("twitch", false);
    } else if (initialHash.startsWith("stream-")) {
      const ch = initialHash.replace("stream-", "");
      twitchService.openHub(ch);
    } else if (initialHash === "youtube") {
      switchCategory("media");
      selectTile("youtube", false);
    } else if (initialHash === "youtube-hub") {
      switchCategory("media");
      selectTile("youtube", false);
      youtubeService.openHub();
    } else if (initialHash === "brawl" || initialHash === "brawl-stars") {
      switchCategory("games");
      selectTile("brawl-stars", false);
    } else if (initialHash === "brawl-friends" || initialHash === "add-friend") {
      switchCategory("games");
      selectTile("brawl-stars", false);
      setTimeout(() => brawlService.openAddFriendDialog(), 150);
    } else if (initialHash === "vlad" || initialHash === "series" || initialHash === "vlad-klevye-mashiny") {
      switchCategory("media");
      selectTile("youtube", false);
      youtubeService.switchMode("series");
    } else if (initialHash.startsWith("youtube-video-") || initialHash.startsWith("yt-")) {
      const vid = initialHash.replace(/^youtube-video-|^yt-/, "");
      switchCategory("media");
      selectTile("youtube", false);
      youtubeService.openHub(vid);
    } else {
      const allItems = [...(ribbonCatalog.games || []), ...(ribbonCatalog.media || [])];
      const match = allItems.find((it) => it.id === initialHash || it.id.replace("_", "-") === initialHash.replace("_", "-"));
      if (match) {
        if ((ribbonCatalog.media || []).some((m) => m.id === match.id) && state.category !== "media") {
          switchCategory("media");
        }
        selectTile(match.id, false);
      }
    }
  }

  window.openSettings = openSettings;
  window.closeSettings = closeSettings;
  window.openSearch = openSearch;
  window.closeSearch = closeSearch;
  window.openControlCenter = () => { if (!state.isControlCenterOpen) toggleControlCenter(); };
  window.closeControlCenter = closeControlCenter;
  window.toggleControlCenter = toggleControlCenter;
  window.openTrophyCollectionModal = openTrophyCollectionModal;
  window.closeTrophyCollectionModal = closeTrophyCollectionModal;
  window.openRecentActivityCarouselModal = openRecentActivityCarouselModal;
  window.openAllAchievementsModal = openAllAchievementsModal;
  window.openLibraryModal = openLibraryModal;
  window.closeLibraryModal = closeLibraryModal;
  window.openAddFriendModal = openAddFriendModal;
  window.closeAddFriendModal = closeAddFriendModal;
  window.youtubeService = youtubeService;
  window.twitchService = twitchService;
  window.brawlService = brawlService;

  window.addEventListener("resize", () => {
    updateNavTabIndicator();
    updateTrophyFilterIndicator();
  }, { passive: true });
  setInterval(updateClock, 10000);
  try {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    if (Array.from(gps).some((g) => g && g.connected)) {
      tryStartGamepadPolling();
    }
  } catch (_) {}
}



// Control Center cards use the existing game catalog. Progress here is a local checklist.
const rail = $("#eventsRail"), sheet = $("#eventSheet"), pin = $("#eventPin");
const copyFor = (ru, en) => state.lang === "ru" ? ru : en;
let previousFocus, selectedCard, roomURL, captureURL;
const guides = {
  "gta-vc": [
    ["Запасись бронёй и патронами", "Зачисти вход со стороны сада", "Поднимись к кабинету по главной лестнице"],
    ["Сядь в машину с радио", "Переключи станции до Wave 103"]
  ],
  "gta-v": [
    ["Выбери стрелка перед ограблением", "Держись рядом с группой за бронёй", "Доберись до поезда через фабрику"],
    ["Поднимись на Чилиад по канатной дороге", "Подбери парашют у вершины", "Раскрой купол до подлёта к склону"]
  ],
  "nfs-u2": [
    ["Настрой ускорение под короткие прямые", "Тормози до входа в поворот", "Используй нитро на выходе"],
    ["Заедь в мастерскую кузова", "Сравни рейтинг до покупки деталей"]
  ],
  simpsons: [
    ["Подойди к маркеру миссии", "Срезай путь через дворы", "Избегай столкновений с пешеходами"],
    ["Осмотри крыши у школы", "Используй двойной прыжок с машины"]
  ],
  "doom-classic": [
    ["Возьми броню слева от старта", "Пройди коридор до зала с кислотой", "Активируй рубильник EXIT"],
    ["Осмотри стены у стартовой площадки", "После боя с баронами обойди края арены"]
  ],
  "brawl-stars": [
    ["Открой список бойцов", "Найди Леона через поиск", "Сравни текущие и рекордные трофеи"],
    ["Открой профиль", "Посмотри прогресс славы"],
    ["Открой историю боёв", "Сравни последние рейтинговые матчи"]
  ]
};

function eventButton(parent, text, action) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.onclick = action;
  parent.append(b);
  return b;
}
function eventCard(label, title, art, action) {
  const b = eventButton(rail, "", () => { selectedCard = b; action(); });
  b.style.backgroundImage = 'linear-gradient(180deg,#05091299,transparent 34%,#060914 98%),url("' + art + '")';
  const tag = document.createElement("small"), name = document.createElement("strong");
  tag.textContent = label;
  name.textContent = title;
  b.append(tag, name);
  return b;
}
function closeSheet() {
  sheet.replaceChildren();
  sheet.hidden = true;
  rail.hidden = false;
  selectedCard?.focus();
}
function eventPage(title) {
  rail.hidden = true;
  sheet.hidden = false;
  sheet.replaceChildren();
  const back = eventButton(sheet, copyFor("‹ Назад", "‹ Back"), closeSheet);
  const h = document.createElement("h2");
  h.textContent = title;
  sheet.append(h);
  back.focus();
}
function exitEvents() {
  sheet.hidden = true;
  rail.hidden = false;
  previousFocus?.focus?.({preventScroll:true});
}
function resumeSession() {
  closeControlCenter();
  if (isGameRunning) {
    $("#inGameWindow").classList.add("active");
    $("#genericGameFrame").focus();
  }
}
function buildEvents() {
  previousFocus = document.activeElement;
  rail.replaceChildren();
  const games = ribbonCatalog.games.filter(g => guides[g.id]);
  const game = games.find(g => g.id === (isGameRunning ? currentGameId : state.activeId))
    || games.find(g => g.id === "gta-vc");
  const running = playableGames.find(g => isGameRunning && g.id === currentGameId);
  selectedCard = eventCard(copyFor("Продолжить", "Resume"), running?.title || t(getActiveItem().title),
    running?.art || getActiveItem().bg || game.bg, resumeSession);
  const addEvent = (g, i) => {
    const a = g.activities[i], steps = guides[g.id][i];
    const key = "activity-v1:" + g.id + ":" + i;
    let mask = 0;
    try { mask = Number(localStorage.getItem(key)) || 0; } catch {}
    const b = eventCard(t(g.title), a.title, i ? a.thumb : g.bg, openEvent);
    const meter = document.createElement("progress");
    meter.max = steps.length;
    const label = document.createElement("span");
    b.append(label, meter);
    function refresh() {
      meter.value = steps.filter((_, n) => mask & (1 << n)).length;
      label.textContent = copyFor("Мои цели", "My goals") + " · " + meter.value + "/" + steps.length;
      const visibleMeter = sheet.querySelector("progress");
      if (!sheet.hidden && visibleMeter) visibleMeter.value = meter.value;
    }
    refresh();
    function openEvent() {
      eventPage(a.title);
      sheet.append(meter.cloneNode());
      steps.forEach((step, n) => {
        const check = eventButton(sheet, step, () => {
          mask ^= 1 << n;
          check.setAttribute("aria-pressed", String(Boolean(mask & (1 << n))));
          try { localStorage.setItem(key, String(mask)); } catch {}
          refresh();
        });
        check.setAttribute("aria-pressed", String(Boolean(mask & (1 << n))));
      });
      const stick = () => {
        pin.hidden = false;
        pin.replaceChildren();
        const title = document.createElement("strong");
        title.textContent = a.title;
        pin.append(title);
        steps.forEach((step,n) => {
          const line = eventButton(pin, step, () => {
            mask ^= 1 << n;
            try { localStorage.setItem(key, String(mask)); } catch {}
            line.setAttribute("aria-pressed", String(Boolean(mask & (1 << n))));
            meter.value = steps.filter((_, j) => mask & (1 << j)).length;
          });
          line.setAttribute("aria-pressed", String(Boolean(mask & (1 << n))));
        });
        eventButton(pin, "⇄", () => pin.classList.toggle("left")).title = copyFor("Сменить сторону","Switch side");
        eventButton(pin, "×", () => { pin.hidden = true; }).title = copyFor("Убрать","Dismiss");
        closeControlCenter();
      };
      eventButton(sheet, copyFor("Закрепить подсказки","Pin tips"), stick);
      eventButton(sheet, running?.id === g.id ? copyFor("Вернуться в игру","Resume game") : copyFor("Открыть игру","Open game"), () => {
        if (running?.id === g.id) return resumeSession();
        closeControlCenter();
        if (g.id === "brawl-stars") {
          $("#inGameWindow").classList.remove("active");
          switchCategory("games");
          selectTile(g.id, true);
        } else handleAction(a.action);
      });
    }
  };
  game.activities.forEach((_,i) => addEvent(game,i));
  eventCard("Game Base", copyFor("Тусовка","Party"), "assets/covers/ghost.jpg", partyPage);
  eventCard(copyFor("Создать","Create"), copyFor("Снимки экрана","Screenshots"), "assets/covers/cyberpunk.jpg", capturesPage);
  eventCard(copyFor("Новости","News"), game.news[0].title, game.thumb, () => {
    eventPage(t(game.title));
    for (const n of game.news) {
      const p = document.createElement("p");
      p.textContent = n.title + " · " + n.desc;
      sheet.append(p);
    }
  });
  games.filter(g => g !== game).forEach(g => addEvent(g,0));
  requestAnimationFrame(() => {
    if (state.isControlCenterOpen && sheet.hidden) { rail.scrollLeft = 0; selectedCard.focus(); }
  });
}

function partyPage() {
  eventPage(copyFor("Тусовка", "Party"));
  roomURL ||= "https://meet.jit.si/Cr1mnsx-" + crypto.randomUUID();
  const info = document.createElement("p");
  info.textContent = copyFor("Голосовой чат и показ экрана откроются в Jitsi. Отправь друзьям ссылку на эту комнату.", "Voice chat and screen sharing open in Jitsi. Share this room link with friends.");
  sheet.append(info);
  eventButton(sheet, copyFor("Войти в Jitsi","Join in Jitsi"), () => window.open(roomURL, "_blank", "noopener,noreferrer"));
  eventButton(sheet, copyFor("Скопировать приглашение","Copy invite"), async () => {
    try {
      await navigator.clipboard.writeText(roomURL);
      info.textContent = copyFor("Ссылка скопирована","Link copied");
    } catch { info.textContent = roomURL; info.style.userSelect = "text"; }
  });
  eventButton(sheet, copyFor("Список друзей","Friends"), () => handleControlCenterAction("gamebase"));
}
let captureFile;
function capturesPage() {
  eventPage(copyFor("Снимки экрана","Screenshots"));
  const info = document.createElement("p");
  sheet.append(info);
  if (captureURL) {
    const preview = new Image();
    preview.src = captureURL;
    preview.alt = copyFor("Последний снимок","Latest screenshot");
    sheet.append(preview);
    eventButton(sheet, copyFor("Сохранить PNG","Save PNG"), () => {
      const link = document.createElement("a");
      link.download = captureFile.name;
      link.href = captureURL;
      link.click();
    });
    if (navigator.canShare?.({files:[captureFile]})) {
      eventButton(sheet, copyFor("Поделиться","Share"), async () => {
        try { await navigator.share({files:[captureFile]}); }
        catch (err) { if (err.name !== "AbortError") info.textContent = err.message; }
      });
    }
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    info.textContent = copyFor("Захват экрана недоступен в этом браузере. На Mac нажми ⇧⌘4.", "Screen capture unavailable. On Mac press ⇧⌘4.");
    return;
  }
  info.textContent = copyFor("Выбери вкладку или окно. Последний снимок доступен до перезагрузки страницы.", "Choose a tab or window. The latest shot is kept until reload.");
  eventButton(sheet, copyFor("Сделать снимок","Take screenshot"), async () => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      closeControlCenter();
      const v = document.createElement("video");
      v.muted = true;
      v.srcObject = stream;
      await v.play();
      await new Promise(resolve => setTimeout(resolve, 650));
      const canvas = document.createElement("canvas");
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext("2d").drawImage(v, 0, 0);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      if (!blob) throw Error("PNG");
      if (captureURL) URL.revokeObjectURL(captureURL);
      captureFile = new File([blob], "Cr1mnsx-" + Date.now() + ".png", {type:"image/png"});
      captureURL = URL.createObjectURL(captureFile);
      if (!state.isControlCenterOpen) toggleControlCenter();
      capturesPage();
    } catch (err) {
      if (!state.isControlCenterOpen) toggleControlCenter();
      capturesPage();
      sheet.querySelector("p").textContent = copyFor("Снимок не создан. Проверь разрешение на запись экрана.", "No screenshot taken. Check screen recording permissions.");
    } finally { stream?.getTracks().forEach(track => track.stop()); }
  });
}
function eventsKey(e) {
  const key = e.key;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (key === "Escape") return sheet.hidden ? closeControlCenter() : closeSheet();
  if (key === " " && !e.repeat) return closeControlCenter();
  const top = [...(sheet.hidden ? rail : sheet).querySelectorAll("button")];
  const bottom = [...$("#controlCenterTrack").querySelectorAll("button")];
  const active = document.activeElement;
  const row = bottom.includes(active) ? bottom : top;
  const i = Math.max(0, row.indexOf(active));
  if (key === "Enter") return row[i]?.click();
  let next;
  if (key === "Tab") {
    const all = top.concat(bottom);
    next = all[(all.indexOf(active) + (e.shiftKey ? -1 : 1) + all.length) % all.length];
  } else if (key === "ArrowRight") next = row[i+1];
  else if (key === "ArrowLeft") next = row[i-1];
  else if (key === "ArrowDown") next = row === top && !sheet.hidden && top[i+1] || bottom[0];
  else if (key === "ArrowUp") next = row === bottom ? (sheet.hidden ? selectedCard : top.at(-1)) : top[i-1];
  next?.focus();
}

// Visual user selection. This dialog never signs in to PSN.
const gate = $("#userGate"), account = $("#accountMenu"), gateOptions = $("#gateOptions");
const gateUser = $("#gateUser"), gatePower = $("#gatePower"), gateWake = $("#gateWake");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let gateFrame, wakeToCenter = false;

function lightField() {
  cancelAnimationFrame(gateFrame);
  const canvas = gate.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dots = Array.from({length:470}, (_,i) => ({
    x:Math.random(), y:Math.random(), r:i<32 ? 3+Math.random()*12 : .4+Math.random()*1.7,
    speed:.002+Math.random()*.008, phase:Math.random()*6.28
  }));
  function paint(ms) {
    if (!gate.open || gate.classList.contains("sleeping")) return;
    const w=gate.clientWidth, h=gate.clientHeight, time=ms/1000;
    if (canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
    ctx.clearRect(0,0,w,h);
    for (const d of dots) {
      const x=((d.x+time*d.speed)%1)*w;
      const y=(d.y+.024*Math.sin(time*.4+d.phase))*h;
      const distance=Math.abs(y/h-.8+.57*x/w-.1*Math.sin(x/w*5+time*.12));
      const a=(.12+.65*Math.exp(-distance*9))*(.7+.3*Math.sin(time+d.phase));
      const glow=ctx.createRadialGradient(x,y,0,x,y,d.r*2);
      glow.addColorStop(0,"rgba(255,235,195,"+a+")");
      glow.addColorStop(.46,"rgba(255,216,157,"+(a*.55)+")");
      glow.addColorStop(1,"rgba(255,209,145,0)");
      ctx.fillStyle=glow;
      ctx.fillRect(x-2*d.r,y-2*d.r,4*d.r,4*d.r);
    }
    if (!reducedMotion.matches) gateFrame=requestAnimationFrame(paint);
  }
  paint(performance.now());
}
function chooseUser(fromRest=false) {
  wakeToCenter=fromRest;
  gate.className="";
  gateOptions.hidden=true;
  gateWake.hidden=true;
  $("#gateTitle").textContent=copyFor("С возвращением на PlayStation","Welcome back to PlayStation");
  $("#gateQuestion").textContent=copyFor("Кто использует этот контроллер?","Who's using this controller?");
  $("#gatePad").innerHTML=PS5Icons.controller;
  gatePower.innerHTML=PS5Icons.power;
  gatePower.title=copyFor("Питание","Power");
  gatePower.setAttribute("aria-label",gatePower.title);
  if (!gate.open) gate.showModal();
  gateUser.focus();
  lightField();
}
function sleepShell(rest) {
  wakeToCenter=rest;
  if (!gate.open) gate.showModal();
  gateOptions.hidden=true;
  gate.className="sleeping";
  gateWake.hidden=false;
  gateWake.textContent=copyFor("Нажми PS или пробел, чтобы продолжить","Press PS or Space to continue");
  gateWake.focus();
}
gateWake.onclick=()=>chooseUser(wakeToCenter);
gateUser.onclick=()=>{
  if (gate.classList.contains("entering")) return;
  SoundEngine.openHome();
  gate.classList.add("entering");
  setTimeout(()=>{
    gate.close();
    cancelAnimationFrame(gateFrame);
    if (wakeToCenter && !state.isControlCenterOpen) toggleControlCenter();
  },reducedMotion.matches ? 0 : 460);
};
gatePower.onclick=()=>{
  gateOptions.hidden=!gateOptions.hidden;
  if (gateOptions.hidden) return;
  gateOptions.replaceChildren();
  eventButton(gateOptions,copyFor("Режим покоя","Rest mode"),()=>sleepShell(true)).focus();
  eventButton(gateOptions,copyFor("Выключить экран","Turn off display"),()=>sleepShell(false));
  eventButton(gateOptions,copyFor("Перезапустить","Restart"),()=>location.reload());
};
gate.addEventListener("cancel",e=>{ e.preventDefault(); gateOptions.hidden=true; if(gateWake.hidden) gateUser.focus(); });
gate.onclick=e=>{ if (!gateOptions.hidden && !gateOptions.contains(e.target) && !gatePower.contains(e.target)) gateOptions.hidden=true; };
const presenceLabels = {
  online:["В сети","Online"],busy:["Занят","Busy"],offline:["Не в сети","Appear offline"]
};
function localValue(key,fallback) {
  try { return JSON.parse(localStorage.getItem("shell:"+key)) ?? fallback; } catch { return fallback; }
}
function rememberValue(key,value) {
  try { localStorage.setItem("shell:"+key, JSON.stringify(value)); } catch {}
}
function setPresence(value) {
  document.body.dataset.presence=value;
  $("#btnProfile .ps5-online-dot").title=copyFor(...presenceLabels[value]);
  rememberValue("presence",value);
}
function profileMenu(statusOnly=false) {
  account.replaceChildren();
  const header=document.createElement("header");
  const img=$("#gateUser img").cloneNode();
  const info=document.createElement("div");
  info.textContent="cr1mnsx";
  const label=document.createElement("small");
  label.textContent=copyFor(...presenceLabels[document.body.dataset.presence]);
  info.append(label);
  header.append(img,info);
  account.append(header);
  const option=(icon,text,action)=>{
    const b=eventButton(account,text,()=>{account.close();action();});
    b.insertAdjacentHTML("afterbegin",icon);
  };
  if (statusOnly) {
    for(const [key,names] of Object.entries(presenceLabels)) {
      option(key===document.body.dataset.presence?"✓":"○",copyFor(...names),()=>{setPresence(key);profileMenu();});
    }
    option("‹",copyFor("Назад","Back"),()=>profileMenu());
  } else {
    option(PS5Icons.profile,copyFor("Статус на сайте","Site status"),()=>profileMenu(true));
    option(PS5Icons.trophy,copyFor("Призы","Trophies"),openTrophyCollectionModal);
    option(PS5Icons.gamebase,copyFor("Друзья","Friends"),()=>openGameBaseModal());
    option(PS5Icons.notifications,copyFor("Заявки в друзья","Friend requests"),openFriendRequestsModal);
    option(PS5Icons.settings,copyFor("Настройки","Settings"),openSettings);
    option(PS5Icons.switcher,copyFor("Сменить пользователя","Switch user"),()=>chooseUser());
    option(PS5Icons.power,copyFor("Питание","Power"),openPowerModal);
  }
  account.showModal();
  account.querySelector("button").focus();
}
account.onclick=e=>{ if(e.target===account) account.close(); };
function shellDialogKey(e) {
  const panel=gate.open?gate:account;
  if (e.metaKey || e.ctrlKey || e.altKey || e.key==="Tab") return;
  e.stopImmediatePropagation();
  if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Escape","Enter"," "].includes(e.key)) return;
  e.preventDefault();
  if (gate.classList.contains("entering") && gate.open) return;
  if (e.key==="Escape") {
    if (account.open) account.close();
    else if(gateWake.hidden) { gateOptions.hidden=true; gateUser.focus(); }
    return;
  }
  const scope=gate.open && !gateOptions.hidden?gateOptions:panel;
  const buttons=[...scope.querySelectorAll("button")].filter(b=>b.getClientRects().length);
  const i=Math.max(0,buttons.indexOf(document.activeElement));
  if (e.key==="Enter" || e.key===" ") {
    if (!e.repeat) buttons[i]?.click();
  } else buttons[(i+buttons.length+(/Up|Left/.test(e.key)?-1:1))%buttons.length]?.focus();
}
window.addEventListener("keydown",e=>{
  if (gate.open || account.open) shellDialogKey(e);
},true);
gate.close();
chooseUser();
// Restore the default choice after the browser restores focus on reload.
window.addEventListener("pageshow", () => {
  requestAnimationFrame(() => {
    if (gate.open && gateWake.hidden && gateOptions.hidden) gateUser.focus({preventScroll:true});
  });
});
setPresence(localValue("presence","online"));

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
