/**
 * Owner-only Authentication & Session Lock Module
 * Verifies owner secret using salted PBKDF2-HMAC-SHA256 (100,000 iterations)
 * without ever embedding plaintext credentials in client-side source files.
 */

import { SUPABASE_CONFIG } from "./supabase-config.js";

const PBKDF2_ITERATIONS = 100000;
let _ownerUnlocked = false;
let _verifiedSecret = "";

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || a.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Minimal compact SHA-256 + HMAC-SHA256 fallback only used on insecure non-localhost HTTP contexts
function sha256Bytes(msgBytes) {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const bitLen = msgBytes.length * 8;
  const padLen = ((msgBytes.length + 9 + 63) & ~63);
  const buf = new Uint8Array(padLen);
  buf.set(msgBytes);
  buf[msgBytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i], false);
  return out;
}

function hmacSha256(keyBytes, msgBytes) {
  const k = keyBytes.length > 64 ? sha256Bytes(keyBytes) : keyBytes;
  const ipad = new Uint8Array(64 + msgBytes.length);
  const opad = new Uint8Array(64 + 32);
  ipad.fill(0x36, 0, 64);
  opad.fill(0x5c, 0, 64);
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i];
    opad[i] ^= k[i];
  }
  ipad.set(msgBytes, 64);
  opad.set(sha256Bytes(ipad), 64);
  return sha256Bytes(opad);
}

function pbkdf2FallbackHex(secretStr, saltStr, iterations) {
  const enc = new TextEncoder();
  const pw = enc.encode(secretStr);
  const salt = enc.encode(saltStr);
  const blockInput = new Uint8Array(salt.length + 4);
  blockInput.set(salt);
  blockInput[salt.length + 3] = 1;
  let u = hmacSha256(pw, blockInput);
  const t = new Uint8Array(u);
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256(pw, u);
    for (let j = 0; j < 32; j++) t[j] ^= u[j];
  }
  return bytesToHex(t);
}

async function deriveOwnerHashHex(secret, salt) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const enc = new TextEncoder();
    const keyMat = await subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits(
      { name: "PBKDF2", salt: enc.encode(salt), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
      keyMat,
      256
    );
    return bytesToHex(new Uint8Array(bits));
  }
  return pbkdf2FallbackHex(secret, salt, PBKDF2_ITERATIONS);
}

export function isOwnerAuthorized() {
  return Boolean(_ownerUnlocked);
}

export function getVerifiedOwnerSecret() {
  return _ownerUnlocked ? _verifiedSecret : "";
}

export function lockOwnerSession() {
  _ownerUnlocked = false;
  _verifiedSecret = "";
}

export async function verifyOwnerSecret(secretInput, { unlockSession = true, proxyUrl = "" } = {}) {
  const clean = typeof secretInput === "string" ? secretInput.trim() : "";
  if (!clean) return false;

  const cleanProxy = String(proxyUrl || "").trim().replace(/\/+$/, "");
  if (cleanProxy) {
    try {
      const res = await fetch(`${cleanProxy}/admin/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Owner-Key": clean }
      });
      if (res.status === 200) {
        if (unlockSession) {
          _ownerUnlocked = true;
          _verifiedSecret = clean;
        }
        return true;
      }
      if (res.status === 401 || res.status === 403) {
        return false;
      }
    } catch (_) {}
  }

  const expectedHash = SUPABASE_CONFIG.ownerAuthHash || "";
  const salt = SUPABASE_CONFIG.ownerAuthSalt || "";
  if (!expectedHash || !salt) return false;

  const computed = await deriveOwnerHashHex(clean, salt);
  const ok = timingSafeHexEqual(computed, expectedHash);
  if (ok && unlockSession) {
    _ownerUnlocked = true;
    _verifiedSecret = clean;
  }
  return ok;
}
