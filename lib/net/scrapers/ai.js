// Scraper AI lite — port endpoint roccky_bot, diremap live 2026-12-28:
// - image-gen: plugins/ai/image-generation.js (nekolabs image.gen/*;
//   HF Space-nya tidur saat dicek: balas HTML spinner 206, bukan JSON)
// - suno: zenzxz ai/songgenlyrics MATI (NXDOMAIN) -> nexray ai/suno
//   GET ?prompt= (docs api.nexray.loc.cc/category/ai; hanya prompt,
//   jadi judul/lirik/tag digabung jadi satu prompt)
// - nanobanana: upload fallback catbox>qu.ax>uguu + faa nano-banana
//   (faa hidup tapi lambat: >20 dtk saat diprobe, timeout kode 60 dtk)
// - mindgrasp: lib/scrapers/mindgrasp.js (guest API, kuota 2x/tool/24 jam
//   per IP bot — error QUOTA jujur, tidak pernah mengarang hasil)
// - text-gen: lib/ai-gateway.js disederhanakan jadi OpenAI-compatible
//   chat/completions saja (apiType responses tidak diport).
// ctx.net lite hanya GET, jadi POST/PUT lewat boundedRequest di sini:
// timeout maks 60 dtk, cap body streaming, host privat ditolak, redirect
// manual maks 3x dicek ulang, tanpa userinfo. GET tetap lewat ctx.net /
// lib/net/apis.js agar guard host berlaku sama. Nol dependency.
import { apiJson, apiMedia, apiUrl, pickUrl } from '../apis.js';
import { providerDownError } from '../../core/errors.js';
import { uploadForProvider } from './tools.js';

export const AI_TIMEOUT_MS = 60_000;
const JSON_CAP = 2 * 1024 * 1024;

const isHttpUrl = (v) => {
  if (typeof v !== 'string') return false;
  try { return ['http:', 'https:'].includes(new URL(v.trim()).protocol); }
  catch { return false; }
};

function assertFetchable(raw, { allowLocalHttp = false, httpsOnly = false } = {}) {
  const url = new URL(raw);
  if (url.username || url.password) throw new Error('URL tidak boleh memuat kredensial');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (url.protocol === 'http:' && allowLocalHttp && local) return url;
  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) {
    throw new Error('URL harus https');
  }
  const priv = local || host.endsWith('.local') || /^127\./.test(host)
    || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '0.0.0.0';
  if (priv) throw new Error('host lokal/privat tidak diizinkan');
  return url;
}

// Fetch berbatas untuk POST/PUT. Return {status, headers, bytes,
// contentType} untuk semua status HTTP (pemanggil mengklasifikasi);
// lempar hanya untuk transport/timeout/cap/URL tidak aman.
export async function boundedRequest(rawUrl, {
  method = 'GET', headers, body, timeoutMs = AI_TIMEOUT_MS,
  maxBytes = JSON_CAP, fetchImpl, allowLocalHttp = false, httpsOnly = false,
} = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  let url = assertFetchable(rawUrl, { allowLocalHttp, httpsOnly });
  const timeout = Math.max(1, Math.min(AI_TIMEOUT_MS, timeoutMs));
  for (let hop = 0; hop <= 3; hop += 1) {
    const res = await doFetch(url, {
      method, headers, body, redirect: 'manual',
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      const next = assertFetchable(new URL(res.headers.get('location'), url).href,
        { allowLocalHttp, httpsOnly });
      if (url.protocol === 'https:' && next.protocol !== 'https:') {
        throw new Error('redirect https ke http ditolak');
      }
      url = next;
      continue;
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new Error('respons melebihi batas ukuran'), { code: 'TOO_LARGE' });
    }
    let bytes;
    if (res.body?.getReader) {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw Object.assign(new Error('respons melebihi batas ukuran'), { code: 'TOO_LARGE' });
        }
        chunks.push(value);
      }
      bytes = Buffer.concat(chunks, total);
    } else {
      bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > maxBytes) {
        throw Object.assign(new Error('respons melebihi batas ukuran'), { code: 'TOO_LARGE' });
      }
    }
    return {
      status: res.status, headers: res.headers, bytes,
      contentType: res.headers.get('content-type') || '',
    };
  }
  throw new Error('terlalu banyak redirect');
}

