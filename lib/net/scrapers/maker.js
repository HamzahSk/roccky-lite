// Maker lite: tabel endpoint persis roccky_bot (plugins/maker/*) +
// upload avatar uguu + scraper katalog Template Viral. Nol dep baru;
// transport GET lewat ctx.net (cap/SSRF), satu-satunya POST adalah
// upload ke host tetap uguu.se (sama seperti roccky_bot) karena
// provider maker menerima URL gambar, bukan file. Provider publik
// gratis bisa mati/berubah — pemanggil wajib error jujur.
import { readFile, stat } from 'node:fs/promises';

// --- Reaksi anime (nekos.best; waifu.pics mati 2026-12-28), teks persis
// REACTION_TEXTS roccky_bot. Kategori nekos.best tidak 1:1: shinobu/
// megumin (karakter) -> waifu, bully -> baka, awoo -> nya, glomp ->
// carry, kill -> shoot, cringe -> facepalm (pendekatan terdekat).
// nekos.best mewajibkan User-Agent format aplikasi (403 tanpa itu). ---
export const REACTIONS = {
  kiss: 'kisses', cry: 'cries over', wave: 'waves at', poke: 'pokes',
  waifu: 'admires a waifu with', neko: 'enjoys neko with',
  shinobu: 'looks at Shinobu with', megumin: 'explodes with Megumin and',
  bully: 'bullies', cuddle: 'cuddles', hug: 'hugs', awoo: 'howls awoo at',
  kicked: 'kicks', pat: 'pats the head of', smug: 'shows a smug face to',
  bonk: 'bonks', yeet: 'yeets', blush: 'blushes because of',
  smile: 'smiles at', highfive: 'high-fives', handhold: 'holds hands with',
  nom: 'noms', bite: 'bites', glomp: 'glomps', slap: 'slaps', kill: 'kills',
  happy: 'feels happy with', wink: 'winks at', dance: 'dances with',
  cringe: 'cringes at',
};
export const REACTION_CATEGORIES = {
  kicked: 'kick', shinobu: 'waifu', megumin: 'waifu', bully: 'baka',
  awoo: 'nya', glomp: 'carry', kill: 'shoot', cringe: 'facepalm',
};
export const reactionPath = (command) => REACTION_CATEGORIES[command] || command;
export const reactionUrl = (command) => `https://nekos.best/api/v2/${reactionPath(command)}`;
export const REACTION_HEADERS = { 'user-agent': 'roccky-lite/0.6.0 (WhatsApp bot)' };
// Respons nekos.best: { results: [{ url, ... }] } (gif reaksi, jpg/png waifu/neko).
export const parseReaction = (data) => {
  const url = data?.results?.[0]?.url;
  return /^https:\/\//.test(url || '') ? url : null;
};

// Brat polos: layanan gambar langsung aqul-brat (bratSticker roccky_bot).
export const bratUrl = (text) => `https://aqul-brat.hf.space/?text=${encodeURIComponent(text)}`;

const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const parts = (text) => String(text || '').split('|').map((s) => s.trim());

