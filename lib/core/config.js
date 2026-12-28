// Konfigurasi bot (lib/core): folder "rumah" + config.json/env ter-clamp.
// Folder rumah: tempat plugins/, config.json, media/, dan .auth/ berada.
// - Binary compiled (konsep Takashi): folder di samping executable.
// - Dev/source (`bun index.js`, termasuk Wispbyte): folder repo
//   (import.meta.dir dari lib/core/ naik dua).
// - Override eksplisit: env LITE_HOME=/path/ke/folder.
import { basename, dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

export function liteHome() {
  if (process.env.LITE_HOME) return process.env.LITE_HOME;
  const exe = basename(process.execPath).toLowerCase();
  const isRuntime = exe === 'bun' || exe === 'bun.exe' || exe === 'node' || exe === 'node.exe';
  // Di binary compiled, import.meta.dir menunjuk filesystem virtual Bun
  // (/$bunfs/root) — tidak bisa dipakai untuk file eksternal.
  if (!isRuntime) return dirname(process.execPath);
  return join(import.meta.dir, '..', '..');
}

const num = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};
const digits = (value) => String(value || '').replace(/\D/g, '');

// Thumbnail header menu default (URL publik repo media owner).
// Urutan resolusi: env MENU_IMAGE > config.json menuImage > default ini.
// Nilai boleh URL http/https, path lokal (relatif home), atau string
// kosong eksplisit = header teks saja (tanpa fallback). Bila URL/path
// terpilih gagal diunduh/dibaca/di-resize, thumbnail jatuh ke file lokal
// media/profile.jpg (menuImageFallback), dan bila itu pun gagal menu
// tetap terkirim sebagai header teks (lib/media/thumbnail.js).
export const DEFAULT_MENU_IMAGE =
  'https://raw.githubusercontent.com/HamzahSk/Aiyam-media/main/undefined/1754816025167.jpeg';

function menuImageOf(home, raw) {
  const value = String(raw ?? DEFAULT_MENU_IMAGE).trim();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) return value;
  // Path lokal: relatif terhadap home bot; keluar home via ../ ditolak
  // dan langsung jatuh ke fallback lokal (bukan header teks).
  const abs = value.startsWith('/') ? value : join(home, value);
  return abs.startsWith(home) ? abs : join(home, 'media', 'profile.jpg');
}

