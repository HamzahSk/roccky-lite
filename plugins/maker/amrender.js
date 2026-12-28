// commands: amrender, jjam
// category: maker
// description: render preset Alight Motion via GitHub Actions (antrean prioritas)
// hooks: message
// .amrender/.jjam lite (tahap 3, adaptasi roccky_bot): render preset
// Alight Motion di GitHub Actions repo rockyyrec/rockybot-tools,
// BUKAN di panel. Alur: link preset -> metadata via workflow inspect
// (cache per URL di state) -> kumpul foto/video per slot (kirim
// langsung/album berurutan, quote media lama + add, audio pengganti,
// mode foto crop/fit/blur/normal) -> konfirmasi tier (free 480p
// langsung, premium/partner pilih s.d. maxRes, owner +60fps) ->
// antrean prioritas global (premium lompat free, owner bypass) ->
// upload media ke uploader publik sementara -> dispatch workflow
// render -> progress satu pesan edit -> MP4 dikirim balik.
// Sesi tercatat job persisten (ctx.jobs, SQLite lokal): restart di
// tengah inspect/antre/render dilanjutkan dari run GitHub yang sama.
// Limit 1 manual saat sesi mulai, refund penuh batal/kedaluwarsa/
// gagal; partner/owner bebas. Token GITHUB_TOKEN belum diset =
// menolak jujur. Media user jadi publik sementara di host uploader
// agar runner bisa mengambilnya (dinyatakan di usage).
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  AmrenderError, amrenderConfig, createAmrenderClient,
  estimateRenderSeconds, validatePresetUrl,
} from '../../lib/net/scrapers/amrender.js';
import { catbox, quax, uguu } from '../../lib/net/scrapers/tools.js';
import {
  PHOTO_FIT_LABELS, PHOTO_FIT_MODES, fitPhotoFile,
  normalizePhotoFitMode, parsePhotoFitRatio,
} from '../../lib/media/photo-fit.js';
import { chargeLimit, learnUserId } from '../../lib/core/learn-shared.js';

const LIMIT_COST = 1;
const MAX_CACHE_ENTRIES = 200;
const MEDIA_MAX_BYTES = 16 * 1048576;

// --- Helper murni (dites) ---------------------------------------------
export function parseAmrenderArgs(text, config) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  let res = config.defaultRes;
  let resExplicit = false;
  const rest = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const match = token.match(/^--res(?:=(\d+))?$/i);
    if (match) {
      const value = match[1] || tokens[++i];
      if (!/^\d+$/.test(value || '')) {
        throw new AmrenderError('Nilai --res harus angka, mis. --res 720.', 'AMRENDER_BAD_RES');
      }
      res = Number(value);
      resExplicit = true;
    } else if (token.startsWith('--')) {
      throw new AmrenderError(`Opsi ${token} tidak dikenal. Gunakan --res 720 atau --res 1080.`, 'AMRENDER_BAD_OPTION');
    } else rest.push(token);
  }
  if (res < 320 || res > config.maxRes) {
    throw new AmrenderError(`Resolusi (tinggi output) harus 320–${config.maxRes}px.`, 'AMRENDER_BAD_RES');
  }
  return { res, resExplicit, rest };
}

export function resolutionOptions(tier, config) {
  if (tier === 'free') return [{ res: 480, fps: 30 }];
  const options = [480, 720, 1080]
    .filter((res) => res <= config.maxRes)
    .map((res) => ({ res, fps: 30 }));
  if (!options.length) options.push({ res: config.maxRes, fps: 30 });
  if (tier === 'owner') {
    for (const res of [720, 1080]) {
      if (res <= config.maxRes) options.push({ res, fps: 60 });
    }
  }
  return options;
}

