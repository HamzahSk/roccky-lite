// Scraper explore lite — adaptasi explore/* + lib/scrapers/{search,
// pinterest,pintarnya}.js roccky_bot ke ctx.net + provider GET lib/net/apis.js.
// Pinterest resource API dipakai bersama dari download.js (pinResource/
// cleanPin). Sticker search wajib POST (host tetap, lihat postJson).
import { apiJson } from '../apis.js';
import {
  UA, cleanText, fail, pinResource, cleanPin, pinIdOf, postJson, ytId, ytThumb,
} from './download/index.js';

const clamp = (v, fb, max) => Math.min(max, Math.max(1, Number(v) || fb));

// ================= Lirik (LRCLIB — deline mati NXDOMAIN 2026-12-28) =================
// LRCLIB (lrclib.net) API publik tanpa key; field trackName/artistName/
// plainLyrics sama dengan yang dulu dibungkus deline. Respons search bisa
// besar (lirik penuh banyak hasil) -> cap 2 MB, dedupe judul+artis.
export function parseLrclibResults(data) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(data) ? data : []) {
    if (typeof r?.plainLyrics !== 'string' || !r.plainLyrics.trim()) continue;
    const track = cleanText(r.trackName) || 'Tanpa judul';
    const artist = cleanText(r.artistName, 160);
    const key = `${track}|${artist || ''}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ track, artist, lyrics: r.plainLyrics.slice(0, 6000) });
    if (out.length >= 10) break;
  }
  return out;
}
export async function lyricSearch(net, query) {
  const data = await net.fetchJson(
    `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
    { headers: { 'user-agent': 'roccky-lite/0.6.0 (WhatsApp bot)', accept: 'application/json' },
      maxBytes: 2 * 1024 * 1024, timeoutMs: 15_000 })
    .catch((e) => { throw fail(`Layanan lirik tidak dapat dihubungi (${e.message}).`); });
  const items = parseLrclibResults(data);
  if (!items.length) throw fail(`Lirik "${query}" tidak ketemu. Coba judul + nama artis.`);
  return items;
}

// ================= Meloboom (HTML search — sumber search.js, regex) =================
const unescapeHtml = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export async function meloboom(net, query) {
  const html = await net.fetchText(
    `https://meloboom.com/en/search/${encodeURIComponent(query)}`,
    { headers: { 'user-agent': UA }, maxBytes: 2 * 1024 * 1024 })
    .catch((e) => { throw fail(`Meloboom tidak dapat dihubungi (${e.message}).`); });
  const results = [];
  // Pasangan judul <h4> + <audio src> di dalam <li> yang sama.
  for (const li of html.split(/<li[\s>]/i).slice(1)) {
    const title = cleanText(unescapeHtml(li.match(/<h4[^>]*>([^<]+)<\/h4>/i)?.[1] || ''));
    const audio = li.match(/<audio[^>]+src="([^"]+)"/i)?.[1];
    if (title && audio && /^https:\/\//.test(audio)) {
      results.push({ title, audio: unescapeHtml(audio) });
    }
    if (results.length >= 10) break;
  }
  if (!results.length) throw fail(`Ringtone "${query}" tidak ketemu di Meloboom.`);
  return results;
}

// ================= Spotify search (nexray — zenzxz mati NXDOMAIN 2026-12-28) =================
// Bentuk nexray search/spotify (terverifikasi live): { status, result:
// [{ title, artist, duration, thumbnail, url: open.spotify.com/track/<id> }] }
export function parseNexraySpotify(data) {
  const list = Array.isArray(data?.result) ? data.result : [];
  return list.flatMap((r) => {
    const id = String(r?.url || '').match(/open\.spotify\.com\/track\/([a-zA-Z0-9]{22})/)?.[1];
    if (!id) return [];
    return [{
      id, title: cleanText(r.title) || 'Tanpa judul',
      artist: cleanText(Array.isArray(r.artist) ? r.artist.join(', ') : r.artist, 160),
      url: `https://open.spotify.com/track/${id}`,
    }];
  }).slice(0, 10);
}
export async function spotifySearch(net, query) {
  const data = await apiJson(net, 'nexray', 'search/spotify', { q: query });
  const items = data?.status ? parseNexraySpotify(data) : [];
  if (!items.length) throw fail(`Lagu "${query}" tidak ketemu di Spotify.`);
  return items;
}

