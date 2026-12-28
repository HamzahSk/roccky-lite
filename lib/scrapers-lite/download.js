// Scraper download lite — adaptasi lib/scrapers/* roccky_bot ke ctx.net
// (fetchJson/fetchText/spool: timeout + cap + SSRF guard host). Tanpa
// axios/cheerio: parse HTML pakai regex terbatas + JSON tertanam halaman.
//
// Diverifikasi LIVE dari workspace 2026-12-28 (fixture respons asli
// tersanitasi di test/fixtures/download/, tes offline
// test/download-fixtures.mjs). Temuan kunci:
// - TikWM API POST hidup dari workspace (semua varian UA 200); root GET
//   403 Cloudflare. HTTP 403 dari panel = reputasi IP panel di CF,
//   bukan header/body — fallback snaptik -> savetik -> nexray wajib ada.
// - y2-mate.sc token berubah bentuk: var token={"signature","expires"}
//   (dulu string) dan header X-Init-Token "signature,expires".
// - nexray pindah api.nexray.loc.cc dan path-nya downloader/* (bukan
//   download/*); origin-nya kadang 502 (retry 1x). downloader/instagram
//   mengembalikan URL rusak, yang benar v2/instagram.
// - IG/FB halaman langsung dari IP datacenter = shell/login/400, jadi
//   nexray jadi fallback nyata; Douyin short-link wajib UA iPhone
//   (UA desktop dialihkan ke shell douyin.com tanpa data).
//
// CATATAN POST: fondasi net v0.6.1 menyediakan postForm/postJson +
// session() cookie jar + spool(headers); postJson() di bawah memakai
// itu. Fallback fetch langsung HANYA ke host tetap allowlist bila
// fondasi lama (URL user tidak pernah di-fetch, hanya jadi isi body).
import { createHmac } from 'node:crypto';
import { apiJson } from '../apis.js';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) '
  + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const PAGE_HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const PAGE_MAX = 4 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const cleanText = (value, max = 250) => (typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) || null : null);
export const fmtDuration = (sec) => {
  const s = Math.round(Number(sec) || 0);
  if (!s) return null;
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const d = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(d).padStart(2, '0')}`
    : `${m}:${String(d).padStart(2, '0')}`;
};
export const fmtBytes = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return null;
  return v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;
};
export const extractUrl = (text) => String(text || '')
  .match(/https?:\/\/[^\s<>"']+/)?.[0].replace(/[),.!?;]+$/, '') || null;
// "292 s" / "11 seconds" / "38.9 s" / "6:14" / 19 -> detik
export const parseDurationText = (value) => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const s = String(value || '').trim();
  const colon = s.match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/);
  if (colon) return Number(colon[1] || 0) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
  const plain = s.match(/^([\d.]+)\s*(?:s|sec|seconds?|detik)?$/i);
  return plain ? Number(plain[1]) || null : null;
};

// Error ramah untuk user (userError) + detail teknis internal terpisah
// (err.detail, untuk log koordinator; jangan ditampilkan ke user).
export function fail(message, detail) {
  const err = Object.assign(new Error(message), { userError: true });
  if (detail) err.detail = String(detail).slice(0, 500);
  return err;
}
const detailOf = (e) => e?.detail || e?.message || String(e);

// Jalankan provider berurutan; semua gagal -> satu pesan ramah.
async function chain(label, providers, friendly, { keepLast = false } = {}) {
  const details = [];
  let last = null;
  for (const [name, fn] of providers) {
    try { return await fn(); } catch (e) { last = e; details.push(`${name}: ${detailOf(e)}`); }
  }
  // keepLast: pesan provider terakhir lebih informatif dari generik
  // (mis. Terabox: nama file terbaca tapi butuh captcha).
  if (keepLast && last?.userError) {
    last.detail = `${label} | ${details.join(' | ')}`.slice(0, 500);
    throw last;
  }
  throw fail(friendly, `${label} | ${details.join(' | ')}`);
}

const hostIs = (url, hosts) => !url.port
  && hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
export function parseUrl(input, hosts, label) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch { throw fail(`Gunakan URL ${label} yang valid.`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || (hosts && !hostIs(url, hosts))) throw fail(`Gunakan URL ${label} yang valid.`);
  url.protocol = 'https:';
  return url;
}
const mediaUrl = (value) => {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.port && !url.username ? url.href : null;
  } catch { return null; }
};

// Halaman publik (redirect diikuti ctx.net).
async function page(net, url, label, headers = PAGE_HEADERS) {
  try {
    return await net.fetchText(url, { headers, maxBytes: PAGE_MAX, timeoutMs: 20_000 });
  } catch (e) {
    throw fail(`${label} tidak dapat dibuka dari server ini. `
      + 'Postingan mungkin privat/dihapus, atau server ditolak platform.', detailOf(e));
  }
}
const unescapeHtml = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export const metaContent = (html, prop) => {
  const m = String(html).match(new RegExp(
    `<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]*)"`, 'i'))
    || String(html).match(new RegExp(
      `<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${prop}"`, 'i'));
  return m ? unescapeHtml(m[1]) : null;
};
function pageJson(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script\b[^>]*type="application\/json"[^>]*>([^]*?)<\/script>/g)) {
    try { out.push(JSON.parse(m[1])); } catch { /* abaikan blok rusak */ }
    if (out.length >= 40) break;
  }
  return out;
}
function walk(value, visit, budget = { n: 30000 }) {
  const stack = [value];
  while (stack.length && budget.n > 0) {
    const item = stack.pop();
    if (!item || typeof item !== 'object') continue;
    budget.n -= 1;
    if (!Array.isArray(item)) visit(item);
    for (const child of Object.values(item)) stack.push(child);
  }
}

// --- POST terbatas host tetap (lihat catatan kepala file) ---
const POST_HOSTS = new Set([
  'www.tikwm.com', 'tikwm.com', 'snaptik.fi', 'savetik.io',
  'hub.convert1s.com', 'api-wh.savefrom.co.id', 'ytdownloaderhub.com',
  'getstickerpack.com', 'api.sticker.ly',
]);
export async function postJson(net, url, {
  body, headers = {}, contentType, timeoutMs = 25_000, jar,
} = {}) {
  // Fondasi net v0.6.1: postForm(url, fields, opts) / postJson(url,
  // data, opts) -> { text, contentType, status, json() }.
  if (typeof net?.postJson === 'function' && typeof net?.postForm === 'function') {
    try {
      const isForm = /x-www-form-urlencoded/.test(contentType || '');
      const res = isForm
        ? await net.postForm(url, new URLSearchParams(body), { headers, timeoutMs })
        : await net.postJson(url, body, { headers, timeoutMs });
      return res.json();
    } catch (e) {
      if (e.userError) throw e;
      throw fail('Provider menolak permintaan dari server ini. Coba lagi nanti.',
        `POST ${new URL(url).hostname}: ${e.message}`);
    }
  }
  let target = new URL(url);
  for (let hop = 0; hop <= 3; hop += 1) {
    if (target.protocol !== 'https:' || !POST_HOSTS.has(target.hostname)) {
      throw fail('Provider tidak dapat dihubungi dari server ini.',
        `POST host tidak diizinkan: ${target.hostname}`);
    }
    const cookie = jar?.get(target.hostname);
    const res = await fetch(target, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': UA, accept: 'application/json',
        ...(contentType ? { 'content-type': contentType } : {}),
        ...(cookie ? { cookie } : {}), ...headers,
      },
      body,
    }).catch((e) => {
      throw fail('Provider tidak dapat dihubungi dari server ini.',
        `POST ${target.hostname}: ${e.message}`);
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    if (jar && setCookie.length) {
      jar.set(target.hostname, setCookie.map((c) => c.split(';')[0]).join('; '));
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      const next = new URL(res.headers.get('location'), target);
      if (next.hostname !== target.hostname) {
        throw fail('Provider tidak dapat dihubungi dari server ini.',
          `POST redirect lintas host: ${target.hostname} -> ${next.hostname}`);
      }
      target = next;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw fail('Provider menolak permintaan dari server ini. Coba lagi nanti.',
        `HTTP ${res.status} dari ${target.hostname}`);
    }
    const reader = res.body.getReader();
    const chunks = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2 * 1024 * 1024) {
        await reader.cancel().catch(() => {});
        throw fail('Provider mengembalikan respons terlalu besar.', `POST ${target.hostname} >2MB`);
      }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks, total).toString('utf8')); } catch {
      throw fail('Provider mengembalikan respons yang tidak valid.',
        `POST ${target.hostname} bukan JSON`);
    }
  }
  throw fail('Provider tidak dapat dihubungi dari server ini.', 'POST terlalu banyak redirect');
}

// Provider nexray (api.nexray.loc.cc/downloader/*): origin kadang 502
// sesaat, retry 1x hanya untuk kegagalan transport/5xx.
async function nexray(net, path, url) {
  let last;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await apiJson(net, 'nexray', `downloader/${path}`, { url }, { timeoutMs: 35_000 });
    } catch (e) {
      last = e;
      if (!/HTTP 50[234]|timeout|ECONNRESET|socket/i.test(detailOf(e))) break;
      if (attempt === 0) await sleep(1800);
    }
  }
  throw last;
}
const nexResult = (data) => {
  if (!data?.status || data.result == null) {
    throw fail('Provider gagal mengambil data ini. Coba lagi nanti.',
      `nexray status=${data?.status} error=${String(data?.error || '').slice(0, 160)}`);
  }
  return data.result;
};

