// roccky-lite — bot WhatsApp sangat ringan di atas Bun + zapo-js.
// Dua mode jalan, satu codebase:
// 1. Wispbyte/source (rekomendasi server ROCCKY): `bun run index.js`,
//    git AUTO_UPDATE + bun install tiap start, plugin lazy dari plugins/.
// 2. Binary Takashi (Pterodactyl): satu ELF `bun build --compile`, tanpa
//    node_modules/install di panel, plugin .js eksternal hot-reload.
// Budget: RAM idle <80 MB dari 562 MB, CPU 35% — dispatch O(1), plugin
// di-import saat pertama dipakai, antrean command terbatas, media spool.
//
// File ini HANYA boot: config -> db -> plugins -> dispatch -> connect.
// Lib per domain: core/ net/(+scrapers/) data/ media/ events/ dev/.
// Dependensi: core tidak import domain lain; scrapers hanya
// transport/apis/core; data/media hanya core; events data+core; plugin
// lewat ctx + import langsung scrapers/apis/core seperlunya.
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { liteHome, loadConfig } from './lib/core/config.js';
import { loadPlugins, watchPlugins } from './lib/core/plugins.js';
import { createDispatch } from './lib/core/dispatch.js';
import { createQueue } from './lib/core/queue.js';
import { friendlyError } from './lib/core/errors.js';
import { createState } from './lib/data/state.js';
import { createDatabase } from './lib/data/db.js';
import { createSessions } from './lib/data/session.js';
import { createJobs } from './lib/data/jobs.js';
import { createEvents } from './lib/events/events.js';
import { createNet } from './lib/net/transport.js';
import * as ui from './lib/media/interactive.js';

const VERSION = '0.12.0';
const HOME = liteHome();
const config = loadConfig(HOME);
const DRY = process.argv.includes('--dry-run');
const startedAt = performance.now();

if (process.argv.includes('--version')) { console.log(`roccky-lite ${VERSION}`); process.exit(0); }
if (process.argv.includes('--help')) {
  console.log(`roccky-lite ${VERSION}
Pakai: bun run index.js | ./roccky-lite [--dry-run]
Env: BOT_PHONE=628xxx (pairing), OWNER_NUMBER=628xxx, PREFIX=., CITY=Pontianak
Env database (opsional): MONGODB_URI=mongodb+srv://... (tanpa ini: SQLite lokal)
File eksternal: plugins/*.js, plugins/<kategori>/*.js, config.json, media/, .auth/ (session+state+tmp)`);
  process.exit(0);
}

const state = createState(HOME);
// Database: MongoDB primer bila MONGODB_URI diset, SQLite lokal selalu
// mirror/fallback. Init async tidak memblokir connect WhatsApp; dry-run
// dipaksa lokal agar tes tidak menyentuh Mongo asli.
const db = createDatabase({
  home: HOME, state,
  config: DRY ? { ...config, mongoUri: '' } : config,
});
let registry = await loadPlugins(join(HOME, 'plugins'));
const queue = createQueue({ concurrency: config.concurrency, cap: config.queueCap });
console.log(`[lite] v${VERSION} home=${HOME} ${registry.size} command `
  + `(${registry.entries.length} file plugin, ${registry.loadedCount()} termuat) `
  + `startup ${Math.round(performance.now() - startedAt)} ms`);
console.log(config.phone
  ? `[lite] pairing code untuk ${config.phone.slice(0, 3)}…${config.phone.slice(-2)}`
  : '[lite] phone belum diset: mode QR');

let client = null;
let net = createNet({ home: HOME, config });
// Events: anticall/welcome/goodbye/expiry premium+sewa. Scheduler satu
// timer; refresh setelah db siap (scan expiry dari mirror lokal).
const events = createEvents({ db, state, config, getClient: () => client });
db.init().then(() => events.refresh()).catch(() => {});

async function reloadPlugins() {
  registry = await loadPlugins(join(HOME, 'plugins'));
  console.log(`[lite] plugin di-reload: ${registry.size} command`);
  return registry.size;
}

// Session cookie per-user terenkripsi (.busuu/.duolingo/.capcut); tanpa
// sessionSecret fitur login menolak jujur, bot tetap jalan. Dry-run
// memakai secret tes lokal bila owner belum set, agar alur login mock
// bisa dibuktikan tanpa menyentuh secret asli.
if (DRY && !config.sessionSecret) config.sessionSecret = 'dry-run-session-secret-0123456789abcdef';
const sessions = createSessions({ state, secret: config.sessionSecret });
// Job persisten render AM/CapCut (lib/data/jobs.js): recovery restart.
const jobs = createJobs(state);
const { handleMessage, handleGroup, baseCtx } = createDispatch({
  config, state, db, sessions, jobs, events, ui, queue, dry: DRY, version: VERSION, home: HOME,
  getClient: () => client, getNet: () => net, getRegistry: () => registry,
  reloadPlugins,
});

if (DRY) {
  const { runDry } = await import('./lib/dev/dry-run.js');
  await runDry({
    HOME, config, registry, state, db, sessions, jobs, events, ui,
    createNet, createDatabase, createEvents, friendlyError, handleMessage, handleGroup,
    setClient: (c) => { client = c; }, setNet: (n) => { net = n; }, startedAt, getRegistry: () => registry,
  });
  process.exit(0);
}