const parseJsonBytes = (bytes) => {
  const text = bytes.toString('utf8').trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
};

// --- AI image (nekolabs) ---------------------------------------------------
// Path model persis roccky_bot; newreality memakai nama command apa adanya.
export const IMAGE_MODELS = {
  animagine: 'animagine/xl-3.1',
  cartoony: 'cartoony-anime',
  dreamshaper: 'dreamshaper-xl',
  newreality: 'newreality',
};

// Return {url} bila provider memberi URL gambar, atau {spool} bila provider
// mengembalikan media biner langsung (apiJson melempar API_MEDIA).
export async function generateImage(net, command, prompt) {
  const path = `image.gen/${IMAGE_MODELS[command]}`;
  const params = { prompt, ratio: '16:9' };
  let data;
  try {
    data = await apiJson(net, 'nekolabs', path, params,
      { timeoutMs: AI_TIMEOUT_MS, maxBytes: 512 * 1024 });
  } catch (error) {
    if (error.code !== 'API_MEDIA') throw error;
    const spool = await apiMedia(net, 'nekolabs', path, params,
      { timeoutMs: AI_TIMEOUT_MS });
    return { spool };
  }
  // HF Space tidur membalas HTML spinner (live 2026-12-28: 206 text/html),
  // bukan JSON — itu provider down, bukan prompt user yang salah.
  if (typeof data === 'string' || !data || typeof data !== 'object') {
    throw providerDownError('gambar AI');
  }
  const url = isHttpUrl(data?.result) ? data.result.trim() : pickUrl(data?.result);
  if (!data?.success || !url) throw providerDownError('gambar AI');
  return { url };
}

// --- Suno (nexray ai/suno, GET ?prompt=) -----------------------------------
// Pengganti zenzxz ai/songgenlyrics yang mati. Endpoint nexray hanya
// menerima prompt, jadi judul/tag/lirik digabung; prompt dicap 1200
// karakter agar URL GET tidak kepanjangan. Parser longgar terhadap
// bentuk result (array/objek, audio_url/audioUrl/url) karena bentuk
// suksesnya belum terverifikasi live (origin nexray 502 saat diprobe
// 2026-12-28) — tapi tidak pernah mengarang lagu: tanpa URL audio
// asli dari provider = error jujur.
export function parseSongResult(data, fallbackTitle) {
  if (!data || typeof data !== 'object' || data.status === false) return [];
  const items = Array.isArray(data.result) ? data.result
    : data.result && typeof data.result === 'object' ? [data.result]
      : Array.isArray(data.data) ? data.data : [data];
  const out = [];
  for (const r of items) {
    if (!r || typeof r !== 'object') continue;
    const audio = [r.audio_url, r.audioUrl, r.audio, r.url, r.link, r.download]
      .find((v) => isHttpUrl(v));
    if (!audio) continue;
    const image = [r.image_url, r.imageUrl, r.image, r.cover, r.thumbnail]
      .find((v) => isHttpUrl(v));
    out.push({
      audioUrl: audio.trim(),
      imageUrl: image ? image.trim() : null,
      title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : fallbackTitle,
    });
    if (out.length >= 4) break;
  }
  return out;
}

export async function generateSong({ title, lyrics, tags = 'Acoustic', instrumental = false },
  { fetchImpl } = {}) {
  const prompt = [
    `${tags || 'Acoustic'} song${instrumental ? ' (instrumental)' : ''} titled "${title}"`,
    lyrics ? `Lyrics: ${lyrics}` : '',
  ].filter(Boolean).join('. ').slice(0, 1200);
  const res = await boundedRequest(apiUrl('nexray', 'ai/suno', { prompt }), {
    headers: { accept: 'application/json' },
    maxBytes: 1024 * 1024,
    fetchImpl,
  });
  if (res.status < 200 || res.status >= 300) throw providerDownError('suno');
  const data = parseJsonBytes(res.bytes);
  const results = parseSongResult(data, title);
  if (!results.length) {
    const reason = typeof data?.error === 'string' ? data.error.slice(0, 120) : '';
    throw new Error(reason ? `Suno gagal: ${reason}` : 'Suno tidak mengembalikan lagu');
  }
  return results;
}