export function parseResolutionChoice(text, options) {
  const value = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^\d+$/.test(value)) {
    const index = Number(value);
    if (index >= 1 && index <= options.length) return options[index - 1];
    return options.find((o) => o.res === index && o.fps === 30) || null;
  }
  const match = value.match(/^(\d{3,4})\s*(?:@|x|fps)?\s*(30|60)?(?:\s*fps)?$/);
  if (!match) return null;
  const res = Number(match[1]);
  const fps = Number(match[2] || 30);
  return options.find((o) => o.res === res && o.fps === fps) || null;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export const ratioOf = (width, height) => {
  if (!width || !height) return null;
  const d = gcd(width, height) || 1;
  return `${width / d}:${height / d}`;
};
const formatDuration = (ms) => {
  const s = Math.round((Number(ms) || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} menit ${s % 60} detik` : `${s} detik`;
};
const formatEstimate = (s) => (s >= 90 ? `±${Math.round(s / 60)} menit` : `±${s} detik`);
const formatSeconds = (ms) => `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(1)}s`;

// Kartu metadata sesi (gaya roccky_bot). Baris data tak diketahui
// tidak ditampilkan — bot tidak mengarang metadata preset.
export function formatSessionCard(session) {
  const { metadata, prefix } = session;
  const imageSlots = metadata.slots.filter((s) => s.type !== 'video').length;
  const videoSlots = metadata.slotCount - imageSlots;
  const slotKinds = [imageSlots && `${imageSlots} foto`, videoSlots && `${videoSlots} video`]
    .filter(Boolean).join(', ');
  const ratio = ratioOf(metadata.width, metadata.height);
  const ratios = metadata.ratios?.length ? metadata.ratios : (ratio ? [ratio] : []);
  const lines = [
    '⌜ ᴊᴊᴀᴍ - ᴘᴀsᴀɴɢ ᴍᴇᴅɪᴀ & ᴀᴜᴅɪᴏ ⌟',
    `> ◦  ᴘʀᴇsᴇᴛ : *${metadata.title}*${metadata.xmlFileName ? ` (${metadata.xmlFileName})` : ''}`,
    `> ◦  ʀᴇs / ᴅᴜʀᴀsɪ : ${metadata.width}x${metadata.height}${ratio ? ` (*${ratio}*)` : ''} | ${formatSeconds(metadata.durationMs)}`,
  ];
  if (ratios.length) lines.push(`> ◦  ʀᴀsɪᴏ ᴘʀᴇsᴇᴛ : ${ratios.length} rasio (${ratios.join(', ')})`);
  lines.push(`> ◦  sʟᴏᴛ ᴍᴇᴅɪᴀ : *${session.media.length}/${metadata.slotCount} terpasang* (${slotKinds})`);
  const ccAudio = [];
  if (metadata.cc) {
    ccAudio.push(`ᴄᴄ : ${metadata.cc.has
      ? `Ada${metadata.cc.layers ? ` (${metadata.cc.layers} layer CC${metadata.cc.coloring ? ' + Efek Coloring' : ''})` : ''}`
      : 'Tidak ada'}`);
  }
  if (typeof metadata.hasAudio === 'boolean') {
    ccAudio.push(`ᴀᴜᴅɪᴏ : ${session.audio ? 'Diganti punyamu' : metadata.hasAudio ? 'Ada' : 'Tidak ada'}`);
  } else if (session.audio) ccAudio.push('ᴀᴜᴅɪᴏ : Diganti punyamu');
  if (ccAudio.length) lines.push(`> ◦  ${ccAudio.join(' | ')}`);
  lines.push(`> ◦  ᴍᴏᴅᴇ ғᴏᴛᴏ : *${PHOTO_FIT_LABELS[normalizePhotoFitMode(session.photoMode) || 'normal']}*`);
  lines.push('⌞─────────────────⌟', '');
  const remaining = metadata.slotCount - session.media.length;
  lines.push('*Langkah selanjutnya:*');
  if (remaining > 0) {
    lines.push(`• Kirim *${remaining}* foto/video lagi ke chat ini (album sekaligus juga bisa), atau quote media lama lalu ketik *add*.`);
    lines.push('• Boleh lebih sedikit: slot sisa memakai media terakhir.');
  } else lines.push('• Media lengkap.');
  lines.push('• Kirim audio/VN/MP3 (atau quote audio lama + *add*) jika ingin ganti audio.');
  lines.push(`• Mode foto: ketik *mode crop* / *mode fit* / *mode blur* / *mode normal* (atau ${prefix}amrender mode) — video tidak diubah.`);
  lines.push(session.tier === 'free'
    ? `• Jika sudah semua, ketik *gas* — pengguna free terkunci di 480p, langsung render. Premium bisa memilih sampai ${session.config.maxRes}p.`
    : '• Jika sudah semua, ketik *gas* untuk memilih resolusi sebelum ekspor.');
  lines.push('', '*Urutan tampil di video* (media pertama yang kamu kirim tampil pertama):');
  metadata.slots.forEach((slot, index) => {
    lines.push(`${index + 1}. ${index < session.media.length ? '✅' : '⬜'} ${slot.type === 'video' ? 'video' : 'foto'}`
      + (Number.isFinite(slot.startMs) ? ` (tampil ${formatSeconds(slot.startMs)})` : ''));
  });
  if (metadata.creator) lines.push(`_Creator: ${metadata.creator}_`);
  lines.push('', '*Pilihan:*', '• Batal', `  ketik: *${prefix}jjam batal*`);
  return lines.join('\n');
}

// --- State modul: sesi + antrean global -------------------------------
const sessions = new Map(); // userId -> session (satu aktif per user)
const renderQueue = [];
const activeSessions = new Set();
let activeRenders = 0;
let queueSeq = 0;
let recoveryPumpTimer = null;
const background = new Set();
const track = (promise) => {
  background.add(promise);
  promise.finally(() => background.delete(promise)).catch(() => {});
  return promise;
};
export const whenAmrenderIdle = async () => {
  while (background.size) await Promise.allSettled([...background]);
};
// Untuk tes: reset state modul antar skenario.
export function _resetAmrenderForTest() {
  sessions.clear();
  renderQueue.length = 0;
  activeSessions.clear();
  activeRenders = 0;
  if (recoveryPumpTimer) clearTimeout(recoveryPumpTimer);
  recoveryPumpTimer = null;
}
export const _amrenderStateForTest = () => ({ sessions, renderQueue, activeRenders });

// Uploader publik catbox-first (bukti live lite: catbox > qu.ax >
// uguu), URL diverifikasi HTTPS + HEAD benar-benar file media.
async function defaultUpload(ctx, bytes, kind, mimetype) {
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' }[String(mimetype || '').split(';')[0]] || 'bin';
  let lastError;
  for (const upload of [catbox, quax, uguu]) {
    try {
      const url = new URL(await upload(bytes, { mime: mimetype, fileName: `${Date.now()}.${ext}` }));
      if (url.protocol !== 'https:') throw new Error('uploader mengembalikan URL non-HTTPS');
      const probe = await ctx.net.fetchBytes(url.href, {
        method: 'HEAD', timeoutMs: 15_000, maxBytes: 1024,
        headers: { referer: 'https://qu.ax/' },
      }).catch((error) => {
        // Sebagian host menolak HEAD; URL hasil upload tetap dipakai
        // bila bentuknya file langsung (bukan halaman viewer).
        if (/HTTP 405|HTTP 403/.test(error.message) && /\.(jpe?g|png|webp|mp4|mp3|ogg|m4a)$/i.test(url.pathname)) {
          return { contentType: kind === 'audio' ? 'audio/mpeg' : 'image/jpeg' };
        }
        throw error;
      });
      const type = probe.contentType || '';
      const accepted = kind === 'audio'
        ? /^(audio\/|application\/octet-stream)/ : /^(image|video)\//;
      if (!accepted.test(type)) throw new Error(`uploader mengembalikan bukan file media (${type || 'tanpa content-type'})`);
      return url.href;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('semua uploader gagal');
}

// Dependensi bisa disuntik tes lewat ctx.host.amrenderDeps.
const depsOf = (ctx) => ctx.host?.amrenderDeps || {};
const makeClient = (ctx, config) => (depsOf(ctx).makeClient
  ? depsOf(ctx).makeClient(config)
  : createAmrenderClient(config, {
    net: ctx.net,
    tmpDir: join(ctx.host.home, '.auth', 'tmp'),
    ...(depsOf(ctx).clientOpts || {}),
  }));
const uploadMedia = (ctx, bytes, kind, mimetype) => (depsOf(ctx).uploadMedia
  ? depsOf(ctx).uploadMedia(bytes, kind, mimetype)
  : defaultUpload(ctx, bytes, kind, mimetype));

const usage = (prefix, command, config) => [
  '🎬 *Render preset Alight Motion (JJ)*',
  '',
  `👉🏻 ${prefix + command} <url preset> [--res 720|1080]`,
  `Contoh: ${prefix + command} https://alight.link/xxxx`,
  '',
  'Bot mengecek preset, lalu kamu kirim foto/video sejumlah slotnya (langsung/album, atau quote media lama + ketik add). Kirim audio/VN/MP3 untuk mengganti audio preset.',
  `Mode foto (sebelum render): ketik mode crop / mode fit / mode blur / mode normal, atau ${prefix}amrender mode <mode>. Video tidak diubah.`,
  `Resolusi dipilih saat konfirmasi: free terkunci 480p, premium sampai ${config.maxRes}p, owner ada opsi fps 60. --res hanya preselect sesuai tier.`,
  `Render berjalan maks ${config.maxConcurrentRenders} bersamaan secara global di GitHub Actions; bila penuh kamu masuk antrean (posisi ditampilkan, premium diprioritaskan, owner tanpa antre).`,
  'Foto/video/audio yang kamu kirim di-upload sementara ke uploader publik agar bisa diambil mesin render.',
  '',
  `Subcommand: gas / ${prefix}amrender render (konfirmasi), ${prefix}amrender add (quote media), ${prefix}amrender mode <crop|fit|blur|normal>, ${prefix}amrender batal, ${prefix}amrender status`,
].join('\n');