watchPlugins(join(HOME, 'plugins'), (next) => {
  registry = next;
  console.log(`[lite] plugin di-reload: ${registry.size} command`);
});

const { WaClient, createStore, ConsoleLogger } = await import('zapo-js');
const { createSqliteStore } = await import('@zapo-js/store-sqlite');

// Session persisten eksternal di <home>/.auth/ (bun:sqlite, tanpa native
// addon). Archive pesan/thread/kontak dimatikan ('none') demi RAM & disk.
mkdirSync(join(HOME, '.auth'), { recursive: true });
const store = createStore({
  backends: { sqlite: createSqliteStore({ path: join(HOME, '.auth', 'session.sqlite'), driver: 'bun' }) },
  providers: {
    auth: 'sqlite', signal: 'sqlite', preKey: 'sqlite', session: 'sqlite',
    identity: 'sqlite', senderKey: 'sqlite', appState: 'sqlite', privacyToken: 'sqlite',
    messages: 'none', threads: 'none', contacts: 'none',
  },
});
client = new WaClient({
  store, sessionId: 'lite',
  history: { enabled: false }, // jangan unduh history-sync: hemat RAM/disk/CPU
  linkPreview: { enabled: false }, // jangan fetch preview tiap link
  addons: { autoDecrypt: false }, // poll-vote/reaction tidak dipakai
  markOnlineOnConnect: false, recoverFromClientTooOld: true,
  iqTimeoutMs: 30_000, messageMaxAttempts: 2,
}, new ConsoleLogger('warn'));

// Pairing code: zapo-js TIDAK memancarkan auth_pairing_required di awal —
// event itu hanya refresh setelah sesi pairing ada. Pemicu awal yang benar
// adalah auth_qr pertama (socket sudah siap), lalu requestPairingCode.
// Terbukti live 2026-12-28: config valid tapi console hanya QR payload.
let pairingRequested = false;
async function requestPairing() {
  if (!config.phone || pairingRequested) return;
  pairingRequested = true;
  try {
    const code = await client.auth.requestPairingCode(config.phone, true);
    const pretty = code.replace(/(.{4})(?=.)/g, '$1-');
    console.log(`[lite] Pairing code: ${pretty} — WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon`);
  } catch (error) {
    pairingRequested = false;
    console.error('[lite] pairing code gagal:', error.message);
  }
}
client.on('auth_pairing_required', ({ forceManual } = {}) => {
  // Refresh biasa ditangani zapo (kode sama didaftarkan ulang); hanya
  // forceManual yang butuh kode baru dari kita.
  if (forceManual) { pairingRequested = false; requestPairing(); }
});
client.on('auth_qr', ({ qr }) => {
  if (config.phone) { requestPairing(); return; }
  console.log('[lite] Set env BOT_PHONE=628xxx (atau config.json {"phone":"628xxx"}) untuk pairing code.');
  console.log('[lite] QR payload:', qr);
});
client.on('auth_paired', () => { pairingRequested = false; console.log('[lite] Terhubung ✅'); });
client.on('message', (event) => { handleMessage(event).catch((e) => console.error('[lite]', e.message)); });
client.on('group', (event) => { handleGroup(event).catch((e) => console.error('[lite]', e.message)); });
client.on('call', (event) => { events.handleCall(event).catch((e) => console.error('[lite] anticall gagal:', e.message)); });

// zapo-js tidak punya auto-reconnect: tangani sendiri dengan backoff
// 2 dtk → maks 60 dtk. Logout (device di-unlink) = berhenti, pairing ulang.
let backoffMs = 2_000;
let recoveryDone = false;
let stopped = false;
client.on('connection', (event) => {
  if (event.status === 'open') {
    backoffMs = 2_000;
    // Recovery sesi render AM/CapCut lintas restart: hanya bila ada job
    // persisten tipe itu (plugin tetap lazy bila tidak ada).
    if (!recoveryDone && jobs.list().length) {
      recoveryDone = true;
      const types = new Set(jobs.list().map((job) => job.type));
      if (types.has('amrender')) {
        import('./plugins/maker/amrender.js')
          .then((mod) => mod.recoverAmrenderJobs(baseCtx(null, {})))
          .catch((e) => console.error('[lite] recovery amrender gagal:', e.message));
      }
      if (types.has('capcut-render')) {
        import('./plugins/maker/capcut.js')
          .then((mod) => mod.recoverCapcutJobs(baseCtx(null, {})))
          .catch((e) => console.error('[lite] recovery capcut gagal:', e.message));
      }
    }
    console.log(`[lite] koneksi terbuka, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
    return;
  }
  console.log(`[lite] koneksi tutup (${event.reason || event.code || '?'})`);
  if (event.isLogout) {
    stopped = true;
    console.log('[lite] device di-unlink (logout). Hapus .auth/session.sqlite lalu pairing ulang.');
    return;
  }
  if (stopped) return;
  const wait = backoffMs;
  backoffMs = Math.min(60_000, backoffMs * 2);
  setTimeout(() => {
    if (!stopped) client.connect().catch((e) => console.error('[lite] reconnect gagal:', e.message));
  }, wait).unref?.();
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    stopped = true;
    try { await client.disconnect(); } catch { /* panel mematikan proses */ }
    events.stop();
    await db.close().catch(() => {}); // flush touch + tutup Mongo
    state.close();
    process.exit(0);
  });
}

client.connect().catch((error) => console.error('[lite] connect gagal:', error.message));
console.log(`[lite] jalan, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