// --- Nano Banana (upload fallback + faa) -----------------------------------
// uguu ECONNRESET live 2026-12-28, jadi upload lewat urutan bukti
// catbox > qu.ax > uguu (lib/net/scrapers/tools.js). Return {url, host}.
export async function uploadImageForProvider(bytes, mimetype, ext) {
  return uploadForProvider(bytes, { mime: mimetype, fileName: `${Date.now()}.${ext}` });
}

// faa nano-banana mengembalikan biner gambar (roccky_bot) atau JSON berisi
// URL. Return {bytes, contentType} atau {url}.
export async function editNanoBanana(net, imageUrl, prompt, { maxBytes } = {}) {
  const { bytes, contentType } = await net.fetchBytes(
    apiUrl('faa', 'nano-banana', { url: imageUrl, prompt }),
    { timeoutMs: AI_TIMEOUT_MS, ...(maxBytes ? { maxBytes } : {}) });
  if (/^image\//i.test(contentType) && bytes.length) return { bytes, contentType };
  const data = parseJsonBytes(bytes);
  if (data && typeof data === 'object' && data.status === false) {
    throw new Error(`nano-banana gagal: ${String(data.error || data.message || 'provider menolak').slice(0, 160)}`);
  }
  const url = pickUrl(data);
  if (url) return { url };
  throw new Error('provider nano-banana tidak mengembalikan gambar');
}

// --- AI gateway (OpenAI-compatible) ----------------------------------------
// Konfigurasi owner, urutan: config.aiGateway {apiKey, endpoint|url, model}
// (bila kelak home.js meneruskannya) lalu env AI_GATEWAY_KEY /
// AI_GATEWAY_URL / AI_GATEWAY_MODEL yang dibaca langsung di sini.
// Default URL/model = OpenAI; key tidak pernah di-log/dikirim ke chat.
const PLACEHOLDER = /^(?:your[-_ ].*|insert[-_ ].*|replace[-_ ].*|change[-_ ]?me.*|placeholder.*|xxx+|example|todo\b.*|<[^>]*>)$/i;
const cleanCfg = (v) => (typeof v === 'string' && v.trim() && !PLACEHOLDER.test(v.trim())
  ? v.trim() : '');

export function resolveGateway(config = {}, env = process.env) {
  const cfg = config?.aiGateway || {};
  const apiKey = cleanCfg(cfg.apiKey) || cleanCfg(env.AI_GATEWAY_KEY);
  const url = cleanCfg(cfg.endpoint) || cleanCfg(cfg.url)
    || cleanCfg(env.AI_GATEWAY_URL) || 'https://api.openai.com/v1';
  const model = cleanCfg(cfg.model) || cleanCfg(env.AI_GATEWAY_MODEL) || 'gpt-4o-mini';
  return { apiKey, url, model, configured: Boolean(apiKey) };
}

export async function askGateway(gateway, prompt, { fetchImpl } = {}) {
  if (!gateway?.apiKey) {
    throw Object.assign(new Error('AI gateway belum dikonfigurasi owner'),
      { code: 'AI_GATEWAY_NOT_CONFIGURED' });
  }
  let endpoint;
  try {
    const url = assertFetchable(gateway.url, { allowLocalHttp: true });
    if (url.search || url.hash) throw new Error('query/fragment tidak boleh');
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = /\/chat\/completions$/.test(path) ? path : `${path}/chat/completions`;
    endpoint = url.href;
  } catch {
    throw Object.assign(new Error('konfigurasi AI gateway tidak valid (URL harus https, http hanya localhost)'),
      { code: 'AI_GATEWAY_INVALID_CONFIG' });
  }
  let res;
  try {
    res = await boundedRequest(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json',
        authorization: `Bearer ${gateway.apiKey}`,
      },
      body: JSON.stringify({
        model: gateway.model,
        messages: [{ role: 'user', content: String(prompt).slice(0, 4000) }],
      }),
      maxBytes: 1024 * 1024, fetchImpl, allowLocalHttp: true,
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw new Error('AI gateway tidak merespons dalam 60 detik');
    }
    throw new Error('AI gateway tidak dapat dihubungi');
  }
  if (res.status < 200 || res.status >= 300) {
    // Body provider tidak diecho (bisa memuat detail akun); status saja.
    throw new Error(`AI gateway gagal (HTTP ${res.status})`);
  }
  const data = parseJsonBytes(res.bytes);
  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content
    : Array.isArray(content)
      ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
      : '';
  if (!text.trim()) throw new Error('AI gateway mengembalikan jawaban kosong');
  return text.trim();
}