// ================= TikTok: tikwm -> snaptik -> savetik -> nexray =================
// Bukti live 2026-12-28: tikwm POST 200 (code 0) semua varian UA dari
// workspace; 403 panel = CF vs IP panel. Rate limit tikwm code -1
// ("1 request/second") -> tunggu lalu ulang 1x sebelum fallback.
export function parseTikwm(json) {
  if (json?.code != 0 || !json.data) {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      `tikwm code=${json?.code} msg=${String(json?.msg || '').slice(0, 160)}`);
  }
  const d = json.data;
  const out = {
    title: cleanText(d.title), author: cleanText(d.author?.nickname || d.author?.unique_id, 160),
    duration: Number(d.duration) || null, thumbnail: mediaUrl(d.cover || d.origin_cover),
    play: mediaUrl(d.hdplay || d.play), wmplay: mediaUrl(d.wmplay), music: mediaUrl(d.music),
    images: (Array.isArray(d.images) ? d.images : []).map(mediaUrl).filter(Boolean).slice(0, 20),
    size: Number(d.hd_size || d.size) || null, source: 'tikwm',
  };
  if (!out.play && !out.images.length && !out.music) {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      'tikwm tanpa media');
  }
  return out;
}
async function tikwmOnce(net, href, host) {
  const json = await postJson(net, `https://${host}/api/`, {
    contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
    headers: {
      'user-agent': MOBILE_UA, origin: `https://${host}`, referer: `https://${host}/`,
      'x-requested-with': 'XMLHttpRequest',
    },
    body: new URLSearchParams({ url: href, hd: '1' }).toString(),
  });
  if (json?.code == -1 && /limit/i.test(String(json.msg || ''))) {
    await sleep(1500);
    return parseTikwm(await postJson(net, `https://${host}/api/`, {
      contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
      headers: {
        'user-agent': MOBILE_UA, origin: `https://${host}`, referer: `https://${host}/`,
        'x-requested-with': 'XMLHttpRequest',
      },
      body: new URLSearchParams({ url: href, hd: '1' }).toString(),
    }));
  }
  return parseTikwm(json);
}
export function parseSnaptik(json) {
  const links = json?.download_link && typeof json.download_link === 'object' ? json.download_link : {};
  const linkOf = (v) => mediaUrl(typeof v === 'string' ? v : v?.url || v?.download_url);
  const images = [json?.photos, json?.images, links.photos,
    Array.isArray(links.no_watermark) ? links.no_watermark : null]
    .find((a) => Array.isArray(a) && a.length)?.map(linkOf).filter(Boolean).slice(0, 20) || [];
  const out = {
    title: cleanText(json?.title || json?.description),
    author: cleanText(json?.artist || json?.author?.nickname || json?.author?.username, 160),
    duration: parseDurationText(json?.duration), thumbnail: mediaUrl(json?.cover),
    play: linkOf(links.no_watermark_hd) || linkOf(links.no_watermark),
    wmplay: linkOf(links.watermark_hd) || linkOf(links.watermark),
    music: mediaUrl(json?.audio) || linkOf(links.mp3), images, size: null, source: 'snaptik',
  };
  if (!out.play && !out.images.length && !out.music) {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      'snaptik tanpa media');
  }
  return out;
}
export function parseSavetik(json) {
  if (json?.status !== 'ok' || typeof json.data !== 'string') {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      `savetik status=${json?.status}`);
  }
  const html = json.data;
  const anchors = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^]*?)<\/a>/gi)]
    .map((m) => ({ url: mediaUrl(unescapeHtml(m[1])), label: m[2].replace(/<[^>]+>/g, ' ') }))
    .filter((a) => a.url);
  const videos = anchors.filter((a) => /download (mp4|video)/i.test(a.label));
  const images = [...html.matchAll(/download-items__btn[^>]*>\s*<a\b[^>]*href="([^"]+)"/gi)]
    .map((m) => mediaUrl(unescapeHtml(m[1]))).filter(Boolean).slice(0, 20);
  const out = {
    title: cleanText(unescapeHtml(html.match(/<h3[^>]*>([^<]+)<\/h3>/i)?.[1] || '')),
    author: null, duration: null,
    thumbnail: mediaUrl(unescapeHtml(
      html.match(/image-tik[^>]*>\s*<img[^>]+src="([^"]+)"/i)?.[1]
      || html.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '')),
    play: videos[0]?.url || null, wmplay: videos[1]?.url || null,
    music: anchors.find((a) => /download mp3/i.test(a.label))?.url
      || mediaUrl(unescapeHtml(html.match(/data-audiourl="([^"]+)"/i)?.[1] || '')),
    images, size: null, source: 'savetik',
  };
  if (!out.play && !out.images.length && !out.music) {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      'savetik tanpa media');
  }
  return out;
}
export function parseNexrayTiktok(data) {
  const r = nexResult(data);
  const out = {
    title: cleanText(r.title), author: cleanText(r.author?.nickname || r.author?.fullname, 160),
    duration: parseDurationText(r.duration), thumbnail: mediaUrl(r.cover),
    play: mediaUrl(typeof r.data === 'string' ? r.data : r.data?.[0]?.url),
    wmplay: null, music: mediaUrl(r.music_info?.url), images: [],
    size: Number(r.size_nowm_hd || r.size_nowm) || null, source: 'nexray',
  };
  if (!out.play && !out.music) {
    throw fail('Video TikTok tidak bisa diproses. Pastikan tautan publik dan coba lagi.',
      'nexray tiktok tanpa media');
  }
  return out;
}
export async function tiktok(net, input) {
  const url = parseUrl(input, ['tiktok.com'], 'TikTok');
  return chain('tiktok', [
    ['tikwm', () => tikwmOnce(net, url.href, 'www.tikwm.com')],
    ['tikwm-no-www', () => tikwmOnce(net, url.href, 'tikwm.com')],
    ['snaptik', async () => parseSnaptik(await postJson(net, 'https://snaptik.fi/api/tiktok', {
      contentType: 'application/json', timeoutMs: 30_000,
      headers: {
        origin: 'https://snaptik.fi', referer: 'https://snaptik.fi/id/download-tiktok-video',
        'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
      },
      body: JSON.stringify({ url: url.href }),
    }))],
    ['savetik', async () => parseSavetik(await postJson(net, 'https://savetik.io/api/ajaxSearch', {
      contentType: 'application/x-www-form-urlencoded; charset=UTF-8', timeoutMs: 35_000,
      headers: {
        'user-agent': MOBILE_UA, origin: 'https://savetik.io',
        referer: 'https://savetik.io/en', 'x-requested-with': 'XMLHttpRequest',
      },
      body: new URLSearchParams({ q: url.href, cursor: '0', page: '0', lang: 'en' }).toString(),
    }))],
    ['nexray', async () => parseNexrayTiktok(await nexray(net, 'tiktok', url.href))],
  ], 'TikTok gagal diambil dari semua provider. Pastikan video publik, lalu coba lagi beberapa menit lagi.');
}

// ================= Douyin: halaman share (UA iPhone) -> nexray =================
export function parseDouyin(html) {
  let result;
  try {
    const raw = html.match(/window\._ROUTER_DATA\s*=\s*([^]*?)<\/script>/)?.[1].trim().replace(/;$/, '');
    result = Object.values(JSON.parse(raw).loaderData).find((d) => d?.videoInfoRes)?.videoInfoRes;
  } catch { /* di bawah */ }
  const post = result?.item_list?.[0];
  if (!post) return null;
  const first = (list) => (Array.isArray(list) ? list : []).map(mediaUrl).find(Boolean) || null;
  const images = (post.images || []).flatMap((img) => (first(img?.url_list)
    ? [{ type: 'image', url: first(img.url_list) }] : []));
  const video = first(post.video?.play_addr?.url_list);
  return {
    title: cleanText(post.desc), author: cleanText(post.author?.nickname, 160),
    duration: post.video?.duration ? post.video.duration / 1000 : null,
    thumbnail: first(post.video?.cover?.url_list),
    media: images.length ? images : video ? [{ type: 'video', url: video }] : [],
    music: first(post.music?.play_url?.url_list),
    source: 'douyin',
  };
}
export function parseNexrayDouyin(data) {
  const r = nexResult(data);
  const media = (Array.isArray(r.data) ? r.data : []).flatMap((m) => (mediaUrl(m?.url)
    ? [{ type: m.type === 'image' || m.type === 'photo' ? 'image' : 'video', url: mediaUrl(m.url) }] : []));
  if (!media.length) throw fail('Postingan Douyin tidak ditemukan atau tidak publik.', 'nexray douyin tanpa media');
  return {
    title: cleanText(r.title), author: cleanText(r.author?.nickname || r.author?.fullname, 160),
    duration: parseDurationText(r.duration), thumbnail: mediaUrl(r.cover),
    media, music: mediaUrl(r.music_info?.url), source: 'nexray',
  };
}
export async function douyin(net, input) {
  const url = parseUrl(input, ['douyin.com', 'iesdouyin.com'], 'Douyin');
  const direct = async () => {
    const located = url.pathname.match(/\/(video|note|slides)\/(\d{8,25})/)
      || (url.searchParams.get('modal_id') ? [null, 'video', url.searchParams.get('modal_id')] : null);
    const headers = { ...PAGE_HEADERS, 'user-agent': IPHONE_UA };
    let data = null;
    if (located) {
      const kind = located[1] === 'video' ? 'video' : 'note';
      data = parseDouyin(await page(net,
        `https://www.iesdouyin.com/share/${kind}/${located[2]}/`, 'Douyin', headers));
    } else {
      // Short link: UA iPhone wajib, UA desktop dialihkan ke shell
      // douyin.com tanpa _ROUTER_DATA (terverifikasi live).
      data = parseDouyin(await page(net, url.href, 'Douyin', headers));
    }
    if (!data?.media.length) {
      throw fail('Postingan Douyin tidak ditemukan, privat, atau tidak memuat media yang bisa diunduh.',
        'douyin direct tanpa media');
    }
    // Audio terpisah sering kosong di halaman share; nexray punya
    // music_info — tapi hanya kejar bila pemanggil butuh? Plugin
    // membedakan doump3 dari d.music, jadi lengkapi di sini bila kosong.
    if (!data.music) {
      try {
        const alt = parseNexrayDouyin(await nexray(net, 'douyin', url.href));
        if (alt.music) data.music = alt.music;
      } catch { /* musik tetap kosong, video tetap terkirim */ }
    }
    return data;
  };
  return chain('douyin', [
    ['direct', direct],
    ['nexray', async () => parseNexrayDouyin(await nexray(net, 'douyin', url.href))],
  ], 'Douyin gagal diambil. Pastikan postingan publik, lalu coba lagi beberapa menit lagi.');
}

