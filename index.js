// roccky-lite — bot WhatsApp sangat ringan di atas Bun + zapo-js.
// Dua mode jalan, satu codebase:
// 1. Wispbyte/source (rekomendasi server ROCCKY): `bun run index.js`,
//    git AUTO_UPDATE + bun install tiap start, plugin lazy dari plugins/.
// 2. Binary Takashi (Pterodactyl): satu ELF `bun build --compile`, tanpa
//    node_modules/install di panel, plugin .js eksternal hot-reload.
// Budget: RAM idle <80 MB dari 562 MB, CPU 35% — dispatch O(1), plugin
// di-import saat pertama dipakai, antrean command terbatas, media spool.
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { liteHome, loadConfig } from './lib/home.js';
import { loadPlugins, watchPlugins } from './lib/plugins.js';
import { createState } from './lib/state.js';
import { createNet } from './lib/net.js';
import { createQueue } from './lib/queue.js';
import * as ui from './lib/interactive.js';

const VERSION = '0.3.1';
const HOME = liteHome();
const config = loadConfig(HOME);
const DRY = process.argv.includes('--dry-run');
const startedAt = performance.now();

if (process.argv.includes('--version')) { console.log(`roccky-lite ${VERSION}`); process.exit(0); }
if (process.argv.includes('--help')) {
  console.log(`roccky-lite ${VERSION}
Pakai: bun run index.js | ./roccky-lite [--dry-run]
Env: BOT_PHONE=628xxx (pairing), OWNER_NUMBER=628xxx, PREFIX=., CITY=Pontianak
File eksternal: plugins/*.js, config.json, .auth/ (session+state+tmp)`);
  process.exit(0);
}

const state = createState(HOME);
let registry = await loadPlugins(join(HOME, 'plugins'));
const queue = createQueue({ concurrency: config.concurrency, cap: config.queueCap });
console.log(`[lite] v${VERSION} home=${HOME} ${registry.size} command `
  + `(${registry.entries.length} file plugin, ${registry.loadedCount()} termuat) `
  + `startup ${Math.round(performance.now() - startedAt)} ms`);
console.log(config.phone
  ? `[lite] pairing code untuk ${config.phone.slice(0, 3)}…${config.phone.slice(-2)}`
  : '[lite] phone belum diset: mode QR');

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/)/i;
let client = null;
let net = createNet({ home: HOME, config });
let lastGcCheck = 0;
const lastBusyReply = new Map();

async function reloadPlugins() {
  registry = await loadPlugins(join(HOME, 'plugins'));
  console.log(`[lite] plugin di-reload: ${registry.names().join(', ')}`);
  return registry.size;
}

function baseCtx(event, extra = {}) {
  const jid = event.key.remoteJid;
  const sender = event.key.participant || jid;
  const senderAlt = event.key.participantAlt || event.key.remoteJidAlt || '';
  return {
    client, event, jid, sender, senderAlt,
    isGroup: jid.endsWith('@g.us'),
    isOwner: Boolean(config.owner)
      && (numOf(sender) === config.owner || numOf(senderAlt) === config.owner),
    state, ui, net, config, prefix: config.prefix, registry, dry: DRY,
    host: { reloadPlugins, queueStats: () => queue.stats() },
    ...extra,
  };
}

function extractText(message) {
  if (!message) return '';
  return message.conversation
    || message.extendedTextMessage?.text
    || message.imageMessage?.caption
    || message.videoMessage?.caption
    || message.buttonsResponseMessage?.selectedButtonId
    || message.listResponseMessage?.singleSelectReply?.selectedRowId
    || message.templateButtonReplyMessage?.selectedId
    || message.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
    || '';
}

