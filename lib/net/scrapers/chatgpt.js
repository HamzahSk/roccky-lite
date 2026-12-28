// ChatGPT web client lite (chatgpt.com/backend-api) memakai cookie sesi
// akun pengguna sendiri (tersimpan terenkripsi via ctx.sessions, lihat
// plugins/ai/chatgpt.js). Adaptasi lib/scrapers/chatgpt.js roccky_bot
// (cookie -> accessToken via /api/auth/session, sentinel proof-of-work,
// chat SSE + conversation_id/parent, upload file ke Azure blob,
// generate/edit gambar system_hints picture_v2, daftar model) dengan
// transport lite: net.session().requestRaw bounded cap + host-lock
// chatgpt.com untuk API dan host blob/CDN OpenAI untuk file hasil
// respons server. Cookie hanya dikirim ke chatgpt.com, tidak pernah
// di-log/diecho/masuk pesan error; body error provider tidak diteruskan.
//
// Cookie disimpan sebagai header string ternormalisasi (semua request API
// ke satu host chatgpt.com, jadi jar domain/path penuh sumber tidak
// perlu): rotasi Set-Cookie diserap ke Map nama->nilai dan plugin
// menyimpan kembali header terbarunya terenkripsi.
import { randomUUID } from 'node:crypto';

const BASE = 'https://chatgpt.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const JSON_LIMIT = 2 * 1024 * 1024;
const HTML_LIMIT = 512 * 1024;
const STREAM_LIMIT = 4 * 1024 * 1024; // SSE dibaca bounded, bukan buffer bebas
const FILE_LIMIT = 16 * 1024 * 1024;
const TIMEOUT_MS = 45_000;
const STREAM_TIMEOUT_MS = 240_000;
const MAX_POW_ITERATIONS = 500_000;
const MAX_COOKIE_CHARS = 15_000; // muat session JSON terenkripsi lite (16 KiB)
const COOKIE_DOMAINS = ['chatgpt.com', 'openai.com'];
const SENTINEL = {
  prepare: 'openai-sentinel-chat-requirements-prepare-token',
  requirements: 'openai-sentinel-chat-requirements-token',
  proof: 'openai-sentinel-proof-token',
};

export class ChatgptError extends Error {
  constructor(code, message, { status } = {}) {
    super(message);
    this.name = 'ChatgptError';
    this.code = code;
    this.userError = true; // pesan aman ditampilkan ke user apa adanya
    if (status !== undefined) this.status = status;
  }
}
const fail = (code, message, options) => { throw new ChatgptError(code, message, options); };
const unauthorized = () => fail('CHATGPT_UNAUTHORIZED',
  'Cookie ChatGPT sudah tidak login/kedaluwarsa. Ekspor ulang cookie dari browser lalu login lagi di chat pribadi.', { status: 401 });

// --- cookie: parse + normalisasi ------------------------------------------
const normalizeDomain = (value) => String(value ?? '').trim().replace(/^\./, '').toLowerCase();
export const isChatgptCookieDomain = (domain) => {
  const host = normalizeDomain(domain);
  return COOKIE_DOMAINS.some((base) => host === base || host.endsWith(`.${base}`));
};
const cleanPair = (name, value) => {
  const n = String(name ?? '').trim();
  const v = String(value ?? '').trim();
  if (!n || !v || /[\u0000-\u001f\u007f;\s]/.test(n) || /[\u0000-\u001f\u007f;]/.test(v)) return null;
  return [n, v];
};