// ================= Facebook: halaman langsung -> nexray =================
async function facebookDirect(net, url) {
  const html = await page(net, url.href, 'Facebook');
  const id = url.searchParams.get('v')?.match(/^\d+$/)?.[0]
    || url.pathname.match(/\/(?:reel|videos(?:\/[^/]+)?)\/(\d+)/)?.[1] || null;
  const videos = new Map(); const details = new Map(); const audio = new Map(); const owners = new Map();
  for (const data of pageJson(html)) walk(data, (item) => {
    const key = String(item.id || '');
    if (key && (item.browser_native_sd_url || item.browser_native_hd_url) && !videos.has(key)) videos.set(key, item);
    if (key && (item.playable_duration_in_ms || item.length_in_second || item.thumbnailImage
      || item.preferred_thumbnail || item.owner?.name)) details.set(key, { ...item, ...details.get(key) });
    if (item.video_owner?.name && item.playback_video?.id) owners.set(String(item.playback_video.id), item.video_owner.name);
    if (item.video_id && Array.isArray(item.representations)) {
      const track = item.representations
        .filter((v) => v?.mime_type === 'audio/mp4' && mediaUrl(v.base_url))
        .sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
      if (track || !audio.has(String(item.video_id))) audio.set(String(item.video_id), track || null);
    }
  });
  const key = (id && videos.has(id)) ? id : videos.keys().next().value;
  const video = videos.get(key);
  if (!video) {
    throw fail('Video Facebook tidak ditemukan/tidak publik, atau Facebook meminta login dari server ini.',
      'facebook direct tanpa browser_native url');
  }
  const heightOf = (u, fallback) => {
    try {
      return Number(JSON.parse(Buffer.from(new URL(u).searchParams.get('efg'), 'base64')
        .toString('utf8')).vencode_tag.match(/_(\d{3,4})p/)[1]) || fallback;
    } catch { return fallback; }
  };
  const variants = [[video.browser_native_hd_url, 720], [video.browser_native_sd_url, 360]]
    .flatMap(([value, fb]) => (mediaUrl(value) ? [{ url: mediaUrl(value), height: heightOf(value, fb) }] : []));
  const detail = details.get(key) || {}; const track = audio.get(key);
  return {
    title: cleanText((metaContent(html, 'og:title') || '')
      .replace(/^(?:[\d.,]+[KMB]? (?:views|reactions|shares|comments)(?: · )?)+ \| /, '')),
    author: cleanText(owners.get(key) || detail.owner?.name, 160),
    duration: detail.length_in_second || (detail.playable_duration_in_ms
      ? detail.playable_duration_in_ms / 1000 : null),
    thumbnail: mediaUrl(detail.thumbnailImage?.uri || detail.preferred_thumbnail?.image?.uri
      || metaContent(html, 'og:image')),
    variants,
    audio: track ? { url: mediaUrl(track.base_url), bitrate: Math.round(track.bandwidth / 1000) || null } : null,
    hasAudio: track !== null, source: 'facebook',
  };
}
export function parseNexrayFacebook(data) {
  const r = nexResult(data);
  const variants = (Array.isArray(r.data) ? r.data : [])
    .flatMap((m) => (mediaUrl(m?.url) ? [{ url: mediaUrl(m.url), height: 720 }] : []));
  if (!variants.length) throw fail('Video Facebook tidak ditemukan atau tidak publik.', 'nexray facebook tanpa media');
  const audioUrl = mediaUrl(r.audio?.url);
  return {
    title: cleanText(r.title), author: cleanText(r.author?.fullname || r.author?.username, 160),
    duration: parseDurationText(r.duration),
    thumbnail: mediaUrl(r.data?.[0]?.thumbnail), variants,
    audio: audioUrl ? { url: audioUrl, bitrate: null } : null,
    hasAudio: Boolean(audioUrl), source: 'nexray',
  };
}
export async function facebook(net, input) {
  const url = parseUrl(input, ['facebook.com', 'fb.watch', 'fb.com'], 'Facebook');
  return chain('facebook', [
    ['direct', () => facebookDirect(net, url)],
    ['nexray', async () => parseNexrayFacebook(await nexray(net, 'facebook', url.href))],
  ], 'Facebook gagal diambil. Pastikan video/reel publik, lalu coba lagi beberapa menit lagi.');
}

// ================= Instagram: halaman -> nexray v2 -> embed =================
// Halaman langsung dari IP datacenter sering shell kosong tanpa data
// media (terverifikasi); nexray downloader/instagram URL-nya rusak,
// v2/instagram yang benar.
const igImage = (item) => {
  const best = [...(item.image_versions2?.candidates || [])].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
  const u = mediaUrl(item.display_uri || best?.url || item.display_url);
  return u ? [{ type: 'image', url: u }] : [];
};
const igMedia = (item) => {
  const variants = (item.video_versions || []).flatMap((v) => (mediaUrl(v.url) ? [{ url: mediaUrl(v.url) }] : []));
  if (mediaUrl(item.video_url)) variants.push({ url: mediaUrl(item.video_url) });
  return variants.length ? [{ type: 'video', url: variants[0].url }] : igImage(item);
};
export function parseNexrayInstagram(data) {
  const r = nexResult(data);
  const list = Array.isArray(r) ? r : r.data;
  const media = (Array.isArray(list) ? list : []).flatMap((m) => {
    const u = mediaUrl(m?.url);
    // URL rusak provider ("https://snapsave.app&dl=1") ditolak di sini.
    if (!u || !/^https:\/\/[^/]+\.[a-z]{2,}\//i.test(u)) return [];
    return [{ type: m.type === 'image' || m.type === 'photo' ? 'image' : 'video', url: u }];
  });
  if (!media.length) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'nexray instagram tanpa media valid');
  return {
    title: cleanText(Array.isArray(r) ? null : r.title),
    author: cleanText(r.author?.username || r.author?.fullname, 160),
    duration: parseDurationText(r.duration),
    thumbnail: mediaUrl(list?.[0]?.thumbnail), media, source: 'nexray',
  };
}
export async function instagram(net, input) {
  const url = parseUrl(input, ['instagram.com', 'instagr.am'], 'Instagram');
  const match = url.pathname.match(/^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,64})/);
  const fromHtml = (html, code) => {
    let found;
    for (const data of pageJson(html)) walk(data, (item) => {
      if (item.code === code && item.media_type && (!found || (!found.video_versions && item.video_versions))) found = item;
    });
    if (!found) return null;
    return {
      title: cleanText(found.caption?.text), author: cleanText(found.user?.username, 160),
      duration: found.video_duration ?? null, thumbnail: igImage(found)[0]?.url || null,
      media: found.carousel_media?.length ? found.carousel_media.flatMap(igMedia) : igMedia(found),
      source: 'instagram',
    };
  };
  const directPage = async () => {
    if (!match) {
      const html = await page(net, url.href, 'Instagram');
      const code = html.match(/instagram\.com\/(?:p|reel)\/([\w-]{5,64})/)?.[1];
      const post = code ? fromHtml(html, code) : null;
      if (!post?.media.length) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'ig share tanpa media');
      return post;
    }
    const kind = match[1].startsWith('reel') ? 'reel' : 'p';
    const post = fromHtml(await page(net, `https://www.instagram.com/${kind}/${match[2]}/`, 'Instagram'), match[2]);
    if (!post?.media.length) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'ig page shell tanpa media');
    return post;
  };
  const embed = async () => {
    if (!match) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'ig embed tanpa kode');
    const html = await page(net, `https://www.instagram.com/p/${match[2]}/embed/captioned/`, 'Instagram');
    let media;
    try { media = JSON.parse(JSON.parse(html.match(/"contextJSON":("(?:[^"\\]|\\.)*")/)?.[1])).gql_data?.shortcode_media; }
    catch { media = null; }
    if (!media) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'ig embed tanpa contextJSON');
    const nodes = (media.edge_sidecar_to_children?.edges || []).map((e) => e?.node).filter(Boolean);
    const post = {
      title: cleanText(media.edge_media_to_caption?.edges?.[0]?.node?.text),
      author: cleanText(media.owner?.username, 160), duration: media.video_duration ?? null,
      thumbnail: mediaUrl(media.display_url),
      media: (nodes.length ? nodes : [media]).flatMap(igMedia), source: 'instagram-embed',
    };
    if (!post.media.length) throw fail('Postingan Instagram tidak ditemukan atau tidak publik.', 'ig embed tanpa media');
    return post;
  };
  return chain('instagram', [
    ['direct', directPage],
    ['nexray-v2', async () => parseNexrayInstagram(await nexray(net, 'v2/instagram', url.href))],
    ['nexray-v1', async () => parseNexrayInstagram(await nexray(net, 'v1/instagram', url.href))],
    ['embed', embed],
  ], 'Instagram gagal diambil. Pastikan postingan publik, lalu coba lagi beberapa menit lagi.');
}

