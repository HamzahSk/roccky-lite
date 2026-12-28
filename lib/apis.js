// API publik gratis yang sama dengan roccky_bot (lib/request.js), diadaptasi
// ke ctx.net lite: timeout + cap + SSRF guard tetap berlaku. Tanpa API key.
// Provider bisa mati/berubah sewaktu-waktu — plugin wajib error jujur dan
// sediakan fallback teks; jangan pernah mengarang hasil.
export const PROVIDERS = {
  deline: 'https://api.deline.web.id/',
  faa: 'https://api-faa.my.id/faa/',
  nekolabs: 'https://rynekoo-api.hf.space/',
  nexray: 'https://api.nexray.web.id/',
  zenzxz: 'https://api.zenzxz.my.id/',
};

export function apiUrl(provider, path, params = {}) {
  const base = PROVIDERS[provider];
  if (!base) throw new Error(`provider tidak dikenal: ${provider}`);
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
  return `${base}${String(path).replace(/^\//, '')}${qs.size ? `?${qs}` : ''}`;
}

// JSON atau teks dari provider. Bila provider mengembalikan media biner,
// lempar error bertipe agar plugin memakai apiMedia().
export async function apiJson(net, provider, path, params, opts) {
  const { bytes, contentType } = await net.fetchBytes(apiUrl(provider, path, params), opts);
  if (/^(audio|image|video)\//i.test(contentType)) {
    const err = new Error('provider mengembalikan media, bukan JSON');
    err.code = 'API_MEDIA';
    throw err;
  }
  const text = bytes.toString('utf8');
  try { return JSON.parse(text); } catch { return text; }
}

// Media biner langsung dari provider -> spool disk (cap media config).
export async function apiMedia(net, provider, path, params, opts) {
  return net.spool(apiUrl(provider, path, params), opts);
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