// --- Mindgrasp guest --------------------------------------------------------
// Endpoint/payload persis lib/scrapers/mindgrasp.js roccky_bot. Bedanya:
// deadline total dicap 60 dtk (batas AI lite; sumber 90 dtk) dan transport
// boundedRequest di atas menggantikan lib/http.js.
const MG_API = 'https://api.mindgrasp.ai';
const MG_NEWERA = 'https://api-backend-newera.mindgrasp.ai';
const MG_ORIGIN = 'https://www.mindgrasp.ai';
const MG_PART_BYTES = 5 * 1024 * 1024;
const MG_MAX_FILE = 20 * 1024 * 1024;
const MG_MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint', txt: 'text/plain', epub: 'application/epub+zip',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', gif: 'image/gif',
  mp3: 'audio/mp3', m4a: 'audio/m4a', aac: 'audio/aac', wav: 'audio/wav',
  flac: 'audio/flac', ogg: 'audio/ogg',
  mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo',
  webm: 'video/webm', mkv: 'video/x-matroska',
};
const MG_MEDIA_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'mp4', 'mov', 'avi', 'webm', 'mkv']);

export class MindgraspError extends Error {
  constructor(code, message) { super(message); this.name = 'MindgraspError'; this.code = code; }
}
const mgFail = (code, message) => new MindgraspError(code, message);
const mgInvalid = (m) => mgFail('INVALID_INPUT', m);
const str = (v) => (typeof v === 'string' ? v : '');
const strOrNull = (v) => (typeof v === 'string' && v ? v : null);
const idOrNull = (v) => (typeof v === 'string' || typeof v === 'number' ? v : null);

function mgContext({ language = 'id', fetchImpl, pollIntervalMs = 2000, onProgress } = {}) {
  if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(String(language).trim())) {
    throw mgInvalid('Kode bahasa tidak valid; gunakan misalnya "id" atau "en".');
  }
  return {
    language: String(language).trim(), fetchImpl,
    pollIntervalMs: Math.min(10_000, Math.max(50, pollIntervalMs || 2000)),
    onProgress, deadlineAt: Date.now() + AI_TIMEOUT_MS,
  };
}
const mgRemaining = (ctx) => ctx.deadlineAt - Date.now();
function mgAlive(ctx) {
  if (mgRemaining(ctx) <= 0) {
    throw mgFail('TIMEOUT', 'Task Mindgrasp belum selesai dalam 60 detik; coba lagi nanti.');
  }
}

async function mgRaw(ctx, url, { method = 'GET', headers, body, maxBytes = JSON_CAP } = {}) {
  mgAlive(ctx);
  try {
    return await boundedRequest(url, {
      method, headers, body, maxBytes, fetchImpl: ctx.fetchImpl,
      timeoutMs: Math.min(30_000, mgRemaining(ctx)), httpsOnly: true,
    });
  } catch (cause) {
    if (cause instanceof MindgraspError) throw cause;
    if (mgRemaining(ctx) <= 0 || cause.name === 'TimeoutError' || cause.name === 'AbortError') {
      throw mgFail('TIMEOUT', 'Mindgrasp tidak merespons tepat waktu; coba lagi nanti.');
    }
    if (cause.code === 'TOO_LARGE') {
      throw mgFail('NOT_LIVE', 'Respons Mindgrasp melebihi batas ukuran yang diizinkan.');
    }
    throw mgFail('NETWORK', 'Mindgrasp tidak dapat dihubungi; coba lagi nanti.');
  }
}