// ================= X/Twitter: FxTwitter -> vxTwitter -> nexray =================
export function parseFxtwitter(data) {
  if (data?.code === 401) throw fail('Postingan ini dari akun X/Twitter privat.', 'fxtwitter 401');
  const tweet = data?.tweet;
  if (!tweet) throw fail('Postingan X/Twitter tidak ditemukan atau sudah dihapus.', `fxtwitter code=${data?.code}`);
  const list = tweet.media?.all || tweet.quote?.media?.all || [];
  const media = list.flatMap((item) => {
    if (item.type === 'photo') return mediaUrl(item.url) ? [{ type: 'image', url: mediaUrl(item.url) }] : [];
    const variants = (item.formats || []).filter((f) => f.container === 'mp4' && mediaUrl(f.url))
      .map((f) => ({ url: mediaUrl(f.url), height: Number(f.url.match(/\/(\d{2,4})x(\d{2,4})\//)?.[2]) || null }))
      .sort((a, b) => (b.height || 0) - (a.height || 0));
    const chosen = variants.find((v) => !v.height || v.height <= 720) || variants.at(-1)
      || (mediaUrl(item.url) && !/\.m3u8/.test(item.url) ? { url: mediaUrl(item.url) } : null);
    return chosen ? [{ type: 'video', url: chosen.url, gif: item.type === 'gif' }] : [];
  });
  if (!media.length) throw fail('Postingan X/Twitter ini tidak memuat foto atau video.', 'fxtwitter tanpa media');
  return {
    title: cleanText(tweet.text), author: cleanText(tweet.author?.name, 160),
    duration: list.find((i) => i.duration)?.duration || null,
    thumbnail: mediaUrl(list[0]?.thumbnail_url || list[0]?.url), media, source: 'fxtwitter',
  };
}
export async function twitter(net, input) {
  const url = parseUrl(input, ['twitter.com', 'x.com', 't.co', 'fxtwitter.com', 'vxtwitter.com'], 'X/Twitter');
  let id = url.pathname.match(/\/status(?:es)?\/(\d{2,20})/)?.[1];
  if (!id && url.hostname === 't.co') {
    const html = await page(net, url.href, 'X/Twitter');
    id = html.match(/\/status(?:es)?\/(\d{2,20})/)?.[1];
  }
  if (!id) throw fail('URL X/Twitter harus berisi /status/<id>.');
  const headers = { 'user-agent': UA, accept: 'application/json' };
  return chain('twitter', [
    ['fxtwitter', async () => parseFxtwitter(
      await net.fetchJson(`https://api.fxtwitter.com/status/${id}`, { headers }))],
    ['vxtwitter', async () => {
      const data = await net.fetchJson(`https://api.vxtwitter.com/x/status/${id}`, { headers });
      const list = Array.isArray(data.media_extended) ? data.media_extended : [];
      const media = list.flatMap((item) => (mediaUrl(item.url)
        ? [{ type: item.type === 'image' ? 'image' : 'video', url: mediaUrl(item.url), gif: item.type === 'gif' }] : []));
      if (!media.length) throw fail('Postingan X/Twitter ini tidak memuat foto atau video.', 'vxtwitter tanpa media');
      return {
        title: cleanText(data.text), author: cleanText(data.user_name, 160),
        duration: list.find((i) => i.duration_millis)?.duration_millis / 1000 || null,
        thumbnail: mediaUrl(list[0]?.thumbnail_url || list[0]?.url), media, source: 'vxtwitter',
      };
    }],
    // nexray twitter terverifikasi mengembalikan TWEET_EMPTY bahkan
    // untuk tweet publik valid (2026-12-28); tetap dicoba terakhir.
    ['nexray', async () => {
      const r = nexResult(await nexray(net, 'twitter', url.href));
      const list = Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : [];
      const media = list.flatMap((m) => (mediaUrl(m?.url)
        ? [{ type: m.type === 'image' ? 'image' : 'video', url: mediaUrl(m.url) }] : []));
      if (!media.length) throw fail('Postingan X/Twitter tidak ditemukan atau privat.', 'nexray twitter tanpa media');
      return {
        title: cleanText(r.title), author: cleanText(r.author?.fullname || r.author?.username, 160),
        duration: parseDurationText(r.duration), thumbnail: mediaUrl(list[0]?.thumbnail),
        media, source: 'nexray',
      };
    }],
  ], 'Postingan X/Twitter tidak ditemukan, privat, atau tidak memuat media. Coba tautan lain.');
}
// ================= Pinterest pin (resource API anon — sumber pinterest.js) =================
export const PIN_HEADERS = {
  'user-agent': UA, accept: 'application/json, text/javascript, */*; q=0.01',
  'accept-language': 'en-US,en;q=0.9', 'x-requested-with': 'XMLHttpRequest',
  'x-pinterest-appstate': 'active',
};
export async function pinResource(net, name, options, sourceUrl, handler) {
  const data = encodeURIComponent(JSON.stringify({ options, context: {} }));
  const url = `https://www.pinterest.com/resource/${name}/get/?source_url=${encodeURIComponent(sourceUrl)}&data=${data}`;
  let json;
  try {
    json = await net.fetchJson(url, {
      headers: {
        ...PIN_HEADERS, referer: `https://www.pinterest.com${sourceUrl}`,
        'x-pinterest-source-url': sourceUrl, 'x-pinterest-pws-handler': handler,
      },
      maxBytes: PAGE_MAX,
    });
  } catch (e) { throw fail('Pinterest menolak permintaan dari server ini. Coba lagi nanti.', detailOf(e)); }
  const rr = json.resource_response;
  if (!rr || typeof rr !== 'object' || rr.error) throw fail('Pinterest tidak mengembalikan data untuk permintaan ini.');
  return rr;
}
const pinMediaUrl = (v) => {
  const u = mediaUrl(v);
  return u && (new URL(u).hostname === 'pinimg.com' || new URL(u).hostname.endsWith('.pinimg.com')) ? u : null;
};
export function cleanPin(pin) {
  if (!pin || typeof pin !== 'object') return null;
  const bestVideo = (list) => {
    const variants = Object.values(list || {}).flatMap((v) => (pinMediaUrl(v?.url)
      ? [{ url: pinMediaUrl(v.url), width: Number(v.width) || null, height: Number(v.height) || null, thumbnail: pinMediaUrl(v.thumbnail) }] : []));
    const mp4 = variants.filter((v) => /\.mp4(?:\?|$)/.test(v.url))
      .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
    const chosen = mp4[0] || variants.find((v) => /\.m3u8(?:\?|$)/.test(v.url)) || null;
    return chosen && { type: /\.mp4(?:\?|$)/.test(chosen.url) ? 'video' : 'hls', url: chosen.url, thumbnail: chosen.thumbnail };
  };
  const imageMedia = (images) => {
    const entries = Object.entries(images || {});
    const best = (entries.find(([n]) => /^orig/.test(n))
      || entries.sort((a, b) => (b[1]?.width || 0) - (a[1]?.width || 0))[0])?.[1];
    const u = pinMediaUrl(best?.url);
    return u ? { type: /\.gif(?:\?|$)/.test(u) ? 'gif' : 'image', url: u } : null;
  };
  let media = (pin.carousel_data?.carousel_slots || []).flatMap((slot) => {
    const v = bestVideo(slot?.videos?.video_list);
    return [v || imageMedia(slot?.images)].filter(Boolean);
  });
  if (!media.length) {
    media = (pin.story_pin_data?.pages || []).flatMap((p) => (p?.blocks || []).flatMap((block) => {
      if (block?.block_type === 3) return [bestVideo(block.video?.video_list)].filter(Boolean);
      if (block?.block_type === 2) return [imageMedia(block.image?.images)].filter(Boolean);
      return [bestVideo(block?.video?.video_list) || imageMedia(block?.image?.images)].filter(Boolean);
    }));
  }
  if (!media.length) media = [bestVideo(pin.videos?.video_list) || imageMedia(pin.images)].filter(Boolean);
  const kind = pin.carousel_data ? 'carousel' : pin.story_pin_data ? 'story'
    : media.some((i) => i.type === 'video' || i.type === 'hls') ? 'video'
      : media.some((i) => i.type === 'gif') ? 'gif' : 'image';
  return {
    id: pin.id != null ? String(pin.id) : null, kind,
    title: cleanText(pin.title || pin.grid_title || pin.closeup_unified_title),
    description: cleanText(pin.description, 500),
    saves: Number(pin.aggregated_pin_data?.aggregated_stats?.saves ?? pin.repin_count) || null,
    pinner: pin.pinner ? { username: cleanText(pin.pinner.username, 80) } : null,
    cover: pinMediaUrl(pin.images?.orig?.url) || pinMediaUrl(pin.images?.['736x']?.url)
      || media.find((i) => i.thumbnail)?.thumbnail || null,
    media,
    url: /^\d+$/.test(String(pin.id)) ? `https://www.pinterest.com/pin/${pin.id}/` : null,
  };
}
export async function pinIdOf(net, input) {
  if (/^\d{5,25}$/.test(String(input).trim())) return String(input).trim();
  const url = parseUrl(input, null, 'Pinterest');
  if (!/(^|\.)(?:pin\.it|pinterest\.(?:com|[a-z]{2}|co\.[a-z]{2}))$/.test(url.hostname)) {
    throw fail('Gunakan URL Pinterest yang valid.');
  }
  let id = url.pathname.match(/\/pin\/(?:[^/]*--)?(\d{5,25})/)?.[1];
  if (!id) { // pin.it short link: body halaman akhir memuat URL pin
    const html = await page(net, url.href, 'Pinterest');
    id = html.match(/\/pin\/(?:[^/"\s]*--)?(\d{5,25})/)?.[1];
  }
  if (!id) throw fail('URL Pinterest harus mengarah ke sebuah pin.');
  return id;
}
export function parseNexrayPin(data, id) {
  const r = nexResult(data);
  const media = [];
  if (mediaUrl(r.video)) media.push({ type: 'video', url: mediaUrl(r.video), thumbnail: mediaUrl(r.thumbnail) });
  else if (mediaUrl(r.image || r.thumbnail)) media.push({ type: 'image', url: mediaUrl(r.image || r.thumbnail) });
  if (!media.length) throw fail('Pin tidak ditemukan, tidak publik, atau tidak memuat media.', 'nexray pin tanpa media');
  return {
    id: id || null, kind: media[0].type, title: cleanText(r.title),
    description: cleanText(r.description, 500), saves: null,
    pinner: r.user?.username ? { username: cleanText(r.user.username, 80) } : null,
    cover: mediaUrl(r.thumbnail), media,
    url: id ? `https://www.pinterest.com/pin/${id}/` : null,
  };
}
export async function getPin(net, input) {
  const id = await pinIdOf(net, input);
  return chain('pinterest', [
    ['direct', async () => {
      const rr = await pinResource(net, 'PinResource', {
        id, field_set_key: 'unauth_react_main_pin', add_connection_type: false,
        exclude_collection_pin: true, fetch_pin_join_by_default: true,
      }, `/pin/${id}/`, 'www/pin/[id].js');
      const pin = cleanPin(rr.data);
      if (!pin?.media.length) throw fail('Pin tidak ditemukan, tidak publik, atau tidak memuat media.', 'pin direct tanpa media');
      return pin;
    }],
    ['nexray', async () => parseNexrayPin(
      await nexray(net, 'pinterest', `https://www.pinterest.com/pin/${id}/`), id)],
  ], 'Pin Pinterest gagal diambil. Pastikan pin publik, lalu coba lagi beberapa menit lagi.');
}

// ================= Reddit (embed page) =================
export function parseRedditEmbed(html, sub, id) {
  const contexts = [...html.matchAll(/data-faceplate-tracking-context="([^"]+)"/g)]
    .flatMap((m) => { try { return [JSON.parse(unescapeHtml(m[1])).post]; } catch { return []; } });
  const post = contexts.find((p) => p?.id === `t3_${id}`);
  if (!post) return null;
  const media = [];
  let duration = null;
  const player = html.match(/<shreddit-player[^>]*packaged-media-json="([^"]+)"/)
    || html.match(/packaged-media-json="([^"]+)"/);
  const poster = mediaUrl(unescapeHtml(html.match(/<shreddit-player[^>]*poster="([^"]+)"/)?.[1] || ''));
  if (player) {
    let files;
    try { files = JSON.parse(unescapeHtml(player[1])).playbackMp4s; } catch { files = null; }
    const variants = (files?.permutations || []).flatMap(({ source } = {}) => (mediaUrl(source?.url)
      ? [{ url: mediaUrl(source.url), height: Math.min(source.dimensions?.width || 0, source.dimensions?.height || 0) || null }] : []))
      .sort((a, b) => (b.height || 0) - (a.height || 0));
    const chosen = variants.find((v) => !v.height || v.height <= 720) || variants.at(-1);
    if (!chosen) {
      throw fail('Reddit tidak menyediakan MP4 siap unduh untuk video ini (mungkin hanya stream).',
        'reddit embed tanpa playbackMp4s');
    }
    duration = Number(files.duration) || null;
    media.push({ type: 'video', url: chosen.url });
  } else {
    const seen = new Set();
    for (const m of html.matchAll(/https:\/\/preview\.redd\.it\/(?:[^?"\s]*-v0-)?(\w+\.(?:jpe?g|png|webp|gif))/gi)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      media.push({ type: 'image', url: `https://i.redd.it/${m[1]}` });
      if (media.length >= 20) break;
    }
    if (!media.length && /^https:\/\/i\.redd\.it\//.test(post.url || '')) {
      media.push({ type: 'image', url: post.url });
    }
  }
  if (!media.length) return null;
  const title = cleanText(unescapeHtml(html.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] || ''));
  return {
    title, author: `r/${sub}`, duration,
    thumbnail: poster || (media[0].type === 'image' ? media[0].url : null),
    media, source: 'reddit',
  };
}
export async function reddit(net, input) {
  const url = parseUrl(input, ['reddit.com', 'redd.it'], 'Reddit');
  if (url.hostname === 'i.redd.it') {
    return { title: null, author: null, thumbnail: url.href, media: [{ type: 'image', url: url.href }], source: 'reddit' };
  }
  const located = url.pathname.match(/^\/r\/(\w{2,50})\/comments\/(\w{4,12})(?:\/([^/]+))?/);
  if (!located) throw fail('Gunakan tautan lengkap /r/<subreddit>/comments/<id>/ (tautan pendek/share Reddit tidak bisa dibuka dari server lite).');
  const [, sub, id, slug = 'post'] = located;
  return chain('reddit', [
    ['embed', async () => {
      const html = await page(net, `https://embed.reddit.com/r/${sub}/comments/${id}/${slug}/`, 'Reddit');
      const post = parseRedditEmbed(html, sub, id);
      if (!post) throw fail('Postingan Reddit tidak ditemukan, tidak publik, atau tidak memuat gambar/video.', 'reddit embed tanpa post/media');
      return post;
    }],
    ['nexray-aio', async () => {
      const r = nexResult(await nexray(net, 'aio', url.href));
      const list = r?.medias || r?.data?.medias || [];
      const media = (Array.isArray(list) ? list : []).flatMap((m) => (mediaUrl(m?.url)
        ? [{ type: /video/i.test(m.type || '') ? 'video' : 'image', url: mediaUrl(m.url) }] : []));
      if (!media.length) throw fail('Postingan Reddit tidak ditemukan atau tidak memuat media.', 'nexray aio reddit tanpa media');
      return { title: cleanText(r.title), author: `r/${sub}`, duration: null, thumbnail: media[0].url, media, source: 'nexray' };
    }],
  ], 'Reddit gagal diambil. Pastikan postingan publik dan memuat gambar/video, lalu coba lagi.');
}

// ================= MediaFire / GDrive / Videy =================
export function parseMediafire(html) {
  const btn = html.match(/<a[^>]+id="downloadButton"[^>]*>([^]*?)<\/a>/i);
  const tag = html.match(/<a[^>]+id="downloadButton"[^>]*>/i)?.[0] || '';
  const scrambled = tag.match(/data-scrambled-url="([^"]+)"/)?.[1];
  const href = tag.match(/href="([^"]+)"/)?.[1];
  let downloadUrl = null;
  try {
    downloadUrl = mediaUrl(scrambled && scrambled !== '[redacted]'
      ? Buffer.from(scrambled, 'base64').toString('utf8') : unescapeHtml(href || ''));
  } catch { downloadUrl = null; }
  if (!downloadUrl || !hostIs(new URL(downloadUrl), ['mediafire.com'])) return null;
  let name = new URL(downloadUrl).pathname.split('/').at(-1);
  try { name = decodeURIComponent(name.replaceAll('+', ' ')); } catch { /* nama mentah */ }
  const sizeText = (btn?.[1] || '').match(/([\d.,]+)\s*(B|KB|MB|GB)\b/i);
  const units = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
  return {
    name: cleanText(name) || cleanText(metaContent(html, 'og:title')) || 'file',
    size: sizeText ? Math.round(Number(sizeText[1].replaceAll(',', '')) * units[sizeText[2].toUpperCase()]) : null,
    downloadUrl, source: 'mediafire',
  };
}
export async function mediafire(net, input) {
  const url = parseUrl(input, ['mediafire.com'], 'MediaFire');
  if (/^\/folder\//.test(url.pathname)) throw fail('Folder MediaFire tidak didukung. Kirim tautan file satu per satu.');
  return chain('mediafire', [
    ['direct', async () => {
      const out = parseMediafire(await page(net, url.href, 'MediaFire'));
      if (!out) throw fail('File MediaFire tidak ditemukan, dihapus, atau dilindungi kata sandi.', 'mediafire tanpa downloadButton');
      return out;
    }],
    ['nexray', async () => {
      const r = nexResult(await nexray(net, 'mediafire', url.href));
      const downloadUrl = mediaUrl(r.download_url);
      if (!downloadUrl) throw fail('File MediaFire tidak ditemukan atau dihapus.', 'nexray mediafire tanpa download_url');
      return {
        name: cleanText(r.filename) || 'file',
        size: Number(r.filesize_bytes) || null, downloadUrl, source: 'nexray',
      };
    }],
  ], 'MediaFire gagal diambil. Pastikan tautan file publik, lalu coba lagi beberapa menit lagi.');
}

// GDrive: probe manual host tetap Google. Cara lama (fetchBytes cap
// 1MB lalu menebak dari error cap) salah mengira halaman login Google
// (>1MB HTML) sebagai unduhan langsung. Di sini redirect diperiksa:
// accounts.google.com = belum publik; binary = langsung; HTML form
// download-form = file besar, ambil URL konfirmasinya.
export function parseGdriveForm(html, id) {
  const form = html.match(/<form[^>]+id="download-form"[^>]+action="([^"]+)"/i)
    || html.match(/<form[^>]+action="([^"]+)"[^>]+id="download-form"/i);
  if (!form) return null;
  const confirmed = new URL(unescapeHtml(form[1]));
  for (const m of html.matchAll(/<input[^>]+type="hidden"[^>]*>/gi)) {
    const name = m[0].match(/name="([^"]+)"/)?.[1];
    const value = m[0].match(/value="([^"]*)"/)?.[1] || '';
    if (name) confirmed.searchParams.set(name, unescapeHtml(value));
  }
  const nameSize = html.match(/uc-name-size[^>]*>\s*<a[^>]*>([^<]+)<\/a>\s*\(([\d.]+)\s*([KMG])B?\)/i);
  const units = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
  return {
    id, name: cleanText(nameSize?.[1]) || id,
    size: nameSize ? Math.round(Number(nameSize[2]) * units[nameSize[3].toUpperCase()]) : null,
    downloadUrl: confirmed.href, source: 'gdrive',
  };
}
async function gdriveDirect(id) {
  let target = new URL(`https://drive.usercontent.google.com/download?id=${id}&export=download`);
  for (let hop = 0; hop <= 3; hop += 1) {
    if (!/(^|\.)google\.com$|(^|\.)googleusercontent\.com$/.test(target.hostname)) {
      throw fail('File Google Drive belum dibagikan untuk "siapa saja yang memiliki link", atau tidak ditemukan.',
        `gdrive redirect ke ${target.hostname}`);
    }
    const res = await fetch(target, {
      redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { 'user-agent': UA, accept: '*/*' },
    }).catch((e) => {
      throw fail('Google Drive tidak dapat dihubungi. Coba lagi nanti.', `gdrive: ${e.message}`);
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      target = new URL(res.headers.get('location'), target);
      continue;
    }
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && !/text\/html/i.test(contentType)) {
      const disposition = res.headers.get('content-disposition') || '';
      const name = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
      await res.body?.cancel().catch(() => {});
      let decoded = name || id;
      try { decoded = decodeURIComponent(decoded); } catch { /* mentah */ }
      return {
        id, name: cleanText(decoded) || id,
        size: Number(res.headers.get('content-length')) || null,
        downloadUrl: target.href, source: 'gdrive',
      };
    }
    const html = (await res.text().catch(() => '')).slice(0, 2 * 1024 * 1024);
    const form = parseGdriveForm(html, id);
    if (form) return form;
    throw fail(/quota|too many users/i.test(html)
      ? 'Kuota unduhan file Google Drive ini sudah habis. Coba lagi nanti.'
      : 'File Google Drive belum dibagikan untuk "siapa saja yang memiliki link", atau tidak ditemukan.',
    `gdrive HTTP ${res.status} ${contentType}`);
  }
  throw fail('Google Drive tidak dapat dihubungi. Coba lagi nanti.', 'gdrive terlalu banyak redirect');
}
export async function gdrive(net, input) {
  const url = parseUrl(input, null, 'Google Drive');
  if (!/^(?:drive|docs|drive\.usercontent)\.google\.com$|\.googleusercontent\.com$/.test(url.hostname)) {
    throw fail('Gunakan URL Google Drive yang valid.');
  }
  if (/\/folders\//.test(url.pathname)) throw fail('Folder Google Drive tidak didukung. Kirim tautan file satu per satu.');
  const id = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]{10,120})/)?.[1] || url.searchParams.get('id');
  if (!/^[\w-]{10,120}$/.test(id || '')) throw fail('URL Google Drive harus mengarah ke sebuah file.');
  return chain('gdrive', [
    ['nexray', async () => {
      const r = nexResult(await nexray(net, 'googledrive', url.href));
      const downloadUrl = mediaUrl(r.download_url || r.url || r.direct_link);
      if (!downloadUrl) throw fail('File Google Drive belum publik atau tidak ditemukan.', 'nexray gdrive tanpa url');
      return { id, name: cleanText(r.filename || r.name) || id, size: Number(r.filesize_bytes || r.size) || null, downloadUrl, source: 'nexray' };
    }],
      ['direct', () => gdriveDirect(id)],
], 'Google Drive gagal diambil. Pastikan file dibagikan untuk "siapa saja yang memiliki link".', { keepLast: true });
}

export function videy(input) {
  const url = parseUrl(input, ['videy.co'], 'Videy');
  const id = url.searchParams.get('id') || url.pathname.match(/\/([\w-]+)\.(?:mp4|mov)$/)?.[1];
  if (!/^[\w-]{4,40}$/.test(id || '')) throw fail('URL Videy harus berisi ID video, contoh https://videy.co/v?id=7ZH1ZRIF.');
  return { id, candidates: [`https://cdn.videy.co/${id}.mp4`, `https://cdn.videy.co/${id}.mov`], source: 'videy' };
}

// ================= Spotify / Terabox =================
export function parseNexraySpotify(data) {
  const r = nexResult(data);
  const downloadUrl = mediaUrl(r.url || r.download_url);
  if (!downloadUrl) throw fail('Provider Spotify gagal mengambil track ini. Coba lagi nanti.', 'nexray spotify tanpa url');
  return {
    title: cleanText(r.title), author: cleanText(r.artist, 160),
    duration: parseDurationText(r.duration) || (r.duration_ms ? r.duration_ms / 1000 : null),
    thumbnail: mediaUrl(r.thumbnail), downloadUrl, source: 'nexray',
  };
}
export async function spotifyDownload(net, input) {
  const url = parseUrl(input, ['open.spotify.com'], 'Spotify');
  if (!/^\/(?:intl-[a-z-]+\/)?track\/[a-zA-Z0-9]{22}\/?$/.test(url.pathname)) {
    throw fail('Gunakan URL track Spotify yang valid (album/playlist tidak didukung).');
  }
  // zenzxz mati (NXDOMAIN); nexray downloader/spotify hidup
  // (terverifikasi). Spotisaver langsung diblokir Cloudflare untuk
  // fetch non-browser (catatan roccky_bot), jadi bukan fallback.
  return chain('spotify', [
    ['nexray', async () => parseNexraySpotify(await nexray(net, 'spotify', url.href))],
  ], 'Spotify gagal diambil. Pastikan URL track publik, lalu coba lagi beberapa menit lagi.');
}

// Terabox: API share publik bisa LIST file, tapi endpoint download
// anonim sekarang minta verify_v2 (captcha) dan nexray terabox rusak
// di upstream-nya (SSL, terverifikasi). Jadi: kumpulkan file dari
// list; bila ada dlink langsung pakai, coba nexray, dan bila tetap
// tidak ada tautan unduh, jujur sebut nama file + alasannya.
export function parseTeraboxList(data) {
  if (data?.errno !== 0 || !Array.isArray(data.list)) return null;
  return data.list.map((f) => ({
    name: cleanText(f.server_filename) || 'file',
    size: Number(f.size) || null,
    sizeText: fmtBytes(Number(f.size)),
    isDir: String(f.isdir) === '1',
    path: typeof f.path === 'string' ? f.path : null,
    fsId: f.fs_id != null ? String(f.fs_id) : null,
    downloadUrl: mediaUrl(f.dlink),
  }));
}
export async function terabox(net, input) {
  const url = parseUrl(input, null, 'Terabox');
  if (!/(^|\.)(1024tera\.com|1024terabox\.com|terabox\.com|teraboxapp\.com|mirrobox\.com|nephobox\.com|freeterabox\.com)$/.test(url.hostname)) {
    throw fail('Gunakan URL share Terabox yang valid.');
  }
  const surl = url.searchParams.get('surl')
    || url.pathname.match(/\/s\/1?([\w-]{8,60})/)?.[1] || null;
  const direct = async () => {
    if (!surl) throw fail('URL Terabox harus berisi kode share (surl).', 'terabox tanpa surl');
    const listUrl = (params) => `https://www.1024tera.com/share/list?app_id=250528&shorturl=${encodeURIComponent(surl)}&${params}`;
    const root = parseTeraboxList(await net.fetchJson(listUrl('root=1'), {
      headers: { 'user-agent': UA, referer: 'https://www.1024tera.com/' }, timeoutMs: 20_000,
    }));
    if (!root?.length) throw fail('Tautan Terabox tidak ditemukan atau sudah kedaluwarsa.', 'terabox list kosong');
    const files = [];
    const queue = [...root];
    for (let depth = 0; queue.length && depth < 12 && files.length < 30; depth += 1) {
      const item = queue.shift();
      if (!item.isDir) { files.push(item); continue; }
      if (!item.path) continue;
      const sub = parseTeraboxList(await net.fetchJson(
        listUrl(`dir=${encodeURIComponent(item.path)}`),
        { headers: { 'user-agent': UA, referer: 'https://www.1024tera.com/' }, timeoutMs: 20_000 },
      ).catch(() => null));
      if (sub) queue.push(...sub);
    }
    const withLinks = files.filter((f) => f.downloadUrl);
    if (withLinks.length) return withLinks.slice(0, 30);
    const names = files.slice(0, 5).map((f) => f.name).join(', ');
    throw fail(`Isi Terabox terbaca (${files.length} file: ${names || '-'}) tapi tautan unduhnya `
      + 'membutuhkan verifikasi captcha dari Terabox, jadi bot belum bisa mengambilnya. '
      + 'Buka tautan share-nya langsung untuk mengunduh.',
    'terabox download need verify_v2');
  };
  return chain('terabox', [
    ['nexray', async () => {
      const r = nexResult(await nexray(net, 'terabox', url.href));
      const list = r?.list || r;
      const items = (Array.isArray(list) ? list : []).map((f) => ({
        name: cleanText(f.server_filename || f.filename || f.name) || 'file',
        sizeText: cleanText(f.formatted_size, 40) || fmtBytes(Number(f.size)),
        downloadUrl: mediaUrl(f.direct_link || f.download_url || f.url),
      })).filter((f) => f.downloadUrl);
      if (!items.length) throw fail('Provider Terabox gagal membaca tautan ini.', 'nexray terabox tanpa direct_link');
      return items.slice(0, 30);
    }],
    ['direct-list', direct],
  ], 'Terabox gagal diambil. Pastikan tautan share publik, lalu coba lagi beberapa menit lagi.', { keepLast: true });
}

// ================= YouTube =================
// Rantai download terverifikasi live 2026-12-28:
// 1) hub.convert1s.com (real-y2mate) POST /api/download -> statusUrl
//    -> downloadUrl. MP3+MP4 asli terverifikasi (range 206).
// 2) y2-mate.sc token objek {signature,expires} -> eta.etacloud init
//    -> convert/progress. Token parse terverifikasi dari halaman;
//    init tidak bisa diverifikasi dari workspace (egress ditolak),
//    panel mungkin bisa. Cookie tidak diteruskan lite maupun
//    roccky_bot dan halaman tidak memasang Set-Cookie, jadi bukan
//    penyebab kegagalan token lama — bentuk tokennya yang berubah.
// 3) savefrom.co.id POST bertanda tangan, opsi direct saja
//    (MP4 terverifikasi; MP3 tidak selalu ditawarkan).
// 4) nexray downloader/ytmp3 (MP3 saja; tautan kadang 404/origin 502).
export const ytId = (input) => {
  const s = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const url = new URL(s);
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(url.hostname)) return null;
    const id = url.hostname.endsWith('youtu.be') ? url.pathname.slice(1).split('/')[0]
      : url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|live|shorts|v)\/([^/]+)/)?.[1];
    return /^[a-zA-Z0-9_-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
};
export const ytPlaylistId = (input) => {
  const s = String(input || '').trim();
  try {
    const list = new URL(s).searchParams.get('list');
    if (list && /^[a-zA-Z0-9_-]{5,128}$/.test(list)) return list;
  } catch { /* bukan URL */ }
  return /^[a-zA-Z0-9_-]{5,128}$/.test(s) && !ytId(s) ? s : null;
};
export const ytThumb = (id) => `https://img.youtube.com/vi/${id}/hqdefault.jpg`;