// Terima header Cookie ("a=1; b=2", prefix "Cookie:" ditoleransi), file
// Netscape (curl/Cookie-Editor, tab-separated), atau JSON Cookie-Editor /
// storageState Playwright. Cookie domain asing (selain chatgpt.com/
// openai.com) dan yang kedaluwarsa dibuang. Return header string
// ternormalisasi; throw INVALID_COOKIE bila tidak ada yang valid.
export function normalizeChatgptCookieInput(input) {
  const raw = String(input ?? '').trim();
  const pairs = new Map();
  const add = (name, value, domain, expires) => {
    if (domain && !isChatgptCookieDomain(domain)) return;
    if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= Date.now()) return;
    const pair = cleanPair(name, value);
    if (pair) pairs.set(pair[0], pair[1]);
  };
  if (raw.startsWith('[') || raw.startsWith('{')) {
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* jatuh ke invalid di bawah */ }
    const list = Array.isArray(parsed) ? parsed : parsed?.cookies;
    if (Array.isArray(list)) {
      for (const cookie of list) {
        add(cookie?.name, cookie?.value, cookie?.domain || 'chatgpt.com',
          Number(cookie?.expirationDate ?? cookie?.expires) || 0);
      }
    }
  } else if (raw.includes('\t')) {
    for (const rawLine of raw.split(/\r?\n/)) {
      let line = rawLine;
      if (!line.trim()) continue;
      if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
      else if (line.startsWith('#')) continue;
      const fields = line.split('\t');
      if (fields.length < 7) continue;
      const [domain, , , , expires, name, ...valueParts] = fields;
      add(name, valueParts.join('\t'), domain, Number(expires) || 0);
    }
  } else {
    for (const part of raw.replace(/^\s*cookie\s*:\s*/i, '').split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      add(part.slice(0, eq), part.slice(eq + 1), 'chatgpt.com', 0);
    }
  }
  if (!pairs.size) {
    fail('INVALID_COOKIE',
      'Tidak ada cookie chatgpt.com/openai.com yang valid di kiriman itu. Ekspor cookie dari chatgpt.com (sudah login) lalu coba lagi.');
  }
  const header = [...pairs].map(([n, v]) => `${n}=${v}`).join('; ');
  if (header.length > MAX_COOKIE_CHARS) {
    fail('INVALID_COOKIE',
      'Cookie terlalu besar untuk disimpan aman. Ekspor ulang hanya cookie domain chatgpt.com.');
  }
  return header;
}

