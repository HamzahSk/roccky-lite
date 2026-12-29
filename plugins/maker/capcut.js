// commands: capcut, ccrender, cc
// category: maker
// description: template CapCut: cari/detail/download/stalk + render premium
// hooks: message
// .capcut/.ccrender lite (tahap 4, adaptasi roccky_bot): search/detail/
// download/stalk template gratis untuk semua user (cari/download/stalk
// limit 1 manual refund gagal, detail gratis); render + login PREMIUM
// (owner/partner boleh, free diarahkan .buyprem). Akun per-user dibuat
// otomatis via temp mail GPTMail (OTP, recreate maks 1x/jam/user) atau
// login cookie sendiri di chat pribadi. Session terenkripsi fondasi
// v0.9.0 (ctx.sessions, sessionSecret wajib); kredensial tidak pernah
// ditampilkan/di-log, email hanya tersamar.
//
// Render cloud CapCut: kartu metadata -> kumpul foto per slot (langsung/
// album berurutan, quote foto + add; quote album lama jujur tidak bisa
// di lite) -> mode crop/fit/blur/normal (photo-fit lite) -> gas ->
// antrean prioritas partner > premium, owner bypass -> progress satu
// pesan di-edit -> MP4 spool. Limit 3/render refund gagal/batal/
// kedaluwarsa; partner/owner bebas. Template Pro ditolak sebelum
// kumpul foto. Job persisten 'capcut-render' (payload bebas rahasia)
// untuk recovery lintas restart: collecting lanjut dari foto ter-upload,
// queued antre lagi, rendering resume polling task yang sama.
// Foto sesi di-upload ke uploader publik sementara agar recovery bisa
// mengambilnya (dinyatakan di usage); render mengirim buffer ke CapCut.
import { randomInt } from 'node:crypto';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import {
  assertCapcutMediaUrl, capcutParseCookies, createCapcutApi,
} from '../../lib/net/scrapers/capcut.js';
import { createGptmailApi } from '../../lib/net/scrapers/gptmail.js';
import { catbox, quax, uguu } from '../../lib/net/scrapers/tools.js';
import {
  PHOTO_FIT_LABELS, PHOTO_FIT_MODES, fitPhotoFile,
  normalizePhotoFitMode, parsePhotoFitRatio,
} from '../../lib/media/photo-fit.js';
import { chargeLimit, learnUserId } from '../../lib/core/learn-shared.js';

export const CAPCUT_RENDER_LIMIT_COST = 3;
export const CAPCUT_SEARCH_LIMIT_COST = 1;
export const CAPCUT_ACCOUNT_COOLDOWN_MS = 60 * 60 * 1000;
export const CAPCUT_MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_PHOTOS = 30;
const MAX_PHOTO_INPUT_BYTES = 8 * 1024 * 1024;
const RESULT_MAX_BYTES = 64 * 1024 * 1024;

export const capcutConfig = (raw = {}) => {
  const source = raw && typeof raw === 'object' ? raw : {};
  const int = (value, fallback, max) => {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
  };
  return {
    maxConcurrentRenders: int(source.maxConcurrentRenders, 2, 5),
    sessionTimeoutMs: int(source.sessionTimeoutMs, 5 * 60 * 1000, 60 * 60 * 1000),
  };
};

export const capcutTierOf = ({ isOwner, isPartner, isPremium } = {}) =>
  (isOwner ? 'owner' : isPartner ? 'partner' : isPremium ? 'premium' : 'free');
export const canUseCapcutRender = (tier) => ['owner', 'partner', 'premium'].includes(tier);

const SUBCOMMANDS = [
  'cari', 'search', 'detail', 'download', 'unduh', 'stalk', 'login',
  'akun', 'status-akun', 'logout', 'recreate', 'buat-ulang', 'render',
  'gas', 'batal', 'cancel', 'status', 'add', 'mode', 'help', 'bantuan', 'menu',
];
export const parseCapcutCommand = (text, command = 'capcut') => {
  const input = String(text || '').trim();
  const [first = '', ...restWords] = input.split(/\s+/).filter(Boolean);
  const sub = first.toLowerCase();
  if (command === 'ccrender') {
    if (['gas', 'batal', 'cancel', 'status', 'add', 'mode'].includes(sub)) {
      return { sub, rest: restWords.join(' ') };
    }
    return { sub: 'render', rest: input };
  }
  if (SUBCOMMANDS.includes(sub)) return { sub, rest: input.slice(first.length).trim() };
  return { sub: '', rest: input };
};