export async function ytInfo(net, input) {
  const id = ytId(input);
  if (!id) throw fail('Gunakan URL YouTube/Shorts atau ID video 11 karakter.');
  const url = `https://www.youtube.com/watch?v=${id}`;
  const data = await net.fetchJson(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
    { headers: { 'user-agent': UA } }).catch((e) => {
    throw fail('Metadata YouTube tidak tersedia (video privat/dihapus/embed dimatikan).', detailOf(e));
  });
  return {
    id, url, title: cleanText(data.title), author: cleanText(data.author_name, 160),
    thumbnail: mediaUrl(data.thumbnail_url) || ytThumb(id), source: 'oembed',
  };
}

export function parseYtPlaylist(data, id) {
  const seen = new Set(); const items = [];
  for (const item of Array.isArray(data?.items) ? data.items.slice(0, 100) : []) {
    const vid = ytId(item?.id) || ytId(item?.videoId) || ytId(item?.url);
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);
    items.push({
      id: vid, title: cleanText(item.title) || vid,
      author: cleanText(item.channel || item.uploaderName, 160),
      url: `https://www.youtube.com/watch?v=${vid}`,
    });
  }
  return {
    id, title: cleanText(data?.playlist?.title || data?.title) || 'YouTube playlist',
    thumbnail: mediaUrl(data?.playlist?.thumbnail) || (items[0] ? ytThumb(items[0].id) : null), items,
  };
}
export async function ytPlaylist(net, input) {
  const id = ytPlaylistId(input);
  if (!id) throw fail('Gunakan URL playlist YouTube atau ID playlist.');
  const data = await net.fetchJson(`https://yt-meta.convert1s.com/playlist?id=${encodeURIComponent(id)}`,
    { headers: { 'user-agent': UA, origin: 'https://real-y2mate.com', referer: 'https://real-y2mate.com/' }, timeoutMs: 25_000 })
    .catch((e) => { throw fail('Playlist YouTube tidak tersedia. Pastikan playlist publik.', detailOf(e)); });
  return parseYtPlaylist(data, id);
}