// Spec maker generik. resolve(text, { pushName }) -> { provider, path,
// params } (provider = kunci lib/net/apis.js) atau { url } langsung.
// avatarKey: nama param yang diisi URL avatar hasil upload uguu.
// needsImage: gambar wajib dari quote/caption (tanpa fallback foto
// profil). resize720: kecilkan lebar ke 720 sebelum upload (wanted/
// wasted di roccky_bot). sticker: hasil dikirim sebagai sticker.
// providerDown: string alasan — provider lama mati (deline/zenzxz
// NXDOMAIN 2026-12-28) / endpoint live error dan belum ada pengganti
// terverifikasi; plugin menjawab jujur tanpa memanggil resolve (spec
// providerDown tidak punya resolve). bigImage: hasil provider sangat
// besar (fakedana ~15 MB) -> spool cap dinaikkan + downscale jpeg.
export const MAKER_SPECS = {
  attp: {
    example: 'hello', max: 150, sticker: true,
    resolve: (text) => ({ provider: 'nexray', path: 'maker/attp', params: { text } }),
  },
  ttp: {
    example: 'hello', max: 150, sticker: true,
    resolve: (text) => ({ provider: 'nexray', path: 'maker/ttp', params: { text } }),
  },
  balogo: {
    example: 'hello',
    resolve: (text) => ({ provider: 'nexray', path: 'maker/balogo', params: { text } }),
  },
  bratanime: {
    example: 'hello', max: 150, sticker: true,
    resolve: (text) => ({ provider: 'nexray', path: 'maker/bratanime', params: { text } }),
  },
  bratgirl: {
    example: 'hello', max: 150, sticker: true,
    providerDown: 'provider bratgirl (deline) sudah mati dan belum ada pengganti terverifikasi — coba perintah brat atau bratanime',
  },
  brat: {
    example: "i'm here", max: 150, sticker: true,
    resolve: (text) => ({ url: bratUrl(text) }),
  },
  // codesnap nexray lambat (~9 dtk live) tapi hidup; spool plugin 30 dtk.
  carbonify: {
    example: "console.log('Starseed')",
    resolve: (text) => ({ provider: 'nexray', path: 'maker/codesnap', params: { code: text } }),
  },
  fakecall: {
    example: 'Big Brother🤍 | 12:34', avatarKey: 'avatar',
    providerDown: 'provider fakecall (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  // fakedana nexray: lambat (~15 dtk) + PNG raksasa (~15 MB, 3935px)
  // -> bigImage (cap spool naik, downscale jpeg sebelum kirim).
  // Flag --crop lama (zenzxz) diterima tapi diabaikan.
  fakedana: {
    example: '100000', bigImage: true,
    resolve: (text) => ({
      provider: 'nexray', path: 'maker/fakedana',
      params: { nominal: text.replace('--crop', '').trim() },
    }),
  },
  fakefbcomment: {
    example: 'excellent! | @itsliaaa', avatarKey: 'url',
    providerDown: 'provider fakefbcomment (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  fakeff: {
    example: 'itsliaaa',
    resolve: (text) => ({ provider: 'nexray', path: 'maker/fakelobyff', params: { nickname: text } }),
  },
  fakeml: {
    example: 'itsliaaa', avatarKey: 'avatar',
    resolve: (text) => ({ provider: 'nexray', path: 'maker/fakelobyml', params: { nickname: text } }),
  },
  fakestory: {
    example: 'nice gurl | @itsliaaa', avatarKey: 'avatar',
    resolve: (text, { pushName }) => {
      const [caption, username] = parts(text);
      return { provider: 'nexray', path: 'maker/fakestory', params: { username: username || pushName, caption } };
    },
  },
  fakethreads: {
    example: 'nice gurl | @itsliaaa', avatarKey: 'avatar',
    resolve: (text, { pushName }) => {
      const [caption, username] = parts(text);
      return {
        provider: 'nexray', path: 'maker/fakethreads',
        params: { username: username || pushName, text: caption, likes: rand(100, 1000) },
      };
    },
  },
  fakettcomment: {
    example: 'ok! | 1 m | @itsliaaa', avatarKey: 'url',
    providerDown: 'provider fakettcomment (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  fakettprofile: {
    example: 'Lia Wynn | @itsliaaa | 10 | 100 | 1000', avatarKey: 'url',
    providerDown: 'provider fakettprofile (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  fakewachannel: {
    example: 'Starseed | 1000 | Weekly fresh updates | 27/05/26', avatarKey: 'url',
    providerDown: 'provider fakewachannel (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  fakewagroup: {
    example: 'Starseed | 1024 | Starseed Community | @itsliaaa | 27/05/26 11:11', avatarKey: 'url',
    providerDown: 'provider fakewagroup (zenzxz) sudah mati dan belum ada pengganti terverifikasi',
  },
  fakeytcomment: {
    example: 'nice gurl | @itsliaaa', avatarKey: 'avatar',
    providerDown: 'provider fakeytcomment (deline) sudah mati dan belum ada pengganti terverifikasi',
  },
  iqc: {
    example: 'hello',
    resolve: (text) => ({ provider: 'nexray', path: 'maker/iqc', params: { text } }),
  },
  msg: {
    example: 'hello | Notify',
    providerDown: 'endpoint maker/msg lagi error (HTTP 500 dari provider) — coba lagi nanti',
  },
  // qc nexray maker/qc (nekolabs space mati -> HTML landing).
  // color wajib nama warna Indonesia: merah/putih/hijau/biru/kuning/
  // oranye/ungu/hitam (error provider, terverifikasi live).
  qc: {
    example: 'hello', max: 150, sticker: true, avatarKey: 'avatar',
    resolve: (text, { pushName }) => ({
      provider: 'nexray', path: 'maker/qc',
      params: { text, name: pushName, color: 'hitam' },
    }),
  },
  smeme: {
    example: 'nice | gurl (reply gambar)', sticker: true, avatarKey: 'background', needsImage: true,
    resolve: (text) => {
      const [top = '', bottom = ''] = parts(text);
      return { provider: 'nexray', path: 'maker/smeme', params: { text_atas: top, text_bawah: bottom } };
    },
  },
  text2qr: {
    example: 'I love you, big brother.',
    resolve: (text) => ({ provider: 'faa', path: 'qr-create', params: { text } }),
  },
  wanted: {
    example: '(reply gambar)', sticker: true, avatarKey: 'url', needsImage: true,
    resize720: true, noText: true,
    providerDown: 'endpoint editor/wanted lagi error (HTTP 500 dari provider) — coba lagi nanti',
  },
  wasted: {
    example: '(reply gambar)', avatarKey: 'url', needsImage: true,
    resize720: true, noText: true,
    resolve: () => ({ provider: 'nexray', path: 'editor/wasted', params: {} }),
  },
};

// Sniff magic bytes (provider sering salah label content-type).
export function sniffMedia(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { kind: 'png', ext: '.png', mime: 'image/png' };
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { kind: 'jpg', ext: '.jpg', mime: 'image/jpeg' };
  }
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'webp', ext: '.webp', mime: 'image/webp' };
  }
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6))) {
    return { kind: 'gif', ext: '.gif', mime: 'image/gif' };
  }
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    return { kind: 'mp4', ext: '.mp4', mime: 'video/mp4' };
  }
  return null;
}