const num = (value) => (value != null && Number.isFinite(Number(value)) ? Number(value) : null);
const fmtCount = (value) => (num(value) == null ? null : Number(value).toLocaleString('id-ID'));
export const formatCapcutDuration = (durationMs) => {
  const ms = num(durationMs);
  if (ms == null) return null;
  const seconds = Math.round(ms / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}d` : `${seconds} detik`;
};
const creatorName = (detail) => {
  const creator = detail?.creator;
  if (typeof creator === 'string') return creator;
  return creator?.name || creator?.username || detail?.creatorName || null;
};
const creatorIdOf = (detail) =>
  (typeof detail?.creator === 'object' ? detail.creator?.id : null) || detail?.creatorId || null;
export const isCapcutPro = (detail) => detail?.premium === true || detail?.free === false;
export const capcutStatusLabel = (detail) =>
  (isCapcutPro(detail) ? '👑 Pro' : detail?.free === true ? '🆓 Gratis' : '❔ Status belum diketahui');
// Slot foto apa adanya dari metadata: 0 = pasti tidak ada slot yang
// bisa diganti, null = tidak diketahui. JANGAN dipaksa minimal 1 —
// itu penyebab live 2026-12-29: sesi menampilkan 1/1, render lalu
// menolak "0 slot". Sesi render hanya dimulai bila slot >= 1 pasti.
export const capcutPhotoSlots = (detail) => {
  const slots = num(detail?.photoSlots);
  return slots == null ? null : Math.min(MAX_PHOTOS, Math.max(0, Math.round(slots)));
};
// Kebutuhan foto sesi yang SUDAH berjalan (termasuk recovery job lama
// yang detailnya mungkin belum membawa slot pasti).
const sessionNeeded = (detail) => capcutPhotoSlots(detail) || 1;

const templateLine = (item, index, prefix) => [
  `${index + 1}. *${item.title || 'Tanpa judul'}* ${capcutStatusLabel(item)}`,
  [
    creatorName(item) && `👤 ${creatorName(item)}`,
    formatCapcutDuration(item.durationMs) && `⏱️ ${formatCapcutDuration(item.durationMs)}`,
    fmtCount(item.uses) && `▶️ ${fmtCount(item.uses)} dipakai`,
    fmtCount(item.likes) && `❤️ ${fmtCount(item.likes)}`,
  ].filter(Boolean).join(' • '),
  `   ${prefix}capcut detail ${item.id}`,
].filter(Boolean).join('\n');

export const formatCapcutSearch = (results, prefix, query) => [
  `🎬 *Template CapCut: ${query}*`, '',
  ...(results || []).map((item, index) => templateLine(item, index, prefix)),
  '',
  `Ketuk hasil / ketik ${prefix}capcut detail <id> untuk detail, render (premium), atau download template gratis.`,
].join('\n');

export const formatCapcutDetail = (detail, prefix) => {
  const lines = [`🎬 *${detail.title || 'Template CapCut'}* ${capcutStatusLabel(detail)}`];
  const creator = creatorName(detail);
  if (creator) lines.push(`👤 Creator: ${creator}${detail.creator?.username ? ` (@${detail.creator.username})` : ''}`);
  const duration = formatCapcutDuration(detail.durationMs);
  if (duration) lines.push(`⏱️ Durasi: ${duration}`);
  const ratio = detail.ratio || (detail.width && detail.height ? `${detail.width}×${detail.height}` : null);
  if (ratio) lines.push(`📐 Rasio/resolusi: ${ratio}`);
  const photoSlots = capcutPhotoSlots(detail);
  lines.push(`🖼️ Slot foto: *${photoSlots == null ? 'belum diketahui' : photoSlots}*`
    + (num(detail.videoSlots) ? ` • slot video: ${detail.videoSlots}` : '')
    + (num(detail.textSlots) ? ` • slot teks: ${detail.textSlots}` : ''));
  const stats = [
    fmtCount(detail.uses) && `▶️ ${fmtCount(detail.uses)} dipakai`,
    fmtCount(detail.likes) && `❤️ ${fmtCount(detail.likes)}`,
    fmtCount(detail.plays) && `👁️ ${fmtCount(detail.plays)} ditonton`,
  ].filter(Boolean);
  if (stats.length) lines.push(stats.join(' • '));
  if (detail.id) lines.push(`🆔 ID: ${detail.id}`);
  lines.push('');
  if (isCapcutPro(detail)) {
    lines.push('👑 Template Pro: tidak bisa di-render/di-download lewat bot (akun render bukan Pro). Cari template gratis lain ya.');
  } else {
    if (detail.free !== true) {
      lines.push('❔ Status gratis/Pro belum diketahui dari API; dicek ulang sebelum render/download dan ditolak bila ternyata Pro.');
    }
    if (photoSlots === 0) {
      lines.push('🚫 Template ini tidak punya slot foto yang bisa diganti, jadi render foto tidak tersedia. Pilih template lain untuk render.');
    } else {
      lines.push(`▶️ Render (premium): ${prefix}capcut render ${detail.id}`);
    }
    lines.push(`⬇️ Download tanpa watermark: ${prefix}capcut download ${detail.id}`);
  }
  const creatorId = creatorIdOf(detail);
  if (creatorId) lines.push(`🕵️ Stalk creator: ${prefix}capcut stalk ${creatorId}`);
  return lines.join('\n');
};

export const formatCapcutSessionCard = (session) => {
  const { detail, prefix } = session;
  const needed = sessionNeeded(detail);
  const lines = [
    '⌜ ᴄᴀᴘᴄᴜᴛ - ᴘᴀsᴀɴɢ ғᴏᴛᴏ ⌟',
    `> ◦  ᴛᴇᴍᴘʟᴀᴛᴇ : *${detail.title || 'Template CapCut'}*`,
  ];
  const creator = creatorName(detail);
  if (creator) lines.push(`> ◦  ᴄʀᴇᴀᴛᴏʀ : ${creator}`);
  const duration = formatCapcutDuration(detail.durationMs);
  const ratio = detail.ratio || (detail.width && detail.height ? `${detail.width}×${detail.height}` : null);
  if (duration || ratio) lines.push(`> ◦  ᴅᴜʀᴀsɪ / ʀᴀsɪᴏ : ${[duration, ratio].filter(Boolean).join(' | ')}`);
  lines.push(`> ◦  sᴛᴀᴛᴜs : ${capcutStatusLabel(detail)}`);
  lines.push(`> ◦  sʟᴏᴛ ғᴏᴛᴏ : *${session.photos.length}/${needed} terpasang*`);
  lines.push(`> ◦  ᴍᴏᴅᴇ ғᴏᴛᴏ : *${PHOTO_FIT_LABELS[normalizePhotoFitMode(session.photoMode) || 'normal']}*`);
  lines.push('⌞─────────────────⌟', '', '*Langkah selanjutnya:*');
  const remaining = needed - session.photos.length;
  if (remaining > 0) {
    lines.push(`• Kirim *${remaining}* foto lagi (JPEG/PNG, maks 2 MB per foto) ke chat ini, atau quote foto lama lalu ketik *add*.`);
    lines.push('• Boleh lebih sedikit: slot sisa memakai foto terakhir.');
  } else lines.push('• Foto lengkap.');
  lines.push(`• Mode foto: ketik *mode crop* / *mode fit* / *mode blur* / *mode normal* (atau ${prefix}capcut mode).`);
  lines.push('• Jika sudah semua, ketik *gas* untuk mulai render.');
  lines.push('', '*Urutan tampil di video* (foto pertama tampil pertama):');
  for (let index = 0; index < needed; index += 1) {
    lines.push(`${index + 1}. ${index < session.photos.length ? '✅' : '⬜'} foto`);
  }
  lines.push('', '*Pilihan:*', '• Batal', `  ketik: *${prefix}capcut batal*`,
    '• Status', `  ketik: *${prefix}capcut status*`);
  return lines.join('\n');
};

export const maskEmail = (email) => {
  const text = typeof email === 'string' ? email.trim() : '';
  const at = text.lastIndexOf('@');
  if (at < 1 || at === text.length - 1) return null;
  return `${text[0]}***@${text.slice(at + 1)}`;
};
export const generateCapcutPassword = () => {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const pick = (set) => set[randomInt(set.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(digits)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
};
export const randomAdultBirthday = (now = Date.now()) => {
  const age = 21 + randomInt(20);
  const year = new Date(now).getUTCFullYear() - age;
  const month = 1 + randomInt(12);
  const day = 1 + randomInt(28);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

const truncate = (value, max) => {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const depsOf = (ctx) => ctx.host?.capcutDeps || {};
const nowOf = (ctx) => (depsOf(ctx).now ? depsOf(ctx).now() : Date.now());
const apiOf = (ctx) => ({
  ...createCapcutApi(ctx.net),
  ...createGptmailApi(ctx.net),
  capcutParseCookies,
  ...(depsOf(ctx).api || {}),
});
const sendTo = (ctx, chat, text) => ctx.client.message.send(chat, text);

// --- State modul: sesi + antrean + akun in-flight ----------------------
const sessions = new Map(); // userId -> session (satu aktif per user)
const renderQueue = [];
const activeSessions = new Set();
const accountInFlight = new Set();
const recoveryAttempted = new Set();
let activeRenders = 0;
let queueSeq = 0;
let recoveryPumpTimer = null;
const background = new Set();
const track = (promise) => {
  background.add(promise);
  promise.finally(() => background.delete(promise)).catch(() => {});
  return promise;
};
export const whenCapcutIdle = async () => {
  while (background.size) await Promise.allSettled([...background]);
};
export function _resetCapcutForTest() {
  for (const session of sessions.values()) {
    if (session.timer) clearTimeout(session.timer);
    for (const photo of session.photos || []) photo.cleanup?.();
  }
  sessions.clear();
  renderQueue.length = 0;
  activeSessions.clear();
  accountInFlight.clear();
  recoveryAttempted.clear();
  activeRenders = 0;
  if (recoveryPumpTimer) clearTimeout(recoveryPumpTimer);
  recoveryPumpTimer = null;
}
export const _capcutStateForTest = () => ({ sessions, renderQueue, activeRenders });

// --- Akun/session terenkripsi + metadata/cooldown ----------------------
const metaKey = (userId) => `capcut:meta:${userId}`;
const capcutMeta = (ctx, userId) => {
  const raw = ctx.state.get(metaKey(userId), {}) || {};
  return {
    method: ['temp-mail', 'cookie'].includes(raw.method) ? raw.method : null,
    maskedEmail: typeof raw.maskedEmail === 'string' && raw.maskedEmail ? raw.maskedEmail : null,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : null,
    lastUsedAt: Number.isFinite(raw.lastUsedAt) ? raw.lastUsedAt : null,
    lastCreateAt: Number.isFinite(raw.lastCreateAt) ? raw.lastCreateAt : null,
  };
};
const setCapcutMeta = (ctx, userId, patch) => {
  const next = { ...capcutMeta(ctx, userId), ...patch };
  ctx.state.set(metaKey(userId), next);
  return next;
};
const cleanText = (value, max = 200) =>
  (typeof value === 'string' && value.trim() && value.length <= max
    && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null);

// Payload akun dibatasi fondasi session lite (16.384 karakter): cookie
// esensial didahulukan, sisanya yang terpendek sampai muat. Sessionid
// tidak pernah dibuang.
const ESSENTIAL_COOKIES = [
  'sessionid', 'sessionid_ss', 'passport_csrf_token', 'sid_tt', 'uid_tt',
  'uid_tt_ss', 'sid_guard', 'store-idc', 'tt-target-idc', 'msToken',
];
function normalizeAccount(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw Object.assign(new Error('Data sesi CapCut tidak valid.'), { userError: true });
  }
  const source = payload.cookies && typeof payload.cookies === 'object' ? payload.cookies : {};
  const entries = Object.entries(source)
    .filter(([name, value]) => name && typeof value === 'string' && value
      && !/[\u0000-\u001f\u007f;]/.test(name + value))
    .slice(0, 100);
  if (!entries.some(([name]) => name === 'sessionid' || name === 'sessionid_ss')) {
    throw Object.assign(new Error('Cookie CapCut tidak memuat sessionid/sessionid_ss.'),
      { userError: true, code: 'CAPCUT_INVALID_INPUT' });
  }
  const method = payload.method === 'temp-mail' ? 'temp-mail' : 'cookie';
  const base = {
    email: cleanText(payload.email, 254),
    method,
    workspaceId: cleanText(payload.workspaceId != null ? String(payload.workspaceId) : null, 128),
    spaceId: cleanText(payload.spaceId != null ? String(payload.spaceId) : null, 128),
    userId: cleanText(payload.userId != null ? String(payload.userId) : null, 128),
    name: cleanText(payload.name, 120),
    createdAt: Number.isFinite(payload.createdAt) ? payload.createdAt : Date.now(),
  };
  if (method === 'temp-mail' && typeof payload.password === 'string'
    && payload.password.length >= 6 && payload.password.length <= 64
    && !/[\u0000-\u001f\u007f]/.test(payload.password)) base.password = payload.password;
  const ranked = [...entries].sort(([aName, aVal], [bName, bVal]) => {
    const rank = (name) => {
      const i = ESSENTIAL_COOKIES.indexOf(name);
      return i < 0 ? ESSENTIAL_COOKIES.length : i;
    };
    return rank(aName) - rank(bName) || (aName.length + aVal.length) - (bName.length + bVal.length);
  });
  const cookies = {};
  for (const [name, value] of ranked) {
    const candidate = { ...base, cookies: { ...cookies, [name]: value } };
    if (JSON.stringify(candidate).length > 15_000
      && !['sessionid', 'sessionid_ss', 'passport_csrf_token'].includes(name)) continue;
    cookies[name] = value;
  }
  const account = { ...base, cookies };
  if (JSON.stringify(account).length > 16_000) {
    throw Object.assign(new Error('Sesi CapCut terlalu besar untuk disimpan aman.'),
      { userError: true, code: 'CAPCUT_INVALID_INPUT' });
  }
  return account;
}
function loadAccount(ctx, userId) {
  const raw = ctx.sessions.getJson('capcut', userId); // throw corrupt/secret
  if (!raw) return null;
  try { return normalizeAccount(raw); } catch {
    throw Object.assign(
      new Error('Sesi CapCut tersimpan tidak dapat dibaca. Silakan login ulang.'),
      { userError: true, code: 'SESSION_CORRUPT' });
  }
}
function saveAccount(ctx, userId, payload) {
  const account = normalizeAccount(payload);
  ctx.sessions.setJson('capcut', userId, account);
  const meta = capcutMeta(ctx, userId);
  setCapcutMeta(ctx, userId, {
    method: account.method,
    maskedEmail: maskEmail(account.email),
    createdAt: account.createdAt,
    lastUsedAt: nowOf(ctx),
    lastCreateAt: meta.lastCreateAt,
  });
  return account;
}

async function tierOf(ctx, userId) {
  const userDoc = await ctx.db.users.get(userId).catch(() => null);
  const isPartner = Boolean(userDoc?.partner);
  const isPremium = ctx.isOwner || isPartner
    || (ctx.isPremiumUser ? ctx.isPremiumUser(userDoc)
      : Boolean(userDoc?.premium || userDoc?.premiumUntil > Date.now()));
  return { userDoc, tier: capcutTierOf({ isOwner: ctx.isOwner, isPartner, isPremium }) };
}
const premiumGate = (ctx, feature) => sendTo(ctx, ctx.jid, [
  `👑 *${feature} khusus pengguna premium.*`,
  `Beli/perpanjang premium di ${ctx.prefix}buyprem (pilih paket, hubungi owner, diaktifkan manual), lalu coba lagi.`,
  `Search/detail/download template gratis tetap bisa: ${ctx.prefix}capcut cari <kata>`,
].join('\n'));

// Limit manual: partner/owner bebas; selain itu chargeLimit lite.
async function reserveLimit(ctx, tier, cost, label) {
  if (tier === 'owner' || tier === 'partner') return { charged: 0, refund: async () => {} };
  const refund = await chargeLimit(ctx, (text) => sendTo(ctx, ctx.jid, text), { label, cost });
  return refund ? { charged: cost, refund } : null;
}

const usage = (prefix) => [
  '🎬 *CapCut — template, download & render*', '',
  `🔎 ${prefix}capcut cari <kata> — cari template (ketuk untuk detail)`,
  `📄 ${prefix}capcut detail <id/url> — kartu template + tombol Render/Download`,
  `⬇️ ${prefix}capcut download <id/url> — download template gratis tanpa watermark`,
  `⬇️ ${prefix}capcut <url> — download legacy dari URL CapCut`,
  `🕵️ ${prefix}capcut stalk <creatorId> — profil creator`, '',
  '*Render foto ke template (khusus premium):*',
  `▶️ ${prefix}capcut render <id/url> atau ${prefix}ccrender <id/url> — mulai sesi, kirim foto, ketik *gas*`,
  `🖼️ Mode foto sebelum render: ketik mode crop (penuhi frame, potong tengah) / mode fit (utuh + bar hitam) / mode blur (utuh + latar blur) / mode normal (apa adanya, default), atau ${prefix}capcut mode <mode>`,
  `🔐 ${prefix}capcut login — buat akun CapCut otomatis (temp mail) untuk render`,
  `🍪 ${prefix}capcut login cookie <cookie> — pakai akun sendiri (chat pribadi saja)`,
  `👤 ${prefix}capcut akun • ${prefix}capcut logout • ${prefix}capcut recreate (buat ulang akun bila bermasalah)`,
  `⏹️ ${prefix}capcut batal • ${prefix}capcut status`, '',
  'Search/download/stalk: limit 1 (refund bila gagal), detail gratis. Render: limit 3 (refund bila gagal/batal), partner/owner bebas.',
  'Template Pro tidak bisa di-render/di-download lewat bot.',
  'Foto sesi render di-upload sementara ke uploader publik agar sesi bisa pulih setelah bot restart.',
  `Belum premium? Beli di ${prefix}buyprem.`,
].join('\n');

// --- Progress satu pesan di-edit (throttle 8 dtk pola sumber) ----------
function createProgress(session) {
  let inner = null;
  let lastText = '';
  let lastAt = 0;
  let pending = null;
  let timer = null;
  const interval = depsOf(session.ctx).progressEditIntervalMs ?? 8000;
  const flush = async (text) => {
    lastText = text;
    lastAt = Date.now();
    session.lastProgress = text;
    if (!inner) inner = await session.ctx.ui.sendProgress(session.ctx.client, session.chat, text);
    else await inner.update(text);
  };
  return {
    async start(text) { await flush(text); },
    async update(text, { force = false } = {}) {
      if (!text || text === lastText) return;
      session.lastProgress = text;
      if (!force && Date.now() - lastAt < interval) {
        pending = text;
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            const next = pending;
            pending = null;
            if (next) void flush(next).catch(() => {});
          }, Math.max(0, interval - (Date.now() - lastAt)));
          timer.unref?.();
        }
        return;
      }
      pending = null;
      await flush(text).catch(() => {});
    },
    async finish(text) {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
      await flush(text).catch(() => { void sendTo(session.ctx, session.chat, text).catch(() => {}); });
    },
  };
}
const PHASE_LABELS = {
  queued: '⏳ Antre render',
  upload: '⬆️ Upload foto ke CapCut',
  draft: '📝 Membuat draft dari template',
  render: '🎬 Render di CapCut',
  download: '⬇️ Download hasil render',
};
const phaseText = (session, phase, extra = '') => [
  `🎬 *${session.detail?.title || 'Render CapCut'}*`,
  `Tahap: ${PHASE_LABELS[phase] || phase || 'Berjalan'}`
    + (session.photoMode && session.photoMode !== 'normal' ? ` • mode foto ${session.photoMode}` : ''),
  extra,
].filter(Boolean).join('\n');

// Payload job aman: tanpa cookie/password/email.
function jobPayload(session) {
  return {
    phase: session.state,
    templateId: session.templateId,
    title: session.detail?.title || null,
    detail: session.detail ? {
      id: session.detail.id, title: session.detail.title || null,
      creator: creatorName(session.detail), creatorId: creatorIdOf(session.detail),
      cover: session.detail.cover || null, durationMs: session.detail.durationMs ?? null,
      width: session.detail.width ?? null, height: session.detail.height ?? null,
      ratio: session.detail.ratio || null, photoSlots: capcutPhotoSlots(session.detail),
      videoSlots: session.detail.videoSlots ?? null, textSlots: session.detail.textSlots ?? null,
      free: session.detail.free ?? null, premium: session.detail.premium ?? null,
    } : null,
    photoUrls: session.photos.map((photo) => photo.url || null),
    photoLocal: session.photos.filter((photo) => !photo.url).length,
    photoMode: session.photoMode || 'normal',
    taskId: session.taskId || null,
    chat: session.chat,
    sender: session.userId,
    tier: session.tier,
    queuedAt: session.queuedAt || null,
    limitReserved: session.charged || 0,
    prefix: session.prefix,
  };
}
function syncJob(session) {
  if (!session.jobId || !session.ctx.jobs) return;
  try { session.ctx.jobs.update(session.jobId, jobPayload(session)); }
  catch (error) { console.error('[lite] capcut job sync gagal:', error.message); }
}
async function refund(session) {
  if (!session.refundLimit) return;
  const fn = session.refundLimit;
  session.refundLimit = null;
  await fn().catch(() => {});
}
function closeSession(session, { refundLimit = false, keepJob = false } = {}) {
  if (session.timer) clearTimeout(session.timer);
  session.timer = null;
  if (sessions.get(session.userId) === session) sessions.delete(session.userId);
  for (const photo of session.photos || []) photo.cleanup?.();
  if (refundLimit) void refund(session);
  if (session.jobId && !keepJob) {
    const jobId = session.jobId;
    session.jobId = null;
    try { session.ctx.jobs?.complete(jobId); } catch { /* job kedaluwarsa sendiri */ }
  }
}
const expireSession = (session) => track((async () => {
  if (sessions.get(session.userId) !== session || session.state !== 'collecting') return;
  closeSession(session, { refundLimit: true });
  await sendTo(session.ctx, session.chat,
    `⏰ Sesi render CapCut *${session.detail.title || ''}* kedaluwarsa (foto belum dikonfirmasi). Limit dikembalikan; mulai lagi dengan ${session.prefix}capcut render ${session.templateId}.`)
    .catch(() => {});
})());
const armExpiry = (session) => {
  if (session.timer) clearTimeout(session.timer);
  session.expiresAt = Date.now() + session.config.sessionTimeoutMs;
  session.timer = setTimeout(() => expireSession(session), session.config.sessionTimeoutMs);
  session.timer.unref?.();
};

async function promptPhotos(session) {
  const text = formatCapcutSessionCard(session);
  try {
    return await session.ctx.ui.sendCard(session.ctx.client, session.chat, {
      title: '🎬 CapCut Render', body: text, footer: 'Render template CapCut (premium)',
      thumbnailUrl: session.detail.cover, net: session.ctx.net,
      buttons: [
        { text: '▶️ Gas render', id: `${session.prefix}capcut gas` },
        { text: '🖼️ Mode foto', id: `${session.prefix}capcut mode` },
        { text: '❌ Batal', id: `${session.prefix}capcut batal` },
      ],
    });
  } catch { return sendTo(session.ctx, session.chat, text); }
}

const photoModeText = (session) => [
  `🖼️ *Mode foto sesi ini: ${PHOTO_FIT_LABELS[session.photoMode || 'normal']}*`, '',
  '• *mode crop* — foto memenuhi frame template, kelebihan dipotong tengah',
  '• *mode fit* — foto utuh, sisa ruang bar hitam',
  '• *mode blur* — foto utuh di tengah, latarnya foto yang sama diblur',
  '• *mode normal* — foto apa adanya (default)', '',
  'Mode berlaku untuk semua foto sesi ini, termasuk yang sudah terkirim.',
].join('\n');
async function setPhotoMode(session, rawMode) {
  const send = (text) => sendTo(session.ctx, session.chat, text);
  if (!rawMode) {
    const text = photoModeText(session);
    try {
      return await session.ctx.ui.sendList(session.ctx.client, session.chat, {
        text, footer: session.detail?.title || 'Render CapCut',
        buttonTitle: 'Pilih mode foto',
        sections: [{
          title: 'Mode penyesuaian foto',
          rows: PHOTO_FIT_MODES.map((mode) => ({
            title: PHOTO_FIT_LABELS[mode],
            description: mode === (session.photoMode || 'normal') ? 'Mode aktif sekarang' : `Ketik mode ${mode}`,
            id: `${session.prefix}capcut mode ${mode}`,
          })),
        }],
      });
    } catch { return send(text); }
  }
  const mode = normalizePhotoFitMode(rawMode);
  if (!mode) return send(`Mode foto tidak dikenal. Pilihan: ${PHOTO_FIT_MODES.join(', ')} — mis. ketik *mode blur*.`);
  if (session.state === 'rendering') return send('Render sudah berjalan, mode foto tidak bisa diganti lagi untuk sesi ini.');
  if (mode !== 'normal' && !parsePhotoFitRatio(session.detail)) {
    return send('⚠️ Rasio template ini tidak terbaca dari metadata, jadi mode crop/fit/blur tidak bisa diterapkan. Foto tetap dikirim apa adanya (mode normal).');
  }
  session.photoMode = mode;
  if (session.state === 'collecting') armExpiry(session);
  syncJob(session);
  if (session.state === 'collecting') {
    await send(`🖼️ Mode foto: *${PHOTO_FIT_LABELS[mode]}*`);
    return promptPhotos(session);
  }
  return send(`🖼️ Mode foto sesi ini: *${PHOTO_FIT_LABELS[mode]}*`);
}

// --- Antrean render global: partner > premium, owner bypass ------------
const priorityRank = (session) => (session.tier === 'partner' ? 0 : 1);
const sortQueue = () => renderQueue.sort((a, b) => priorityRank(a) - priorityRank(b)
  || (a.queuedAt || 0) - (b.queuedAt || 0)
  || (a.queueSeq || 0) - (b.queueSeq || 0));
const queueText = (session) => {
  const position = renderQueue.indexOf(session) + 1;
  return [
    `🎬 *${session.detail?.title || 'Render CapCut'}*`,
    `⏳ Antrean render CapCut: kamu *ke-${position} dari ${renderQueue.length}* `
      + `(slot ${activeRenders}/${session.config.maxConcurrentRenders} terpakai).`,
    session.tier === 'partner'
      ? 'Jalur prioritas partner: kamu mendahului antrean premium.'
      : 'Posisi bisa berubah bila ada partner masuk.',
    `Batalkan dengan ${session.prefix}capcut batal (limit kembali).`,
  ].join('\n');
};
const updateQueuePositions = () => {
  for (const queued of [...renderQueue]) void queued.progress?.update(queueText(queued));
};
function pumpQueue() {
  if (recoveryPumpTimer) return;
  sortQueue();
  while (renderQueue.length
    && activeRenders < Math.max(1, renderQueue[0].config.maxConcurrentRenders)) {
    const next = renderQueue.shift();
    next.bypassQueue = false;
    activeRenders += 1;
    runRender(next);
  }
  updateQueuePositions();
}
function scheduleRecoveryPump(ctx) {
  if (recoveryPumpTimer) return;
  const delay = depsOf(ctx).recoveryQueueDelayMs ?? 2000;
  track(new Promise((resolve) => {
    recoveryPumpTimer = setTimeout(() => {
      recoveryPumpTimer = null;
      pumpQueue();
      resolve();
    }, delay);
    recoveryPumpTimer.unref?.();
  }));
}
async function queueRender(session, { recovered = false, resumeTask = false } = {}) {
  if (session.timer) clearTimeout(session.timer);
  session.timer = null;
  if (session.tier === 'owner' || resumeTask) {
    session.bypassQueue = true;
    session.state = 'rendering';
    syncJob(session);
    runRender(session);
    return;
  }
  session.bypassQueue = false;
  if (!recovered && !recoveryPumpTimer && !renderQueue.length
    && activeRenders < session.config.maxConcurrentRenders) {
    activeRenders += 1;
    runRender(session);
    return;
  }
  session.state = 'queued';
  session.queuedAt ||= nowOf(session.ctx);
  session.queueSeq = queueSeq += 1;
  renderQueue.push(session);
  sortQueue();
  syncJob(session);
  session.progress ||= createProgress(session);
  await session.progress.start(queueText(session));
  updateQueuePositions();
  if (recovered) scheduleRecoveryPump(session.ctx);
  else pumpQueue();
}

// --- Foto: kompres >2MiB (Bun.Image), upload publik untuk recovery -----
const sniffImageHead = (head) => {
  if (head.length > 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.length > 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
  return null;
};
const readHead = (path, bytes = 16) => {
  try { return readFileSync(path).subarray(0, bytes); } catch { return Buffer.alloc(0); }
};
async function defaultCompressPhoto(ctx, path) {
  const bytes = readFileSync(path);
  const meta = await new Bun.Image(bytes).metadata();
  if (!meta?.width || !meta?.height) return null;
  if (meta.width * meta.height > 4_000_000 || meta.width > 2048 || meta.height > 2048) return null;
  const scale = Math.min(1, 1920 / Math.max(meta.width, meta.height));
  const width = Math.max(1, Math.round(meta.width * scale));
  const height = Math.max(1, Math.round(meta.height * scale));
  for (const quality of [75, 60, 45]) {
    const out = new Uint8Array(await new Bun.Image(bytes)
      .resize(width, height).jpeg({ quality }).bytes());
    if (out.length && out.length <= CAPCUT_MAX_PHOTO_BYTES) {
      const outPath = ctx.net.tmpPath('.jpg');
      writeFileSync(outPath, out);
      return { path: outPath, size: out.length, cleanup: () => rmSync(outPath, { force: true }) };
    }
  }
  return null;
}
async function defaultUploadPhoto(ctx, bytes, mimetype) {
  const ext = mimetype === 'image/png' ? 'png' : 'jpg';
  let lastError;
  for (const upload of [catbox, quax, uguu]) {
    try {
      const url = new URL(await upload(bytes, { mime: mimetype, fileName: `${Date.now()}.${ext}` }));
      if (url.protocol !== 'https:') throw new Error('uploader mengembalikan URL non-HTTPS');
      const probe = await ctx.net.fetchBytes(url.href, {
        method: 'HEAD', timeoutMs: 15_000, maxBytes: 1024,
        headers: { referer: 'https://qu.ax/' },
      }).catch((error) => {
        if (/HTTP 405|HTTP 403/.test(error.message) && /\.(jpe?g|png)$/i.test(url.pathname)) {
          return { contentType: mimetype };
        }
        throw error;
      });
      if (!/^image\//.test(probe.contentType || '')) {
        throw new Error(`uploader mengembalikan bukan file gambar (${probe.contentType || 'tanpa content-type'})`);
      }
      return url.href;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('semua uploader gagal');
}
const uploadPhoto = (ctx, bytes, mimetype) => (depsOf(ctx).uploadMedia
  ? depsOf(ctx).uploadMedia(bytes, 'image', mimetype)
  : defaultUploadPhoto(ctx, bytes, mimetype));

async function acceptPhoto(session, ctx, { quotedOnly = false } = {}) {
  const send = (text) => sendTo(ctx, session.chat, text);
  const needed = sessionNeeded(session.detail);
  if (session.photos.length >= needed) {
    await send(`Slot foto sudah penuh (${needed}/${needed}). Ketik *gas* untuk mulai render.`);
    return false;
  }
  let media;
  try {
    media = await ctx.downloadMedia({ quotedOnly, maxBytes: MAX_PHOTO_INPUT_BYTES });
  } catch (error) {
    console.error('[lite] capcut foto download gagal:', error.message);
    await send('❌ Foto gagal diunduh bot (mungkin sudah kedaluwarsa di WhatsApp), kirim ulang ya.');
    return false;
  }
  if (!media) {
    await send('❌ Render CapCut hanya menerima foto JPEG/PNG. Kirim foto, atau quote foto lama lalu ketik *add*.');
    return false;
  }
  let entry = null;
  try {
    if (!['image', 'document'].includes(media.kind)) {
      await send('❌ Render CapCut hanya menerima foto JPEG/PNG. Kirim foto, atau quote foto lama lalu ketik *add*.');
      return false;
    }
    let size = 0;
    try { size = statSync(media.path).size; } catch { /* di bawah */ }
    if (!size) { await send('❌ Foto kosong/tidak terbaca, kirim ulang ya.'); return false; }
    let ext = sniffImageHead(readHead(media.path));
    if (!ext) { await send('❌ File itu bukan JPEG/PNG yang valid. Kirim foto JPEG/PNG ya.'); return false; }
    let path = media.path;
    let cleanup = media.cleanup;
    if (size > CAPCUT_MAX_PHOTO_BYTES) {
      let compressed = null;
      try {
        compressed = depsOf(ctx).compressPhotoFile
          ? await depsOf(ctx).compressPhotoFile(path, { home: ctx.host.home, maxBytes: CAPCUT_MAX_PHOTO_BYTES })
          : await defaultCompressPhoto(ctx, path);
      } catch (error) { console.error('[lite] capcut foto kompres gagal:', error.message); }
      if (!compressed?.path || !(compressed.size > 0) || compressed.size > CAPCUT_MAX_PHOTO_BYTES) {
        compressed?.cleanup?.();
        await send('❌ Foto di atas 2 MB dan gagal dikompres otomatis (kompres maks 8 MB / 4 juta piksel / 2048px). Kirim versi lebih kecil ya.');
        return false;
      }
      media.cleanup();
      path = compressed.path;
      cleanup = compressed.cleanup;
      size = compressed.size;
      ext = sniffImageHead(readHead(path)) || 'jpg';
    }
    entry = {
      path, cleanup, url: null,
      filename: `foto-${session.photos.length + 1}.${ext}`,
      mimetype: ext === 'png' ? 'image/png' : 'image/jpeg',
      sizeBytes: size,
    };
    media = null; // kepemilikan path pindah ke entry
    try {
      entry.url = await uploadPhoto(ctx, readFileSync(entry.path), entry.mimetype);
      // File lokal SENGAJA dipertahankan sampai sesi selesai: render
      // membaca dari spool lokal, bukan unduh ulang dari uploader
      // publik (GET ulang bisa kosong/HTML/403 dari IP panel -> buffer
      // kosong -> error "wajib berupa buffer gambar"). URL hanya untuk
      // recovery lintas restart. Cleanup di closeSession/expiry.
    } catch (error) {
      // Upload gagal: file lokal dipertahankan untuk render sekarang;
      // recovery lintas restart akan jujur membatalkan sesi ini.
      console.error('[lite] capcut foto upload gagal:', error.message);
    }
    session.photos.push(entry);
    entry = null;
    armExpiry(session);
    syncJob(session);
    if (session.photos.length >= needed) {
      await send('✅ Foto lengkap.');
      await promptPhotos(session);
    } else {
      await send(formatCapcutSessionCard(session));
    }
    return true;
  } finally {
    media?.cleanup?.();
    entry?.cleanup?.();
  }
}
async function handleAdd(session, ctx) {
  const { quoted } = ctx.quotedMessage();
  if (quoted && ctx.mediaOf(quoted)) return acceptPhoto(session, ctx, { quotedOnly: true });
  if (quoted?.albumMessage) {
    await sendTo(ctx, session.chat, '❌ Album lama yang di-quote tidak bisa diambil isinya di lite. Kirim ulang fotonya ke chat ini (album langsung diterima satu-satu), atau quote satu foto lalu ketik *add*.');
    return false;
  }
  await sendTo(ctx, session.chat,
    `Quote foto lama, lalu ketik *add* (atau ${session.prefix}capcut add).`);
  return false;
}

// --- Render -------------------------------------------------------------
const validPhotoBuffer = (buffer) => Buffer.isBuffer(buffer) && buffer.length > 0
  && buffer.length <= CAPCUT_MAX_PHOTO_BYTES && sniffImageHead(buffer.subarray(0, 16));
async function loadPhotoBuffer(session, photo, index = 0) {
  const slot = index + 1;
  if (photo.path) {
    let local = null;
    try { local = readFileSync(photo.path); } catch { /* jatuh ke URL */ }
    if (validPhotoBuffer(local)) return local;
    if (!photo.url) {
      throw new Error(`Foto slot ${slot} kosong/tidak terbaca sebagai JPEG/PNG; kirim ulang fotonya.`);
    }
  }
  if (!photo.url) throw new Error(`Foto slot ${slot} hilang sebelum ter-upload; kirim ulang fotonya.`);
  const deps = depsOf(session.ctx);
  let buffer = null;
  if (deps.fetchPhoto) {
    const fetched = await deps.fetchPhoto(photo.url);
    if (Buffer.isBuffer(fetched)) buffer = fetched;
    else if (fetched?.path) {
      try { buffer = readFileSync(fetched.path); } finally { fetched.cleanup?.(); }
    } else if (fetched?.buffer) buffer = fetched.buffer;
  } else {
    const spool = await session.ctx.net.spool(photo.url, {
      maxBytes: CAPCUT_MAX_PHOTO_BYTES, timeoutMs: 30_000,
    });
    try { buffer = readFileSync(spool.path); } finally { spool.cleanup(); }
  }
  if (!validPhotoBuffer(buffer)) {
    throw new Error(`Foto slot ${slot} dari uploader kosong/bukan JPEG/PNG valid; kirim ulang fotonya.`);
  }
  return buffer;
}
async function fittedPhotoBuffer(session, photo, index) {
  const mode = normalizePhotoFitMode(session.photoMode) || 'normal';
  if (mode === 'normal' || !parsePhotoFitRatio(session.detail)) return loadPhotoBuffer(session, photo, index);
  let spool = null;
  let fitted = null;
  try {
    let inputPath = photo.path;
    if (!inputPath) {
      if (!photo.url) throw new Error('foto hilang');
      spool = await session.ctx.net.spool(photo.url, {
        maxBytes: CAPCUT_MAX_PHOTO_BYTES, timeoutMs: 30_000,
      });
      inputPath = spool.path;
    }
    const fit = depsOf(session.ctx).fitPhotoFile || fitPhotoFile;
    fitted = await fit(inputPath, {
      mode, ratio: session.detail, home: session.ctx.host.home,
      maxBytes: CAPCUT_MAX_PHOTO_BYTES,
    });
    return readFileSync(fitted.path);
  } catch (error) {
    console.error('[lite] capcut photo fit gagal:', error.message);
    session.photoFitNote = '⚠️ Sebagian foto gagal disesuaikan modenya; foto asli dipakai untuk slot itu.';
    return loadPhotoBuffer(session, photo, index);
  } finally {
    spool?.cleanup();
    fitted?.cleanup();
  }
}

const runRender = (session) => track((async () => {
  const { ctx } = session;
  session.state = 'rendering';
  session.renderStartedAt = Date.now();
  activeSessions.add(session);
  const progress = session.progress || createProgress(session);
  session.progress = progress;
  let result = null;
  try {
    syncJob(session);
    await progress.start(phaseText(session, session.taskId ? 'render' : 'upload',
      session.taskId ? 'Melanjutkan task render yang sudah dibuat…' : 'Menyiapkan foto…'));
    let account;
    try { account = loadAccount(ctx, session.userId); }
    catch (error) { throw error; }
    if (!account) {
      throw Object.assign(
        new Error(`Akun CapCut belum login. Buat akun otomatis: ${session.prefix}capcut login`),
        { code: 'CAPCUT_NOT_LOGGED_IN' });
    }
    const api = apiOf(ctx);
    let { workspaceId, spaceId } = account;
    if (!workspaceId || !spaceId) {
      const workspace = await api.capcutWorkspace(account.cookies);
      workspaceId = workspace?.workspaceId || workspaceId;
      spaceId = workspace?.spaceId || spaceId;
      if (workspaceId || spaceId) {
        try { saveAccount(ctx, session.userId, { ...account, workspaceId, spaceId }); }
        catch (error) { console.error('[lite] capcut persist workspace gagal:', error.message); }
      }
    }
    session.photoFitNote = '';
    const mode = normalizePhotoFitMode(session.photoMode) || 'normal';
    if (mode !== 'normal' && !parsePhotoFitRatio(session.detail)) {
      session.photoFitNote = '⚠️ Rasio template tidak terbaca, jadi mode foto tidak diterapkan; foto dikirim apa adanya.';
    }
    // Entri lazy: buffer dimuat satu per satu tepat sebelum upload slot.
    const images = session.taskId ? [] : session.photos.map((photo, index) => ({
      filename: mode === 'normal' ? photo.filename : `foto-${index + 1}.jpg`,
      sizeBytes: mode === 'normal' && photo.sizeBytes > 0 ? photo.sizeBytes : CAPCUT_MAX_PHOTO_BYTES,
      load: () => fittedPhotoBuffer(session, photo, index),
    }));
    result = await api.capcutRender(account.cookies, {
      templateId: session.templateId,
      images,
      workspaceId, spaceId,
      resumeTaskId: session.taskId || undefined,
      pollIntervalMs: 7000,
      pollTimeoutMs: 10 * 60 * 1000,
      requestTimeoutMs: 30_000,
      maxBytes: RESULT_MAX_BYTES,
      onTaskCreated: async (taskId) => {
        session.taskId = taskId;
        syncJob(session); // crash setelah ini resume task yang sama
      },
      onProgress: (update) => {
        const phase = typeof update === 'string' ? update : update?.phase || update?.status;
        void progress.update(phaseText(session, phase));
      },
    });
    if (result?.taskId) session.taskId = result.taskId;
    const caption = `🎬 *${session.detail.title || 'Template CapCut'}* selesai di-render`
      + (session.detail.id ? `\nTemplate: ${session.detail.id}` : '')
      + (session.photoFitNote ? `\n${session.photoFitNote}` : '');
    await progress.finish(`✅ Render *${session.detail.title || 'CapCut'}* selesai. Video dikirim di bawah ini.`);
    if (result?.video?.path) {
      await ctx.ui.sendMedia(ctx.client, session.chat, {
        type: 'video', media: result.video.path, mimetype: 'video/mp4', caption,
      });
    } else if (Buffer.isBuffer(result?.videoBuffer) && result.videoBuffer.length) {
      await ctx.ui.sendMedia(ctx.client, session.chat, {
        type: 'video', media: result.videoBuffer, mimetype: 'video/mp4', caption,
      });
    } else {
      throw new Error('Render selesai tapi video hasil kosong/tidak terbaca.');
    }
    closeSession(session);
  } catch (error) {
    closeSession(session, { refundLimit: true });
    console.error('[lite] capcut render gagal:', error.message);
    const authHint = /AUTH|UNAUTHORIZED|LOGIN|401|403/i.test(`${error?.code || ''} ${error?.message || ''}`)
      ? `\nAkun CapCut mungkin bermasalah/kedaluwarsa. Buat ulang akun: ${session.prefix}capcut recreate (cooldown 1x/jam), atau login cookie sendiri di chat pribadi.`
      : '';
    await progress.finish(`❌ Render CapCut gagal: ${error.message} Limit dikembalikan.${authHint}`);
  } finally {
    result?.video?.cleanup?.();
    activeSessions.delete(session);
    if (!session.bypassQueue) activeRenders = Math.max(0, activeRenders - 1);
    pumpQueue();
  }
})());

// --- Akun: temp-mail otomatis / cookie sendiri --------------------------
const cooldownLeftMs = (ctx, userId) => {
  const last = capcutMeta(ctx, userId).lastCreateAt;
  return last ? Math.max(0, CAPCUT_ACCOUNT_COOLDOWN_MS - (nowOf(ctx) - last)) : 0;
};
const formatCooldown = (ms) => {
  const minutes = Math.ceil(ms / 60000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} jam ${minutes % 60} menit` : `${minutes} menit`;
};