const YT_HEADERS = { 'user-agent': UA, origin: 'https://real-y2mate.com', referer: 'https://real-y2mate.com/' };
export function parseHubStatus(data) {
  const downloadUrl = mediaUrl(data?.downloadUrl || data?.download_url);
  return {
    status: cleanText(data?.status, 40), title: cleanText(data?.title),
    duration: parseDurationText(data?.duration), downloadUrl,
    statusUrl: mediaUrl(data?.statusUrl),
  };
}
async function ytHub(net, id, format, onProgress) {
  const url = `https://www.youtube.com/watch?v=${id}`;
  onProgress('memeriksa video');
  const policy = await net.fetchJson(
    `https://hub.convert1s.com/api/app-policy?url=${encodeURIComponent(url)}`,
    { headers: YT_HEADERS, timeoutMs: 20_000 }).catch(() => null);
  if (policy?.appRequired) {
    throw fail('Provider YouTube meminta aplikasi untuk video ini.', `hub app-policy ${policy.code || ''}`);
  }
  onProgress('konversi');
  const body = format === 'mp3'
    ? { url, os: 'windows', output: { type: 'audio', format: 'mp3' }, audio: { bitrate: '128k' } }
    : { url, os: 'windows', output: { type: 'video', format: 'mp4', quality: '720p' } };
  let job = parseHubStatus(await postJson(net, 'https://hub.convert1s.com/api/download', {
    contentType: 'application/json', headers: YT_HEADERS, timeoutMs: 45_000,
    body: JSON.stringify(body),
  }));
  for (let attempt = 0; attempt < 30 && !job.downloadUrl; attempt += 1) {
    if (!job.statusUrl) throw fail('Provider YouTube tidak memberikan status konversi.', 'hub tanpa statusUrl');
    if (['failed', 'error'].includes(String(job.status || '').toLowerCase())) {
      throw fail('Konversi YouTube gagal. Video mungkin dibatasi atau terlalu panjang.', `hub status=${job.status}`);
    }
    await sleep(2000);
    onProgress(`konversi ${Math.min(95, 10 + attempt * 5)}%`);
    job = { ...job, ...parseHubStatus(await net.fetchJson(job.statusUrl, {
      headers: YT_HEADERS, timeoutMs: 20_000,
    })) };
  }
  if (!job.downloadUrl) throw fail('Konversi YouTube belum selesai. Coba lagi sebentar lagi.', 'hub polling habis');
  return {
    id, title: job.title, format, downloadUrl: job.downloadUrl,
    thumbnail: ytThumb(id), source: 'real-y2mate',
  };
}