const mgQuota = (bytes) => (/limit for this tool/i.test(bytes.toString('utf8'))
  ? mgFail('QUOTA', 'Kuota guest Mindgrasp untuk tool ini habis (2x per 24 jam per IP bot bersama); coba lagi nanti.')
  : mgFail('RATE_LIMIT', 'Terlalu banyak permintaan ke Mindgrasp; tunggu sebentar lalu coba lagi.'));

function mgStatusError(status, bytes) {
  if (status === 429) return mgQuota(bytes);
  if (status === 404) return mgFail('NOT_FOUND', 'Tool atau task Mindgrasp tidak ditemukan.');
  if ([400, 413, 422].includes(status)) {
    return mgInvalid('Input ditolak Mindgrasp; periksa teks, URL, atau file lalu coba lagi.');
  }
  return mgFail('NOT_LIVE', 'Mindgrasp sedang tidak dapat memproses permintaan; coba lagi nanti.');
}

function mgParse(bytes) {
  const text = bytes.toString('utf8').trim();
  if (!text) return null;
  try { return JSON.parse(text); }
  catch { throw mgFail('NOT_LIVE', 'Mindgrasp mengembalikan respons yang tidak valid.'); }
}

async function mgPostJson(ctx, base, path, body) {
  const res = await mgRaw(ctx, base + path, {
    method: 'POST',
    headers: {
      accept: 'application/json', 'content-type': 'application/json',
      origin: MG_ORIGIN, referer: `${MG_ORIGIN}/`,
    },
    body: JSON.stringify(body),
  });
  if (res.status < 200 || res.status >= 300) throw mgStatusError(res.status, res.bytes);
  return mgParse(res.bytes);
}

const mgSleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function mgPoll(ctx, base, taskId) {
  const url = `${base}/public/task/status/${encodeURIComponent(taskId)}`;
  for (;;) {
    mgAlive(ctx);
    let res = null;
    try {
      res = await mgRaw(ctx, url, {
        headers: { accept: 'application/json', origin: MG_ORIGIN, referer: `${MG_ORIGIN}/` },
      });
    } catch (cause) {
      // Satu poll gagal (blip jaringan) bukan fatal selama deadline tersisa.
      if (cause.code === 'NOT_LIVE' || mgRemaining(ctx) <= 0) throw cause;
    }
    if (res) {
      if (res.status === 429) throw mgQuota(res.bytes);
      if (res.status === 404) throw mgFail('NOT_FOUND', 'Task Mindgrasp tidak ditemukan.');
      if ([400, 413, 422].includes(res.status)) throw mgStatusError(res.status, res.bytes);
      if (res.status >= 200 && res.status < 300) {
        const data = mgParse(res.bytes);
        if (data?.status === 'SUCCESS') {
          if (!data.result || typeof data.result !== 'object') {
            throw mgFail('NOT_LIVE', 'Mindgrasp menyelesaikan task tanpa hasil yang valid.');
          }
          return data.result;
        }
        if (data?.status === 'FAILURE') {
          throw mgFail('NOT_LIVE', 'Task Mindgrasp gagal diproses; coba input lain atau ulangi nanti.');
        }
      }
    }
    ctx.onProgress?.('poll');
    await mgSleep(Math.min(ctx.pollIntervalMs, Math.max(1, mgRemaining(ctx))));
  }
}

async function mgRunTask(ctx, base, path, body) {
  ctx.onProgress?.('task');
  const created = await mgPostJson(ctx, base, path, body);
  const taskId = created?.task_id;
  if ((typeof taskId !== 'string' && typeof taskId !== 'number')
    || !/^[A-Za-z0-9._-]{1,128}$/.test(String(taskId))) {
    throw mgFail('NOT_LIVE', 'Mindgrasp tidak mengembalikan task yang valid.');
  }
  return mgPoll(ctx, base, String(taskId));
}

// --- sumber input: teks / URL / YouTube / Vimeo / file ---
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com',
  'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