// ================= TikTok photo / WallCraft (nexray GET) =================
export async function ttPhotoSearch(net, query) {
  const data = await apiJson(net, 'nexray', 'search/tiktokphoto', { q: query });
  const list = Array.isArray(data?.result) ? data.result : [];
  if (!data?.status || !list.length) throw fail(`Foto TikTok "${query}" tidak ketemu.`);
  return list.slice(0, 10).map((r) => ({
    id: String(r.id || ''), title: cleanText(r.title),
    author: cleanText(r.author?.fullname, 160),
    images: (Array.isArray(r.images) ? r.images : [])
      .filter((u) => /^https:\/\//.test(u || '')).slice(0, 10),
    music: /^https:\/\//.test(r.music_info?.url || '') ? r.music_info.url : null,
  })).filter((r) => r.images.length);
}

export async function wallcraftSearch(net, query) {
  const data = await apiJson(net, 'nexray', 'search/wallcraft', { q: query });
  const list = Array.isArray(data?.result) ? data.result : [];
  if (!data?.status || !list.length) throw fail(`Wallpaper "${query}" tidak ketemu di WallCraft.`);
  return list.slice(0, 10).flatMap((r) => (/^https:\/\//.test(r.url || '') ? [{
    id: String(r.id || ''), url: r.url,
    tags: (Array.isArray(r.tags) ? r.tags : []).map((t) => cleanText(t, 40)).filter(Boolean).slice(0, 6),
    description: cleanText(r.description, 300),
  }] : []));
}

// ================= Sticker pack (POST host tetap — sumber search.js) =================
export async function stickerPackSearch(net, query) {
  const json = await postJson(net, 'https://getstickerpack.com/api/v1/stickerdb/search', {
    contentType: 'application/json',
    body: JSON.stringify({ query, page: 1 }),
  });
  const list = Array.isArray(json?.data) ? json.data : [];
  if (!list.length) throw fail(`Sticker pack "${query}" tidak ketemu.`);
  return list.slice(0, 10).map((r) => ({
    slug: String(r.slug || ''), title: cleanText(r.title) || 'Tanpa judul',
    author: cleanText(r.user?.username, 80),
  })).filter((r) => r.slug);
}
export async function stickerPackDetail(net, slug) {
  if (!/^[\w-]{1,120}$/.test(slug)) throw fail('Slug sticker pack tidak valid.');
  const json = await net.fetchJson(
    `https://getstickerpack.com/api/v1/stickerdb/stickers/${slug}`,
    { headers: { 'user-agent': UA } })
    .catch((e) => { throw fail(`Detail sticker pack gagal diambil (${e.message}).`); });
  const images = (Array.isArray(json?.data?.images) ? json.data.images : [])
    .flatMap((img) => (img?.url ? [`https://s3.getstickerpack.com/${String(img.url).replace(/^\//, '')}`] : []));
  if (!images.length) throw fail('Sticker pack ini kosong.');
  return { about: cleanText(json.data.about, 300), images: images.slice(0, 15) };
}