// Token sesi y2-mate: bentuk baru objek, bentuk lama string.
export function parseY2mateToken(html) {
  const obj = String(html).match(/\btoken\s*=\s*(\{[^}]+\})/)?.[1];
  if (obj) {
    try {
      const parsed = JSON.parse(obj);
      if (parsed.signature && parsed.expires) return `${parsed.signature},${parsed.expires}`;
    } catch { /* lanjut bentuk lama */ }
  }
  return String(html).match(/\btoken\s*=\s*['"]([^'"]+)['"]/)?.[1] || null;
}
async function ytY2mate(net, id, format, onProgress) {
  const SITE = 'https://y2-mate.sc/';
  const headers = { 'user-agent': UA, origin: 'https://y2-mate.sc', referer: SITE };
  const withParams = (value, params = {}) => {
    const u = new URL(value);
    if (u.protocol !== 'https:') throw fail('Provider YouTube mengembalikan URL tidak valid.', 'y2mate url non-https');
    for (const [k, v] of Object.entries({ ...params, _: Date.now() })) u.searchParams.set(k, v);
    return u.href;
  };
  const getJson = async (stage, url, extra = {}) => {
    onProgress(stage);
    const data = await net.fetchJson(url, { headers: { ...headers, ...extra }, timeoutMs: 30_000 })
      .catch((e) => { throw fail('Provider YouTube tidak dapat dihubungi. Coba lagi nanti.', `y2mate ${stage}: ${detailOf(e)}`); });
    if (Number(data?.error ?? data?.err ?? 0) !== 0) {
      throw fail('Provider YouTube menolak konversi. Video mungkin dibatasi/durasi terlalu panjang.',
        `y2mate ${stage} error=${data.error ?? data.err}`);
    }
    return data;
  };
  const html = await net.fetchText(SITE, { headers, timeoutMs: 30_000 })
    .catch((e) => { throw fail('Provider YouTube tidak dapat dihubungi. Coba lagi nanti.', `y2mate page: ${detailOf(e)}`); });
  const token = parseY2mateToken(html);
  if (!token) throw fail('Provider YouTube berubah. Fitur perlu diperbarui.', 'y2mate token tidak ditemukan');
  let converted;
  try {
    const init = await getJson('init', withParams('https://eta.etacloud.org/api/v1/init'), { 'x-init-token': token });
    if (!init.convertURL) throw fail('Provider YouTube tidak memberikan endpoint konversi.', 'y2mate tanpa convertURL');
    converted = await getJson('konversi', withParams(init.convertURL, { v: id, f: format }));
    if (Number(converted.redirect) === 1 && converted.redirectURL) {
      converted = await getJson('konversi', withParams(converted.redirectURL, { v: id, f: format }));
      // geo: situs sendiri tidak polling progressURL, hanya menunggu.
      if (init.geo && converted.downloadURL) await sleep(9000);
    }
  } catch (e) {
    // Jalur internal situs (internal() di JS-nya): worker URL diambil
    // dari script halaman agar tidak hardcode host yang bisa rotasi.
    const scriptSrc = html.match(/<script[^>]+src="([^"]*y2mate\.js[^"]*)"/)?.[1];
    if (!scriptSrc) throw e;
    const js = await net.fetchText(new URL(scriptSrc, SITE).href, { headers, timeoutMs: 20_000 })
      .catch(() => { throw e; });
    const worker = [...js.matchAll(/atob\("([A-Za-z0-9+/=]+)"\)/g)]
      .map((m) => { try { return Buffer.from(m[1], 'base64').toString('utf8'); } catch { return ''; } })
      .find((s) => /^https:\/\/[^/]+\.workers\.dev\//.test(s));
    if (!worker) throw e;
    const sep = worker.includes('?') ? '&' : '?';
    converted = await getJson('konversi', `${worker}${sep}v=${id}&f=${format}&_=${Date.now()}`,
      { 'x-init-token': token });
    if (converted.status === 'download' && converted.downloadURL) {
      return {
        id, title: cleanText(converted.title), format,
        downloadUrl: withParams(converted.downloadURL, { v: id, f: format, r: 'y2-mate.sc' }),
        thumbnail: ytThumb(id), source: 'y2mate',
      };
    }
  }
  let title = cleanText(converted.title);
  if (converted.progressURL || !converted.downloadURL) {
    if (!converted.progressURL) throw fail('Provider YouTube tidak memberikan status konversi.', 'y2mate tanpa progressURL');
    let ready = false;
    for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
      const progress = await getJson(`konversi ${Math.min(99, attempt * 3)}%`, withParams(converted.progressURL));
      title = cleanText(progress.title) || title;
      if (Number(progress.progress) >= 3) ready = true;
      else await sleep(3000);
    }
    if (!ready) throw fail('Konversi YouTube belum selesai setelah ±2 menit. Coba lagi.', 'y2mate polling habis');
  }
  if (!converted.downloadURL) throw fail('Provider YouTube tidak memberikan tautan unduhan.', 'y2mate tanpa downloadURL');
  return {
    id, title, format,
    downloadUrl: withParams(converted.downloadURL, { v: id, f: format, r: 'y2-mate.sc' }),
    thumbnail: ytThumb(id), source: 'y2mate',
  };
}