const sendText = (session, text) => session.ctx.client.message.send(session.chat, text);
const sendActions = async (session, text) => {
  try {
    return await session.ctx.ui.sendButtons(session.ctx.client, session.chat, {
      text,
      footer: 'Render preset Alight Motion',
      buttons: [
        { text: '▶️ Render sekarang', id: `${session.prefix}amrender render` },
        { text: '🖼️ Mode foto', id: `${session.prefix}amrender mode` },
        { text: '❌ Batal', id: `${session.prefix}amrender batal` },
      ],
    });
  } catch { return sendText(session, text); }
};

// Satu pesan progres di-edit di tempat, throttle 12 dtk, teks sama
// dilewati; edit gagal tidak menggagalkan render.
function createProgress(session) {
  let inner = null;
  let lastText = '';
  let lastAt = 0;
  let pending = null;
  let timer = null;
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
      if (!force && Date.now() - lastAt < 12_000) {
        pending = text;
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            const next = pending;
            pending = null;
            if (next) void flush(next).catch(() => {});
          }, Math.max(0, 12_000 - (Date.now() - lastAt)));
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
      await flush(text).catch(() => { void sendText(session, text).catch(() => {}); });
    },
  };
}

const stageLabel = (progress) => {
  if (progress.phase === 'dispatch') return 'Menghubungi GitHub';
  if (progress.phase === 'queued') return 'Antre di GitHub';
  const step = progress.currentStep || '';
  if (/install ffmpeg/i.test(step)) return 'Install mesin render (headless)';
  if (/install dependensi|setup mesin/i.test(step)) return 'Siapkan mesin render';
  if (/inspect preset/i.test(step)) return 'Cek preset';
  if (/unduh media/i.test(step)) return 'Unduh media pengisi slot';
  if (/render mp4/i.test(step)) return 'Render video';
  if (/upload hasil/i.test(step)) return 'Upload hasil';
  if (/unduh hasil/i.test(step)) return 'Unduh hasil dari GitHub';
  return step || 'Berjalan di GitHub';
};

const progressText = (session, progress, estimateSeconds) => {
  const elapsed = Math.round((progress.elapsedMs || 0) / 1000);
  const fraction = progress.totalSteps > 0
    ? progress.completedSteps / progress.totalSteps
    : Math.min(0.95, elapsed / Math.max(1, estimateSeconds));
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * 10);
  const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);
  const stepText = progress.totalSteps > 0
    ? ` step ${Math.min(progress.totalSteps, progress.completedSteps + (progress.currentStep ? 1 : 0))}/${progress.totalSteps}`
    : '';
  const remaining = Math.max(0, estimateSeconds - elapsed);
  return [
    `🎬 *${session.metadata?.title || 'Render Alight Motion'}*`,
    `Tahap: ${stageLabel(progress)}`
      + (session.photoMode && session.photoMode !== 'normal' ? ` • mode foto ${session.photoMode}` : ''),
    `${bar}${stepText}`,
    `Berjalan ${formatDuration(progress.elapsedMs || 0)}`
      + (remaining > 0 ? ` • estimasi sisa ${formatEstimate(remaining)}` : ' • hampir selesai'),
  ].join('\n');
};

// Job persisten: payload bebas rahasia, cukup untuk recovery.
function syncJob(session) {
  if (!session.jobId || !session.ctx.jobs) return;
  try {
    session.ctx.jobs.update(session.jobId, {
      phase: session.state,
      presetUrl: session.presetUrl,
      res: session.res,
      fps: session.fps || 30,
      resExplicit: session.resExplicit === true,
      tier: session.tier || 'free',
      queuedAt: session.queuedAt || null,
      audioUrl: session.audio?.url || null,
      audioLocal: Boolean(session.audio && !session.audio.url),
      prefix: session.prefix,
      photoMode: session.photoMode || 'normal',
      metadata: session.metadata || null,
      mediaUrls: session.media.map((m) => m.url || null),
      mediaKinds: session.media.map((m) => m.kind || null),
      mediaLocal: session.media.filter((m) => !m.url).length,
      inspectRequestId: session.inspectRequestId || null,
      inspectRunId: session.inspectRunId || null,
      inspectDispatchedAt: session.inspectDispatchedAt || null,
      renderRequestId: session.renderRequestId || null,
      renderRunId: session.renderRunId || null,
      renderDispatchedAt: session.renderDispatchedAt || null,
    });
  } catch (error) { console.error('[lite] amrender job sync gagal:', error.message); }
}

async function refund(session) {
  if (!session.refundLimit) return;
  const fn = session.refundLimit;
  session.refundLimit = null;
  await fn().catch(() => {});
}

function closeSession(session, { refundLimit = false } = {}) {
  if (session.timer) clearTimeout(session.timer);
  if (session.choiceTimer) clearTimeout(session.choiceTimer);
  session.timer = null;
  session.choiceTimer = null;
  if (sessions.get(session.userId) === session) sessions.delete(session.userId);
  for (const media of [...session.media, session.audio].filter(Boolean)) {
    media.cleanup?.();
  }
  if (refundLimit) void refund(session);
  if (session.jobId) {
    session.ctx.jobs?.complete(session.jobId);
    session.jobId = null;
  }
}

const expireSession = (session) => track((async () => {
  if (sessions.get(session.userId) !== session
    || !['collecting', 'choosing'].includes(session.state)) return;
  closeSession(session, { refundLimit: true });
  await sendText(session,
    `⏰ Sesi render *${session.metadata.title}* kedaluwarsa (media belum dikonfirmasi). Limit dikembalikan; mulai lagi dengan ${session.prefix}amrender <url preset>.`)
    .catch(() => {});
})());

const armExpiry = (session) => {
  if (session.timer) clearTimeout(session.timer);
  session.expiresAt = Date.now() + session.config.sessionTimeoutMs;
  session.timer = setTimeout(() => expireSession(session), session.config.sessionTimeoutMs);
  session.timer.unref?.();
};

const readCache = (ctx, url) => {
  const cache = ctx.state.get('amrender:presets', {});
  const entry = cache && typeof cache === 'object' ? cache[url] : null;
  if (!entry || !Number.isSafeInteger(entry.slotCount) || entry.slotCount < 1) return null;
  return entry;
};
const writeCache = (ctx, metadata) => {
  const cache = ctx.state.get('amrender:presets', {});
  const next = cache && typeof cache === 'object' ? { ...cache } : {};
  next[metadata.url] = { ...metadata, cachedAt: Date.now() };
  const entries = Object.entries(next);
  if (entries.length > MAX_CACHE_ENTRIES) {
    entries.sort((a, b) => (a[1]?.cachedAt || 0) - (b[1]?.cachedAt || 0));
    for (const [key] of entries.slice(0, entries.length - MAX_CACHE_ENTRIES)) delete next[key];
  }
  ctx.state.set('amrender:presets', next);
};