async function createTempMailAccount(ctx, userId, tier, { recreate = false } = {}) {
  const { prefix } = ctx;
  if (!canUseCapcutRender(tier)) return premiumGate(ctx, 'Login/render CapCut');
  try { ctx.sessions.assertConfigured('login CapCut'); }
  catch (error) { await sendTo(ctx, ctx.jid, `❌ ${error.message}`); return; }
  if (accountInFlight.has(userId)) {
    await sendTo(ctx, ctx.jid, '⏳ Pembuatan akun CapCut kamu masih berjalan, tunggu sebentar.');
    return;
  }
  const left = cooldownLeftMs(ctx, userId);
  if (left > 0) {
    await sendTo(ctx, ctx.jid,
      `⏳ Cooldown buat akun CapCut: coba lagi dalam ${formatCooldown(left)} (maks 1x/jam per user, termasuk recreate).`);
    return;
  }
  const lastCreateAt = nowOf(ctx);
  // Cooldown dicatat SEBELUM kerja eksternal, bertahan logout/recreate.
  setCapcutMeta(ctx, userId, { lastCreateAt });
  accountInFlight.add(userId);
  const chat = ctx.jid;
  track((async () => {
    let email = null;
    try {
      await sendTo(ctx, chat, '🔐 Membuat akun CapCut otomatis (temp mail + kode OTP)… Ini bisa makan waktu, hasilnya dikirim ke chat ini.');
      const api = apiOf(ctx);
      const inbox = await api.gptmailCreateInbox();
      email = inbox?.email;
      if (!email) throw new Error('Temp mail gagal dibuat.');
      const password = generateCapcutPassword();
      const birthday = randomAdultBirthday(nowOf(ctx));
      const sent = await api.capcutRegisterSendCode(email, password);
      const code = await api.gptmailWaitForCode(email, {
        timeoutMs: 120_000, pollIntervalMs: 5000, since: lastCreateAt,
      });
      if (!code) throw new Error('Kode OTP CapCut tidak kunjung masuk ke temp mail.');
      const verified = await api.capcutRegisterVerify(email, password, code, birthday, sent?.cookies);
      if (!verified?.cookies) throw new Error('Register CapCut tidak mengembalikan sesi login.');
      let workspaceId = null;
      let spaceId = null;
      try {
        const workspace = await api.capcutWorkspace(verified.cookies);
        workspaceId = workspace?.workspaceId || null;
        spaceId = workspace?.spaceId || null;
      } catch (error) { console.error('[lite] capcut workspace gagal:', error.message); }
      const accountEmail = verified.email || email;
      saveAccount(ctx, userId, {
        cookies: verified.cookies, email: accountEmail, password, method: 'temp-mail',
        workspaceId, spaceId,
        userId: verified.userId || null, name: verified.name || null,
        createdAt: nowOf(ctx),
      });
      setCapcutMeta(ctx, userId, { lastCreateAt });
      await sendTo(ctx, chat, [
        `✅ Akun CapCut ${recreate ? 'baru ' : ''}berhasil dibuat & tersimpan terenkripsi untukmu.`,
        `📧 Email temp: ${maskEmail(accountEmail) || '(tersamar)'}`,
        `▶️ Render template gratis: ${prefix}capcut render <id/url> (cari: ${prefix}capcut cari <kata>)`,
        `Bermasalah nanti? Buat ulang: ${prefix}capcut recreate (cooldown 1x/jam).`,
      ].join('\n'));
    } catch (error) {
      console.error('[lite] capcut buat akun gagal:', error.message);
      const masked = email ? maskEmail(email) : null;
      await sendTo(ctx, chat,
        `❌ Gagal membuat akun CapCut${masked ? ` (${masked})` : ''}: ${error.message}\nCooldown 1x/jam tetap berlaku; alternatif login cookie akun sendiri di chat pribadi: ${prefix}capcut login cookie <cookie>`)
        .catch(() => {});
    } finally {
      accountInFlight.delete(userId);
    }
  })());
}