export async function stickerlySearch(net, query) {
  const json = await postJson(net, 'https://api.sticker.ly/v4/stickerPack/smartSearch', {
    contentType: 'application/json',
    headers: { 'user-agent': 'androidapp.stickerly/3.17.0 (Linux; Android 10; Redmi Note 8 Build/QKQ1.200114.002; wv; in-ID)' },
    body: JSON.stringify({
      keyword: query, enabledKeywordSearch: true,
      filter: {
        extendSearchResult: false, sortBy: 'RECOMMENDED', languages: ['ALL'],
        minStickerCount: 5, searchBy: 'ALL', stickerType: 'ALL',
      },
    }),
  });
  const list = json?.result?.stickerPacks;
  if (!Array.isArray(list) || !list.length) throw fail(`Sticker "${query}" tidak ketemu di Sticker.ly.`);
  return list.slice(0, 10).map((r) => ({
    name: cleanText(r.name) || 'Tanpa judul', author: cleanText(r.authorName, 80),
    images: (Array.isArray(r.resourceFiles) ? r.resourceFiles : [])
      .map((f) => `${r.resourceUrlPrefix || ''}${f}`)
      .filter((u) => /^https:\/\//.test(u)).slice(0, 15),
  })).filter((r) => r.images.length);
}

// ================= Pinterest search/stalk/board/mirip (resource API) =================
const cleanList = (list, limit) => (Array.isArray(list) ? list : [])
  .filter((pin) => pin?.type === 'pin' && (pin.images || pin.videos || pin.carousel_data || pin.story_pin_data))
  .map(cleanPin).filter((pin) => pin?.media.length).slice(0, limit);

async function pinSearchScope(net, query, scope, limit) {
  const q = cleanText(query, 200);
  if (!q) throw fail('Kata kunci pencarian Pinterest kosong.');
  const rr = await pinResource(net, 'BaseSearchResource',
    { query: q, scope, page_size: Math.min(limit, 25) },
    `/search/${scope}/?q=${encodeURIComponent(q)}`, 'www/search/[scope].js');
  return cleanList(rr.data?.results, limit);
}
export const pinSearch = (net, q, limit = 10) => pinSearchScope(net, q, 'pins', clamp(limit, 10, 20));
export const pinSearchVideos = (net, q, limit = 10) => pinSearchScope(net, q, 'videos', clamp(limit, 10, 20));
export async function pinSearchGifs(net, query, limit = 10) {
  const want = clamp(limit, 10, 20);
  const found = await pinSearchScope(net, `${query} gif`, 'pins', 25);
  return found.filter((pin) => pin.kind === 'gif').slice(0, want);
}

export async function pinStalk(net, usernameInput) {
  const name = String(usernameInput || '').trim().replace(/^@/, '')
    .match(/(?:pinterest\.(?:com|[a-z]{2}|co\.[a-z]{2})\/)?([A-Za-z0-9_.-]+)/i)?.[1];
  if (!name || !/^[A-Za-z0-9_.-]{1,60}$/.test(name)) throw fail('Username Pinterest tidak valid.');
  const src = `/${name}/`;
  const [user, boards, pins] = await Promise.all([
    pinResource(net, 'UserResource', { username: name, field_set_key: 'profile' }, src, 'www/[username].js'),
    pinResource(net, 'BoardsFeedResource', { username: name, page_size: 25 }, src, 'www/[username]/_boards.js'),
    pinResource(net, 'UserPinsResource',
      { username: name, field_set_key: 'grid_item', is_own_profile_pins: false, page_size: 25, gated: false },
      src, 'www/[username].js'),
  ]);
  const u = user.data;
  if (!u || typeof u !== 'object') throw fail('Akun Pinterest tidak ditemukan atau tidak publik.');
  const num = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v) : null);
  return {
    username: cleanText(u.username, 80) || name, fullName: cleanText(u.full_name, 160),
    about: cleanText(u.about, 500), website: cleanText(u.website_url, 300),
    avatar: /^https:\/\//.test(u.image_xlarge_url || u.image_medium_url || '')
      ? (u.image_xlarge_url || u.image_medium_url) : null,
    followers: num(u.follower_count), following: num(u.following_count),
    pinCount: num(u.pin_count), boardCount: num(u.board_count),
    boards: (Array.isArray(boards.data) ? boards.data : []).filter((b) => b?.type === 'board')
      .map((b) => ({
        id: b.id != null ? String(b.id) : null, name: cleanText(b.name, 160),
        url: cleanText(b.url, 300), pinCount: num(b.pin_count),
      })).filter((b) => b.id && b.url),
    pins: cleanList(pins.data, 10),
    url: `https://www.pinterest.com/${name}/`,
  };
}

export async function pinBoard(net, boardId, boardUrl, limit = 20) {
  if (!/^\d{5,25}$/.test(String(boardId))) throw fail('ID board Pinterest tidak valid.');
  const path = String(boardUrl || '');
  if (!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(path)) throw fail('URL board Pinterest tidak valid.');
  const rr = await pinResource(net, 'BoardFeedResource', {
    board_id: String(boardId), board_url: path, field_set_key: 'react_grid_pin',
    filter_section_pins: false, sort: 'default', layout: 'default',
    page_size: clamp(limit, 20, 25), gated: false,
  }, path, 'www/[username]/[slug].js');
  return cleanList(rr.data, clamp(limit, 20, 25));
}