// --- sentinel proof-of-work (pola sumber) ----------------------------------
export const sentinelHash = (input) => {
  const text = String(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x1000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return (hash >>> 0).toString(16).padStart(8, '0');
};
const buildFingerprint = (userAgent) => [
  2320, new Date().toString(), 4294705152, 0, userAgent,
  'https://chatgpt.com/cdn/assets/685809.dec86dcdc1.js', null, 'en-US', 'en-US,en', 0,
  `hardwareConcurrency−${userAgent}`, 'cookie', 'localStorage',
  Math.round(performance.now()), randomUUID(), '', 8, 0,
];
const encodeFingerprint = (slots) => Buffer.from(JSON.stringify(slots), 'utf8').toString('base64');
export const buildPrepareToken = (userAgent = USER_AGENT) => {
  const slots = buildFingerprint(userAgent);
  slots[3] = 1;
  slots[9] = 0;
  return `gAAAAAC${encodeFingerprint(slots)}`;
};
export function solveProofOfWork({ seed, difficulty, userAgent = USER_AGENT, maxIterations = MAX_POW_ITERATIONS }) {
  if (!seed || !difficulty) fail('CHATGPT_SENTINEL', 'Sentinel ChatGPT meminta proof-of-work tanpa seed/difficulty.');
  const slots = buildFingerprint(userAgent);
  const started = performance.now();
  for (let counter = 0; counter < maxIterations; counter += 1) {
    slots[3] = counter;
    slots[9] = Math.round(performance.now() - started);
    const encoded = encodeFingerprint(slots);
    if (sentinelHash(`${seed}${encoded}`).slice(0, difficulty.length) <= difficulty) {
      return `gAAAAAB${encoded}~S`;
    }
  }
  fail('CHATGPT_SENTINEL', 'Proof-of-work sentinel ChatGPT melewati batas iterasi. Coba lagi nanti.');
}

// --- SSE -------------------------------------------------------------------
// Parse teks SSE yang sudah dibaca bounded oleh transport. Event delta
// gaya sumber: message penuh, operasi append/replace/add pada
// /message/content/parts[/i], conversation_id, asset_pointer gambar.
export function parseChatgptSse(text) {
  const state = {
    conversationId: null, parentMessageId: null, text: '', title: null,
    images: [], streamComplete: false,
  };
  const assets = new Map();
  let assistant = null;
  const textFromParts = (parts) => (Array.isArray(parts)
    ? parts.map((p) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : '')).join('')
    : '');
  const setAssistant = (message) => {
    if (!message?.id || message?.author?.role === 'user') return;
    for (const part of message.content?.parts ?? []) {
      if (typeof part !== 'object' || !part) continue;
      const pointer = part.asset_pointer || part.asset_pointer_url;
      if (typeof pointer === 'string' && pointer.includes('://')) {
        assets.set(pointer, {
          assetPointer: pointer,
          fileId: pointer.replace(/^[a-z-]+:\/\//i, ''),
          width: part.width ?? null,
          height: part.height ?? null,
          sizeBytes: part.size_bytes ?? part.file_size ?? null,
        });
      }
    }
    if (message.author?.role === 'assistant') {
      assistant = message;
      state.parentMessageId = message.id;
      const value = textFromParts(message.content?.parts);
      if (value) state.text = value;
    }
  };
  const applyOperation = (op) => {
    if (!op || typeof op !== 'object') return;
    if ((op.o === 'add' || op.o === 'replace') && op.v?.message) { setAssistant(op.v.message); return; }
    if (!assistant) return;
    assistant.content ??= { content_type: 'text', parts: [] };
    assistant.content.parts ??= [];
    if (op.p === '/message/content/parts' && Array.isArray(op.v)) {
      assistant.content.parts = op.v;
      state.text = textFromParts(op.v) || state.text;
      return;
    }
    const match = String(op.p ?? '').match(/^\/message\/content\/parts\/(\d+)$/);
    if (!match) return;
    const index = Number(match[1]);
    const previous = typeof assistant.content.parts[index] === 'string'
      ? assistant.content.parts[index] : '';
    if (op.o === 'append') {
      const append = typeof op.v === 'string' ? op.v : String(op.v ?? '');
      assistant.content.parts[index] = previous + append;
      state.text += append;
    } else if (op.o === 'replace' || op.o === 'add') {
      assistant.content.parts[index] = typeof op.v === 'string' ? op.v : String(op.v ?? '');
      state.text = textFromParts(assistant.content.parts) || state.text;
    }
  };
  for (const block of String(text ?? '').replace(/\r\n/g, '\n').split('\n\n')) {
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
    }
    if (!dataLines.length) continue;
    const raw = dataLines.join('\n').trim();
    if (!raw || raw === '[DONE]') continue;
    let data;
    try { data = JSON.parse(raw); } catch { continue; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    if (data.conversation_id) state.conversationId = data.conversation_id;
    if (data.title) state.title = data.title;
    if (data.type === 'message_stream_complete') state.streamComplete = true;
    if (data.error) {
      const message = String(data.error?.message ?? data.error ?? '');
      if (/rate limit|too many|quota|limit/i.test(message)) {
        fail('CHATGPT_RATE_LIMIT', 'ChatGPT membatasi akun ini sementara (rate limit/kuota). Coba lagi nanti.', { status: 429 });
      }
      fail('CHATGPT_STREAM_ERROR', 'ChatGPT mengembalikan error saat memproses permintaan. Coba lagi nanti.');
    }
    if (data.message) setAssistant(data.message);
    else if (data.v?.message) setAssistant(data.v.message);
    else if (Array.isArray(data.v)) data.v.forEach(applyOperation);
    else if (data.p !== undefined && data.o !== undefined) applyOperation(data);
  }
  state.text = textFromParts(assistant?.content?.parts) || state.text;
  state.images = [...assets.values()];
  state.modelSlug = assistant?.metadata?.resolved_model_slug
    ?? assistant?.metadata?.model_slug ?? null;
  return state;
}

// --- helper file -----------------------------------------------------------
const MIME_BY_EXTENSION = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  json: 'application/json', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4',
};
export const chatgptMimeForName = (fileName) =>
  MIME_BY_EXTENSION[String(fileName).split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

export function chatgptImageSize(buffer) {
  if (!buffer || buffer.length < 10) return null;
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const marker = bytes[offset + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
      }
      const length = bytes.readUInt16BE(offset + 2);
      if (length <= 0) break;
      offset += 2 + length;
    }
  }
  return null;
}