function youtubeUrl(url) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.port || !YT_HOSTS.has(host)) return null;
  const seg = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') return seg.length === 1 && VIDEO_ID.test(seg[0]) ? url.href : null;
  if (seg.length === 1 && seg[0] === 'watch') {
    return VIDEO_ID.test(url.searchParams.get('v') || '') ? url.href : null;
  }
  if (seg.length === 2 && ['shorts', 'live', 'embed', 'v'].includes(seg[0])) {
    return VIDEO_ID.test(seg[1]) ? url.href : null;
  }
  return null;
}
function vimeoUrl(url) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.port || !['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host)) return null;
  return /^\/\d+\/?$/.test(url.pathname) || /^\/video\/\d+\/?$/.test(url.pathname) ? url.href : null;
}
function parseInputUrl(text) {
  let url;
  try { url = assertFetchable(text); }
  catch { throw mgInvalid('URL tidak valid; gunakan URL publik http/https tanpa kredensial.'); }
  if (text.length > 2048) throw mgInvalid('URL terlalu panjang.');
  return url;
}
export const isYoutubeUrl = (text) => {
  try { return Boolean(youtubeUrl(parseInputUrl(String(text).trim()))); }
  catch { return false; }
};

function validateFile(input) {
  if (typeof input.name !== 'string' || !input.name.trim()) {
    throw mgInvalid('File harus memiliki nama, misalnya "materi.pdf".');
  }
  if (!(input.data instanceof Uint8Array)) throw mgInvalid('Data file harus berupa Buffer/Uint8Array.');
  const name = input.name.split(/[/\\]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180);
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const contentType = MG_MIME[ext];
  if (!name || !contentType) {
    throw mgInvalid('Format file tidak didukung; gunakan PDF, DOCX, PPTX, TXT, EPUB, gambar, audio, atau video.');
  }
  if (!input.data.length) throw mgInvalid('File kosong.');
  if (input.data.length > MG_MAX_FILE) throw mgInvalid('File melebihi batas 20 MB.');
  return { name, data: input.data, contentType, media: MG_MEDIA_EXT.has(ext) };
}

async function mgPut(ctx, url, { headers, body }) {
  let target;
  try { target = assertFetchable(url, { httpsOnly: true }).href; }
  catch { throw mgFail('NOT_LIVE', 'Mindgrasp mengembalikan URL unggah yang tidak aman; upload dibatalkan.'); }
  for (let attempt = 0; ; attempt += 1) {
    try {
      const res = await mgRaw(ctx, target, {
        method: 'PUT', headers, body, maxBytes: 64 * 1024,
      });
      if (res.status < 200 || res.status >= 300) {
        throw mgFail('NOT_LIVE', 'Upload file ke Mindgrasp gagal; coba lagi nanti.');
      }
      return res;
    } catch (cause) {
      if (attempt === 0 && cause.code === 'NETWORK' && mgRemaining(ctx) > 0) continue;
      throw cause;
    }
  }
}

// Ringkasan/transkrip: satu presigned PUT via backend newera.
async function uploadSummaryFile(ctx, file) {
  ctx.onProgress?.('upload');
  const init = await mgPostJson(ctx, MG_NEWERA, '/public/asset/upload-init', {
    file_name: file.name, content_type: file.contentType, file_size: file.data.length,
  });
  if (typeof init?.path !== 'string' || !init.path || init.path.length > 1024
    || /[\u0000-\u001f\u007f]/.test(init.path)) {
    throw mgFail('NOT_LIVE', 'Upload Mindgrasp tidak mengembalikan kunci file yang valid.');
  }
  await mgPut(ctx, init.url, { headers: { 'content-type': file.contentType }, body: file.data });
  return { type: file.media ? 'multimedia' : 'file', source_type: file.contentType, key: init.path };
}