async function loginWithCookie(ctx, userId, tier, cookieText) {
  const { prefix } = ctx;
  if (!canUseCapcutRender(tier)) return premiumGate(ctx, 'Login/render CapCut');
  if (ctx.isGroup) {
    await sendTo(ctx, ctx.jid,
      `🔒 Login cookie CapCut hanya bisa di chat pribadi bot, demi keamanan akunmu. Jangan pernah mengirim cookie di grup. Chat bot secara pribadi: ${prefix}capcut login cookie <cookie>`);
    return;
  }
  if (!cookieText) {
    await sendTo(ctx, ctx.jid,
      `👉🏻 *Contoh*: ${prefix}capcut login cookie <cookie>\nTempel cookie string akun CapCut-mu. Cookie adalah kunci akun: jangan bagikan ke siapa pun dan hapus pesan cookie setelah login. Alternatif tanpa cookie: ${prefix}capcut login (akun temp mail otomatis).`);
    return;
  }
  try { ctx.sessions.assertConfigured('login CapCut'); }
  catch (error) { await sendTo(ctx, ctx.jid, `❌ ${error.message}`); return; }
  const api = apiOf(ctx);
  let cookies;
  try { cookies = await api.capcutParseCookies(cookieText); }
  catch (error) { await sendTo(ctx, ctx.jid, `❌ Cookie tidak terbaca: ${error.message}`); return; }
  if (!cookies) {
    await sendTo(ctx, ctx.jid, '❌ Cookie CapCut tidak valid/kosong. Ekspor ulang cookie capcut.com (sudah login) lalu coba lagi.');
    return;
  }
  let accountInfo = null;
  try { accountInfo = await api.capcutAccount(cookies); }
  catch (error) {
    console.error('[lite] capcut verifikasi cookie gagal:', error.message);
    await sendTo(ctx, ctx.jid,
      `❌ Cookie itu tidak terverifikasi login ke CapCut: ${error.message} Sesi lama (kalau ada) tidak diubah.`);
    return;
  }
  let workspaceId = null;
  let spaceId = null;
  try {
    const workspace = await api.capcutWorkspace(cookies);
    workspaceId = workspace?.workspaceId || null;
    spaceId = workspace?.spaceId || null;
  } catch (error) { console.error('[lite] capcut workspace gagal:', error.message); }
  const email = accountInfo?.email || null;
  try {
    saveAccount(ctx, userId, {
      cookies, email, method: 'cookie', workspaceId, spaceId,
      userId: accountInfo?.userId || null, name: accountInfo?.name || null,
      createdAt: nowOf(ctx),
    });
  } catch (error) { await sendTo(ctx, ctx.jid, `❌ ${error.message}`); return; }
  await sendTo(ctx, ctx.jid, [
    '✅ Login CapCut berhasil, cookie tersimpan terenkripsi untuk akunmu. Segera hapus pesan berisi cookie tadi.',
    email ? `📧 Email: ${maskEmail(email)}` : '',
    `▶️ Render template gratis: ${prefix}capcut render <id/url>`,
  ].filter(Boolean).join('\n'));
}