export async function pinSimilar(net, input, limit = 20) {
  const id = await pinIdOf(net, input);
  const rr = await pinResource(net, 'ApiResource', {
    url: `/v3/visual_search/flashlight/pin/${id}/`,
    data: { query_pin: id, x: 0, y: 0, w: 1, h: 1, request_source: 9 },
  }, `/pin/${id}/visual-search/`, 'www/pin/[id]/visual-search.js');
  return (Array.isArray(rr.data) ? rr.data : []).flatMap((pin) => {
    const image = pin?.image_large_url || pin?.image_medium_url;
    if (!pin?.id || !/^https:\/\//.test(image || '')) return [];
    return [{
      id: String(pin.id), kind: 'image', title: cleanText(pin.title),
      saves: Number(pin.repin_count) || null, pinner: null, cover: image,
      media: [{ type: 'image', url: image }],
      url: `https://www.pinterest.com/pin/${pin.id}/`,
    }];
  }).slice(0, clamp(limit, 20, 25));
}

// ================= YouTube search (yt-meta GET — sumber real-y2mate) =================
export async function ytSearch(net, query, limit = 10) {
  const q = cleanText(query, 200);
  if (!q) throw fail('Kata pencarian YouTube diperlukan.');
  const params = new URLSearchParams({ q, limit: String(clamp(limit, 10, 20)) });
  const data = await net.fetchJson(`https://yt-meta.convert1s.com/search?${params}`,
    { headers: { 'user-agent': UA, origin: 'https://real-y2mate.com', referer: 'https://real-y2mate.com/' } })
    .catch((e) => { throw fail(`Pencarian YouTube gagal (${e.message}).`); });
  const items = (Array.isArray(data.items) ? data.items : []).flatMap((item) => {
    const id = ytId(item?.id) || ytId(item?.url);
    if (!id) return [];
    return [{
      id, title: cleanText(item.title) || id, author: cleanText(item.uploaderName, 160),
      duration: Number(item.duration) || null,
      views: Number(item.viewCount) || null, ago: cleanText(item.uploadDate, 80),
      thumbnail: /^https:\/\//.test(item.thumbnailUrl || '') ? item.thumbnailUrl : ytThumb(id),
      url: `https://www.youtube.com/watch?v=${id}`,
    }];
  });
  if (!items.length) throw fail(`Video "${q}" tidak ketemu di YouTube.`);
  return items.slice(0, clamp(limit, 10, 20));
}

// ================= Loker Pintarnya (GET publik, tanpa cookie) =================
// Sumber: api.pintarnya.com /api/pk/job dll. Cookie akun (login/akun/
// logout di sumber) TIDAK diport: lite belum punya pola session terenkripsi.
const PINTARNYA = 'https://api.pintarnya.com';
async function pintarnya(net, path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const data = await net.fetchJson(`${PINTARNYA}${path}${qs.size ? `?${qs}` : ''}`,
    { headers: { 'user-agent': UA, accept: 'application/json' }, maxBytes: 2 * 1024 * 1024 })
    .catch((e) => { throw fail(`Pintarnya tidak dapat dihubungi (${e.message}).`); });
  // Bentuk respons sumber: { data: { list, pagination } } atau langsung.
  return data?.data && typeof data.data === 'object' ? data.data : data;
}
const jobOf = (job) => (!job || typeof job !== 'object' ? null : {
  id: job.id, title: cleanText(job.title) || 'Tanpa judul',
  employer: cleanText(job.employer?.name, 120),
  city: cleanText(job.city?.name, 80), province: cleanText(job.province?.name, 80),
  category: cleanText(job.job_category?.name, 80),
  employments: (Array.isArray(job.type_of_employments) ? job.type_of_employments : [])
    .map((t) => cleanText(t?.name, 60)).filter(Boolean),
  workType: cleanText(job.type_of_work?.name, 60),
  minSalary: Number(job.min_salary) || null, maxSalary: Number(job.max_salary) || null,
  minEducation: cleanText(job.min_education_level?.name, 60),
  vacancies: Number(job.total_vacancies) || null,
  publishedAt: cleanText(job.published_at, 40), expiredAt: cleanText(job.expired_at, 40),
  urgent: Boolean(job.is_urgently_needed),
});
const jobsOf = (data) => (Array.isArray(data?.list) ? data.list.map(jobOf).filter(Boolean) : []);

export async function lokerSearch(net, { query, page = 1, pageSize = 10, filters = {} } = {}) {
  const data = await pintarnya(net, '/api/pk/job', {
    page: clamp(page, 1, 10000), page_size: clamp(pageSize, 10, 20),
    search: cleanText(query, 200) || undefined, ...filters,
  });
  return {
    items: jobsOf(data),
    page: data.pagination?.page ?? page,
    totalPage: data.pagination?.total_page ?? null,
    totalData: data.pagination?.total_data ?? null,
  };
}
export async function lokerSimilar(net, jobId) {
  if (!/^\d{1,20}$/.test(String(jobId))) throw fail('ID lowongan harus berupa angka (lihat ID di hasil pencarian).');
  return jobsOf(await pintarnya(net, `/api/pk/similar-job/${jobId}`));
}
export async function lokerCategories(net) {
  const data = await pintarnya(net, '/api/pk/job-category');
  return (Array.isArray(data?.list) ? data.list : [])
    .map((c) => ({ id: c.id, name: cleanText(c.name, 80) })).filter((c) => c.id && c.name);
}
export async function lokerLocations(net) {
  const data = await pintarnya(net, '/api/location', { page: 1, page_size: 200 });
  return (Array.isArray(data?.list) ? data.list : [])
    .map((p) => ({ id: p.id, type: cleanText(p.type, 40), name: cleanText(p.name, 80) }))
    .filter((p) => p.id && p.name);
}