// --- host-lock -------------------------------------------------------------
const isBlobHost = (hostname) => {
  const host = hostname.toLowerCase();
  return host === 'chatgpt.com' || host.endsWith('.chatgpt.com')
    || host.endsWith('.blob.core.windows.net')
    || host === 'files.oaiusercontent.com' || host.endsWith('.oaiusercontent.com')
    || host.endsWith('.openai.com');
};
const validateApiUrl = (url) => {
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'chatgpt.com') {
    throw new Error('Redirect ChatGPT ke host tidak dikenal ditolak.');
  }
  return url;
};
const validateBlobUrl = (url) => {
  if (url.protocol !== 'https:' || !isBlobHost(url.hostname)) {
    throw new Error('Redirect ChatGPT ke host tidak dikenal ditolak.');
  }
  return url;
};

// Error jujur per status. 401 = cookie mati (plugin hapus sesi).
// 403 Cloudflare/WAF TIDAK menghapus sesi: IP panel bisa diblokir
// sementara padahal cookie masih valid. Body tidak pernah diteruskan.
function statusError(status, headers, bodyText) {
  if (status === 401) unauthorized();
  if (status === 429) {
    fail('CHATGPT_RATE_LIMIT', 'ChatGPT membatasi akun/IP ini sementara (429). Coba lagi nanti.', { status });
  }
  if (status === 403) {
    const mitigated = headers?.get?.('cf-mitigated');
    const server = String(headers?.get?.('server') || '');
    if (mitigated || /cloudflare/i.test(server)
      || /just a moment|cf-chl|challenge-platform|attention required/i.test(bodyText || '')) {
      fail('CHATGPT_CLOUDFLARE',
        'ChatGPT/Cloudflare memblokir IP server bot ini sementara (403 challenge), jadi permintaan tidak sampai ke akunmu. Cookie kamu tidak dihapus; coba lagi nanti.',
        { status });
    }
    fail('CHATGPT_FORBIDDEN',
      'ChatGPT menolak permintaan (403). Cookie mungkin sudah tidak valid atau IP server dibatasi; sesi tidak dihapus, coba lagi nanti atau login ulang bila berlanjut.',
      { status });
  }
  if (status === 404) {
    fail('CHATGPT_NOT_FOUND', 'Endpoint/model ChatGPT tidak ditemukan untuk akun ini (404).', { status });
  }
  fail('CHATGPT_HTTP', `ChatGPT mengembalikan HTTP ${status}. Coba lagi nanti.`, { status });
}