const promptMedia = (session) => sendActions(session, formatSessionCard(session));
const startCollecting = async (session) => {
  session.state = 'collecting';
  armExpiry(session);
  await promptMedia(session);
};

const inspectInBackground = (session, progress) => track((async () => {
  try {
    session.inspectRequestId ||= randomUUID();
    syncJob(session);
    const metadata = await makeClient(session.ctx, session.config).inspectPreset(session.presetUrl, {
      onProgress: (update) => progress.update(progressText(session, update, 60)),
      requestId: session.inspectRequestId,
      runId: session.inspectRunId || undefined,
      dispatchedAt: session.inspectDispatchedAt || undefined,
      onDispatch: async ({ dispatchedAt }) => {
        session.inspectDispatchedAt = dispatchedAt;
        syncJob(session);
      },
      onRunFound: async (runId) => {
        session.inspectRunId = runId;
        syncJob(session);
      },
    });
    if (sessions.get(session.userId) !== session) return; // dibatalkan
    writeCache(session.ctx, metadata);
    session.metadata = metadata;
    await progress.finish(`✅ Preset terbaca: *${metadata.title}* (${metadata.slotCount} slot).`);
    await startCollecting(session);
    syncJob(session);
  } catch (error) {
    if (sessions.get(session.userId) !== session) return;
    closeSession(session, { refundLimit: true });
    console.error('[lite] amrender inspect gagal:', error.message);
    await progress.finish(`❌ Gagal mengecek preset: ${error.message} Limit dikembalikan.`);
  }
})());

// --- Antrean prioritas global -----------------------------------------
const priorityRank = (session) => (session.tier === 'premium' ? 0 : 1);
const sortQueue = () => renderQueue.sort((a, b) => priorityRank(a) - priorityRank(b)
  || (a.queuedAt || 0) - (b.queuedAt || 0)
  || (a.queueSeq || 0) - (b.queueSeq || 0));

function queueWaitEstimateSeconds(session) {
  const index = renderQueue.indexOf(session);
  if (index < 0) return 0;
  const slots = Math.max(1, session.config.maxConcurrentRenders);
  let work = 0;
  for (const active of activeSessions) {
    if (active.bypassQueue) continue;
    const elapsed = (Date.now() - (active.renderStartedAt || Date.now())) / 1000;
    work += Math.max(0, (active.renderEstimateSeconds || 60) - elapsed);
  }
  for (const ahead of renderQueue.slice(0, index)) {
    work += estimateRenderSeconds(ahead.metadata?.durationMs, ahead.res, ahead.fps || 30);
  }
  return Math.ceil(work / slots);
}

const queueText = (session) => {
  const position = renderQueue.indexOf(session) + 1;
  const wait = queueWaitEstimateSeconds(session);
  return [
    `🎬 *${session.metadata?.title || 'Render Alight Motion'}*`,
    `⏳ Antrean render global: kamu *ke-${position} dari ${renderQueue.length}* `
      + `(slot ${activeRenders}/${session.config.maxConcurrentRenders} terpakai).`,
    wait > 0 ? `Estimasi mulai ${formatEstimate(wait)} lagi.` : 'Sebentar lagi mulai.',
    session.tier === 'premium'
      ? 'Jalur prioritas premium: kamu mendahului antrean free.'
      : 'Pengguna premium diprioritaskan; posisi bisa berubah bila ada premium masuk.',
    `Batalkan dengan ${session.prefix}jjam batal (limit kembali).`,
  ].join('\n');
};

const updateQueuePositions = () => {
  for (const queued of [...renderQueue]) void queued.progress?.update(queueText(queued));
};