async function accountStatus(ctx, userId, tier) {
  const { prefix } = ctx;
  const status = ctx.sessions.status('capcut', userId);
  const meta = capcutMeta(ctx, userId);
  if (!status.loggedIn) {
    await sendTo(ctx, ctx.jid, [
      '👤 Kamu belum login CapCut.',
      canUseCapcutRender(tier)
        ? `Buat akun otomatis: ${prefix}capcut login\nAtau cookie sendiri (chat pribadi): ${prefix}capcut login cookie <cookie>`
        : `Render/login CapCut khusus premium — beli di ${prefix}buyprem.`,
    ].join('\n'));
    return;
  }
  const lines = [
    '👤 *Akun CapCut kamu*',
    `Metode: ${meta.method === 'temp-mail' ? 'temp mail otomatis' : 'cookie akun sendiri'}`,
    meta.maskedEmail ? `📧 Email: ${meta.maskedEmail}` : '',
    status.since ? `Login sejak: ${new Date(status.since).toLocaleString('id-ID', { timeZone: 'Asia/Pontianak' })}` : '',
    canUseCapcutRender(tier)
      ? `▶️ Render: ${prefix}capcut render <id/url>`
      : `👑 Premium kamu tidak aktif; render terkunci. Perpanjang di ${prefix}buyprem.`,
    `Buat ulang akun: ${prefix}capcut recreate • Logout: ${prefix}capcut logout`,
  ].filter(Boolean);
  try {
    const account = loadAccount(ctx, userId);
    if (account?.name) lines.splice(2, 0, `Nama: ${account.name}`);
    const info = account ? await apiOf(ctx).capcutAccount(account.cookies) : null;
    if (info?.name && info.name !== account?.name) lines.splice(2, 0, `Nama: ${info.name}`);
  } catch (error) {
    console.error('[lite] capcut status akun gagal:', error.message);
    lines.push(`⚠️ Sesi tersimpan tidak terverifikasi saat ini (${error.message}). Bila render gagal, buat ulang: ${prefix}capcut recreate`);
  }
  await sendTo(ctx, ctx.jid, lines.join('\n'));
}

