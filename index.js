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
import { createDatabase } from './lib/db.js';
import { createEvents } from './lib/events.js';
import { createNet } from './lib/net.js';
import { createQueue } from './lib/queue.js';
import * as ui from './lib/interactive.js';
import { friendlyError } from './lib/errors.js';

const VERSION = '0.6.2';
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
File eksternal: plugins/*.js, config.json, .auth/ (session+state+tmp)`);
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
// Events: anticall/welcome/goodbye/expiry premium+sewa. Scheduler satu
// timer; refresh setelah db siap (scan expiry dari mirror lokal).
const events = createEvents({ db, state, config, getClient: () => client });
db.init().then(() => events.refresh()).catch(() => {});

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/)/i;
let client = null;
let net = createNet({ home: HOME, config });
let lastGcCheck = 0;
const lastBusyReply = new Map();

async function reloadPlugins() {
  registry = await loadPlugins(join(HOME, 'plugins'));
  console.log(`[lite] plugin di-reload: ${registry.size} command`);
  return registry.size;
}

function baseCtx(event, extra = {}) {
  const jid = event.key.remoteJid;
  const sender = event.key.participant || jid;
  const senderAlt = event.key.participantAlt || event.key.remoteJidAlt || '';
  const contextInfo = event.message?.extendedTextMessage?.contextInfo || {};
  return {
    client, event, jid, sender, senderAlt,
    mentions: contextInfo.mentionedJid || [],
    quotedSender: contextInfo.participant || '',
    isGroup: jid.endsWith('@g.us'),
    isOwner: Boolean(config.owner)
      && (numOf(sender) === config.owner || numOf(senderAlt) === config.owner),
    state, db, events, ui, net, config, prefix: config.prefix, registry, dry: DRY,
    host: { reloadPlugins, queueStats: () => queue.stats(), version: VERSION },
    ...extra,
  };
}

function extractText(message) {
  if (!message) return '';
  // Unwrap disappearing/viewOnce agar tap tombol & caption tetap dispatch.
  message = message.ephemeralMessage?.message
    || message.viewOnceMessage?.message
    || message.viewOnceMessageV2?.message
    || message;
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
// Touch database ter-throttle: maks 1 antrean tulis/60 dtk per user+chat,
// fire-and-forget + coalescing di lib/db.js — jalur pesan tidak menunggu.
const lastTouch = new Map();
function touchDb(event, jid, isGroup, isCommand) {
  const sender = event.key.participantAlt || event.key.participant || jid;
  const key = `${sender}|${jid}`;
  const now = Date.now();
  if (now - (lastTouch.get(key) || 0) < 60_000) return;
  lastTouch.set(key, now);
  if (lastTouch.size > 1024) lastTouch.clear();
  try {
    db.touch({
      userId: sender, chatId: jid, isGroup, isCommand,
      name: event.pushName || event.notifyName || '',
    });
  } catch { /* touch tidak boleh mengganggu dispatch */ }
}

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

  if (config.features.hooksAllMessages || (isGroup && LINK_RE.test(text))) {
    const ctx = baseCtx(event, { text, command: '' });
    for (const plugin of await registry.hookPlugins('message')) {
      try { await plugin.onMessage?.(ctx); }
      catch (error) { console.error('[lite] hook onMessage gagal:', error.message); }
    }
  }

  touchDb(event, jid, isGroup, text.startsWith(config.prefix));
  if (!text.startsWith(config.prefix)) return;
  const body = text.slice(config.prefix.length).trimStart();
  const space = body.indexOf(' ');
  const command = (space < 0 ? body : body.slice(0, space)).toLowerCase();
  if (!registry.has(command)) return;
  const argText = space < 0 ? '' : body.slice(space + 1).trim();

  // Gate global ban/mute/adminonly (cache db, hanya saat command).
  // Owner selalu bebas; gagal baca db tidak memblokir command.
  const senderJid = key.participantAlt || key.participant || jid;
  const isOwnerCmd = Boolean(config.owner)
    && (numOf(senderJid) === config.owner || numOf(key.participant || '') === config.owner);
  if (!isOwnerCmd) {
    try {
      const [userDoc, chatDoc] = await Promise.all([
        db.users.get(senderJid), isGroup ? db.groups.get(jid) : db.chats.get(jid),
      ]);
      if (userDoc?.banned || chatDoc?.mute || chatDoc?.banned) return;
      if (isGroup && chatDoc?.adminonly) {
        const admins = (chatDoc.admins || []).map(numOf);
        if (!admins.includes(numOf(senderJid))) return;
      }
    } catch { /* gate gagal = lanjut, bukan blokir semua */ }
  }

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
    client.message.send(jid, friendlyError(error, `${config.prefix}${command}`)).catch(() => {});
  }
}