const runRender = (session) => track((async () => {
  const { metadata } = session;
  const estimateSeconds = estimateRenderSeconds(metadata.durationMs, session.res, session.fps || 30);
  session.renderEstimateSeconds = estimateSeconds;
  session.renderStartedAt = Date.now();
  activeSessions.add(session);
  const progress = session.progress || createProgress(session);
  session.progress = progress;
  const startedAt = Date.now();
  let result = null;
  try {
    session.state = 'rendering';
    session.renderRequestId ||= randomUUID();
    syncJob(session);
    await progress.start(
      `🚀 Render *${metadata.title}* dimulai (tinggi ${session.res}px ${session.fps || 30}fps, ${session.media.length}/${metadata.slotCount} media${session.audio ? ', audio diganti' : ''}).\n`
      + `Tahap: Upload media\nEstimasi ${formatEstimate(estimateSeconds)}; progres diperbarui di pesan ini, hasil dikirim ke chat ini.`);
    // Mode foto diterapkan saat render mulai dari foto ASLI (URL asli
    // tetap di job; recovery memproses ulang, tidak dobel proses).
    // Run yang sudah ter-dispatch tidak diproses ulang.
    const photoMode = normalizePhotoFitMode(session.photoMode) || 'normal';
    const ratioKnown = photoMode === 'normal' || Boolean(parsePhotoFitRatio(metadata));
    session.photoFitNote = '';
    if (photoMode !== 'normal' && !ratioKnown) {
      session.photoFitNote = '⚠️ Rasio preset tidak terbaca, jadi mode foto tidak diterapkan; foto dikirim apa adanya.';
    }
    const mediaUrls = [];
    for (const [index, media] of session.media.entries()) {
      if (!media.url) {
        media.url = await uploadMedia(session.ctx, readFileSync(media.path), media.kind, media.mimetype);
        media.cleanup?.();
        media.path = null;
        syncJob(session);
      }
      let renderUrl = media.url;
      const isPhoto = media.kind === 'image'
        || (!media.kind && metadata.slots[index]?.type !== 'video');
      if (photoMode !== 'normal' && ratioKnown && isPhoto && !session.renderRunId) {
        let spool = null;
        let fitted = null;
        try {
          let inputPath = media.path;
          if (!inputPath) {
            spool = await session.ctx.net.spool(media.url, {
              maxBytes: MEDIA_MAX_BYTES, timeoutMs: 60_000,
            });
            inputPath = spool.path;
          }
          fitted = await (depsOf(session.ctx).fitPhotoFile || fitPhotoFile)(inputPath, {
            mode: photoMode, ratio: metadata, home: session.ctx.host.home,
          });
          renderUrl = await uploadMedia(session.ctx, readFileSync(fitted.path), 'image', 'image/jpeg');
        } catch (error) {
          console.error('[lite] amrender photo fit gagal:', error.message);
          session.photoFitNote = '⚠️ Sebagian foto gagal disesuaikan modenya; foto asli dipakai untuk slot itu.';
        } finally {
          spool?.cleanup();
          fitted?.cleanup();
        }
      }
      mediaUrls.push(renderUrl);
      await progress.update(
        `🎬 *${metadata.title}*\nTahap: Upload media ${index + 1}/${session.media.length}\n`
        + `Berjalan ${formatDuration(Date.now() - startedAt)} • estimasi sisa ${formatEstimate(Math.max(0, estimateSeconds - (Date.now() - startedAt) / 1000))}`);
    }
    if (session.audio && !session.audio.url) {
      session.audio.url = await uploadMedia(
        session.ctx, readFileSync(session.audio.path), 'audio', session.audio.mimetype);
      session.audio.cleanup?.();
      session.audio.path = null;
    }
    syncJob(session);
    result = await makeClient(session.ctx, session.config).renderPreset({
      presetUrl: session.presetUrl,
      mediaUrls,
      audioUrl: session.audio?.url || '',
      res: session.res,
      fps: session.fps || 30,
      requestId: session.renderRequestId,
      runId: session.renderRunId || undefined,
      dispatchedAt: session.renderDispatchedAt || undefined,
      onDispatch: async ({ dispatchedAt }) => {
        session.renderDispatchedAt = dispatchedAt;
        syncJob(session);
      },
      onRunFound: async (runId) => {
        session.renderRunId = runId;
        syncJob(session);
      },
      onProgress: (update) => progress.update(progressText(session, {
        ...update, elapsedMs: Date.now() - startedAt,
      }, estimateSeconds)),
    });
    const caption = `🎬 *${metadata.title}* selesai`
      + (result.render?.width ? `\n${result.render.width}×${result.render.height}` : '')
      + (result.render?.durationSec ? ` • ${result.render.durationSec} detik` : '')
      + (session.audio && result.render?.audioReplaced ? '\n🔊 Audio diganti punyamu.' : '')
      + (session.audio && !result.render?.audioReplaced
        ? `\n⚠️ Audio pengganti gagal dipasang${result.render?.audioNote ? ` (${result.render.audioNote})` : ''}; video dikirim dengan audio preset.` : '')
      + (session.photoFitNote ? `\n${session.photoFitNote}` : '');
    await progress.finish(`✅ Render *${metadata.title}* selesai dalam ${formatDuration(Date.now() - startedAt)}. Video dikirim di bawah ini.`);
    await session.ctx.ui.sendMedia(session.ctx.client, session.chat, {
      type: 'video', media: result.mp4.path, mimetype: 'video/mp4', caption,
      seconds: result.render?.durationSec || undefined,
      width: result.render?.width || undefined,
      height: result.render?.height || undefined,
    });
    closeSession(session);
  } catch (error) {
    closeSession(session, { refundLimit: true });
    console.error('[lite] amrender render gagal:', error.message);
    await progress.finish(`❌ Render gagal: ${error.message} Limit dikembalikan.`);
  } finally {
    result?.mp4?.cleanup();
    activeSessions.delete(session);
    if (!session.bypassQueue) activeRenders = Math.max(0, activeRenders - 1);
    pumpQueue();
  }
})());