// Tool lain: multipart initiate/presign/PUT-parts/complete.
async function uploadToolFile(ctx, file) {
  ctx.onProgress?.('upload');
  const init = await mgPostJson(ctx, MG_API, '/public/asset/multipart/initiate', {
    file_name: file.name, content_type: file.contentType, file_size: file.data.length,
  });
  const objectKey = init?.object_key;
  const uploadId = init?.upload_id;
  if (typeof objectKey !== 'string' || !objectKey || objectKey.length > 1024
    || typeof uploadId !== 'string' || !uploadId || uploadId.length > 512) {
    throw mgFail('NOT_LIVE', 'Upload Mindgrasp tidak mengembalikan sesi multipart yang valid.');
  }
  const totalParts = Math.ceil(file.data.length / MG_PART_BYTES);
  const presign = await mgPostJson(ctx, MG_API, '/public/asset/multipart/presign', {
    object_key: objectKey, upload_id: uploadId, total_parts: totalParts, start_part: 1,
  });
  const byPart = new Map();
  for (const part of Array.isArray(presign?.urls) ? presign.urls : []) {
    const n = part?.part_number;
    if (!Number.isInteger(n) || n < 1 || n > totalParts || byPart.has(n)) {
      throw mgFail('NOT_LIVE', 'Mindgrasp mengembalikan daftar bagian upload yang tidak valid.');
    }
    byPart.set(n, part.url);
  }
  if (byPart.size !== totalParts) {
    throw mgFail('NOT_LIVE', 'Mindgrasp mengembalikan daftar bagian upload yang tidak lengkap.');
  }
  const parts = [];
  for (let n = 1; n <= totalParts; n += 1) {
    const start = (n - 1) * MG_PART_BYTES;
    const slice = file.data.subarray(start, Math.min(start + MG_PART_BYTES, file.data.length));
    const res = await mgPut(ctx, byPart.get(n), { body: slice });
    const etag = res.headers.get('etag')?.trim();
    if (!etag || etag.length > 256) {
      throw mgFail('NOT_LIVE', 'Upload bagian file ke Mindgrasp tidak mengembalikan ETag.');
    }
    parts.push({ PartNumber: n, ETag: etag });
  }
  const done = await mgPostJson(ctx, MG_API, '/public/asset/multipart/complete', {
    object_key: objectKey, upload_id: uploadId, parts,
  });
  const key = typeof done?.object_key === 'string' && done.object_key ? done.object_key : objectKey;
  if (key.length > 1024) throw mgFail('NOT_LIVE', 'Upload Mindgrasp mengembalikan kunci file yang tidak valid.');
  return {
    type: file.media ? 'multimedia' : 'file', source_type: file.contentType,
    key: key.includes('/') ? key.split('/').pop() : key,
  };
}

async function resolveSource(ctx, input, uploader) {
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) throw mgInvalid('Input kosong; kirim teks, URL, atau file.');
    if (/^https?:\/\/\S+$/i.test(text)) {
      const url = parseInputUrl(text);
      const yt = youtubeUrl(url);
      if (yt) return { type: 'multimedia', source_type: 'video/youtube', url: yt };
      const vm = vimeoUrl(url);
      if (vm) return { type: 'multimedia', source_type: 'video/vimeo', url: vm };
      return { type: 'url', url: url.href };
    }
    if (text.length > 200_000) throw mgInvalid('Teks terlalu panjang (maks. 200000 karakter).');
    return { type: 'text', content: text };
  }
  if (input && typeof input === 'object' && !Array.isArray(input)
    && ('data' in input || 'name' in input)) {
    return uploader(ctx, validateFile(input));
  }
  throw mgInvalid('Input harus berupa teks, URL, atau file { name, data }.');
}

const optCount = (v, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(50, n) : fallback;
};

// Tool konten /public/tools/<name> dengan field default persis sumber.
const CONTENT_TOOLS = {
  paraphrase: ['paraphrase', { style: 'clear', length: 'similar', explain_changes: false }],
  grammarCheck: ['grammar-check', { writing_type: 'general', mode: 'grammar-clarity', show_explanations: true }],
  plagiarismReview: ['plagiarism-review', { mode: 'originality', has_sources: false }],
  homeworkHelper: ['homework-helper', { subject: 'Any Subject' }],
  mathSolver: ['math-solver', { math_topic: 'Auto-Detect' }],
  questionGenerator: ['question-generator', { question_type: 'Mixed', difficulty: 'Easy' }],
  practiceTest: ['practice-test', { test_format: 'mixed' }],
  essayWriter: ['essay-writer', { citation_format: 'APA', search_citations: false }],
  thesisGenerator: ['thesis-generator', { essay_type: 'Argumentative' }],
  academicWriter: ['academic-writer', { paper_type: 'research-paper', citation_format: 'APA', page_length: 5 }],
};