async function logout(ctx, userId) {
  const lastCreateAt = capcutMeta(ctx, userId).lastCreateAt;
  const had = ctx.sessions.del('capcut', userId)
    || Boolean(capcutMeta(ctx, userId).method);
  // Cooldown buat akun tidak boleh ter-reset oleh logout.
  ctx.state.set(metaKey(userId), { lastCreateAt });
  await sendTo(ctx, ctx.jid, had
    ? `✅ Logout CapCut berhasil; sesi terenkripsi dihapus dari bot. Login lagi: ${ctx.prefix}capcut login`
    : 'Kamu memang belum login CapCut.');
}

// --- Search/detail/download/stalk/legacy (semua user) -------------------
async function withSearchLimit(ctx, tier, feature, work) {
  const reservation = await reserveLimit(ctx, tier, CAPCUT_SEARCH_LIMIT_COST, feature);
  if (!reservation) return null;
  try { return await work(); }
  catch (error) { await reservation.refund(); throw error; }
}
async function searchTemplates(ctx, tier, query) {
  const { prefix } = ctx;
  if (!query) { await sendTo(ctx, ctx.jid, `👉🏻 *Contoh*: ${prefix}capcut cari jj foto`); return; }
  try {
    await withSearchLimit(ctx, tier, 'cari template CapCut', async () => {
      const { results } = await apiOf(ctx).capcutSearch(query);
      if (!results?.length) {
        await sendTo(ctx, ctx.jid, `❌ Tidak ada template CapCut untuk “${query}”.`);
        return;
      }
      const text = formatCapcutSearch(results, prefix, query);
      try {
        await ctx.ui.sendList(ctx.client, ctx.jid, {
          text,
          footer: 'Render khusus premium, download gratis semua user',
          buttonTitle: 'Pilih template',
          sections: [{
            title: truncate(query, 24),
            rows: results.slice(0, 10).map((item) => ({
              title: truncate(item.title || 'Tanpa judul', 24),
              description: truncate([
                capcutStatusLabel(item), creatorName(item) || '',
                formatCapcutDuration(item.durationMs) || '',
                fmtCount(item.uses) ? `${fmtCount(item.uses)} dipakai` : '',
              ].filter(Boolean).join(' • '), 72),
              id: `${prefix}capcut detail ${item.id}`,
            })),
          }],
        });
      } catch { await sendTo(ctx, ctx.jid, text); }
    });
  } catch (error) {
    console.error('[lite] capcut search gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ Gagal mencari template CapCut: ${error.message} Limit tidak terpotong.`);
  }
}
async function detailTemplate(ctx, input) {
  const { prefix } = ctx;
  if (!input) { await sendTo(ctx, ctx.jid, `👉🏻 *Contoh*: ${prefix}capcut detail <id/url template>`); return; }
  try {
    const detail = await apiOf(ctx).capcutDetail(input);
    if (!detail?.id) { await sendTo(ctx, ctx.jid, '❌ Template tidak ditemukan. Cek id/url-nya.'); return; }
    const buttons = [];
    if (!isCapcutPro(detail)) {
      if (capcutPhotoSlots(detail) !== 0) {
        buttons.push({ text: '▶️ Render (premium)', id: `${prefix}capcut render ${detail.id}` });
      }
      buttons.push({ text: '⬇️ Download', id: `${prefix}capcut download ${detail.id}` });
    }
    const creatorId = creatorIdOf(detail);
    if (creatorId) buttons.push({ text: '🕵️ Stalk creator', id: `${prefix}capcut stalk ${creatorId}` });
    const text = formatCapcutDetail(detail, prefix);
    try {
      await ctx.ui.sendCard(ctx.client, ctx.jid, {
        title: '🎬 Template CapCut', body: text, footer: 'CapCut template',
        thumbnailUrl: detail.cover, net: ctx.net, buttons,
      });
    } catch { await sendTo(ctx, ctx.jid, text); }
  } catch (error) {
    console.error('[lite] capcut detail gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ Gagal membaca detail template: ${error.message}`);
  }
}
async function sendTemplateVideo(ctx, data) {
  assertCapcutMediaUrl(data.downloadUrl);
  const spool = await ctx.net.spool(data.downloadUrl, {
    ext: '.mp4', maxBytes: RESULT_MAX_BYTES, timeoutMs: 60_000,
    headers: { accept: 'video/mp4,*/*' },
    validateRedirect: (target) => { assertCapcutMediaUrl(target.href); },
  });
  try {
    const head = readHead(spool.path, 16);
    const isMp4 = head.length > 8 && head.toString('latin1', 4, 8) === 'ftyp';
    if (!isMp4 && !/^video\//.test(spool.contentType || '')) {
      throw new Error('hasil download bukan video');
    }
    const caption = `🎬 *${data.title || 'Template CapCut'}*`
      + (data.duration ? `\n⏱️ ${formatCapcutDuration(data.duration * 1000) || `${data.duration} detik`}` : '');
    await ctx.ui.sendMedia(ctx.client, ctx.jid, {
      type: 'video', media: spool.path, mimetype: 'video/mp4', caption,
    });
  } finally { spool.cleanup(); }
}
async function downloadTemplate(ctx, tier, input) {
  const { prefix } = ctx;
  if (!input) { await sendTo(ctx, ctx.jid, `👉🏻 *Contoh*: ${prefix}capcut download <id/url template>`); return; }
  try {
    await withSearchLimit(ctx, tier, 'download template CapCut', async () => {
      const data = await apiOf(ctx).capcutDownloadNoWatermark(input);
      if (!data?.downloadUrl) throw new Error('URL download tidak ditemukan.');
      await sendTemplateVideo(ctx, data);
    });
  } catch (error) {
    if (error?.code === 'CAPCUT_PREMIUM_TEMPLATE') {
      await sendTo(ctx, ctx.jid,
        `👑 Template itu *Pro* — tidak bisa di-download/render lewat bot (akun bot bukan Pro). Cari template gratis: ${prefix}capcut cari <kata> Limit tidak terpotong.`);
      return;
    }
    console.error('[lite] capcut download gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ Gagal download template CapCut: ${error.message} Limit tidak terpotong.`);
  }
}
async function legacyDownload(ctx, tier, url) {
  if (!url || !/capcut\.com/i.test(url)) { await sendTo(ctx, ctx.jid, usage(ctx.prefix)); return; }
  try {
    await withSearchLimit(ctx, tier, 'download CapCut', async () => {
      const api = apiOf(ctx);
      const preview = await api.capcut(url);
      // Gate gratis final sama seperti download: legacy tidak boleh
      // menjadi jalan belakang template Pro.
      const data = await api.capcutDownloadNoWatermark(preview.id);
      await sendTemplateVideo(ctx, { ...data, title: data.title || preview.title });
    });
  } catch (error) {
    console.error('[lite] capcut legacy gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ ${error.message} Limit tidak terpotong.`);
  }
}
async function stalkCreator(ctx, tier, input) {
  const { prefix } = ctx;
  if (!input) {
    await sendTo(ctx, ctx.jid, `👉🏻 *Contoh*: ${prefix}capcut stalk <creatorId> (dari ${prefix}capcut detail <id>)`);
    return;
  }
  try {
    await withSearchLimit(ctx, tier, 'stalk creator CapCut', async () => {
      const data = await apiOf(ctx).capcutStalkCreator(input);
      if (!data) { await sendTo(ctx, ctx.jid, '❌ Creator tidak ditemukan.'); return; }
      const lines = [
        `🕵️ *${data.name || data.username || 'Creator CapCut'}*${data.username ? ` (@${data.username})` : ''}`,
        [
          fmtCount(data.followers) && `👥 ${fmtCount(data.followers)} followers`,
          fmtCount(data.following) && `${fmtCount(data.following)} following`,
          fmtCount(data.likes) && `❤️ ${fmtCount(data.likes)} likes`,
          fmtCount(data.templates?.length) && `🎬 ${fmtCount(data.templates.length)} template`,
        ].filter(Boolean).join(' • '),
        data.id ? `🆔 ID: ${data.id}` : '',
      ].filter(Boolean);
      if (data.templates?.length) {
        lines.push('', '*Template creator:*');
        data.templates.slice(0, 10).forEach((item, index) => lines.push(templateLine(item, index, prefix)));
      }
      await sendTo(ctx, ctx.jid, lines.join('\n'));
    });
  } catch (error) {
    console.error('[lite] capcut stalk gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ Gagal stalk creator CapCut: ${error.message} Limit tidak terpotong.`);
  }
}

// --- Mulai sesi render ---------------------------------------------------
async function startRenderSession(ctx, userId, tier, input) {
  const { prefix } = ctx;
  if (!canUseCapcutRender(tier)) return premiumGate(ctx, 'Render CapCut');
  if (!input) {
    await sendTo(ctx, ctx.jid,
      `👉🏻 *Contoh*: ${prefix}capcut render <id/url template>\nCari template dulu: ${prefix}capcut cari <kata>`);
    return;
  }
  const existing = sessions.get(userId);
  if (existing) {
    await sendTo(ctx, ctx.jid,
      `Kamu masih punya sesi render CapCut aktif (${existing.state}). Selesaikan, atau batalkan dengan ${prefix}capcut batal.`);
    return;
  }
  let account = null;
  try { account = loadAccount(ctx, userId); }
  catch (error) {
    if (error.code === 'SESSION_SECRET_MISSING') {
      await sendTo(ctx, ctx.jid,
        '❌ sessionSecret belum diatur owner (env SESSION_SECRET / config.json, string acak minimal 32 karakter), jadi akun CapCut tidak bisa disimpan dengan aman. Minta owner mengaturnya.');
    } else {
      await sendTo(ctx, ctx.jid, `❌ Sesi CapCut tersimpan tidak dapat dibaca. Buat ulang akun: ${prefix}capcut recreate`);
    }
    return;
  }
  if (!account) {
    const text = [
      '🔐 *Belum ada akun CapCut untuk render.*',
      'Bot bisa membuatkan akun otomatis (temp mail) khusus untukmu, atau kamu login pakai cookie akun sendiri di chat pribadi.', '',
      `Buat akun otomatis: ${prefix}capcut login`,
      `Cookie sendiri (chat pribadi): ${prefix}capcut login cookie <cookie>`,
    ].join('\n');
    try {
      await ctx.ui.sendButtons(ctx.client, ctx.jid, {
        text, footer: 'Khusus premium',
        buttons: [
          { text: '🔐 Buat akun otomatis', id: `${prefix}capcut login` },
          { text: '🔎 Cari template', id: `${prefix}capcut cari jj` },
        ],
      });
    } catch { await sendTo(ctx, ctx.jid, text); }
    return;
  }
  const reservation = await reserveLimit(ctx, tier, CAPCUT_RENDER_LIMIT_COST, 'render CapCut');
  if (!reservation) return;
  let detail;
  try {
    detail = await apiOf(ctx).capcutDetail(input);
  } catch (error) {
    await reservation.refund();
    console.error('[lite] capcut detail render gagal:', error.message);
    await sendTo(ctx, ctx.jid, `❌ Gagal membaca template: ${error.message} Limit tidak terpotong.`);
    return;
  }
  if (!detail?.id) {
    await reservation.refund();
    await sendTo(ctx, ctx.jid,
      `❌ Template tidak ditemukan. Cek id/url-nya, atau cari lewat ${prefix}capcut cari <kata>. Limit tidak terpotong.`);
    return;
  }
  if (isCapcutPro(detail)) {
    await reservation.refund();
    await sendTo(ctx, ctx.jid, [
      `👑 Template *${detail.title || detail.id}* adalah template *Pro* — ditolak sebelum kumpul foto karena akun render bot bukan Pro.`,
      `Cari template gratis: ${prefix}capcut cari <kata>`,
      'Limit tidak terpotong.',
    ].join('\n'));
    return;
  }
  // Slot foto harus pasti >= 1 SEBELUM kumpul foto (semua jalur masuk
  // sesi lewat sini: .capcut render, tombol detail, .tviral match).
  // Detail anonim tidak tahu slot -> verifikasi ke plane render SG
  // dengan akun user; tetap tidak pasti/0 -> tolak jujur + refund,
  // jangan kumpul foto yang ujungnya ditolak render.
  if (capcutPhotoSlots(detail) == null) {
    try {
      const verified = await apiOf(ctx).capcutTemplateSlots(account.cookies, detail.id);
      detail = {
        ...detail,
        photoSlots: verified.photoSlots, videoSlots: verified.videoSlots,
        textSlots: verified.textSlots, free: verified.free, premium: verified.premium,
      };
    } catch (error) {
      await reservation.refund();
      console.error('[lite] capcut verifikasi slot gagal:', error.message);
      await sendTo(ctx, ctx.jid,
        `❌ Slot foto template *${detail.title || detail.id}* tidak dapat dipastikan dari metadata CapCut (${error.message}), jadi sesi render tidak dimulai. Coba lagi sebentar atau pilih template lain: ${prefix}capcut cari <kata>. Limit tidak terpotong.`);
      return;
    }
  }
  if (!capcutPhotoSlots(detail)) {
    await reservation.refund();
    await sendTo(ctx, ctx.jid, [
      `🚫 Template *${detail.title || detail.id}* tidak punya slot foto yang bisa diganti${capcutPhotoSlots(detail) == null ? ' yang dapat dipastikan' : ''}, jadi render foto tidak bisa dimulai — ditolak sebelum kumpul foto.`,
      `Cari template lain: ${prefix}capcut cari <kata>`,
      'Limit tidak terpotong.',
    ].join('\n'));
    return;
  }
  const session = {
    userId, chat: ctx.jid, ctx, prefix, tier,
    config: capcutConfig(ctx.config.capcut),
    state: 'collecting', templateId: String(detail.id), detail,
    photos: [], taskId: null, queuedAt: null, photoMode: 'normal',
    refundLimit: reservation.refund, charged: reservation.charged,
    timer: null, expiresAt: 0, jobId: null, progress: null, lastProgress: '',
  };
  sessions.set(userId, session);
  try {
    const job = ctx.jobs.create({
      type: 'capcut-render', chatJid: ctx.jid, sender: userId,
      payload: jobPayload(session), limitReserved: reservation.charged,
    });
    session.jobId = job.id;
  } catch (error) { console.error('[lite] capcut job create gagal:', error.message); }
  armExpiry(session);
  await promptPhotos(session);
}
async function confirmRender(session) {
  if (!session.photos.length) {
    await sendTo(session.ctx, session.chat, 'Kirim minimal 1 foto dulu, baru ketik *gas*.');
    return;
  }
  await queueRender(session);
}

// --- Recovery lintas restart ---------------------------------------------
export async function recoverCapcutJobs(ctx) {
  const jobs = ctx.jobs?.list().filter((job) => job.type === 'capcut-render') || [];
  let recovered = 0;
  for (const job of jobs) {
    if (sessions.has(job.sender) || recoveryAttempted.has(job.id)) continue;
    recoveryAttempted.add(job.id);
    try {
      await resumeJob(job, ctx);
      recovered += 1;
    } catch (error) {
      console.error('[lite] capcut recovery gagal:', error.message);
      try { ctx.jobs.complete(job.id); } catch { /* abaikan */ }
      if (job.limitReserved > 0) {
        await ctx.db.users.inc(job.sender, 'limit', job.limitReserved).catch(() => {});
      }
      await ctx.client.message.send(job.chatJid,
        `❌ Sesi render CapCut tidak bisa dilanjutkan setelah bot restart: ${error.message}`
        + (job.limitReserved > 0 ? ' Limit dikembalikan.' : '')).catch(() => {});
    }
  }
  return recovered;
}
async function resumeJob(job, ctx) {
  const payload = job.payload || {};
  if (sessions.has(job.sender)) throw new Error('sesi render CapCut lain sedang aktif untuk pengguna ini');
  if (!payload.templateId || !payload.detail) throw new Error('data sesi render CapCut tidak lengkap');
  const photoUrls = Array.isArray(payload.photoUrls) ? payload.photoUrls : [];
  const phase = payload.phase || 'collecting';
  if (phase !== 'rendering' && ((payload.photoLocal || 0) > 0 || photoUrls.some((url) => !url))) {
    throw new Error('foto sesi render belum sempat ter-upload sebelum bot restart, jadi sesi dibatalkan');
  }
  const charged = Number(job.limitReserved) || 0;
  const session = {
    userId: job.sender, chat: job.chatJid, ctx,
    prefix: payload.prefix || ctx.prefix || '.',
    tier: ['owner', 'partner', 'premium'].includes(payload.tier) ? payload.tier : 'premium',
    config: capcutConfig(ctx.config.capcut),
    state: phase,
    templateId: String(payload.templateId),
    detail: { ...payload.detail, creator: payload.detail.creator || null },
    photos: photoUrls.filter(Boolean).map((url, index) => ({
      path: null, cleanup: null, url,
      filename: `foto-${index + 1}.jpg`, mimetype: 'image/jpeg',
      sizeBytes: CAPCUT_MAX_PHOTO_BYTES,
    })),
    taskId: payload.taskId || null,
    photoMode: normalizePhotoFitMode(payload.photoMode) || 'normal',
    queuedAt: Number.isFinite(payload.queuedAt) ? payload.queuedAt : (job.createdAt || null),
    charged,
    refundLimit: charged > 0
      ? async () => { await ctx.db.users.inc(job.sender, 'limit', charged); }
      : null,
    timer: null, expiresAt: 0, jobId: job.id,
    progress: null, lastProgress: '',
  };
  sessions.set(session.userId, session);
  try {
    if (phase === 'collecting') {
      await sendTo(ctx, session.chat,
        `🔄 Bot sempat restart; sesi render CapCut *${session.detail.title || ''}* dilanjutkan. Foto ter-upload: ${session.photos.length}/${sessionNeeded(session.detail)}. Kirim foto lagi atau ketik *gas*.`);
      armExpiry(session);
      await promptPhotos(session);
    } else if (phase === 'queued' || phase === 'rendering') {
      if (!session.taskId && !session.photos.length) {
        throw new Error('foto render tidak ditemukan di catatan pemulihan');
      }
      await sendTo(ctx, session.chat, session.taskId
        ? `🔄 Bot sempat restart; render CapCut *${session.detail.title || ''}* dilanjutkan dari task yang sama, hasil tetap dikirim ke chat ini.`
        : `🔄 Bot sempat restart; render CapCut *${session.detail.title || ''}* masuk lagi ke antrean sesuai prioritas dan waktu masuk awal, posisi ditampilkan di pesan berikutnya.`);
      session.state = 'collecting'; // queueRender yang menentukan antre/jalan
      await queueRender(session, { recovered: true, resumeTask: Boolean(session.taskId) });
    } else {
      throw new Error(`fase sesi render CapCut tidak dikenal (${phase})`);
    }
  } catch (error) {
    if (sessions.get(session.userId) === session) sessions.delete(session.userId);
    session.jobId = null; // pemanggil yang refund + hapus job
    session.refundLimit = null;
    throw error;
  }
  return session;
}

// --- Plugin ---------------------------------------------------------------
async function run(ctx) {
  const { prefix, command } = ctx;
  const userId = learnUserId(ctx);
  const { sub, rest } = parseCapcutCommand(ctx.text, command);
  // Recovery malas: job lama tanpa sesi aktif dilanjutkan saat command
  // pertama (boot juga memicu recovery bila koneksi terbuka).
  if (!sessions.has(userId)
    && ctx.jobs?.list().some((job) => job.type === 'capcut-render' && !recoveryAttempted.has(job.id))) {
    await recoverCapcutJobs(ctx);
  }
  const existing = sessions.get(userId);
  if (existing) existing.ctx = ctx;
  const { tier } = await tierOf(ctx, userId);

  if (['help', 'bantuan', 'menu'].includes(sub) || (!sub && !rest)) {
    await sendTo(ctx, ctx.jid, usage(prefix));
    return;
  }
  if (sub === 'cari' || sub === 'search') return searchTemplates(ctx, tier, rest);
  if (sub === 'detail') return detailTemplate(ctx, rest.split(/\s+/)[0]);
  if (sub === 'download' || sub === 'unduh') return downloadTemplate(ctx, tier, rest.split(/\s+/)[0]);
  if (sub === 'stalk') return stalkCreator(ctx, tier, rest.split(/\s+/)[0]);
  if (sub === 'login') {
    const [mode = ''] = rest.split(/\s+/).filter(Boolean);
    if (mode.toLowerCase() === 'cookie') {
      return loginWithCookie(ctx, userId, tier, rest.slice(mode.length).trim());
    }
    if (rest && !['otomatis', 'temp'].includes(mode.toLowerCase())) {
      await sendTo(ctx, ctx.jid,
        `👉🏻 *Contoh*:\n${prefix}capcut login — buat akun temp mail otomatis\n${prefix}capcut login cookie <cookie> — akun sendiri (chat pribadi saja)\nJangan kirim email/password akunmu ke bot.`);
      return;
    }
    if (!canUseCapcutRender(tier)) return premiumGate(ctx, 'Login/render CapCut');
    if (ctx.sessions.status('capcut', userId).loggedIn) {
      await sendTo(ctx, ctx.jid,
        `✅ Kamu sudah login CapCut. Lihat akun: ${prefix}capcut akun • buat ulang bila bermasalah: ${prefix}capcut recreate • logout: ${prefix}capcut logout`);
      return;
    }
    return createTempMailAccount(ctx, userId, tier);
  }
  if (sub === 'recreate' || sub === 'buat-ulang') return createTempMailAccount(ctx, userId, tier, { recreate: true });
  if (sub === 'akun' || sub === 'status-akun') return accountStatus(ctx, userId, tier);
  if (sub === 'logout') return logout(ctx, userId);
  if (sub === 'render') return startRenderSession(ctx, userId, tier, rest.split(/\s+/)[0]);
  if (sub === 'gas') {
    if (!existing) { await sendTo(ctx, ctx.jid, `Tidak ada sesi render CapCut aktif. Mulai dengan ${prefix}capcut render <id/url>.`); return; }
    if (existing.chat !== ctx.jid) { await sendTo(ctx, ctx.jid, 'Konfirmasi render dari chat yang sama dengan sesi dimulai.'); return; }
    if (existing.state !== 'collecting') { await sendTo(ctx, ctx.jid, 'Render sesi ini sudah antre/berjalan.'); return; }
    return confirmRender(existing);
  }
  if (sub === 'mode') {
    if (!existing || existing.chat !== ctx.jid) {
      await sendTo(ctx, ctx.jid,
        `Tidak ada sesi render CapCut aktif di chat ini. Mulai dengan ${prefix}capcut render <id/url>, lalu ketik *mode crop/fit/blur/normal*.`);
      return;
    }
    return setPhotoMode(existing, rest.split(/\s+/).filter(Boolean)[0]);
  }
  if (sub === 'add') {
    if (!existing || existing.state !== 'collecting' || existing.chat !== ctx.jid) {
      await sendTo(ctx, ctx.jid, 'Tidak ada sesi render CapCut yang menunggu foto di chat ini.');
      return;
    }
    return handleAdd(existing, ctx);
  }
  if (sub === 'batal' || sub === 'cancel') {
    if (!existing) { await sendTo(ctx, ctx.jid, 'Tidak ada sesi render CapCut aktif.'); return; }
    if (existing.state === 'rendering') {
      await sendTo(ctx, ctx.jid, 'Render sudah berjalan di CapCut dan tidak bisa dibatalkan dari sini; hasilnya tetap dikirim bila selesai.');
      return;
    }
    const queueIndex = renderQueue.indexOf(existing);
    if (queueIndex >= 0) renderQueue.splice(queueIndex, 1);
    closeSession(existing, { refundLimit: true });
    updateQueuePositions();
    await sendTo(ctx, ctx.jid, '❌ Sesi render CapCut dibatalkan. Limit dikembalikan.');
    return;
  }
  if (sub === 'status') {
    if (!existing) { await sendTo(ctx, ctx.jid, `Tidak ada sesi render CapCut aktif. Mulai dengan ${prefix}capcut render <id/url>.`); return; }
    const stateText = {
      collecting: `menunggu foto (${existing.photos.length}/${sessionNeeded(existing.detail)})`,
      queued: `antre render ke-${renderQueue.indexOf(existing) + 1} dari ${renderQueue.length}`,
      rendering: 'sedang render di CapCut',
    }[existing.state] || existing.state;
    await sendTo(ctx, ctx.jid,
      `🎬 Sesi render *${existing.detail?.title || existing.templateId}*: ${stateText}. Mode foto: *${PHOTO_FIT_LABELS[existing.photoMode || 'normal']}*.`
      + (existing.lastProgress ? `\n\n${existing.lastProgress}` : ''));
    return;
  }
  return legacyDownload(ctx, tier, rest.split(/\s+/)[0]);
}

// Hook pasif: foto langsung (album = pesan berurutan), add/gas/mode/batal
// — hanya pengirim bersesi collecting/queued di chat ini.
async function onMessage(ctx) {
  const userId = learnUserId(ctx);
  const session = sessions.get(userId);
  if (!session || session.chat !== ctx.jid) return;
  const body = String(ctx.text || '').trim().toLowerCase();
  if (body.startsWith(ctx.prefix)) return; // command ditangani run()
  session.ctx = ctx;
  const modeMatch = body.match(/^mode(?:\s+(\S+))?$/);
  if (modeMatch && ['collecting', 'queued'].includes(session.state)) {
    await setPhotoMode(session, modeMatch[1]);
    return;
  }
  if (session.state !== 'collecting') return;
  if (body === 'gas') { await confirmRender(session); return; }
  if (body === 'add') { await handleAdd(session, ctx); return; }
  if (body === 'batal') {
    closeSession(session, { refundLimit: true });
    await sendTo(ctx, ctx.jid, '❌ Sesi render CapCut dibatalkan. Limit dikembalikan.');
    return;
  }
  if (ctx.mediaOf(ctx.event?.message)) await acceptPhoto(session, ctx);
}

export default {
  commands: ['capcut', 'ccrender', 'cc'],
  category: 'maker',
  run,
  onMessage,
};