function pumpQueue() {
  if (recoveryPumpTimer) return; // tunggu job antre pemulihan terdaftar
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

const scheduleRecoveryPump = () => {
  if (recoveryPumpTimer) return;
  recoveryPumpTimer = setTimeout(() => {
    recoveryPumpTimer = null;
    pumpQueue();
  }, 2000);
  recoveryPumpTimer.unref?.();
};

async function queueRender(session, { recovered = false, alreadyDispatched = false } = {}) {
  if (session.timer) clearTimeout(session.timer);
  if (session.choiceTimer) clearTimeout(session.choiceTimer);
  session.timer = null;
  session.choiceTimer = null;
  // Owner bypass tanpa memakan slot; render pemulihan yang sudah
  // ter-dispatch langsung di-polling lagi.
  if (session.tier === 'owner' || alreadyDispatched) {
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
  session.queuedAt ||= Date.now();
  session.queueSeq = ++queueSeq;
  renderQueue.push(session);
  sortQueue();
  syncJob(session);
  session.progress ||= createProgress(session);
  await session.progress.start(queueText(session));
  updateQueuePositions();
  if (recovered) scheduleRecoveryPump();
  else pumpQueue();
}

async function askResolution(session) {
  session.state = 'choosing';
  syncJob(session);
  const options = resolutionOptions(session.tier, session.config);
  const estimate = (o) => formatEstimate(
    estimateRenderSeconds(session.metadata.durationMs, o.res, o.fps));
  const text = [
    `🎬 *${session.metadata.title}* — pilih resolusi ekspor:`,
    ...options.map((o, i) => `${i + 1}. ${o.res}p${o.fps === 60 ? ' @60fps (owner)' : ''} — estimasi ${estimate(o)}`),
    '',
    'Balas nomornya (mis. 2) atau tulis resolusinya (mis. 720'
      + (session.tier === 'owner' ? ' / 1080@60' : '')
      + '). Pilihan ditunggu 2 menit; lewat itu kembali ke sesi.',
  ].join('\n');
  if (session.choiceTimer) clearTimeout(session.choiceTimer);
  session.choiceTimer = setTimeout(() => track((async () => {
    if (sessions.get(session.userId) !== session || session.state !== 'choosing') return;
    session.state = 'collecting';
    armExpiry(session);
    syncJob(session);
    await sendText(session, '⏰ Pilihan resolusi lewat waktu; sesi kembali menunggu media. Ketik *gas* lagi bila siap.')
      .catch(() => {});
  })()), 2 * 60 * 1000);
  session.choiceTimer.unref?.();
  try {
    return await session.ctx.ui.sendList(session.ctx.client, session.chat, {
      text,
      footer: session.metadata.title,
      buttonTitle: 'Pilih resolusi',
      sections: [{
        title: 'Resolusi ekspor',
        rows: options.map((o, i) => ({
          title: `${o.res}p${o.fps === 60 ? ' @60fps' : ''}`,
          description: `Estimasi ${estimate(o)}`,
          id: `${session.prefix}amrender ${i + 1}`,
        })),
      }],
    });
  } catch { return sendText(session, text); }
}

async function confirmRender(session, chosen = null) {
  if (chosen) {
    session.res = chosen.res;
    session.fps = chosen.fps;
    syncJob(session);
    return queueRender(session);
  }
  if (session.tier === 'free') {
    session.res = 480;
    session.fps = 30;
    syncJob(session);
    await sendText(session,
      `ℹ️ Pengguna free terkunci di *480p*, langsung render. Premium bisa memilih sampai ${session.config.maxRes}p.`);
    return queueRender(session);
  }
  if (session.resExplicit) return queueRender(session);
  return askResolution(session);
}

// --- Mode foto ---------------------------------------------------------
const photoModeText = (session) => [
  `🖼️ *Mode foto sesi ini: ${PHOTO_FIT_LABELS[session.photoMode || 'normal']}*`,
  '',
  '• *mode crop* — foto memenuhi frame preset, kelebihan dipotong tengah',
  '• *mode fit* — foto utuh, sisa ruang bar hitam',
  '• *mode blur* — foto utuh di tengah, latarnya foto yang sama diblur',
  '• *mode normal* — foto apa adanya (default)',
  '',
  'Video tidak diubah. Mode berlaku untuk semua foto sesi ini, termasuk yang sudah terkirim.',
].join('\n');

async function setPhotoMode(session, rawMode) {
  if (!rawMode) {
    const text = photoModeText(session);
    try {
      return await session.ctx.ui.sendList(session.ctx.client, session.chat, {
        text,
        footer: session.metadata?.title || 'Render Alight Motion',
        buttonTitle: 'Pilih mode foto',
        sections: [{
          title: 'Mode penyesuaian foto',
          rows: PHOTO_FIT_MODES.map((mode) => ({
            title: PHOTO_FIT_LABELS[mode],
            description: mode === (session.photoMode || 'normal') ? 'Mode aktif sekarang' : `Ketik mode ${mode}`,
            id: `${session.prefix}amrender mode ${mode}`,
          })),
        }],
      });
    } catch { return sendText(session, text); }
  }
  const mode = normalizePhotoFitMode(rawMode);
  if (!mode) {
    return sendText(session, `Mode foto tidak dikenal. Pilihan: ${PHOTO_FIT_MODES.join(', ')} — mis. ketik *mode blur*.`);
  }
  if (session.state === 'rendering') {
    return sendText(session, 'Render sudah berjalan, mode foto tidak bisa diganti lagi untuk sesi ini.');
  }
  if (mode !== 'normal' && session.metadata && !parsePhotoFitRatio(session.metadata)) {
    return sendText(session, '⚠️ Rasio preset ini tidak terbaca dari metadata, jadi mode crop/fit/blur tidak bisa diterapkan. Foto tetap dikirim apa adanya (mode normal).');
  }
  session.photoMode = mode;
  if (session.state === 'collecting' || session.state === 'choosing') armExpiry(session);
  syncJob(session);
  if (session.state === 'collecting' && session.metadata) {
    return sendActions(session, `🖼️ Mode foto: *${PHOTO_FIT_LABELS[mode]}*\n\n${formatSessionCard(session)}`);
  }
  return sendText(session, `🖼️ Mode foto sesi ini: *${PHOTO_FIT_LABELS[mode]}*`);
}

// --- Terima media ------------------------------------------------------
async function acceptMedia(session, ctx, { quotedOnly = false } = {}) {
  let media;
  try {
    media = await ctx.downloadMedia({ quotedOnly, maxBytes: MEDIA_MAX_BYTES });
  } catch (error) {
    console.error('[lite] amrender media download gagal:', error.message);
    await sendText(session, '❌ Media gagal diunduh bot (mungkin sudah kedaluwarsa di WhatsApp), kirim ulang ya.');
    return false;
  }
  if (!media) return false;
  const kind = media.kind === 'ptv' ? 'video' : media.kind;
  if (!['image', 'video', 'audio'].includes(kind)) {
    media.cleanup();
    await sendText(session, '❌ Media tidak dikenal. Kirim/quote foto, video, atau audio.');
    return false;
  }
  if (kind !== 'audio' && session.media.length >= session.metadata.slotCount) {
    media.cleanup();
    await sendText(session, `Slot sudah penuh (${session.metadata.slotCount}/${session.metadata.slotCount}). Ketik *gas* untuk mulai.`);
    return false;
  }
  let size = 0;
  try { size = statSync(media.path).size; } catch { /* di bawah */ }
  if (!size) {
    media.cleanup();
    await sendText(session, '❌ Media kosong/tidak terbaca, kirim ulang ya.');
    return false;
  }
  const entry = {
    path: media.path, cleanup: media.cleanup, url: null, kind,
    mimetype: media.mimetype
      || (kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/jpeg'),
  };
  try {
    entry.url = await uploadMedia(ctx, readFileSync(entry.path), kind, entry.mimetype);
    entry.cleanup?.();
    entry.path = null;
    entry.cleanup = null;
  } catch (error) {
    // Upload gagal: file lokal dipertahankan, di-upload ulang saat
    // render; recovery lintas restart akan jujur membatalkan sesi ini.
    console.error('[lite] amrender media upload gagal:', error.message);
  }
  if (kind === 'audio') {
    session.audio?.cleanup?.();
    session.audio = entry;
  } else session.media.push(entry);
  armExpiry(session);
  syncJob(session);
  if (kind === 'audio') {
    await sendText(session, `🔊 Audio pengganti terpasang.\n\n${formatSessionCard(session)}`);
  } else if (session.media.length >= session.metadata.slotCount) {
    await sendActions(session, `✅ Media lengkap.\n\n${formatSessionCard(session)}`);
  } else {
    await sendText(session, formatSessionCard(session));
  }
  return true;
}

async function handleAdd(session, ctx) {
  const { quoted } = ctx.quotedMessage();
  if (quoted && ctx.mediaOf(quoted)) return acceptMedia(session, ctx, { quotedOnly: true });
  if (quoted?.albumMessage) {
    await sendText(session, '❌ Album lama yang di-quote tidak bisa diambil isinya di lite. Kirim ulang medianya ke chat ini (album langsung diterima satu-satu), atau quote satu foto/video lalu ketik *add*.');
    return false;
  }
  await sendText(session, `Quote pesan foto/video/audio lama, lalu ketik *add* (atau ${session.prefix}amrender add).`);
  return false;
}

// --- Recovery lintas restart -------------------------------------------
export async function recoverAmrenderJobs(ctx) {
  const jobs = ctx.jobs?.list().filter((job) => job.type === 'amrender') || [];
  let recovered = 0;
  for (const job of jobs) {
    if (sessions.has(job.sender)) continue;
    try {
      await resumeJob(job, ctx);
      recovered += 1;
    } catch (error) {
      console.error('[lite] amrender recovery gagal:', error.message);
      ctx.jobs.complete(job.id);
      if (job.limitReserved > 0) {
        await ctx.db.users.inc(job.sender, 'limit', job.limitReserved).catch(() => {});
      }
      await ctx.client.message.send(job.chatJid,
        `❌ Sesi render Alight Motion tidak bisa dilanjutkan setelah bot restart: ${error.message}`
        + (job.limitReserved > 0 ? ' Limit dikembalikan.' : '')).catch(() => {});
    }
  }
  return recovered;
}

async function resumeJob(job, ctx) {
  const payload = job.payload || {};
  const config = amrenderConfig(ctx.config.amrender);
  if (!config.configured) throw new Error('fitur render belum diatur owner (GITHUB_TOKEN)');
  if ((payload.mediaLocal || 0) > 0 || payload.audioLocal) {
    throw new Error('media sesi render belum sempat ter-upload sebelum bot restart, jadi sesi dibatalkan');
  }
  if (!payload.presetUrl) throw new Error('data sesi render tidak lengkap');
  const mediaUrls = Array.isArray(payload.mediaUrls) ? payload.mediaUrls : [];
  const session = {
    userId: job.sender, chat: job.chatJid, ctx, config,
    presetUrl: payload.presetUrl,
    res: payload.res || config.defaultRes,
    fps: payload.fps || 30,
    resExplicit: payload.resExplicit === true,
    tier: ['owner', 'premium', 'free'].includes(payload.tier) ? payload.tier : 'free',
    prefix: payload.prefix || ctx.prefix || '.',
    state: payload.phase || 'inspecting',
    photoMode: normalizePhotoFitMode(payload.photoMode) || 'normal',
    media: mediaUrls.filter(Boolean).map((url, index) => ({
      path: null, cleanup: null, url,
      kind: Array.isArray(payload.mediaKinds) ? payload.mediaKinds[index] || null : null,
      mimetype: 'image/jpeg',
    })),
    audio: payload.audioUrl
      ? { path: null, cleanup: null, url: payload.audioUrl, kind: 'audio', mimetype: 'audio/mpeg' }
      : null,
    metadata: payload.metadata || null,
    refundLimit: job.limitReserved > 0
      ? async () => { await ctx.db.users.inc(job.sender, 'limit', job.limitReserved); }
      : null,
    timer: null, choiceTimer: null, expiresAt: 0, jobId: job.id,
    queuedAt: Number.isFinite(payload.queuedAt) ? payload.queuedAt : (job.createdAt || null),
    inspectRequestId: payload.inspectRequestId || null,
    inspectRunId: payload.inspectRunId || null,
    inspectDispatchedAt: payload.inspectDispatchedAt || null,
    renderRequestId: payload.renderRequestId || null,
    renderRunId: payload.renderRunId || null,
    renderDispatchedAt: payload.renderDispatchedAt || null,
  };
  sessions.set(session.userId, session);
  try {
    if (session.state === 'inspecting' || !session.metadata) {
      session.state = 'inspecting';
      const progress = createProgress(session);
      session.progress = progress;
      await progress.start('🔄 Bot sempat restart; pengecekan preset dilanjutkan dari titik terakhir…');
      inspectInBackground(session, progress);
    } else if (session.state === 'collecting' || session.state === 'choosing') {
      const wasChoosing = session.state === 'choosing';
      await sendText(session,
        `🔄 Bot sempat restart; sesi render *${session.metadata.title}* dilanjutkan. Media ter-upload: ${session.media.length}/${session.metadata.slotCount}. Kirim media lagi atau ketik *gas*.`);
      session.state = 'collecting';
      armExpiry(session);
      if (wasChoosing && session.media.length) await askResolution(session);
      else await promptMedia(session);
    } else if (session.state === 'queued' || session.state === 'rendering') {
      if (!session.media.length) throw new Error('media render tidak ditemukan di catatan pemulihan');
      const alreadyDispatched = Boolean(session.renderDispatchedAt || session.renderRunId);
      await sendText(session, alreadyDispatched
        ? `🔄 Bot sempat restart; render *${session.metadata.title}* dilanjutkan dari run GitHub yang sama, hasil tetap dikirim ke chat ini.`
        : `🔄 Bot sempat restart; render *${session.metadata.title}* masuk lagi ke antrean global sesuai prioritas dan waktu masuk awal, posisi ditampilkan di pesan berikutnya.`);
      session.state = 'collecting'; // queueRender menentukan antre/jalan
      await queueRender(session, { recovered: true, alreadyDispatched });
    } else {
      throw new Error(`fase sesi render tidak dikenal (${session.state})`);
    }
  } catch (error) {
    if (sessions.get(session.userId) === session) sessions.delete(session.userId);
    session.jobId = null; // pemanggil yang refund + hapus job
    session.refundLimit = null;
    throw error;
  }
}

// --- Plugin -------------------------------------------------------------
async function run(ctx) {
  const { client, jid, prefix, command } = ctx;
  const send = (text) => client.message.send(jid, text);
  const config = amrenderConfig(ctx.config.amrender);
  const userId = learnUserId(ctx);
  const sub = String(ctx.text || '').trim().split(/\s+/)[0]?.toLowerCase();
  const existing = sessions.get(userId);

  if (['batal', 'cancel'].includes(sub)) {
    if (!existing) { await send('Tidak ada sesi render aktif.'); return; }
    if (existing.state === 'rendering') {
      await send('Render sudah berjalan di GitHub dan tidak bisa dibatalkan dari sini; hasilnya tetap dikirim bila selesai.');
      return;
    }
    const queueIndex = renderQueue.indexOf(existing);
    if (queueIndex >= 0) renderQueue.splice(queueIndex, 1);
    closeSession(existing, { refundLimit: true });
    updateQueuePositions();
    await send('❌ Sesi render dibatalkan. Limit dikembalikan.');
    return;
  }
  if (sub === 'status') {
    if (!existing) {
      await send(`Tidak ada sesi render aktif. Mulai dengan ${prefix}amrender <url preset>.`);
      return;
    }
    const stateText = {
      inspecting: 'sedang mengecek preset',
      collecting: `menunggu media (${existing.media.length}/${existing.metadata.slotCount})`,
      choosing: 'menunggu pilihan resolusi',
      queued: `antre render global ke-${renderQueue.indexOf(existing) + 1} dari ${renderQueue.length}`,
      rendering: 'sedang render di GitHub',
    }[existing.state] || existing.state;
    await send(`🎬 Sesi render *${existing.metadata?.title || existing.presetUrl}*: ${stateText}. Mode foto: *${PHOTO_FIT_LABELS[existing.photoMode || 'normal']}*.`
      + (existing.lastProgress ? `\n\n${existing.lastProgress}` : ''));
    return;
  }
  if (sub === 'mode') {
    if (!existing || existing.chat !== jid) {
      await send(`Tidak ada sesi render aktif di chat ini. Mulai dengan ${prefix}amrender <url preset>, lalu ketik *mode crop/fit/blur/normal*.`);
      return;
    }
    existing.ctx = ctx;
    await setPhotoMode(existing, String(ctx.text || '').trim().split(/\s+/)[1]);
    return;
  }
  if (sub === 'add') {
    if (!existing || existing.state !== 'collecting' || existing.chat !== jid) {
      await send('Tidak ada sesi render yang menunggu media di chat ini.');
      return;
    }
    existing.ctx = ctx;
    await handleAdd(existing, ctx);
    return;
  }
  if (['render', 'konfirmasi', 'go', 'gas'].includes(sub)) {
    if (!existing) {
      await send(`Tidak ada sesi render aktif. Mulai dengan ${prefix}amrender <url preset>.`);
      return;
    }
    if (existing.chat !== jid) {
      await send('Konfirmasi render dari chat yang sama dengan sesi dimulai.');
      return;
    }
    if (existing.state === 'inspecting') { await send('Preset masih dicek, tunggu sebentar.'); return; }
    existing.ctx = ctx;
    if (existing.state === 'choosing') { await askResolution(existing); return; }
    if (existing.state !== 'collecting') { await send('Render sesi ini sudah berjalan/antre.'); return; }
    if (!existing.media.length) {
      await send('Kirim minimal 1 foto/video dulu, baru ketik *gas*.');
      return;
    }
    await confirmRender(existing);
    return;
  }
  if (existing?.state === 'choosing' && existing.chat === jid) {
    const chosen = parseResolutionChoice(ctx.text, resolutionOptions(existing.tier, existing.config));
    if (chosen) {
      existing.ctx = ctx;
      await confirmRender(existing, chosen);
      return;
    }
    await send('Pilihan tidak dikenal. Balas nomor resolusi dari daftar, mis. 2.');
    return;
  }

  if (!config.configured) {
    await send('⚠️ Fitur render Alight Motion belum diatur owner (env `GITHUB_TOKEN` izin Actions repo render belum diset). Hubungi owner bot.');
    return;
  }
  // Recovery malas: job lama tanpa sesi aktif (mis. koneksi terbuka
  // sebelum plugin termuat) dilanjutkan saat command pertama.
  if (!existing && ctx.jobs?.list().some((job) => job.type === 'amrender')) {
    await recoverAmrenderJobs(ctx);
    if (sessions.has(userId)) {
      await send(`Sesi render lamamu dilanjutkan. Cek ${prefix}amrender status.`);
      return;
    }
  }
  if (existing) {
    await send(`Kamu masih punya sesi render aktif (${existing.state}). Selesaikan, atau batalkan dengan ${prefix}amrender batal.`);
    return;
  }

  let parsed;
  try { parsed = parseAmrenderArgs(ctx.text, config); } catch (error) {
    await send(`❌ ${error.message}\n\n${usage(prefix, command, config)}`);
    return;
  }
  const { quoted } = ctx.quotedMessage();
  const quotedText = quoted?.extendedTextMessage?.text || quoted?.conversation || '';
  const urlCandidate = parsed.rest.find((token) => /^https?:\/\//i.test(token))
    || quotedText.match(/https?:\/\/\S+/)?.[0];
  if (!urlCandidate) { await send(usage(prefix, command, config)); return; }
  let presetUrl;
  try {
    presetUrl = validatePresetUrl(urlCandidate.replace(/[),.!?;]+$/, ''));
  } catch (error) {
    await send(`❌ ${error.message}\n\n${usage(prefix, command, config)}`);
    return;
  }

  const userDoc = await ctx.db.users.get(userId).catch(() => null);
  const isPartner = Boolean(userDoc?.partner);
  const tier = ctx.isOwner ? 'owner'
    : (isPartner || await ctx.isPremium()) ? 'premium' : 'free';
  let tierNotice = '';
  if (parsed.resExplicit && tier === 'free' && parsed.res !== 480) {
    tierNotice = `ℹ️ Pengguna free terkunci di *480p*; --res ${parsed.res} diturunkan ke 480. Premium bisa sampai ${config.maxRes}p.`;
    parsed.res = 480;
  }

  // Reservasi limit sebelum kerja async; partner/owner bebas.
  let refundLimit = null;
  if (!isPartner && !ctx.isOwner) {
    refundLimit = await chargeLimit(ctx, send, { label: 'Render Alight Motion', cost: LIMIT_COST });
    if (!refundLimit) return;
  }

  const session = {
    userId, chat: jid, ctx, config, presetUrl,
    res: parsed.res, fps: 30, resExplicit: parsed.resExplicit, tier, prefix,
    state: 'inspecting', media: [], audio: null, metadata: null,
    photoMode: 'normal', refundLimit, timer: null, choiceTimer: null, expiresAt: 0,
  };
  sessions.set(userId, session);
  try {
    const job = ctx.jobs.create({
      type: 'amrender', chatJid: jid, sender: userId,
      payload: {
        phase: session.state, presetUrl, res: session.res, fps: 30,
        resExplicit: session.resExplicit, tier, prefix, photoMode: session.photoMode,
      },
      limitReserved: refundLimit ? LIMIT_COST : 0,
    });
    session.jobId = job.id;
  } catch (error) { console.error('[lite] amrender job create gagal:', error.message); }
  if (tierNotice) await send(tierNotice);
  const cached = readCache(ctx, presetUrl);
  if (cached) {
    session.metadata = cached;
    await startCollecting(session);
    syncJob(session);
    return;
  }
  const progress = createProgress(session);
  session.progress = progress;
  await progress.start('🔍 Mengecek preset dulu (±1 menit)… Progresnya diperbarui di pesan ini.');
  inspectInBackground(session, progress);
}

// Hook pasif: media langsung (album = pesan berurutan), add/gas/mode,
// balasan pilihan resolusi. Hanya pengirim bersesi di chat ini.
async function onMessage(ctx) {
  const userId = learnUserId(ctx);
  const session = sessions.get(userId);
  if (!session || session.chat !== ctx.jid) return;
  const body = String(ctx.text || '').trim().toLowerCase();
  if (body.startsWith(ctx.prefix)) return; // command ditangani run()
  session.ctx = ctx;
  const modeMatch = body.match(/^mode(?:\s+(\S+))?$/);
  if (modeMatch && ['inspecting', 'collecting', 'choosing', 'queued'].includes(session.state)) {
    await setPhotoMode(session, modeMatch[1]);
    return;
  }
  if (session.state === 'choosing') {
    const chosen = parseResolutionChoice(body, resolutionOptions(session.tier, session.config));
    if (chosen) await confirmRender(session, chosen);
    return;
  }
  if (session.state !== 'collecting') return;
  if (body === 'gas') {
    if (!session.media.length) {
      await sendText(session, 'Kirim minimal 1 foto/video dulu, baru ketik *gas*.');
      return;
    }
    await confirmRender(session);
    return;
  }
  if (body === 'add') { await handleAdd(session, ctx); return; }
  if (ctx.mediaOf(ctx.event?.message)) await acceptMedia(session, ctx);
}

export default {
  commands: ['amrender', 'jjam'],
  category: 'maker',
  run,
  onMessage,
};