// SaveFrom: POST bertanda tangan (material dari toolkit roccky_bot,
// tidak pernah dilog), hanya opsi direct yang dipakai di lite.
export function parseSavefrom(data, format) {
  const options = (Array.isArray(data?.url) ? data.url : []).flatMap((entry) => {
    const ext = String(entry?.ext || entry?.type || '').toLowerCase().replace(/^\./, '');
    const url = mediaUrl(entry?.url);
    if (ext !== format || !url) return [];
    const quality = Number(String(entry.quality || entry.subname || '').match(/\d{2,4}/)?.[0]) || 0;
    const converter = /sf-converter|savefrom/i.test(new URL(url).hostname);
    return [{ url, quality, converter }];
  }).sort((a, b) => (a.converter - b.converter) || (b.quality - a.quality));
  const direct = options.find((o) => !o.converter
    && (format === 'mp3' || !o.quality || o.quality <= 720)) || options.find((o) => !o.converter);
  if (!direct) {
    throw fail('Provider YouTube tidak menyediakan tautan langsung untuk format ini.',
      `savefrom opsi ${format}: ${options.length} (converter saja/kosong)`);
  }
  return {
    title: cleanText(data?.meta?.title || data?.title),
    duration: parseDurationText(data?.meta?.duration),
    downloadUrl: direct.url, quality: direct.quality || null,
  };
}
async function ytSavefrom(net, id, format, onProgress) {
  onProgress('konversi');
  const videoUrl = `https://www.youtube.com/watch?v=${id}`;
  const ts = String(Date.now());
  const signature = createHmac('sha256',
    Buffer.from('b8a6f70e1e361d4218312c62693de809f18b29feed639e8115ed9ec6cb50a880', 'hex'))
    .update(`${videoUrl}${ts}`).digest('hex');
  const data = await postJson(net, 'https://api-wh.savefrom.co.id/api/convert', {
    contentType: 'application/x-www-form-urlencoded', timeoutMs: 35_000,
    headers: {
      origin: 'https://savefrom.co.id', referer: 'https://savefrom.co.id/',
      'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
    },
    body: new URLSearchParams({
      sf_url: videoUrl, ts, _ts: '1796559574158', _tsc: '0', _sv: '2', _s: signature,
    }).toString(),
  });
  if (data?.invalid_request || data?.success === false || (data?.error && data.error !== 0)) {
    throw fail('Provider YouTube menolak konversi. Coba lagi nanti.',
      `savefrom error=${String(data.error?.message || data.error || '').slice(0, 120)}`);
  }
  const out = parseSavefrom(data, format);
  return { id, title: out.title, format, downloadUrl: out.downloadUrl, thumbnail: ytThumb(id), source: 'savefrom' };
}

export async function ytDownload(net, input, format = 'mp3', onProgress = () => {}) {
  const id = ytId(input);
  if (!id) throw fail('Gunakan URL YouTube/Shorts atau ID video 11 karakter.');
  if (!['mp3', 'mp4'].includes(format)) throw fail('Format YouTube lite: mp3 atau mp4.');
  const providers = [
    ['real-y2mate', () => ytHub(net, id, format, onProgress)],
    ['y2mate', () => ytY2mate(net, id, format, onProgress)],
    ['savefrom', () => ytSavefrom(net, id, format, onProgress)],
  ];
  if (format === 'mp3') {
    providers.push(['nexray', async () => {
      const r = nexResult(await nexray(net, 'ytmp3', `https://youtu.be/${id}`));
      const downloadUrl = mediaUrl(r.url || r.download_url);
      if (!downloadUrl) throw fail('Provider YouTube tidak memberikan tautan unduhan.', 'nexray ytmp3 tanpa url');
      return { id, title: cleanText(r.title), format, downloadUrl, thumbnail: ytThumb(id), source: 'nexray' };
    }]);
  }
  return chain('youtube', providers,
    'YouTube gagal dikonversi dari semua provider. Video mungkin dibatasi/terlalu panjang, atau coba lagi beberapa menit lagi.');
}

export async function ytHubHealth(net) {
  return net.fetchJson('https://ytdownloaderhub.com/health', { headers: { 'user-agent': UA }, timeoutMs: 15_000 });
}

// Deteksi platform socialdl.
export function detectPlatform(input) {
  let host;
  try { host = new URL(String(input)).hostname.toLowerCase(); } catch { return null; }
  const is = (d) => host === d || host.endsWith(`.${d}`);
  if (is('youtube.com') || is('youtu.be')) return 'youtube';
  if (is('tiktok.com')) return 'tiktok';
  if (is('facebook.com') || is('fb.watch') || is('fb.com')) return 'facebook';
  if (is('instagram.com') || is('instagr.am')) return 'instagram';
  if (is('twitter.com') || is('x.com') || is('t.co')) return 'twitter';
  if (is('pin.it') || /(^|\.)pinterest\.(?:com|[a-z]{2}|co\.[a-z]{2})$/.test(host)) return 'pinterest';
  if (is('reddit.com') || is('redd.it')) return 'reddit';
  if (is('douyin.com') || is('iesdouyin.com')) return 'douyin';
  return null;
}