// --- client ----------------------------------------------------------------
// createChatgptClient(net, { cookie, conversationId, parentMessageId })
// net = ctx.net lite; memakai net.session().requestRaw (bounded cap,
// redirect manual dicek validateRedirect tiap hop oleh transport).
export function createChatgptClient(net, options = {}) {
  const http = net?.session ? net.session() : net;
  if (!http?.requestRaw) fail('CHATGPT_NETWORK', 'Transport jaringan bot tidak tersedia. Coba lagi nanti.');
  const jar = new Map();
  for (const part of String(options.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  const client = {
    conversationId: options.conversationId ?? null,
    parentMessageId: options.parentMessageId ?? null,
    profile: null,
  };
  let accessToken = null;
  let accessTokenExpires = 0;
  let accountId = null;
  let buildId = null;
  let modelsCache = null;

  const cookieHeader = () => [...jar].map(([n, v]) => `${n}=${v}`).join('; ');
  client.cookieHeader = cookieHeader;

  const absorb = (headers) => {
    const rawList = typeof headers?.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [headers?.get?.('set-cookie')].filter(Boolean);
    for (const raw of rawList) {
      const segments = String(raw).split(';');
      const pair = segments.shift()?.trim() ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const attrs = new Map();
      for (const segment of segments) {
        const item = segment.trim();
        if (!item) continue;
        const index = item.indexOf('=');
        attrs.set((index < 0 ? item : item.slice(0, index)).trim().toLowerCase(),
          index < 0 ? '' : item.slice(index + 1).trim());
      }
      const domain = attrs.get('domain');
      if (domain && !isChatgptCookieDomain(domain)) continue;
      const maxAge = Number(attrs.get('max-age'));
      const expired = !value
        || (attrs.has('max-age') && Number.isFinite(maxAge) && maxAge <= 0)
        || (attrs.get('expires') && Date.parse(attrs.get('expires')) <= Date.now());
      if (expired) jar.delete(name);
      else if (cleanPair(name, value)) jar.set(name, value);
    }
  };

  const deviceId = () => {
    if (!jar.get('oai-did')) jar.set('oai-did', randomUUID());
    return jar.get('oai-did');
  };

  const headersFor = (pathname, { accept = 'application/json', json = false, auth = true } = {}) => ({
    'user-agent': USER_AGENT,
    accept,
    'accept-language': 'id-ID,en;q=0.9',
    ...(json ? { 'content-type': 'application/json' } : {}),
    origin: BASE,
    referer: `${BASE}/`,
    'x-openai-target-path': pathname,
    'x-openai-target-route': pathname,
    'oai-language': 'id-ID',
    'oai-device-id': deviceId(),
    ...(buildId ? { 'oai-client-version': buildId, 'oai-client-build-number': buildId } : {}),
    ...(auth && accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    ...(auth && accountId ? { 'chatgpt-account-id': accountId } : {}),
    ...(jar.size ? { cookie: cookieHeader() } : {}),
  });

  // Satu request API host-lock; return { status, headers, text, bytes }.
  async function raw(pathname, {
    method = 'GET', body, headers = {}, accept, auth = true,
    maxBytes = JSON_LIMIT, timeoutMs = TIMEOUT_MS,
  } = {}) {
    let result;
    try {
      result = await http.requestRaw(`${BASE}${pathname}`, {
        method,
        headers: { ...headersFor(pathname, { accept, json: body !== undefined, auth }), ...headers },
        body: body === undefined ? undefined
          : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
        maxBytes,
        timeoutMs,
        validateRedirect: validateApiUrl,
      });
    } catch (error) {
      if (error instanceof ChatgptError) throw error;
      if (/melebihi batas|terlalu besar/i.test(error?.message || '')) {
        fail('CHATGPT_TOO_LARGE', 'Respons ChatGPT terlalu besar untuk diproses. Coba prompt yang lebih ringkas.');
      }
      fail('CHATGPT_NETWORK', 'Gagal menghubungi ChatGPT. Coba lagi nanti.');
    }
    absorb(result.headers);
    const bytes = Buffer.isBuffer(result.bytes) ? result.bytes : Buffer.from(result.bytes ?? []);
    return { ...result, bytes, text: bytes.toString('utf8') };
  }

  async function json(pathname, opts = {}) {
    const result = await raw(pathname, opts);
    if (result.status < 200 || result.status >= 300) {
      statusError(result.status, result.headers, result.text);
    }
    try { return JSON.parse(result.text); } catch {
      fail('CHATGPT_BAD_JSON', 'Respons ChatGPT tidak valid. Coba lagi nanti.', { status: result.status });
    }
  }

  async function ensureBuildId() {
    if (buildId) return buildId;
    try {
      const result = await raw('/', { accept: 'text/html', auth: false, maxBytes: HTML_LIMIT });
      buildId = /data-build="([^"]+)"/.exec(result.text)?.[1] ?? null;
    } catch { buildId = null; }
    return buildId;
  }

  client.ensureAuth = async () => {
    if (accessToken && (!accessTokenExpires || accessTokenExpires * 1000 > Date.now())) {
      return accessToken;
    }
    if (!jar.size) unauthorized();
    await ensureBuildId();
    const data = await json('/api/auth/session', { auth: false });
    if (!data?.accessToken) unauthorized();
    accessToken = data.accessToken;
    accessTokenExpires = Math.floor((Date.parse(data.expires) || 0) / 1000);
    accountId = data.account?.id ?? data.account_id ?? accountId;
    if (data.user) client.profile = { ...data.user, planType: data.account?.planType ?? null };
    return accessToken;
  };

  client.listModels = async () => {
    if (modelsCache) return modelsCache;
    await client.ensureAuth();
    const data = await json('/backend-api/models?history_and_training_disabled=false');
    modelsCache = {
      defaultModel: data?.default_model_slug ?? null,
      models: (Array.isArray(data?.models) ? data.models : [])
        .filter((model) => typeof model?.slug === 'string' && model.slug)
        .map((model) => ({ slug: model.slug, title: model.title ?? model.slug })),
    };
    return modelsCache;
  };

  async function sentinelHeaders() {
    await ensureBuildId();
    let requirements = null;
    let prepareToken = null;
    try {
      const prepared = await json('/backend-api/sentinel/chat-requirements/prepare', {
        method: 'POST', body: {},
        headers: { [SENTINEL.prepare]: buildPrepareToken() },
      });
      prepareToken = prepared?.prepare_token ?? null;
      if (prepareToken) {
        requirements = await json('/backend-api/sentinel/chat-requirements', {
          method: 'POST', body: {},
          headers: { [SENTINEL.prepare]: prepareToken },
        });
      }
    } catch (error) {
      if (['CHATGPT_UNAUTHORIZED', 'CHATGPT_RATE_LIMIT', 'CHATGPT_CLOUDFLARE'].includes(error?.code)) throw error;
      requirements = null;
    }
    if (!requirements?.token) {
      requirements = await json('/backend-api/sentinel/chat-requirements', {
        method: 'POST', body: { p: buildPrepareToken() },
      });
    }
    if (!requirements?.token) {
      fail('CHATGPT_SENTINEL', 'Sentinel ChatGPT tidak memberikan token. Coba lagi nanti.');
    }
    const headers = { [SENTINEL.requirements]: requirements.token };
    if (prepareToken) headers[SENTINEL.prepare] = prepareToken;
    const pow = requirements.proofofwork;
    if (pow?.required && pow.seed && pow.difficulty) {
      headers[SENTINEL.proof] = solveProofOfWork({ seed: pow.seed, difficulty: pow.difficulty });
    }
    return headers;
  }

  const buildUserMessage = ({ prompt, attachments = [], systemHints = [] }) => {
    const images = attachments.filter((item) => String(item.mimeType ?? '').startsWith('image/'));
    const parts = images.map((image) => ({
      content_type: 'image_asset_pointer',
      asset_pointer: `file-service://${image.fileId}`,
      width: image.width ?? null,
      height: image.height ?? null,
      size_bytes: image.sizeBytes ?? null,
    }));
    parts.push(prompt);
    const metadata = { system_hints: systemHints };
    if (attachments.length) {
      metadata.attachments = attachments.map((item) => ({
        id: item.fileId,
        name: item.name ?? 'lampiran',
        mime_type: item.mimeType ?? 'application/octet-stream',
        size: item.sizeBytes ?? 0,
        ...(item.width ? { width: item.width } : {}),
        ...(item.height ? { height: item.height } : {}),
      }));
    }
    return {
      id: randomUUID(),
      author: { role: 'user' },
      content: { content_type: images.length ? 'multimodal_text' : 'text', parts },
      metadata,
    };
  };

  client.chat = async (prompt, opts = {}) => {
    const textPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    if (!textPrompt) fail('CHATGPT_BAD_INPUT', 'Prompt ChatGPT wajib diisi.');
    const model = opts.model ?? 'auto';
    const systemHints = opts.systemHints ?? [];
    const attachments = opts.attachments ?? [];
    await client.ensureAuth();
    const sentinel = await sentinelHeaders();
    const body = {
      action: 'next',
      messages: [buildUserMessage({ prompt: textPrompt, attachments, systemHints })],
      parent_message_id: client.parentMessageId ?? '00000000-0000-0000-0000-000000000000',
      model,
      timezone_offset_min: new Date().getTimezoneOffset(),
      history_and_training_disabled: false,
      conversation_mode: { kind: 'primary_assistant' },
      force_paragen: false,
      force_rate_limit: false,
      force_use_sse: true,
      reset_rate_limits: false,
      websocket_request_id: randomUUID(),
      system_hints: systemHints,
      supported_encodings: ['v1'],
      supports_buffering: true,
      ...(client.conversationId ? { conversation_id: client.conversationId } : {}),
    };
    const streamOpts = {
      method: 'POST', body, accept: 'text/event-stream',
      maxBytes: STREAM_LIMIT, timeoutMs: STREAM_TIMEOUT_MS,
    };
    let result = await raw('/backend-api/conversation', { ...streamOpts, headers: sentinel });
    if (result.status === 404) {
      // Jalur baru sumber: prepare conduit lalu /f/conversation.
      let conduitToken = null;
      try {
        const prepared = await json('/backend-api/f/conversation/prepare', {
          method: 'POST',
          body: {
            model, system_hints: systemHints,
            timezone_offset_min: new Date().getTimezoneOffset(),
            conversation_id: client.conversationId ?? null,
            ...(client.parentMessageId ? { parent_message_id: client.parentMessageId } : {}),
            ...(attachments.length ? { attachments: attachments.map((item) => item.fileId) } : {}),
          },
          headers: { 'x-oai-mcp-form-version': '2' },
        });
        conduitToken = prepared?.conduit_token ?? null;
      } catch { conduitToken = null; }
      result = await raw('/backend-api/f/conversation', {
        ...streamOpts,
        headers: { ...sentinel, ...(conduitToken ? { 'x-conduit-token': conduitToken } : {}) },
      });
    }
    if (result.status < 200 || result.status >= 300) {
      statusError(result.status, result.headers, result.text);
    }
    const state = parseChatgptSse(result.text);
    if (!state.text && !state.images.length) {
      fail('CHATGPT_EMPTY_RESPONSE', 'ChatGPT selesai tanpa teks/gambar. Coba lagi nanti.');
    }
    client.conversationId = state.conversationId ?? client.conversationId;
    client.parentMessageId = state.parentMessageId ?? client.parentMessageId;
    return {
      text: state.text,
      conversationId: client.conversationId,
      parentMessageId: client.parentMessageId,
      model,
      modelSlug: state.modelSlug,
      title: state.title,
      images: state.images,
    };
  };

  client.uploadFile = async ({ data, name = 'lampiran.bin', mimeType } = {}) => {
    await client.ensureAuth();
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data ?? []);
    if (!buffer.length) fail('CHATGPT_BAD_INPUT', 'File lampiran kosong.');
    if (buffer.length > FILE_LIMIT) fail('CHATGPT_TOO_LARGE', 'File lampiran terlalu besar (maks. 16 MB).');
    const type = mimeType ?? chatgptMimeForName(name);
    const size = chatgptImageSize(buffer);
    const metadata = await json('/backend-api/files', {
      method: 'POST',
      body: {
        file_name: name, file_size: buffer.length, mime_type: type, use_case: 'multimodal',
        ...(size ? { width: size.width, height: size.height } : {}),
      },
    });
    const uploadUrl = metadata?.upload_url;
    const fileId = metadata?.file_id;
    if (!uploadUrl || !fileId) fail('CHATGPT_UPLOAD', 'Metadata unggah ChatGPT tidak lengkap.');
    let parsed;
    try { parsed = new URL(uploadUrl); } catch { fail('CHATGPT_UPLOAD', 'URL unggah ChatGPT tidak valid.'); }
    if (parsed.protocol !== 'https:' || !isBlobHost(parsed.hostname)) {
      fail('CHATGPT_UPLOAD', 'URL unggah ChatGPT ke host tidak dikenal ditolak.');
    }
    let put;
    try {
      put = await http.requestRaw(parsed.href, {
        method: 'PUT',
        headers: {
          'content-type': type, 'x-ms-blob-type': 'BlockBlob', 'x-ms-version': '2020-04-08',
          origin: BASE, referer: `${BASE}/`, 'user-agent': USER_AGENT,
        },
        body: buffer, timeoutMs: 120_000, maxBytes: 64 * 1024,
        validateRedirect: validateBlobUrl,
      });
    } catch (error) {
      if (error instanceof ChatgptError) throw error;
      fail('CHATGPT_UPLOAD', 'Unggah lampiran ke ChatGPT gagal. Coba lagi nanti.');
    }
    if (put.status < 200 || put.status >= 300) {
      fail('CHATGPT_UPLOAD', `Unggah lampiran ke ChatGPT gagal (HTTP ${put.status}).`, { status: put.status });
    }
    const finalized = await json(`/backend-api/files/${encodeURIComponent(fileId)}/uploaded`, {
      method: 'POST', body: {},
    });
    return {
      fileId,
      name: finalized?.file_name ?? name,
      mimeType: finalized?.mime_type ?? type,
      sizeBytes: finalized?.size_bytes ?? finalized?.bytes ?? buffer.length,
      width: finalized?.width ?? size?.width ?? null,
      height: finalized?.height ?? size?.height ?? null,
    };
  };

  client.downloadFile = async (fileId) => {
    await client.ensureAuth();
    const id = String(fileId).replace(/^[a-z-]+:\/\//i, '');
    if (!id || /[^A-Za-z0-9._-]/.test(id)) fail('CHATGPT_BAD_INPUT', 'ID file ChatGPT tidak valid.');
    const data = await json(`/backend-api/files/${encodeURIComponent(id)}/download`);
    if (!data?.download_url) fail('CHATGPT_DOWNLOAD', 'Respons download ChatGPT tidak memuat URL file.');
    let parsed;
    try { parsed = new URL(data.download_url); } catch { fail('CHATGPT_DOWNLOAD', 'URL download ChatGPT tidak valid.'); }
    if (parsed.protocol !== 'https:' || !isBlobHost(parsed.hostname)) {
      fail('CHATGPT_DOWNLOAD', 'URL download ChatGPT ke host tidak dikenal ditolak.');
    }
    let result;
    try {
      result = await http.requestRaw(parsed.href, {
        headers: { 'user-agent': USER_AGENT, accept: '*/*' },
        timeoutMs: 120_000, maxBytes: FILE_LIMIT,
        validateRedirect: validateBlobUrl,
      });
    } catch (error) {
      if (error instanceof ChatgptError) throw error;
      fail('CHATGPT_DOWNLOAD', 'Unduhan file hasil ChatGPT gagal.');
    }
    if (result.status < 200 || result.status >= 300) {
      fail('CHATGPT_DOWNLOAD', `Unduhan file hasil ChatGPT gagal (HTTP ${result.status}).`, { status: result.status });
    }
    return {
      fileId: id,
      fileName: data.file_name ?? `${id}.bin`,
      mimeType: data.mime_type ?? result.contentType ?? null,
      data: Buffer.isBuffer(result.bytes) ? result.bytes : Buffer.from(result.bytes ?? []),
    };
  };

  const resolveImages = async (images) => {
    const resolved = [];
    for (const image of (images ?? []).slice(0, 4)) {
      if (!image.fileId) continue;
      resolved.push({ ...image, ...(await client.downloadFile(image.fileId)) });
    }
    return resolved;
  };

  client.generateImage = async (prompt, opts = {}) => {
    const result = await client.chat(prompt, {
      ...opts, systemHints: opts.systemHints ?? ['picture_v2'],
    });
    result.images = await resolveImages(result.images);
    return result;
  };

  client.editImage = async (prompt, image, opts = {}) => {
    const uploaded = await client.uploadFile(image);
    const result = await client.chat(prompt, {
      ...opts, attachments: [uploaded], systemHints: opts.systemHints ?? ['picture_v2'],
    });
    result.images = await resolveImages(result.images);
    return result;
  };

  return client;
}
