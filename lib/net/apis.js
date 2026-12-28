// API publik gratis (provider sama seperti roccky_bot, domain
// diverifikasi live 2026-12-28): nexray pindah api.nexray.web.id
// (NXDOMAIN mati) -> api.nexray.loc.cc (hidup, path sama); deline &
// zenzxz NXDOMAIN mati total — mapping-nya sudah diremap ke provider
// hidup, kunci lama sengaja dihapus agar tidak ada yang memanggil
// host mati lagi. Transport ctx.net: timeout + cap + SSRF guard.
// Circuit breaker ringan per provider: gagal 3x berturut -> skip
// 5 menit (langsung error ramah, pemanggil bisa fallback), Map
// in-memory tanpa timer; sukses mereset hitungan.
import { providerDownError } from '../core/errors.js';

export const PROVIDERS = {
  faa: 'https://api-faa.my.id/faa/',
  nekolabs: 'https://rynekoo-api.hf.space/',
  nexray: 'https://api.nexray.loc.cc/',
};

const BREAKER_FAILS = 3;
const BREAKER_OPEN_MS = 5 * 60 * 1000;
const breaker = new Map(); // provider -> { fails, until }

export function providerStatus(provider) {
  const b = breaker.get(provider);
  return { fails: b?.fails || 0, open: Boolean(b && b.until > Date.now()) };
}
export function resetBreaker() { breaker.clear(); }

function breakerCheck(provider) {
  const b = breaker.get(provider);
  if (b && b.until > Date.now()) throw providerDownError();
}
function breakerOk(provider) { breaker.delete(provider); }
function breakerFail(provider) {
  const b = breaker.get(provider) || { fails: 0, until: 0 };
  b.fails += 1;
  if (b.fails >= BREAKER_FAILS) {
    b.until = Date.now() + BREAKER_OPEN_MS;
    b.fails = 0;
    console.error(`[lite] provider ${provider} gagal ${BREAKER_FAILS}x, circuit breaker buka 5 menit`);
  }
  breaker.set(provider, b);
}

export function apiUrl(provider, path, params = {}) {
  const base = PROVIDERS[provider];
  if (!base) throw providerDownError();
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
  return `${base}${String(path).replace(/^\//, '')}${qs.size ? `?${qs}` : ''}`;
}

// JSON atau teks dari provider. Bila provider mengembalikan media biner,
// lempar error bertipe agar plugin memakai apiMedia().
export async function apiJson(net, provider, path, params, opts) {
  breakerCheck(provider);
  try {
    const { bytes, contentType } = await net.fetchBytes(apiUrl(provider, path, params), opts);
    if (/^(audio|image|video)\//i.test(contentType)) {
      const err = new Error('provider mengembalikan media, bukan JSON');
      err.code = 'API_MEDIA';
      throw err;
    }
    const text = bytes.toString('utf8');
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    if (data && typeof data === 'object' && data.status === false) {
      throw new Error(`provider ${provider} menolak: ${String(data.error || data.message || 'gagal').slice(0, 120)}`);
    }
    breakerOk(provider);
    return data;
  } catch (error) {
    // Hanya kegagalan transport/provider yang dihitung breaker; penolakan
    // karena input user (status:false/400) bukan tanda provider down.
    if (error.code !== 'API_MEDIA' && /HTTP (403|429|5\d\d)|ENOTFOUND|EAI_AGAIN|ECONN|timeout|aborted|fetch failed/i
      .test(String(error.message))) breakerFail(provider);
    throw error;
  }
}

// Media biner langsung dari provider -> spool disk (cap media config).
export async function apiMedia(net, provider, path, params, opts) {
  breakerCheck(provider);
  try {
    const spool = await net.spool(apiUrl(provider, path, params), opts);
    breakerOk(provider);
    return spool;
  } catch (error) {
    breakerFail(provider);
    throw error;
  }
}

// Cari URL media pertama di respons JSON provider (bentuknya beda-beda:
// {result:{url}}, {data:[{url}]}, {url}, {result:'https://...'} dll).
const URL_KEYS = ['url', 'download', 'downloadUrl', 'link', 'media', 'image', 'video', 'audio', 'result', 'data'];
export function pickUrl(value, depth = 0) {
  if (depth > 5 || value == null) return null;
  if (typeof value === 'string') return /^https?:\/\//.test(value) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) { const hit = pickUrl(item, depth + 1); if (hit) return hit; }
    return null;
  }
  if (typeof value === 'object') {
    for (const key of URL_KEYS) {
      if (key in value) { const hit = pickUrl(value[key], depth + 1); if (hit) return hit; }
    }
    for (const v of Object.values(value)) { const hit = pickUrl(v, depth + 1); if (hit) return hit; }
  }
  return null;
}

// Cari teks hasil pertama (result/response/output/message/answer).
export function pickText(value, depth = 0) {
  if (depth > 4 || value == null) return null;
  if (typeof value === 'string') return value.trim() ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) { const hit = pickText(item, depth + 1); if (hit) return hit; }
    return null;
  }
  if (typeof value === 'object') {
    for (const key of ['result', 'response', 'output', 'answer', 'message', 'text', 'data']) {
      if (key in value) { const hit = pickText(value[key], depth + 1); if (hit) return hit; }
    }
  }
  return null;
}

// Kirim media hasil provider: spool URL lalu sendMedia, cleanup selalu.
// type ditebak dari content-type spool bila tidak dipaksa.
export async function sendApiMedia(ctx, url, { type, caption, fileName } = {}) {
  const spool = await ctx.net.spool(url);
  try {
    const ct = spool.contentType || '';
    const kind = type || (/^image\//.test(ct) ? 'image'
      : /^video\//.test(ct) ? 'video'
        : /^audio\//.test(ct) ? 'audio' : 'document');
    return await ctx.ui.sendMedia(ctx.client, ctx.jid, {
      type: kind, media: spool.path, mimetype: ct || undefined, caption, fileName,
    });
  } finally { spool.cleanup(); }
}