// Jalankan satu tool Mindgrasp. input: teks/URL atau {name, data}.
// options: {language, quantity, fetchImpl, pollIntervalMs, onProgress}
export async function runMindgrasp(tool, input, options = {}) {
  const ctx = mgContext(options);
  const quantity = optCount(options.quantity, tool === 'quiz' ? 15 : 5);

  if (tool === 'summarize' || tool === 'transcribeYoutube') {
    let source;
    if (tool === 'transcribeYoutube') {
      if (typeof input !== 'string' || !input.trim()) {
        throw mgInvalid('transcribeYoutube butuh URL YouTube yang valid.');
      }
      const url = youtubeUrl(parseInputUrl(input.trim()));
      if (!url) throw mgInvalid('transcribeYoutube butuh URL YouTube yang valid.');
      source = { type: 'multimedia', source_type: 'video/youtube', url };
    } else {
      source = await resolveSource(ctx, input, uploadSummaryFile);
    }
    const result = await mgRunTask(ctx, MG_NEWERA, '/public/summary',
      { source, language: ctx.language });
    return {
      summary: str(result.summary),
      transcript: tool === 'transcribeYoutube'
        ? str(result.transcript) || str(result.summary) : strOrNull(result.transcript),
      videoTitle: strOrNull(result.video_title),
      videoDuration: typeof result.video_duration === 'number' ? result.video_duration : null,
    };
  }
  if (tool === 'notes') {
    const source = await resolveSource(ctx, input, uploadToolFile);
    const result = await mgRunTask(ctx, MG_API, '/public/notes',
      { source, language: ctx.language });
    const raw = Array.isArray(result.content) ? result.content
      : typeof result.content === 'string' && result.content ? [{ content: result.content }] : [];
    const sections = raw.slice(0, 200).map((item) => ({
      id: idOrNull(item?.id), content: str(item?.content),
    }));
    return { sections, text: sections.map((s) => s.content).join('\n\n') };
  }
  if (tool === 'flashcards') {
    const source = await resolveSource(ctx, input, uploadToolFile);
    const result = await mgRunTask(ctx, MG_API, '/public/flashcards',
      { source, language: ctx.language });
    const deck = Array.isArray(result.deck) ? result.deck : [];
    return {
      cards: deck.slice(0, 500).map((card) => ({
        question: str(card?.front), answer: str(card?.back),
        subjects: Array.isArray(card?.subjects)
          ? card.subjects.filter((s) => typeof s === 'string').slice(0, 10) : [],
      })),
    };
  }
  if (tool === 'quiz') {
    const source = await resolveSource(ctx, input, uploadToolFile);
    const result = await mgRunTask(ctx, MG_API, '/public/quiz', {
      source, language: ctx.language, quantity,
      question_types: ['multiple_choice', 'true_false'],
    });
    const questions = Array.isArray(result.questions) ? result.questions : [];
    return {
      name: strOrNull(result.name),
      questions: questions.slice(0, 100).map((q) => ({
        id: idOrNull(q?.id), type: strOrNull(q?.type), text: str(q?.text),
        options: Array.isArray(q?.options) ? q.options.slice(0, 10) : [],
        correctOptionId: idOrNull(q?.correct_option_id),
        correctAnswer: idOrNull(q?.correct_answer),
        correctAnswers: Array.isArray(q?.correct_answers)
          ? q.correct_answers.slice(0, 10) : idOrNull(q?.correct_answers),
        explanation: str(q?.explanation),
        subjects: Array.isArray(q?.subjects)
          ? q.subjects.filter((s) => typeof s === 'string').slice(0, 10) : [],
      })),
    };
  }
  const spec = CONTENT_TOOLS[tool];
  if (!spec) throw mgInvalid(`tool Mindgrasp tidak dikenal: ${tool}`);
  const [name, defaults] = spec;
  const fields = { ...defaults };
  if (tool === 'questionGenerator' || tool === 'practiceTest') fields.question_count = quantity;
  const source = await resolveSource(ctx, input, uploadToolFile);
  const result = await mgRunTask(ctx, MG_API, `/public/tools/${name}`,
    { source, language: ctx.language, ...fields });
  return { content: str(result.content) };
}