// Jalur pesan panas: saring murah dulu (fromMe/status/newsletter/prefix),
// JSON.parse hanya untuk payload button, dispatch Map O(1), kerja plugin
// masuk antrean terbatas — pesan biasa tanpa prefix tidak menyentuh apa pun.
async function handleMessage(event) {
  const key = event?.key;
  if (!key?.remoteJid || key.fromMe) return;
  const jid = key.remoteJid;
  if (jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return;

  let text = extractText(event.message).trim();
  if (!text) return;
  if (text.startsWith('{')) { // jawaban button/list: paramsJson {id: ".ping"}
    try { text = String(JSON.parse(text).id || ''); } catch { return; }
  }
  const isGroup = jid.endsWith('@g.us');

  if (isGroup && (config.features.hooksAllMessages || LINK_RE.test(text))) {
    const ctx = baseCtx(event, { text, command: '' });
    for (const plugin of await registry.hookPlugins('message')) {
      try { await plugin.onMessage?.(ctx); }
      catch (error) { console.error('[lite] hook onMessage gagal:', error.message); }
    }
  }

  if (!text.startsWith(config.prefix)) return;
  const body = text.slice(config.prefix.length).trimStart();
  const space = body.indexOf(' ');
  const command = (space < 0 ? body : body.slice(0, space)).toLowerCase();
  if (!registry.has(command)) return;
  const argText = space < 0 ? '' : body.slice(space + 1).trim();

  const now = Date.now();
  if (now - lastGcCheck > 30_000) {
    lastGcCheck = now;
    if (process.memoryUsage().rss > config.rssGcBytes) Bun.gc(true);
  }

  const job = queue.run(jid, async () => {
    const plugin = await registry.resolve(command);
    await plugin.run(baseCtx(event, { command, text: argText }));
  });
  if (!job) { // antrean penuh: tolak jujur, balas maks 1x/10 dtk per chat
    if (now - (lastBusyReply.get(jid) || 0) > 10_000) {
      lastBusyReply.set(jid, now);
      if (lastBusyReply.size > 256) lastBusyReply.clear();
      client.message.send(jid, '⏳ Lagi rame, command ditolak biar tidak delay. Coba lagi sebentar.').catch(() => {});
    }
    return;
  }
  try { await job; }
  catch (error) {
    console.error(`[lite] .${command} gagal:`, error.message);
    client.message.send(jid, `❌ ${String(error.message || error).slice(0, 200)}`).catch(() => {});
  }
}

async function handleGroup(event) {
  if (!event?.groupJid) return;
  const ctx = {
    client, event, jid: event.groupJid, state, ui, net, config,
    prefix: config.prefix, registry, dry: DRY,
    host: { reloadPlugins, queueStats: () => queue.stats() },
  };
  for (const plugin of await registry.hookPlugins('group')) {
    try { await plugin.onGroup?.(ctx); }
    catch (error) { console.error('[lite] hook onGroup gagal:', error.message); }
  }
}

if (DRY) {
  await runDry();
  process.exit(0);
}

watchPlugins(join(HOME, 'plugins'), (next) => {
  registry = next;
  console.log(`[lite] plugin di-reload: ${registry.names().join(', ')}`);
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
  store,
  sessionId: 'lite',
  history: { enabled: false }, // jangan unduh history-sync: hemat RAM/disk/CPU
  linkPreview: { enabled: false }, // jangan fetch preview tiap link
  addons: { autoDecrypt: false }, // poll-vote/reaction tidak dipakai
  markOnlineOnConnect: false,
  recoverFromClientTooOld: true,
  iqTimeoutMs: 30_000,
  messageMaxAttempts: 2,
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

// zapo-js tidak punya auto-reconnect: tangani sendiri dengan backoff
// 2 dtk → maks 60 dtk. Logout (device di-unlink) = berhenti, pairing ulang.
let backoffMs = 2_000;
let stopped = false;
client.on('connection', (event) => {
  if (event.status === 'open') {
    backoffMs = 2_000;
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
    state.close();
    process.exit(0);
  });
}

client.connect().catch((error) => console.error('[lite] connect gagal:', error.message));
console.log(`[lite] jalan, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);

// ---------------------------------------------------------------- dry-run
// Mock client + mock fetch: membuktikan semua command + hook + antrean
// tanpa WhatsApp dan tanpa jaringan asli. Dipakai `bun run dry` dan
// binary `--dry-run` di folder bersih.
async function runDry() {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const json = (obj) => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } });
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('geocoding-api.open-meteo')) return json({ results: [{ name: 'Pontianak', latitude: -0.02, longitude: 109.34 }] });
    if (u.includes('api.open-meteo')) return json({ current: { temperature_2m: 31.2, relative_humidity_2m: 78, weather_code: 61, wind_speed_10m: 9 } });
    if (u.includes('frankfurter')) return json({ amount: 100, base: 'USD', date: '2026-12-28', rates: { IDR: 1_600_000 } });
    if (u.includes('mymemory')) return json({ responseData: { translatedText: 'hello world' } });
    if (u.includes('wikipedia')) return json({ title: 'Pontianak', extract: 'Kota di Kalimantan Barat.', content_urls: { desktop: { page: 'https://id.wikipedia.org/wiki/Pontianak' } } });
    if (u.includes('aladhan')) return json({ data: { timings: { Fajr: '04:30', Dhuhr: '11:50', Asr: '15:10', Maghrib: '18:05', Isha: '19:20' }, date: { readable: '28 Dec 2026' } } });
    if (u.includes('qrserver') || u.includes('img.example')) {
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('video.example')) {
      return new Response(new Uint8Array(2048), { headers: { 'content-type': 'video/mp4', 'content-length': '2048' } });
    }
    return new Response('not found', { status: 404 });
  };
  net = createNet({ home: HOME, config, fetchImpl: mockFetch });
  if (!config.owner) config.owner = '628111111111';

  const sent = [];
  const GROUP = '120363000000000000@g.us';
  client = {
    message: {
      send: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { id: `mock-${sent.length}` }; },
      downloadToFile: async (_source, path) => { writeFileSync(path, PNG); },
    },
    group: {
      queryGroupMetadata: async (jid) => ({
        jid, subject: 'Grup Tes', desc: 'deskripsi', size: 3,
        participants: [
          { jid: '628111111111@s.whatsapp.net', phoneNumber: '628111111111@s.whatsapp.net', isAdmin: true, isSuperAdmin: false },
          { jid: '628222222222@s.whatsapp.net', phoneNumber: '628222222222@s.whatsapp.net', isAdmin: false, isSuperAdmin: false },
          { jid: '628333333333@s.whatsapp.net', phoneNumber: '628333333333@s.whatsapp.net', isAdmin: false, isSuperAdmin: false },
        ],
      }),
    },
  };

  let seq = 0;
  const ev = (text, { jid = '628111111111@s.whatsapp.net', sender, message } = {}) => ({
    key: {
      remoteJid: jid, id: `dry-${seq += 1}`, fromMe: false,
      participant: sender || (jid.endsWith('@g.us') ? '628111111111@s.whatsapp.net' : undefined),
    },
    message: message || { conversation: text },
  });
  const failures = [];
  const check = (label, cond) => { if (!cond) failures.push(label); };
  const lastText = () => {
    const c = sent[sent.length - 1]?.content;
    return typeof c === 'string' ? c : c?.text || JSON.stringify(c || '');
  };
  const run = async (label, event, expect) => {
    const before = sent.length;
    await handleMessage(event);
    const ok = sent.length > before && (!expect || expect(sent.slice(before)));
    check(label, ok);
    if (!ok) console.error(`[dry-run] ✗ ${label} -> ${lastText().slice(0, 160)}`);
  };

  check('lazy: belum ada plugin termuat saat start', registry.loadedCount() === 0);
  await run('ping', ev('.ping'), () => lastText().includes('pong!'));
  check('lazy: hanya basic termuat setelah .ping', registry.loadedCount() === 1);
  await run('help', ev('.help'), () => lastText().includes('.cuaca') && lastText().includes('.antilink'));
  await run('menu', ev('.menu'), () => Boolean(sent[sent.length - 1].content.interactiveMessage));
  await run('list', ev('.list'), () => Boolean(sent[sent.length - 1].content.interactiveMessage));
  await run('button-reply', ev('', { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":".ping"}' } } } }),
    () => lastText().includes('pong!'));
  await run('progress', ev('.progress'), (s) => s.length === 4);
  await run('poll', ev('.poll Makan? | Nasi | Mie'), () => sent[sent.length - 1].content.type === 'poll');
  await run('album', ev('.album https://img.example/a.png https://img.example/b.png'), (s) => s.length === 2);
  await run('cuaca', ev('.cuaca Pontianak'), () => lastText().includes('31.2'));
  await run('kurs', ev('.kurs 100 USD IDR'), () => lastText().includes('IDR'));
  await run('tr', ev('.tr en halo dunia'), () => lastText().includes('hello world'));
  await run('wiki', ev('.wiki Pontianak'), () => lastText().includes('Kalimantan'));
  await run('qr', ev('.qr https://example.com'), () => sent[sent.length - 1].content.type === 'image');
  await run('sholat', ev('.sholat Pontianak'), () => lastText().includes('Maghrib 18:05'));
  await run('dl', ev('.dl https://video.example/v.mp4'), () => sent[sent.length - 1].content.type === 'video');
  await run('sticker-url', ev('.sticker https://img.example/a.png'),
    () => sent[sent.length - 1].content.type === 'sticker');
  await run('sticker-quote', ev('', {
    message: { extendedTextMessage: { text: '.sticker', contextInfo: { quotedMessage: { imageMessage: { mimetype: 'image/png' } } } } },
  }), () => sent[sent.length - 1].content.type === 'sticker');

  await run('math', ev('.math'), () => lastText().includes('Berapa'));
  await run('jawab-salah', ev('.jawab -999'), () => lastText().includes('Belum tepat'));
  const quiz = state.get('quiz:628111111111@s.whatsapp.net');
  await run('jawab-benar', ev(`.jawab ${quiz?.answer}`), () => lastText().includes('Benar'));
  await run('tebak', ev('.tebak'), () => lastText().includes('Tebak kata'));
  const word = state.get('quiz:628111111111@s.whatsapp.net');
  await run('jawab-kata', ev(`.jawab ${word?.answer}`), () => lastText().includes('Benar'));

  await run('antilink-on', ev('.antilink on', { jid: GROUP }), () => lastText().includes('ON'));
  await run('welcome-on', ev('.welcome on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforeLink = sent.length;
  await handleMessage(ev('cek https://spam.example/x', { jid: GROUP, sender: '628222222222@s.whatsapp.net' }));
  check('antilink-revoke', sent.slice(beforeLink).some((s) => s.content.type === 'revoke'));
  const beforeWelcome = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'add',
    participants: [{ jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' }],
  });
  check('welcome-send', sent.length > beforeWelcome && lastText().includes('Selamat datang'));
  await run('groupinfo', ev('.groupinfo', { jid: GROUP }), () => lastText().includes('Grup Tes'));
  await run('tagall', ev('.tagall halo', { jid: GROUP }),
    () => (sent[sent.length - 1].content.contextInfo?.mentionedJid?.length || 0) === 3);
  await run('stats-owner', ev('.stats'), () => lastText().includes('stats'));
  await run('reload-owner', ev('.reload'), () => lastText().includes('di-reload'));
  await run('stats-nonowner', ev('.stats', { jid: '628999999999@s.whatsapp.net' }),
    () => lastText().includes('khusus owner'));

  const beforeIgnored = sent.length;
  await handleMessage(ev('halo tanpa prefix'));
  await handleMessage({ key: { remoteJid: 'status@broadcast', id: 'x', fromMe: false }, message: { conversation: '.ping' } });
  await handleMessage({ key: { remoteJid: '628111111111@s.whatsapp.net', id: 'y', fromMe: true }, message: { conversation: '.ping' } });
  check('abaikan non-command/status/fromMe', sent.length === beforeIgnored);

  // Antrean: 3 jalan + cap antre; kelebihan ditolak, bukan ditumpuk.
  const q = createQueue({ concurrency: 1, cap: 1, perChat: 5 });
  let release;
  const gate = new Promise((r) => { release = r; });
  const j1 = q.run('a', () => gate);
  const j2 = q.run('b', async () => 'ok');
  check('queue-tolak-penuh', q.run('c', async () => 'x') === null);
  release('done');
  check('queue-selesai', (await j1) === 'done' && (await j2) === 'ok');

  if (failures.length) {
    console.error(`[dry-run] GAGAL: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log(`[dry-run] ${sent.length} pesan mock terkirim, ${registry.size} command, `
    + `plugin termuat ${registry.loadedCount()}/${registry.entries.length}, `
    + `RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB, `
    + `total ${Math.round(performance.now() - startedAt)} ms`);
}