async function handleGroup(event) {
  if (!event?.groupJid) return;
  // Simpan metadata grup ke database (event grup jarang, bukan jalur
  // panas); gagal metadata tidak mengganggu hook welcome dll.
  if (client?.group?.queryGroupMetadata) {
    client.group.queryGroupMetadata(event.groupJid).then((meta) => {
      const participants = (meta.participants || []).map((p) => p.phoneNumber || p.jid);
      const admins = (meta.participants || [])
        .filter((p) => p.isAdmin || p.isSuperAdmin)
        .map((p) => p.phoneNumber || p.jid);
      return Promise.all([
        db.groups.upsert(event.groupJid, {
          subject: meta.subject || '', desc: meta.desc || '',
          owner: meta.owner || '', participants, admins,
          memberCount: meta.size ?? participants.length,
        }),
        db.chats.upsert(event.groupJid, { isGroup: true, name: meta.subject || '' }),
      ]);
    }).catch(() => {});
  }
  await events.handleGroup(event).catch((e) => console.error('[lite] event grup gagal:', e.message));
  const ctx = {
    client, event, jid: event.groupJid, state, db, events, ui, net, config,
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
client.on('call', (event) => { events.handleCall(event).catch((e) => console.error('[lite] anticall gagal:', e.message)); });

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
    events.stop();
    await db.close().catch(() => {}); // flush touch + tutup Mongo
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
    if (u.includes('audio.example')) {
      // OGG/Opus asli 1 detik: sniff lib/audio.js harus mengenalinya
      // sebagai VN valid tanpa konversi/unduhan ffmpeg saat dry-run.
      const ogg = Buffer.from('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', 'base64');
      return new Response(ogg, { headers: { 'content-type': 'audio/ogg', 'content-length': String(ogg.length) } });
    }
    if (u.includes('doc.example')) {
      return new Response(new Uint8Array(1024), { headers: { 'content-type': 'application/pdf', 'content-length': '1024' } });
    }
    if (u.includes('nekos.best')) return json({ results: [{ url: 'https://img.example/reaction.png' }] });
    if (u.includes('api.nexray.loc.cc/maker/attp')) {
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    }
    if (u.includes('thumb-huge.example')) { // melewati cap thumbnail 512 KB
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': '999999' } });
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
      // Descriptor upload untuk header card (bentuk WaMediaUploadResult).
      upload: async (_path, opts) => ({
        url: 'https://mmg.example/thumb', directPath: '/thumb',
        mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32),
        fileEncSha256: new Uint8Array(32), fileLength: PNG.length,
        mediaKeyTimestamp: 1, mimetype: opts?.mimetype,
      }),
    },
    privacy: {
      blocked: [],
      blockUser: async (jid) => { client.privacy.blocked.push(jid); },
      unblockUser: async (jid) => {
        client.privacy.blocked = client.privacy.blocked.filter((b) => b !== jid);
      },
    },
    group: {
      left: [],
      leaveGroup: async (jids) => { client.group.left.push(...jids); },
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
  check('lazy: hanya basic+hook termuat setelah .ping', registry.loadedCount() >= 1 && registry.loadedCount() < registry.entries.length);
  // Menu interaktif v0.6.1: kartu info user/bot + button + list kategori,
  // payload tap harus command terdaftar; tap kategori -> list command,
  // tap command -> help command.
  const payloadIds = (msgs) => [...JSON.stringify(msgs).matchAll(/\\?"id\\?":\\?"(\.[^"\\]+)\\?"/g)].map((m) => m[1]);
  const registered = (id) => registry.entries.some((e) => e.commands.includes(id.slice(1).split(' ')[0]));
  await run('help-menu', ev('.help'), (s) => {
    const all = JSON.stringify(s);
    return all.includes('Status:') && all.includes('Limit:') && all.includes('command')
      && payloadIds(s).includes('.allmenu') && payloadIds(s).includes('.profile')
      && payloadIds(s).some((id) => id.startsWith('.menu '))
      && payloadIds(s).every(registered);
  });
  await run('menu', ev('.menu'), (s) => s.length === 2
    && Boolean(s[0].content.interactiveMessage) && Boolean(s[1].content.interactiveMessage));
  await run('menu-kategori', ev('.menu basic'), (s) => {
    const ids = payloadIds(s);
    return ids.includes('.help ping') && ids.every(registered);
  });
  await run('menu-tap-kategori', ev('', { message: { listResponseMessage: { singleSelectReply: { selectedRowId: '.menu basic' } } } }),
    (s) => payloadIds(s).includes('.help menu'));
  await run('help-command', ev('.help ping'), (s) => JSON.stringify(s).includes('.ping')
    && payloadIds(s).includes('.menu basic') && payloadIds(s).includes('.menu'));
  await run('menu-kategori-asing', ev('.menu ngawur'), () => lastText().includes('tidak ada'));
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

  // --- Fondasi media: vn/ptv/doc/audio/video/img + helper ui -------
  await run('vn', ev('.vn https://audio.example/a.ogg halo vn'),
    (s) => s[0].content.type === 'audio' && s[0].content.ptt === true
      && s[0].content.mimetype === 'audio/ogg; codecs=opus' && s[1]?.content === 'halo vn');
  await run('ptv', ev('.ptv https://video.example/v.mp4'),
    () => sent[sent.length - 1].content.type === 'ptv');
  await run('doc', ev('.doc https://doc.example/laporan.pdf Ini laporan'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'document' && c.fileName === 'laporan.pdf' && c.caption === 'Ini laporan'; });
  await run('audio', ev('.audio https://audio.example/a.ogg'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'audio' && !c.ptt; });
  await run('video', ev('.video https://video.example/v.mp4 caption video'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'video' && c.caption === 'caption video'; });
  await run('img', ev('.img https://img.example/a.png caption gambar'),
    () => { const c = sent[sent.length - 1].content; return c.type === 'image' && c.caption === 'caption gambar'; });
  await run('vn-bukan-audio', ev('.vn https://img.example/a.png'),
    () => lastText().includes('bukan audio'));
  {
    const JID = '628111111111@s.whatsapp.net';
    const card = await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi *card*', footer: 'roccky-lite',
      buttons: [{ text: 'Ping', id: '.ping' }],
      thumbnailUrl: 'https://img.example/thumb.png', net,
    });
    const cardMsg = sent[sent.length - 1].content.interactiveMessage;
    check('card-thumbnail', card.withThumbnail === true
      && cardMsg.header.hasMediaAttachment === true
      && Boolean(cardMsg.header.imageMessage.url)
      && cardMsg.nativeFlowMessage.buttons.length === 1);
    const bad = await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi card', buttons: [{ text: 'Ping', id: '.ping' }],
      thumbnailUrl: 'https://thumb-huge.example/big.png', net,
    });
    const badMsg = sent[sent.length - 1].content.interactiveMessage;
    check('card-thumbnail-gagal-fallback', bad.withThumbnail === false
      && !badMsg.header.imageMessage
      && badMsg.body.text === 'Isi card'
      && badMsg.nativeFlowMessage.buttons.length === 1);
    await ui.sendCard(client, JID, {
      title: 'Judul', body: 'Isi tanpa tombol',
      thumbnailUrl: 'https://img.example/thumb.png', net,
    });
    check('card-tanpa-tombol-gambar',
      Boolean(sent[sent.length - 1].content.imageMessage?.caption?.includes('Isi tanpa tombol')));
    await ui.sendList(client, JID, {
      text: 'Pilih satu:', buttonTitle: 'Lihat opsi',
      sections: [{ title: 'Basic', rows: [{ title: 'Ping', description: 'tes', id: '.ping' }] }],
    });
    check('sendList', sent[sent.length - 1].content.interactiveMessage
      .nativeFlowMessage.buttons[0].name === 'single_select');
    await ui.sendMedia(client, JID, { type: 'gif', media: '/tmp/x.mp4', caption: 'gif!' });
    const gif = sent[sent.length - 1].content;
    check('sendMedia-gif', gif.type === 'video' && gif.gifPlayback === true && gif.mimetype === 'video/mp4');
    check('parseButtonId',
      ui.parseButtonId({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":".ping"}' } } }) === '.ping'
      && ui.parseButtonId({ listResponseMessage: { singleSelectReply: { selectedRowId: '.help' } } }) === '.help'
      && ui.parseButtonId({ conversation: 'halo' }) === null);
  }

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
  check('welcome-send', sent.length > beforeWelcome && lastText().includes('@628444444444'));
  await run('groupinfo', ev('.groupinfo', { jid: GROUP }), () => lastText().includes('Grup Tes'));
  await run('tagall', ev('.tagall halo', { jid: GROUP }),
    () => (sent[sent.length - 1].content.contextInfo?.mentionedJid?.length || 0) === 3);
  // --- Events: anticall, welcome custom, goodbye, premium, sewa ------
  await run('anticall-status', ev('.anticall'), () => lastText().includes('Anticall'));
  await run('anticall-on', ev('.anticall on'), () => lastText().includes('ON'));
  const beforeCall = sent.length;
  await events.handleCall({ type: 'offer', callerPnJid: '628777777777@s.whatsapp.net', isVideo: false });
  check('anticall-block', client.privacy.blocked.includes('628777777777@s.whatsapp.net')
    && sent.slice(beforeCall).some((x) => String(x.content).includes('tidak menerima panggilan')));
  await events.handleCall({ type: 'offer', callerPnJid: '628111111111@s.whatsapp.net' }); // owner bebas
  check('anticall-owner-bebas', !client.privacy.blocked.includes('628111111111@s.whatsapp.net'));
  await run('unblock', ev('.unblock 628777777777'), () => lastText().includes('dibuka blokirnya')
    && !client.privacy.blocked.includes('628777777777@s.whatsapp.net'));

  await run('welcome-set', ev('.welcome set Halo @user di @group, anggota ke-@count!', { jid: GROUP }),
    () => lastText().includes('Template welcome'));
  const beforeWelcome2 = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'add',
    participants: [
      { jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' },
      { jid: '628555555555@s.whatsapp.net', phoneJid: '628555555555@s.whatsapp.net' },
    ],
  });
  check('welcome-batch-custom', sent.length === beforeWelcome2 + 1
    && lastText().includes('@628444444444') && lastText().includes('@628555555555')
    && lastText().includes('Grup Tes') && lastText().includes('ke-3'));
  await run('goodbye-on', ev('.goodbye on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforeGoodbye = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'remove',
    participants: [{ jid: '628444444444@s.whatsapp.net', phoneJid: '628444444444@s.whatsapp.net' }],
  });
  check('goodbye-send', sent.length > beforeGoodbye && lastText().includes('keluar dari'));
  await run('groupevent-on', ev('.groupevent on', { jid: GROUP }), () => lastText().includes('ON'));
  const beforePromote = sent.length;
  await handleGroup({
    groupJid: GROUP, action: 'promote',
    participants: [{ jid: '628222222222@s.whatsapp.net', phoneJid: '628222222222@s.whatsapp.net' }],
  });
  check('promote-notif', sent.length > beforePromote && lastText().includes('sekarang admin'));

  await run('addprem', ev('.addprem 628555555555 7d'), (x) => x.some((m) => String(m.content).includes('premium sampai')));
  check('addprem-db', (await db.users.get('628555555555@s.whatsapp.net')).premium === true);
  await run('cekprem', ev('.cekprem 628555555555'), () => lastText().includes('premium sampai'));
  await run('listprem', ev('.listprem'), () => lastText().includes('User premium'));
  await run('buyprem', ev('.buyprem'), () => lastText().includes('Premium roccky-lite'));
  await run('sewa-add', ev('.sewa add 30d', { jid: GROUP }), () => lastText().includes('Sewa grup aktif'));
  await run('sewa-cek', ev('.sewa cek', { jid: GROUP }), () => lastText().includes('Sewa grup ini aktif'));
  await run('delprem', ev('.delprem 628555555555'), () => lastText().includes('dicabut'));

  // Expiry deterministik: db temp + jam palsu + timer injeksi.
  {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const homeE = mkdtempSync(join(tmpdir(), 'lite-ev-'));
    const dbE = createDatabase({ home: homeE, config: {} });
    await dbE.init();
    let fakeNow = 1_800_000_000_000;
    const sentE = [];
    const leftE = [];
    const clientE = {
      message: { send: async (jid, content) => { sentE.push({ jid, content }); } },
      group: { leaveGroup: async (jids) => { leftE.push(...jids); },
        queryGroupMetadata: async () => ({ subject: 'Grup E', size: 2, participants: [] }) },
      privacy: { blockUser: async () => {} },
    };
    const evE = createEvents({
      db: dbE, state, config: { ...config, phone: '628111111111' },
      getClient: () => clientE, nowFn: () => fakeNow,
      setTimer: () => ({ unref() {} }), clearTimer: () => {},
    });
    await evE.grantPremium('628666666666@s.whatsapp.net', 3_600_000); // 1 jam
    await evE.setRent(GROUP, 3_600_000, 'owner');
    check('expiry-terjadwal', evE._test.entries().length === 2);
    fakeNow += 3_600_001; // lewati expiry
    await evE.runDue();
    check('premium-expire', (await dbE.users.get('628666666666@s.whatsapp.net')).premium === false
      && sentE.some((x) => String(x.content).includes('Premium kamu sudah berakhir')));
    check('sewa-expire-leave', leftE.includes(GROUP)
      && (await dbE.groups.get(GROUP, { light: true })).rentUntil === 0);
    // Bot ditambah ke grup -> intro
    const beforeIntro = sentE.length;
    await evE.handleGroup({
      groupJid: GROUP, action: 'add',
      participants: [{ jid: '628111111111@s.whatsapp.net', phoneJid: '628111111111@s.whatsapp.net' }],
    });
    check('bot-join-intro', sentE.length > beforeIntro
      && String(sentE[sentE.length - 1].content).includes('roccky-lite'));
    evE.stop();
    await dbE.close();
    rmSync(homeE, { recursive: true, force: true });
  }

  // --- Porting v0.6.0: perwakilan tiap batch kategori ---------------
  await run('maker-attp', ev('.attp halo lite'), (s) => s.some((m) => m.content.type === 'sticker'));
  await run('maker-reaction', ev('.hug'), (s) => s.some((m) => ['image','sticker'].includes(m.content.type)));
  await run('tools-morse', ev('.morse sos'), () => /[•.]/.test(lastText()));
  await run('download-usage', ev('.tiktok'), () => lastText().includes('.tiktok'));
  await run('explore-usage', ev('.ytsearch'), () => sent.length > 0);
  await run('ai-tanpa-key', ev('.ai halo'), () => lastText().includes('AI_GATEWAY_KEY'));
  await run('quiz-mulai', ev('.caklontong', { jid: GROUP }), () => sent.length > 0);
  await run('quiz-skip', ev('.skipcak', { jid: GROUP }), () => sent.length > 0);
  await run('user-allmenu', ev('.allmenu'), (s) => s.some((m) => String(m.content).includes('.tiktok')));
  await run('admin-antitoxic', ev('.antitoxic on', { jid: GROUP }), () => lastText().length > 0);

  await run('profile', ev('.profile'), () => lastText().includes('Profil') && lastText().includes('Limit'));
  await run('db-owner', ev('.db'), () => lastText().includes('Database') && lastText().includes('local'));
  await run('stats-owner', ev('.stats'), () => lastText().includes('stats') && lastText().includes('Database:'));
  await run('reload-owner', ev('.reload'), () => lastText().includes('di-reload'));
  await run('stats-nonowner', ev('.stats', { jid: '628999999999@s.whatsapp.net' }),
    () => lastText().includes('khusus owner'));

  const beforeIgnored = sent.length;
  await handleMessage(ev('halo tanpa prefix'));
  await handleMessage({ key: { remoteJid: 'status@broadcast', id: 'x', fromMe: false }, message: { conversation: '.ping' } });
  await handleMessage({ key: { remoteJid: '628111111111@s.whatsapp.net', id: 'y', fromMe: true }, message: { conversation: '.ping' } });
  check('abaikan non-command/status/fromMe', sent.length === beforeIgnored);

  // --- Database: lokal, fallback Mongo mati, degraded->retry ----------
  {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const tmp = () => mkdtempSync(join(tmpdir(), 'lite-db-'));

    // Lokal murni: default lengkap, CRUD, inc, settings, touch coalesce.
    const home1 = tmp();
    const local = createDatabase({ home: home1, config: {} });
    check('db-local-mode', await local.init() === 'local');
    const fresh = await local.users.get('6281@s.whatsapp.net');
    check('db-user-default', fresh.limit === 20 && fresh.level === 1 && fresh.premium === false && fresh.afk === -1);
    await local.users.upsert('6281@s.whatsapp.net', { name: 'Tes', premium: true });
    await local.users.inc('6281@s.whatsapp.net', 'xp', 15);
    const afterInc = await local.users.inc('6281@s.whatsapp.net', 'xp', 5);
    check('db-user-inc', afterInc.xp === 20 && afterInc.name === 'Tes' && afterInc.premium === true);
    const cachedCopy = await local.users.get('6281@s.whatsapp.net');
    cachedCopy.xp = -999; // mutasi hasil get tidak boleh meracuni cache
    check('db-cache-isolasi', (await local.users.get('6281@s.whatsapp.net')).xp === 20);
    const chat = await local.chats.upsert(GROUP, { antilink: true });
    check('db-chat-default', chat.isGroup === true && chat.antilink === true && chat.messageCount === 0);
    const grp = await local.groups.upsert(GROUP, { subject: 'G', participants: ['a', 'b'], memberCount: 2 });
    check('db-group', grp.subject === 'G' && grp.participants.length === 2 && grp.welcome === false);
    check('db-setting-default', await local.settings.get('mode') === 'public'
      && await local.settings.get('tidakada', 'fallback') === 'fallback');
    await local.settings.set('autoread', true);
    await local.settings.set('customKey', 42);
    check('db-setting-set', await local.settings.get('autoread') === true
      && await local.settings.get('customKey') === 42);
    local.touch({ userId: '6281@s.whatsapp.net', name: 'Tes2', chatId: GROUP, isGroup: true, isCommand: true });
    local.touch({ userId: '6281@s.whatsapp.net', chatId: GROUP, isGroup: true, isCommand: true });
    await local.flushTouch();
    check('db-touch-coalesce',
      (await local.users.get('6281@s.whatsapp.net')).commandCount === 2
      && (await local.chats.get(GROUP)).messageCount === 2);
    const st1 = await local.stats();
    check('db-stats', st1.mode === 'local' && st1.counts.users === 1 && st1.counts.groups === 1);
    await local.close();
    rmSync(home1, { recursive: true, force: true });

    // Fallback: URI Mongo unreachable -> tetap start lokal, operasi jalan.
    const home2 = tmp();
    const fb = createDatabase({
      home: home2,
      config: {
        mongoUri: 'mongodb://user:rahasia@127.0.0.1:1/roccky_lite',
        mongoTimeoutMs: 300, mongoRetryMs: 60_000,
      },
    });
    check('db-fallback-mode', await fb.init() === 'local (mongo degraded)');
    check('db-fallback-host-masking', fb.host() === '127.0.0.1:1/roccky_lite');
    await fb.users.upsert('6282@s.whatsapp.net', { name: 'Offline' });
    check('db-fallback-ops', (await fb.users.get('6282@s.whatsapp.net')).name === 'Offline');
    await fb.close();
    rmSync(home2, { recursive: true, force: true });

    // Degraded -> retry dengan fake Mongo: tulis saat down (dirty) harus
    // ter-push saat reconnect, mode kembali mongo.
    const store = new Map(); // name -> Map(id -> doc)
    let mongoDown = false;
    const fakeCollection = (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const docs = store.get(name);
      const guard = () => { if (mongoDown) throw new Error('fake mongo down'); };
      return {
        async createIndex() { guard(); return 'id_1'; },
        async findOne({ id }) { guard(); const d = docs.get(id); return d ? { ...d } : null; },
        async updateOne({ id }, update, opts) {
          guard();
          const cur = docs.get(id) || { ...(opts?.upsert ? update.$setOnInsert || {} : {}), id };
          Object.assign(cur, update.$set || {});
          for (const [k, v] of Object.entries(update.$inc || {})) cur[k] = (cur[k] || 0) + v;
          docs.set(id, cur);
          return { acknowledged: true };
        },
        async bulkWrite(ops) {
          guard();
          for (const op of ops) {
            const { filter, update } = op.updateOne;
            docs.set(filter.id, { ...(docs.get(filter.id) || {}), ...update.$set });
          }
          return { acknowledged: true };
        },
        async countDocuments() { guard(); return docs.size; },
      };
    };
    const home3 = tmp();
    const fake = createDatabase({
      home: home3,
      config: { mongoUri: 'mongodb://fake.invalid/roccky_lite', mongoRetryMs: 50 },
      connectMongo: async () => {
        if (mongoDown) throw new Error('fake connect down');
        return { collection: fakeCollection, close: async () => {} };
      },
    });
    check('db-fake-mongo-mode', await fake.init() === 'mongo');
    await fake.users.upsert('6283@s.whatsapp.net', { xp: 5 });
    check('db-fake-dual-write', store.get('users').get('6283@s.whatsapp.net')?.xp === 5);
    mongoDown = true;
    await fake.users.upsert('6283@s.whatsapp.net', { xp: 99 }); // operasi gagal -> degraded
    check('db-fake-degraded', fake.mode() === 'local (mongo degraded)'
      && (await fake.users.get('6283@s.whatsapp.net')).xp === 99);
    mongoDown = false;
    fake._test.expireCooldown();
    await fake.users.get('6283@s.whatsapp.net'); // memicu reconnect background
    await Bun.sleep(120);
    check('db-fake-retry-push-dirty', fake.mode() === 'mongo'
      && store.get('users').get('6283@s.whatsapp.net')?.xp === 99);
    await fake.close();
    rmSync(home3, { recursive: true, force: true });
  }

  // --- v0.6.1: error ramah, circuit breaker, transport cookie jar -----
  {
    check('error-ramah-enotfound', !/ENOTFOUND|getaddrinfo/.test(
      friendlyError(new Error('getaddrinfo ENOTFOUND api.contoh.id'), '.tiktok'))
      && friendlyError(new Error('getaddrinfo ENOTFOUND x'), '.tiktok').includes('.tiktok'));
    check('error-ramah-403', !/403|tikwm/.test(
      friendlyError(new Error('HTTP 403 dari www.tikwm.com'), '.tiktok')));
    check('error-ramah-timeout', /kelamaan/.test(
      friendlyError(new Error('The operation timed out'), '.ytmp3')));

    const { apiJson, providerStatus, resetBreaker } = await import('./lib/apis.js');
    let calls = 0;
    const deadNet = { fetchBytes: async () => { calls += 1; throw new Error('HTTP 503 dari provider'); } };
    resetBreaker();
    for (let i = 0; i < 3; i += 1) await apiJson(deadNet, 'nexray', 'x').catch(() => {});
    const callsAfter3 = calls;
    const blocked = await apiJson(deadNet, 'nexray', 'x').catch((e) => e);
    check('circuit-breaker-buka', providerStatus('nexray').open === true
      && calls === callsAfter3 && blocked.code === 'PROVIDER_DOWN');
    resetBreaker();
    check('circuit-breaker-reset', providerStatus('nexray').open === false);

    // Cookie jar: Set-Cookie langkah 1 diteruskan ke langkah 2 + redirect,
    // UA browser (bukan bot), POST form encoding benar.
    const seen = [];
    const jarFetch = async (url, init) => {
      seen.push({ url: String(url), headers: init.headers, method: init.method, body: init.body });
      if (String(url).endsWith('/login')) {
        return new Response('ok', { headers: { 'set-cookie': 'sess=abc123; Path=/; HttpOnly' } });
      }
      if (String(url).endsWith('/redir')) {
        return new Response(null, { status: 302, headers: { location: '/tujuan', 'set-cookie': 'hop=1; Path=/' } });
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    };
    const jarNet = createNet({ home: HOME, config, fetchImpl: jarFetch });
    const sess = jarNet.session();
    await sess.fetchText('https://provider.example/login');
    await sess.postForm('https://provider.example/api', { url: 'https://x.example/a b', hd: '1' });
    await sess.fetchJson('https://provider.example/redir');
    const apiCall = seen.find((s) => s.url.endsWith('/api'));
    const tujuan = seen.find((s) => s.url.endsWith('/tujuan'));
    check('transport-cookie-jar', apiCall.headers.cookie === 'sess=abc123'
      && tujuan.headers.cookie.includes('sess=abc123') && tujuan.headers.cookie.includes('hop=1'));
    check('transport-ua-browser', /Mozilla\/5\.0/.test(apiCall.headers['user-agent'])
      && Boolean(apiCall.headers['accept-language']));
    check('transport-post-form', apiCall.method === 'POST'
      && apiCall.body === 'url=https%3A%2F%2Fx.example%2Fa+b&hd=1'
      && apiCall.headers['content-type'].startsWith('application/x-www-form-urlencoded'));
  }


  // --- v0.6.2: sniff audio, konversi VN, cache, fallback --------------
  {
    const { sniffAudio, prepareAudioFile } = await import('./lib/audio.js');
    const { mkdtempSync, rmSync: rm2 } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const homeA = mkdtempSync(join(tmpdir(), 'lite-audio-'));
    const oggBytes = Buffer.from(
      'T2dnUwACAAAAAAAAAACgX+FPAAAAABwR0pkBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAKBf4U8BAAAACNCFAwE+T3B1c1RhZ3MNAAAATGF2ZjYzLjE2LjEwMAEAAAAdAAAAZW5jb2Rlcj1MYXZjNjMuMjQuMTAwIGxpYm9wdXNPZ2dTAACAuwAAAAAAAKBf4U8CAAAA5q6PITJFKjM8OTc0NzQpLi4yLy4mLCciOSIiISEiIiIiIiQkJSQkJSUlJCQlJSUkJCUlJSQkJXiCAbdsfkDmAAAKvpqnvv+2hdcKceDda6DjxsXDMsZkHm5jUjpFDIpTj0QYsIxkq+yYlnlsVFMwVU6C5BbKWUnYxwldWXijP/esmIUDV0wCsnMBY3Lu6PqGE5rDbC0Oid9Nn/z2vYHPgnP9EVajR3iboxJRRQCs0lNppMLqHlbL00IIT9aXbeMpQk9GoxOdVqWuRAqhGUQCQ4IRV/2cGbUIh3iboxG0HL+omxvJQ9IbL6/iIf3UuzHHc/pVg+QCp6xODOCWybiEdmEY4hQyQBPOTjNhn3yKT5DIgKFflnibo191nPxFnlpuXrPfinRfDGvaNcV43lN7xoPIOEH2ITmwzn90RArw3w9EvJCvRIEQy2fjsgbi+niboxdRXxscO5bLw8h6chDuNmQi2bIsqCaQDvotu+Lc2C6tl0y4weyfXwrl+qsvQAhbOC9ChWN4m6NfdZz8STKrfBz0X1u/QkpDzRYza5DSbNyHgfHY2eGHDU9eWbGHutKj8lLZ63Lqyr6GeJujElOqSH3hA/TQKPCcG9ih1C7j6BJgk1IipXu1O/4V8eJW1PPJUxD3RcPIxE9kdne8s4r8BniboxJWziIqRQTtB/CBouPswgSRX7cEjfgUV2IYoiKvrFITSQl6c8sOmwSMtTh0e2ihX5ZIm6NfdZz8RZ5yf37p4hiTSjOhgZ9YfTCmH98/mcNUvtkgbiFymPn01EibKtJRRP3zsb7Z8OOk4zcpIRxXcVQdT1B0PuK7EYEzrbPEXdghwAb4Ek1Ar9xImysfdZz8SUoi8RdrrDw6SRKldsAdSmwUx8uXjHDtMt0Yt3x8z6CyZwS5+++ASJsq0lFFAKzjUGr9rAJoER3pCYyKFUoV4fRDfK7MXlCUKazYfx4YSJsq0lbOH+oRPyVEmgkxegmbHHWifaatDt4E5rDbC0Oid9Nn/z2vYHPgnP9EVajR3iboxJRRQCs0lNppMLqHlbL00IIT9aXbeMpQk9GoxOdVqWuRAqhGUQCQ4IRV/2cGbUIh3iboxG0HL+omxvJQ9IbL6/iIf3UuzHHc/pVg+QCp6xODOCWybiEdmEY4hQyQBPOTjNhn3yKT5DIgKFflnibo191nPxFnlpuXrPfinRfDGvaNcV43lN7xoPIOEH2ITmwzn90RArw3w9EvJCvRIEQy2fjsgbi+niboxdRXxscO5bLw8h6chDuNmQi2bIsqCaQDvotu+Lc2C6tl0y4weyfXwrl+qsvQAhbOC9ChWN4m6NfdZz8RZ5yf37p4hiTSjOhgZ9YfTCmH98/mcNUvtkgbiFymPn01EibKtJRRP3zsb7Z8OOk4zcpIRxXcVQdT1B0PuK7EYEzrbPEXdghwAb4Ek1Ar9xImysfdZz8SUoi8RdrrDw6SRKldsAdSmwUx8uXjHDtMt0Yt3x8z6CyZwS5+++ASJsq0lFFAKzjUGr9rAJoER3pCYyKFUoV4fRDfK7MXlCUKazYfx4YSJsq0lbOH+oRPyVEmgkxegmbHHWifaatDt4E5rDbC0Oid9Nn/z2vYHPgnP9EVajR3iboxJRRQCs0lNppMLqHlbL00IIT9aXbeMpQk9GoxOdVqWuRAqhGUQCQ4IRV/2cGbUIh3iboxG0HL+omxvJQ9IbL6/iIf3UuzHHc/pVg+QCp6xODOCWybiEdmEY4hQyQBPOTjNhn3yKT5DIgKFflnibo191nPxFnlpuXrPfinRfDGvaNcV43lN7xoPIOEH2ITmwzn90RArw3w9EvJCvRIEQy2fjsgbi+niboxdRXxscO5bLw8h6chDuNmQi2bIsqCaQDvotu+Lc2C6tl0y4weyfXwrl+qsvQAhbOC9ChWN4m6NfdZz8RZ5yf37p4hiTSjOhgZ9YfTCmH98/mcNUvtkgbiFymPn01EibKtJRRP3zsb7Z8OOk4zcpIRxXcVQdT1B0PuK7EYEzrbPEXdghwAb4Ek1Ar9xImysfdZz8SUoi8RdrrDw6SRKldsAdSmwUx8uXjHDtMt0Yt3x8z6CyZwS5+++ASJsq0lFFAKzjUGr9rAJoER3pCYyKFUoV4fRDfK7MXlCUKazYfx4YSJsq0lbOH+oRPyVEmgkxegmbHHWifaatDt4E5rDbC0Oid9Nn/z2vYHPgnP9EVajR3iboxJRRQCs0lNppMLqHlbL00IIT9aXbeMpQk9GoxOdVqWuRAqhGUQCQ4IRV/2cGbUIh3iboxG0HL+omxvJQ9IbL6/iIf3UuzHHc/pVg+QCp6xODOCWybiEdmEY4hQyQOpUjAilBwFBuhLA41NOBqMbELHW6i6+Hiy1GVa/TZH9JS6cHcPx4LvsTxKJ/kQrQ==',
      'base64');
    // MP3 sintetis: ID3 + frame MPEG1 L3 128k 44.1k (seperti TikTok/YT).
    const mp3 = Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]),
      Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(16000, 0x55),
    ]);
    const mp3Path = join(homeA, 'lagu.mp3'); writeFileSync(mp3Path, mp3);
    const sniffMp3 = sniffAudio(mp3Path);
    check('audio-sniff-mp3', sniffMp3.format === 'mp3'
      && sniffMp3.mimetype === 'audio/mpeg' && sniffMp3.seconds > 0.5);
    // M4A DASH FB: ftyp mp41 + mvhd 60 dtk (content-type aslinya video/mp4).
    const mvhd = Buffer.alloc(40); mvhd.write('mvhd', 0, 'latin1');
    mvhd.writeUInt32BE(1000, 16); mvhd.writeUInt32BE(60000, 20);
    const m4a = Buffer.concat([
      Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp41', 'latin1'), Buffer.alloc(16), mvhd,
    ]);
    const m4aPath = join(homeA, 'fb.mp4'); writeFileSync(m4aPath, m4a);
    const sniffM4a = sniffAudio(m4aPath);
    check('audio-sniff-m4a', sniffM4a.format === 'm4a'
      && sniffM4a.mimetype === 'audio/mp4' && Math.round(sniffM4a.seconds) === 60);
    const oggPath = join(homeA, 'vn.ogg'); writeFileSync(oggPath, oggBytes);
    check('audio-sniff-ogg-opus', sniffAudio(oggPath).format === 'ogg-opus');
    const webmPath = join(homeA, 'a.webm');
    writeFileSync(webmPath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]));
    check('audio-sniff-webm', sniffAudio(webmPath).format === 'webm');
    const wav = Buffer.alloc(64); wav.write('RIFF', 0, 'latin1');
    wav.write('WAVE', 8, 'latin1'); wav.writeUInt32LE(176400, 28);
    const wavPath = join(homeA, 'a.wav'); writeFileSync(wavPath, wav);
    check('audio-sniff-wav', sniffAudio(wavPath).format === 'wav');
    // VN dari MP3: konversi (impl palsu menulis OGG/Opus asli) + waveform.
    let converts = 0;
    const fakeConvert = async (_bin, _input, output) => {
      converts += 1; writeFileSync(output, oggBytes);
      return new Uint8Array(64).fill(50);
    };
    const vn = await prepareAudioFile(mp3Path, { ptt: true, home: homeA, convertImpl: fakeConvert });
    check('audio-vn-mp3-konversi', vn.ptt === true && vn.converted === true
      && vn.mimetype === 'audio/ogg; codecs=opus'
      && sniffAudio(vn.path).format === 'ogg-opus' && vn.waveform.length === 64);
    // Cache hit: konverter yang meledak pun tidak dipanggil lagi.
    const vn2 = await prepareAudioFile(mp3Path, {
      ptt: true, home: homeA,
      convertImpl: async () => { throw new Error('tidak boleh dipanggil'); },
    });
    check('audio-vn-cache-hit', vn2.cached === true && converts === 1 && vn2.ptt === true);
    // Audio biasa MP3/M4A tidak dikonversi, mimetype dari sniff.
    const plain = await prepareAudioFile(m4aPath, { ptt: false, home: homeA, convertImpl: fakeConvert });
    check('audio-biasa-m4a-tanpa-konversi', plain.converted === false
      && plain.mimetype === 'audio/mp4' && Math.round(plain.seconds) === 60);
    // Gagal konversi VN -> audio biasa + fallback (bukan VN rusak).
    const homeB = mkdtempSync(join(tmpdir(), 'lite-audio-b-'));
    const fb = await prepareAudioFile(mp3Path, {
      ptt: true, home: homeB,
      convertImpl: async () => { throw new Error('ffmpeg tidak ada'); },
    });
    check('audio-vn-gagal-fallback', fb.ptt === false && fb.fallback === true
      && fb.mimetype === 'audio/mpeg');
    rm2(homeA, { recursive: true, force: true });
    rm2(homeB, { recursive: true, force: true });
  }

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