// config.json eksternal (opsional); env menang atas file. Semua nilai
// di-clamp agar salah ketik di panel tidak membuat bot boros RAM/CPU.
export function loadConfig(home) {
  let file = {};
  const path = join(home, 'config.json');
  if (existsSync(path)) {
    try { file = JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { console.error('[lite] config.json tidak valid, diabaikan:', error.message); }
  }
  const env = process.env;
  return {
    phone: digits(env.BOT_PHONE || file.phone),
    // Nomor owner (pengirim command owner) harus eksplisit; default kosong
    // berarti command owner mati, bukan terbuka untuk semua orang.
    owner: digits(env.OWNER_NUMBER || file.owner),
    prefix: env.PREFIX || file.prefix || '.',
    // Budget Wispbyte free: 562 MB RAM, 35% CPU. 3 command paralel cukup;
    // antrean dibatasi agar spam grup tidak menumpuk janji di memori.
    concurrency: num(env.CONCURRENCY || file.concurrency, 3, 1, 8),
    queueCap: num(env.QUEUE_CAP || file.queueCap, 12, 0, 64),
    // v0.6.1: timeout/cap lama (10 dtk/512 KB) memotong respons sah
    // provider (HTML/JSON besar, maker lambat 9-15 dtk) sehingga parser
    // gagal seolah "provider berubah". roccky_bot memakai 30 dtk/32 MB;
    // di sini 20 dtk/2 MB cukup dan tetap ringan (streaming + cancel).
    fetchTimeoutMs: num(env.FETCH_TIMEOUT_MS || file.fetchTimeoutMs, 20_000, 1_000, 60_000),
    fetchMaxBytes: num(file.fetchMaxBytes, 2 * 1024 * 1024, 16 * 1024, 8 * 1024 * 1024),
    mediaMaxBytes: num(env.MEDIA_MAX_MB ? Number(env.MEDIA_MAX_MB) * 1048576 : file.mediaMaxBytes,
      16 * 1048576, 1048576, 64 * 1048576),
    // Di atas RSS ini (cek ter-throttle saat dispatch) paksa GC sekali.
    rssGcBytes: num(env.RSS_GC_MB ? Number(env.RSS_GC_MB) * 1048576 : file.rssGcBytes,
      220 * 1048576, 80 * 1048576, 480 * 1048576),
    city: String(env.CITY || file.city || 'Pontianak'),
    // Gambar header menu (lihat DEFAULT_MENU_IMAGE di atas untuk urutan
    // env > config.json > default URL, dan fallback lokal -> teks).
    menuImage: menuImageOf(home, env.MENU_IMAGE ?? file.menuImage),
    menuImageFallback: join(home, 'media', 'profile.jpg'),
    // Database: MongoDB primer bila URI diset, SQLite lokal selalu jadi
    // mirror/fallback (lib/data/db.js). URI itu rahasia — jangan pernah di-log.
    mongoUri: String(env.MONGODB_URI || env.MONGO_URI || file.mongoUri || ''),
    mongoDb: String(env.MONGODB_DB || env.MONGO_DB || file.mongoDb || 'roccky_lite'),
    mongoTimeoutMs: num(env.MONGODB_TIMEOUT_MS || file.mongoTimeoutMs, 4_000, 250, 15_000),
    mongoRetryMs: num(env.MONGODB_RETRY_MS || file.mongoRetryMs, 60_000, 1_000, 600_000),
    // Rahasia enkripsi session cookie per-user (.busuu/.duolingo/.capcut):
    // env SESSION_SECRET menang atas config.json sessionSecret. String
    // acak min. 32 karakter; kosong = fitur login menolak jujur, bot
    // tetap jalan. Tidak pernah di-log/diecho; ganti = semua session
    // lama tidak terbaca (user login ulang). Lihat lib/data/session.js.
    sessionSecret: String(env.SESSION_SECRET || file.sessionSecret || ''),
    // AI gateway OpenAI-compatible (.ai + .duolingo auto): env
    // AI_GATEWAY_KEY/URL/MODEL menang atas config.json aiGateway.
    // Key tidak pernah di-log/dikirim ke chat.
    aiGateway: {
      apiKey: String(env.AI_GATEWAY_KEY || file.aiGateway?.apiKey || ''),
      url: String(env.AI_GATEWAY_URL || file.aiGateway?.url || file.aiGateway?.endpoint || ''),
      model: String(env.AI_GATEWAY_MODEL || file.aiGateway?.model || ''),
    },
    // Render Alight Motion (.amrender/.jjam) di GitHub Actions repo
    // render owner (default rockyyrec/rockybot-tools): env GITHUB_TOKEN
    // menang atas config.json githubToken/amrender.githubToken. Token
    // fine-grained PAT (Actions read/write + Contents read repo render
    // saja); kosong = fitur menolak jujur, bot tetap jalan. Token tidak
    // pernah di-log/diecho. Antrean CI berbagi dengan roccky_bot.
    amrender: {
      githubToken: String(env.GITHUB_TOKEN || file.githubToken || file.amrender?.githubToken || ''),
      repo: String(env.AMRENDER_REPO || file.amrender?.repo || 'rockyyrec/rockybot-tools'),
      workflow: String(env.AMRENDER_WORKFLOW || file.amrender?.workflow || 'amrender.yml'),
      branch: String(env.AMRENDER_BRANCH || file.amrender?.branch || 'main'),
      defaultRes: num(file.amrender?.defaultRes, 720, 320, 2160),
      maxRes: num(file.amrender?.maxRes, 1080, 320, 2160),
      fps: num(file.amrender?.fps, 30, 1, 60),
      sessionTimeoutMs: num(file.amrender?.sessionTimeoutMs, 5 * 60 * 1000, 60_000, 60 * 60 * 1000),
      maxConcurrentRenders: num(file.amrender?.maxConcurrentRenders, 2, 1, 5),
    },
    // Render CapCut cloud (.capcut/.ccrender, premium): render di server
    // CapCut, panel hanya HTTP + spool. Antrean global berprioritas
    // partner > premium, owner bypass. Session akun per-user terenkripsi
    // memakai sessionSecret di atas (wajib untuk login/render).
    capcut: {
      maxConcurrentRenders: num(file.capcut?.maxConcurrentRenders, 2, 1, 5),
      sessionTimeoutMs: num(file.capcut?.sessionTimeoutMs, 5 * 60 * 1000, 60_000, 60 * 60 * 1000),
    },
    features: {
      // Hook onMessage hanya dipanggil untuk pesan grup mirip-link secara
      // default (nyaris nol biaya); set true bila plugin butuh semua pesan.
      hooksAllMessages: file.features?.hooksAllMessages !== false, // default ON: antitoxic/afk/quiz-jawab reply butuh semua pesan; set false untuk jalur tercepat
    },
  };
}
