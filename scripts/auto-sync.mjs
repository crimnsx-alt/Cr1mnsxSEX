#!/usr/bin/env node
/**
 * Unified Live Telemetry Auto-Sync Runner (Brawl Stars + PlayStation Network + Captures).
 * Designed for unattended periodic runs (cron / macOS launchd / CI) without manual user action.
 *
 * Usage:
 *   node scripts/auto-sync.mjs          # Sync telemetry into local repo JSON snapshots
 *   node scripts/auto-sync.mjs --push   # Also commit & push updated telemetry files to origin main
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { syncBrawlProfile } from './sync-brawl-profile.mjs';
import { syncPsnTrophies } from './sync-psn-trophies.mjs';
import { syncLocalCapturesDir } from './sync-local-captures.mjs';
import { syncTelegramCaptures, normalizeTelegramChannelHandle } from './sync-telegram-captures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const SYNC_DATA_PATHS = [
  'assets/brawl/initial_player_data.json',
  'data/psn-trophies.json',
  'data/psn-captures.json',
  'data/psn-details',
  'assets/psn/games',
  'assets/psn/recent',
  'assets/psn/captures'
];

function git(args) {
  return execFileSync('git', args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function maybeCommitAndPush() {
  const gitDir = path.join(ROOT_DIR, '.git');
  if (!fs.existsSync(gitDir)) return { pushed: false, reason: 'no .git directory' };

  const locks = ['index.lock', 'MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD'];
  for (const name of locks) {
    if (fs.existsSync(path.join(gitDir, name))) {
      return { pushed: false, reason: `git operation in progress (${name})` };
    }
  }

  const existingPaths = SYNC_DATA_PATHS.filter((p) => fs.existsSync(path.join(ROOT_DIR, p)));
  if (existingPaths.length === 0) return { pushed: false, reason: 'no telemetry paths present' };

  const statusOut = git(['status', '--porcelain', '--', ...existingPaths]);
  if (!statusOut) {
    console.log('[auto-sync] Telemetry unchanged; nothing to commit.');
    return { pushed: false, reason: 'unchanged' };
  }

  git(['add', '--', ...existingPaths]);
  // Commit strictly the sync telemetry paths so unrelated local edits are untouched
  git([
    '-c', 'user.name=Cr1mnsx AutoSync',
    '-c', 'user.email=autosync@cr1mnsx.local',
    'commit', '--only',
    '-m', 'chore(live-sync): auto-update Brawl Stars & PSN telemetry [skip ci]',
    '--', ...existingPaths
  ]);
  git(['push', 'origin', 'HEAD:main']);
  console.log('[auto-sync] ✓ Committed & pushed updated telemetry to origin main.');
  return { pushed: true };
}

async function run() {
  const shouldPush = process.argv.includes('--push');
  const results = { brawl: null, psn: null, captures: null };

  try {
    const brawl = await syncBrawlProfile();
    results.brawl = { ok: true, trophies: brawl?.trophies };
  } catch (err) {
    console.warn(`[auto-sync] Brawl Stars sync skipped/failed: ${err.message}`);
    results.brawl = { ok: false, error: err.message };
  }

  try {
    const psn = await syncPsnTrophies();
    results.psn = { ok: Boolean(psn?.ok), skipped: Boolean(psn?.skipped), reason: psn?.reason || null };
  } catch (err) {
    console.warn(`[auto-sync] PSN trophies sync skipped/failed: ${err.message}`);
    results.psn = { ok: false, error: err.message };
  }

  try {
    const tgChannel = normalizeTelegramChannelHandle(process.env.TELEGRAM_CHANNEL || '');
    const tgBot = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (tgChannel || tgBot) {
      await syncTelegramCaptures({ channel: tgChannel });
    } else {
      syncLocalCapturesDir({ ifMissingOnly: true });
    }
    results.captures = { ok: true };
  } catch (err) {
    console.warn(`[auto-sync] Captures sync skipped/failed: ${err.message}`);
    results.captures = { ok: false, error: err.message };
  }

  if (shouldPush) {
    try {
      results.git = maybeCommitAndPush();
    } catch (err) {
      console.warn(`[auto-sync] Git push skipped/failed: ${err.message}`);
      results.git = { pushed: false, error: err.message };
    }
  }

  console.log('[auto-sync] Summary:', JSON.stringify(results));
}

run().catch((err) => {
  console.error('[auto-sync] Fatal error:', err.message);
  process.exit(1);
});