// Upload gambar ke uguu.se (persis uploader roccky_bot) -> URL publik
// untuk param avatar/image provider. File dibatasi 5 MB dan wajib
// gambar yang dikenali magic-nya. fetchImpl bisa diinjeksi untuk tes.
export async function uploadUguu(filePath, { fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  const { size } = await stat(filePath);
  if (!size || size > 5 * 1048576) throw new Error('gambar avatar kosong/terlalu besar (maks 5 MB)');
  const bytes = await readFile(filePath);
  const sniff = sniffMedia(bytes);
  if (!sniff || sniff.kind === 'mp4') throw new Error('file bukan gambar png/jpg/webp/gif yang dikenali');
  const form = new FormData();
  form.append('files[]', new Blob([bytes], { type: sniff.mime }), `${Date.now()}${sniff.ext}`);
  const res = await fetchImpl('https://uguu.se/upload.php', {
    method: 'POST',
    headers: {
      Origin: 'https://uguu.se',
      Referer: 'https://uguu.se/',
      'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
    },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`upload avatar gagal (HTTP ${res.status} dari uguu.se)`);
  const data = await res.json().catch(() => null);
  const url = data?.files?.[0]?.url;
  if (!/^https:\/\//.test(url || '')) throw new Error('upload avatar gagal (respons uguu.se tidak valid)');
  return url.trim();
}

// ============================================================
// Template Viral (templateviral.web.id) — adaptasi scraper
// roccky_bot lib/scrapers/templateviral.js ke ctx.net lite.
// Hanya halaman publik SSR yang dibaca; endpoint JSON tertutup
// tidak dipakai. Halaman publik tidak mengekspos link preset
// alight.link / template_id CapCut: AM diarahkan ke .jjam <link>,
// CapCut dicocokkan judulnya ke capcutSearch (skor di bawah) dan
// hanya padanan kuat non-Pro yang masuk sesi render .capcut.
// ============================================================
const TV_ORIGIN = 'https://templateviral.web.id';
const TV_HOST = 'templateviral.web.id';
const TV_CACHE_TTL_MS = 30 * 60 * 1000;
const TV_CACHE_MAX = 32;
const TV_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
};

const cleanText = (value, max = 300) => (typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null
  : null);
const num = (value) => (value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', middot: '·' };
export const decodeTvEntities = (value) => String(value || '').replace(
  /&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, group) => {
    if (group[0] !== '#') return ENTITIES[group] ?? match;
    const code = /x/i.test(group[1]) ? parseInt(group.slice(2), 16) : parseInt(group.slice(1), 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
    try { return String.fromCodePoint(code); } catch { return match; }
  });
const stripTags = (value) => cleanText(decodeTvEntities(String(value || '').replace(/<[^>]*>/g, ' ')), 1000) || '';

export const normalizeTvTitle = (value) => String(value || '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

const STOPWORDS = new Set([
  'preset', 'presets', 'template', 'alight', 'motion', 'am', 'cc', 'capcut',
  'viral', 'fyp', 'link', 'bio', 'nya', 'yang', 'dan', 'di', 'ke', 'dari',
  'untuk', 'buat', 'style', 'versi', 'ver', 'part', 'by', 'the', 'and',
  'for', 'with', 'new', 'free', 'gratis', 'original', 'ori', 'hd',
]);
const tokensOf = (value) => normalizeTvTitle(value).split(' ').filter(Boolean);
const meaningfulTokens = (value) => {
  const tokens = tokensOf(value);
  const filtered = tokens.filter((token) => !STOPWORDS.has(token));
  return filtered.length ? filtered : tokens;
};

export const scoreTvTitle = (query, title) => {
  const q = normalizeTvTitle(query);
  const t = normalizeTvTitle(title);
  if (!q || !t) return 0;
  if (q === t) return 100;
  if (t.startsWith(q) || q.startsWith(t)) return 90;
  if (t.includes(q) || q.includes(t)) return 75;
  const queryTokens = meaningfulTokens(query);
  if (!queryTokens.length) return 0;
  const titleTokens = new Set(tokensOf(title));
  const matched = queryTokens.filter((token) => titleTokens.has(token)).length;
  return matched ? Math.round((matched / queryTokens.length) * 60) : 0;
};

export const tvAssets = (id) => ({
  url: `${TV_ORIGIN}/id/t/${id}`,
  editorUrl: `${TV_ORIGIN}/id/t/${id}`,
  cover: `${TV_ORIGIN}/api/t/${id}/cover`,
  previewUrl: `${TV_ORIGIN}/api/t/${id}/preview.mp4`,
});

export const parseTvId = (input) => {
  const raw = String(input ?? '').trim();
  if (/^\d{1,12}$/.test(raw)) return raw;
  let url;
  try { url = new URL(raw); } catch {
    throw new Error('Gunakan id template (angka) atau URL templateviral.web.id/t/<id>.');
  }
  if (url.protocol !== 'https:' || (url.hostname !== TV_HOST && url.hostname !== `www.${TV_HOST}`)) {
    throw new Error('URL harus dari templateviral.web.id.');
  }
  const id = url.pathname.match(/^\/(?:id\/)?t\/(\d{1,12})\/?$/)?.[1];
  if (!id) throw new Error('URL Template Viral harus mengarah ke /t/<id>.');
  return id;
};

export const normalizeTvApp = (app) => {
  const value = String(app || '').trim().toLowerCase();
  if (!value) return null;
  if (['am', 'alight-motion', 'alightmotion', 'alight'].includes(value)) return 'alight-motion';
  if (['capcut', 'cc'].includes(value)) return 'capcut';
  throw new Error(`App tidak dikenal: ${value}. Gunakan am atau capcut.`);
};
const safeApp = (app) => { try { return normalizeTvApp(app); } catch { return null; } };

const itemOf = (id, title, app, extra = {}) => ({
  id: String(id),
  title: cleanText(title, 200) || 'Tanpa judul',
  app: app || null,
  slots: num(extra.slots),
  durationS: num(extra.durationS ?? extra.duration_s),
  ...tvAssets(String(id)),
});

export const parseTvListing = (html, { app = null, facet = null, url = null } = {}) => {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  const facets = [];
  const seenFacets = new Set();
  for (const match of source.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeTvEntities(match[1] || match[2] || '');
    let path;
    try { path = new URL(href, TV_ORIGIN).pathname; } catch { continue; }
    const template = path.match(/^\/(?:id\/)?t\/(\d{1,12})\/?$/);
    if (template) {
      if (seen.has(template[1])) continue;
      seen.add(template[1]);
      const alt = match[0].match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      items.push(itemOf(template[1],
        stripTags(match[3]) || decodeTvEntities(alt?.[1] || alt?.[2] || ''), app));
      continue;
    }
    const facetMatch = path.match(/^\/(?:id\/)?(alight-motion|capcut)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
    if (facetMatch && !seenFacets.has(path)) {
      seenFacets.add(path);
      facets.push({ app: facetMatch[1], slug: facetMatch[2], label: stripTags(match[3]) || facetMatch[2] });
    }
  }
  return {
    app, facet, url,
    title: stripTags(source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || null,
    items, facets,
  };
};

export const parseTvDetail = (html, input) => {
  const source = String(html || '');
  let init = {};
  const initMatch = source.match(/window\.__TV_INITIAL__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/);
  if (initMatch) { try { init = JSON.parse(initMatch[1]) || {}; } catch { init = {}; } }
  const id = String(init.id || (input != null ? parseTvId(input) : ''));
  const paragraphs = [...source.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => stripTags(match[1])).filter(Boolean);
  const ssr = source.includes('tv-entry');
  if (!id || (!init.id && !ssr)) {
    throw new Error('Template tidak ditemukan di Template Viral (id mungkin di luar katalog publik).');
  }
  const description = paragraphs.find((p) => /^(Pakai|Use)\s/i.test(p)) || null;
  const detail = {
    id,
    title: cleanText(init.title, 200)
      || stripTags(source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || 'Tanpa judul',
    app: safeApp(init.app)
      || (/alight\s*motion/i.test(description || '') ? 'alight-motion'
        : /capcut/i.test(description || '') ? 'capcut' : null),
    ratio: cleanText(init.ratio, 16),
    durationS: num(init.duration_s),
    slots: num(init.slots),
    author: cleanText(init.author, 160),
    songs: (Array.isArray(init.songs) ? init.songs : []).map((s) => cleanText(s, 160)).filter(Boolean),
    texts: [],
    description,
    related: [],
    ...tvAssets(id),
  };
  const meta = (description || '').match(/\((\d+)\s*(?:foto|photo slots?|photos?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:detik|s|seconds?)\s*,\s*(\d+\s*:\s*\d+)\)/i);
  if (meta) {
    detail.slots ??= Number(meta[1]);
    detail.durationS ??= Number(meta[2]);
    detail.ratio ??= meta[3].replace(/\s+/g, '');
  }
  for (const paragraph of paragraphs) {
    const texts = paragraph.match(/^(?:Teks di template|Text in template)\s*:\s*([\s\S]+)$/i);
    if (texts) detail.texts = texts[1].split('·').map((p) => cleanText(p, 160)).filter(Boolean);
    const songs = paragraph.match(/^(?:Lagu|Songs?)\s*:\s*([\s\S]+)$/i);
    if (songs && !detail.songs.length) {
      detail.songs = songs[1].split('·').map((p) => cleanText(p, 160)).filter(Boolean);
    }
    const author = paragraph.match(/^(?:Kreator|Creator)\s*:\s*([\s\S]+)$/i);
    if (author && !detail.author) detail.author = cleanText(author[1], 160);
  }
  const related = Array.isArray(init.related) && init.related.length
    ? init.related.filter((e) => e && /^\d{1,12}$/.test(String(e.id)))
      .map((e) => itemOf(e.id, e.title, safeApp(e.app), e))
    : parseTvListing(source).items;
  const seenRelated = new Set();
  detail.related = related.filter((e) => e.id !== id && !seenRelated.has(e.id) && seenRelated.add(e.id));
  return detail;
};

// Cache halaman per URL (katalog jarang berubah; hemat bandwidth panel).
const tvCache = new Map();
export const clearTvCache = () => tvCache.clear();

async function fetchTvPage(net, path) {
  const url = `${TV_ORIGIN}${path}`;
  const hit = tvCache.get(url);
  if (hit && Date.now() - hit.at < TV_CACHE_TTL_MS) return hit.html;
  let html;
  try {
    html = await net.fetchText(url, { headers: TV_HEADERS, maxBytes: 4 * 1048576, timeoutMs: 20_000 });
  } catch (cause) {
    const msg = String(cause?.message || cause);
    if (/HTTP 404/.test(msg)) throw new Error('Halaman Template Viral tidak ditemukan.');
    if (/HTTP (403|429)/.test(msg)) throw new Error(`Template Viral menolak permintaan dari server ini (${msg.match(/HTTP \d+/)[0]}).`);
    throw new Error(`Template Viral tidak dapat dihubungi dari server ini (${msg}).`);
  }
  if (tvCache.size >= TV_CACHE_MAX) tvCache.delete(tvCache.keys().next().value);
  tvCache.set(url, { at: Date.now(), html });
  return html;
}

export async function tvListing(net, app, facet) {
  const normalizedApp = normalizeTvApp(app);
  const slug = facet ? String(facet).trim().toLowerCase() : null;
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('Facet tidak valid. Contoh: 3-foto atau 9-16.');
  }
  if (slug && !normalizedApp) throw new Error('Facet butuh app: gunakan am atau capcut.');
  const path = normalizedApp ? `/id/${normalizedApp}${slug ? `/${slug}` : ''}` : '/id';
  const listing = parseTvListing(await fetchTvPage(net, path),
    { app: normalizedApp, facet: slug, url: `${TV_ORIGIN}${path}` });
  if (!listing.items.length) {
    throw new Error(slug
      ? `Tidak ada template untuk facet ${slug}. Contoh facet: 3-foto, 9-16.`
      : 'Katalog Template Viral kosong/tidak terbaca saat ini.');
  }
  return listing;
}

export async function tvDetail(net, input) {
  const id = parseTvId(input);
  return parseTvDetail(await fetchTvPage(net, `/id/t/${id}`), id);
}

export async function tvSearch(net, query) {
  const keyword = cleanText(query, 120);
  if (!keyword || !normalizeTvTitle(keyword)) throw new Error('Kata kunci pencarian wajib diisi.');
  const settled = await Promise.allSettled([
    tvListing(net, null, null),
    tvListing(net, 'alight-motion', null),
    tvListing(net, 'capcut', null),
  ]);
  const listings = settled.filter((e) => e.status === 'fulfilled').map((e) => e.value);
  if (!listings.length) throw settled[0].reason;
  const byId = new Map();
  for (const listing of listings) for (const item of listing.items) {
    const existing = byId.get(item.id);
    if (!existing) byId.set(item.id, item);
    else if (!existing.app && item.app) byId.set(item.id, { ...item, title: existing.title });
  }
  return [...byId.values()]
    .map((item) => ({ ...item, score: scoreTvTitle(keyword, item.title) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || Number(b.id) - Number(a.id))
    .slice(0, 30);
}

// Skor padanan template CapCut (hasil capcutSearch) untuk detail
// Template Viral: judul utama, bonus durasi/rasio/slot bila datanya ada
// (pola roccky_bot scoreTemplateViralCapcutMatch).
export const scoreTvCapcutMatch = (detail, candidate) => {
  if (!detail?.title || !candidate?.title) return 0;
  let score = scoreTvTitle(detail.title, candidate.title);
  if (!score) return 0;
  const candidateDurationS = num(candidate.durationMs) != null
    ? candidate.durationMs / 1000 : num(candidate.durationS);
  if (detail.durationS != null && candidateDurationS != null) {
    const diff = Math.abs(detail.durationS - candidateDurationS);
    if (diff <= 1) score += 10;
    else if (diff <= 3) score += 5;
  }
  const candidateSlots = num(candidate.photoSlots ?? candidate.slots);
  if (detail.slots != null && candidateSlots != null && detail.slots === candidateSlots) score += 10;
  if (detail.ratio && candidate.width && candidate.height) {
    const [w, h] = detail.ratio.split(':').map(Number);
    if (w && h && Math.abs(candidate.width / candidate.height - w / h) < 0.02) score += 5;
  }
  return score;
};
// Padanan "kuat" = judul persis/memuat (skor judul >= 75) — token mirip
// saja tidak cukup untuk tombol render langsung.
export const pickTvCapcutMatch = (detail, results) => {
  let best = null;
  for (const candidate of results || []) {
    if (!candidate?.id) continue;
    const titleScore = scoreTvTitle(detail?.title, candidate.title);
    const score = scoreTvCapcutMatch(detail, candidate);
    if (!best || score > best.score) best = { candidate, score, titleScore, strong: titleScore >= 75 };
  }
  return best;
};
