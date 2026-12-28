// Scraper download lite — adaptasi lib/scrapers/* roccky_bot ke ctx.net
// (fetchJson/fetchText/spool: timeout + cap + SSRF guard host). Tanpa
// axios/cheerio: parse HTML pakai regex terbatas + JSON tertanam halaman.
// Endpoint persis dari sumber; tidak ada endpoint karangan.
//
// CATATAN POST: ctx.net lite hanya GET. Tiga provider sumber wajib POST
// (tikwm.com, getstickerpack.com, api.sticker.ly — dua terakhir di
// explore.js). postJson() di bawah: pakai net.postJson bila fondasi
// menyediakannya kelak; sementara itu fetch langsung HANYA ke host tetap
// allowlist (URL user tidak pernah di-fetch, hanya jadi isi body),
// timeout 20 dtk, cap respons 2 MB, redirect ditolak. Pindahkan ke
// lib/net.js begitu fondasi menambah POST — hapus fallback ini.
import { apiJson } from '../apis.js';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const PAGE_MAX = 4 * 1024 * 1024; // halaman FB/IG besar; tetap di bawah cap fetch config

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

export function fail(message) { return Object.assign(new Error(message), { userError: true }); }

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
    return url.protocol === 'https:' && !url.port ? url.href : null;
  } catch { return null; }
};

// Halaman publik (redirect diikuti ctx.net; URL akhir tidak dikembalikan
// fondasi, jadi parser bekerja dari body halaman akhir).
async function page(net, url, label, headers = PAGE_HEADERS) {
  try {
    return await net.fetchText(url, { headers, maxBytes: PAGE_MAX, timeoutMs: 20_000 });
  } catch (e) {
    throw fail(`${label} tidak dapat dibuka dari server ini (${e.message}). `
      + 'Postingan mungkin privat/dihapus, atau server ditolak platform.');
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
// JSON tertanam <script type="application/json"> (FB/IG), walk terbatas.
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
const POST_HOSTS = new Set(['www.tikwm.com', 'getstickerpack.com', 'api.sticker.ly']);
export async function postJson(net, url, { body, headers = {}, contentType } = {}) {
  if (typeof net?.postJson === 'function') return net.postJson(url, { body, headers, contentType });
  const target = new URL(url);
  if (!POST_HOSTS.has(target.hostname)) throw fail(`POST ke ${target.hostname} tidak diizinkan di lite.`);
  const res = await fetch(target, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
    headers: { 'user-agent': UA, ...(contentType ? { 'content-type': contentType } : {}), ...headers },
    body,
  });
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw fail(`HTTP ${res.status} dari ${target.hostname}`); }
  const reader = res.body.getReader();
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > 2 * 1024 * 1024) { await reader.cancel().catch(() => {}); throw fail('respons provider melebihi batas ukuran'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
}

// ================= TikTok (tikwm, POST form — sumber tiktok.js) =================
export async function tiktok(net, input) {
  const url = parseUrl(input, ['tiktok.com'], 'TikTok');
  const json = await postJson(net, 'https://www.tikwm.com/api/', {
    contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
    headers: { origin: 'https://www.tikwm.com', referer: 'https://www.tikwm.com/', 'x-requested-with': 'XMLHttpRequest' },
    body: new URLSearchParams({ url: url.href, hd: '1' }).toString(),
  });
  if (json.code != 0 || !json.data) {
    throw fail(`TikWM tidak bisa memproses tautan ini: ${cleanText(String(json.msg || ''), 160) || 'data tidak tersedia'}. Pastikan video publik.`);
  }
  const d = json.data;
  return {
    title: cleanText(d.title), author: cleanText(d.author?.nickname || d.author?.unique_id, 160),
    duration: Number(d.duration) || null, thumbnail: mediaUrl(d.cover || d.origin_cover),
    play: mediaUrl(d.hdplay || d.play), wmplay: mediaUrl(d.wmplay), music: mediaUrl(d.music),
    images: (Array.isArray(d.images) ? d.images : []).map(mediaUrl).filter(Boolean).slice(0, 20),
    size: Number(d.hd_size || d.size) || null, source: 'tikwm',
  };
}

// ================= Douyin (halaman share iesdouyin — sumber douyin.js) =================
function parseDouyin(html) {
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
    // Audio terpisah hanya bila payload memang menyediakannya; lite tanpa
    // ffmpeg tidak bisa mengekstrak audio dari video.
    music: first(post.music?.play_url?.url_list),
    source: 'douyin',
  };
}
export async function douyin(net, input) {
  const url = parseUrl(input, ['douyin.com', 'iesdouyin.com'], 'Douyin');
  const located = url.pathname.match(/\/(video|note|slides)\/(\d{8,25})/)
    || (url.searchParams.get('modal_id') ? [null, 'video', url.searchParams.get('modal_id')] : null);
  let data = null;
  if (located) {
    const kind = located[1] === 'video' ? 'video' : 'note';
    data = parseDouyin(await page(net,
      `https://www.iesdouyin.com/share/${kind}/${located[2]}/`, 'Douyin',
      { ...PAGE_HEADERS, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' }));
  } else {
    // Short link: ctx.net mengikuti redirect ke halaman share; parse body-nya.
    data = parseDouyin(await page(net, url.href, 'Douyin'));
  }
  if (!data?.media.length) throw fail('Postingan Douyin tidak ditemukan, privat, atau tidak memuat media yang bisa diunduh.');
  return data;
}

// ================= Facebook (data halaman sendiri — sumber facebook.js) =================
export async function facebook(net, input) {
  const url = parseUrl(input, ['facebook.com', 'fb.watch', 'fb.com'], 'Facebook');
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
    throw fail('Video Facebook tidak ditemukan/tidak publik, atau Facebook meminta login dari server ini. '
      + 'Coba tautan reel/video publik lain.');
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

// ================= Instagram (halaman post lalu embed — sumber instagram.js) =================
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
export async function instagram(net, input) {
  const url = parseUrl(input, ['instagram.com', 'instagr.am'], 'Instagram');
  const match = url.pathname.match(/^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,64})/);
  let post = null;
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
    };
  };
  if (match) {
    const kind = match[1].startsWith('reel') ? 'reel' : 'p'; const code = match[2];
    try { post = fromHtml(await page(net, `https://www.instagram.com/${kind}/${code}/`, 'Instagram'), code); }
    catch { post = null; }
    if (!post?.media.length) {
      // Fallback embed: contextJSON = JSON di dalam JSON di script halaman.
      const html = await page(net, `https://www.instagram.com/p/${code}/embed/captioned/`, 'Instagram');
      let media;
      try { media = JSON.parse(JSON.parse(html.match(/"contextJSON":("(?:[^"\\]|\\.)*")/)?.[1])).gql_data?.shortcode_media; }
      catch { media = null; }
      if (media) {
        const nodes = (media.edge_sidecar_to_children?.edges || []).map((e) => e?.node).filter(Boolean);
        post = {
          title: cleanText(media.edge_media_to_caption?.edges?.[0]?.node?.text),
          author: cleanText(media.owner?.username, 160), duration: media.video_duration ?? null,
          thumbnail: mediaUrl(media.display_url),
          media: (nodes.length ? nodes : [media]).flatMap(igMedia),
        };
      }
    }
  } else {
    // Tautan share: redirect diikuti ctx.net, parse body halaman akhir.
    const html = await page(net, url.href, 'Instagram');
    const code = html.match(/instagram\.com\/(?:p|reel)\/([\w-]{5,64})/)?.[1];
    if (code) post = fromHtml(html, code);
  }
  if (!post?.media.length) {
    throw fail('Postingan Instagram tidak ditemukan/tidak publik, atau Instagram meminta login dari server ini.');
  }
  return { ...post, source: 'instagram' };
}

// ================= X/Twitter (FxTwitter lalu vxTwitter — sumber twitter.js) =================
export async function twitter(net, input) {
  const url = parseUrl(input, ['twitter.com', 'x.com', 't.co', 'fxtwitter.com', 'vxtwitter.com'], 'X/Twitter');
  let id = url.pathname.match(/\/status(?:es)?\/(\d{2,20})/)?.[1];
  if (!id && url.hostname === 't.co') {
    const html = await page(net, url.href, 'X/Twitter');
    id = html.match(/\/status(?:es)?\/(\d{2,20})/)?.[1];
  }
  if (!id) throw fail('URL X/Twitter harus berisi /status/<id>.');
  const headers = { 'user-agent': UA, accept: 'application/json' };
  try {
    const data = await net.fetchJson(`https://api.fxtwitter.com/status/${id}`, { headers });
    if (data.code === 401) throw fail('Postingan ini dari akun X/Twitter privat.');
    const tweet = data.tweet;
    if (!tweet) throw fail('Postingan X/Twitter tidak ditemukan atau sudah dihapus.');
    const list = tweet.media?.all || tweet.quote?.media?.all || [];
    const media = list.flatMap((item) => {
      if (item.type === 'photo') return mediaUrl(item.url) ? [{ type: 'image', url: mediaUrl(item.url) }] : [];
      const variants = (item.formats || []).filter((f) => f.container === 'mp4' && mediaUrl(f.url))
        .map((f) => ({ url: mediaUrl(f.url), height: Number(f.url.match(/\/(\d{2,4})x(\d{2,4})\//)?.[2]) || null }))
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      const chosen = variants.find((v) => !v.height || v.height <= 720) || variants.at(-1)
        || (mediaUrl(item.url) ? { url: mediaUrl(item.url) } : null);
      return chosen ? [{ type: 'video', url: chosen.url, gif: item.type === 'gif' }] : [];
    });
    if (!media.length) throw fail('Postingan X/Twitter ini tidak memuat foto atau video.');
    return {
      title: cleanText(tweet.text), author: cleanText(tweet.author?.name, 160),
      duration: list.find((i) => i.duration)?.duration || null,
      thumbnail: mediaUrl(list[0]?.thumbnail_url || list[0]?.url), media, source: 'fxtwitter',
    };
  } catch (e) {
    if (e.userError && /privat|tidak memuat/.test(e.message)) throw e;
    const data = await net.fetchJson(`https://api.vxtwitter.com/x/status/${id}`, { headers })
      .catch(() => { throw fail('Postingan X/Twitter tidak ditemukan, privat, atau provider menolak.'); });
    const list = Array.isArray(data.media_extended) ? data.media_extended : [];
    const media = list.flatMap((item) => (mediaUrl(item.url)
      ? [{ type: item.type === 'image' ? 'image' : 'video', url: mediaUrl(item.url), gif: item.type === 'gif' }] : []));
    if (!media.length) throw fail('Postingan X/Twitter ini tidak memuat foto atau video.');
    return {
      title: cleanText(data.text), author: cleanText(data.user_name, 160),
      duration: list.find((i) => i.duration_millis)?.duration_millis / 1000 || null,
      thumbnail: mediaUrl(list[0]?.thumbnail_url || list[0]?.url), media, source: 'vxtwitter',
    };
  }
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
  } catch (e) { throw fail(`Pinterest menolak permintaan dari server ini (${e.message}).`); }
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
export async function getPin(net, input) {
  const id = await pinIdOf(net, input);
  const rr = await pinResource(net, 'PinResource', {
    id, field_set_key: 'unauth_react_main_pin', add_connection_type: false,
    exclude_collection_pin: true, fetch_pin_join_by_default: true,
  }, `/pin/${id}/`, 'www/pin/[id].js');
  const pin = cleanPin(rr.data);
  if (!pin?.media.length) throw fail('Pin tidak ditemukan, tidak publik, atau tidak memuat media.');
  return pin;
}

// ================= Reddit (embed page — sumber reddit.js) =================
export async function reddit(net, input) {
  const url = parseUrl(input, ['reddit.com', 'redd.it'], 'Reddit');
  if (url.hostname === 'i.redd.it') {
    return { title: null, author: null, thumbnail: url.href, media: [{ type: 'image', url: url.href }], source: 'reddit' };
  }
  const located = url.pathname.match(/^\/r\/(\w{2,50})\/comments\/(\w{4,12})(?:\/([^/]+))?/);
  if (!located) throw fail('Gunakan tautan lengkap /r/<subreddit>/comments/<id>/ (tautan pendek/share Reddit tidak bisa dibuka dari server lite).');
  const [, sub, id, slug = 'post'] = located;
  const html = await page(net, `https://embed.reddit.com/r/${sub}/comments/${id}/${slug}/`, 'Reddit');
  const contexts = [...html.matchAll(/data-faceplate-tracking-context="([^"]+)"/g)]
    .flatMap((m) => { try { return [JSON.parse(unescapeHtml(m[1])).post]; } catch { return []; } });
  const post = contexts.find((p) => p?.id === `t3_${id}`);
  if (!post) throw fail('Postingan Reddit tidak ditemukan atau tidak publik.');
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
    if (!chosen) throw fail('Reddit tidak menyediakan MP4 siap unduh untuk video ini (mungkin hanya DASH/HLS).');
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
  if (!media.length) throw fail('Postingan Reddit ini tidak memuat gambar atau video.');
  const title = cleanText(unescapeHtml(html.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] || ''));
  return {
    title, author: `r/${sub}`, duration,
    thumbnail: poster || (media[0].type === 'image' ? media[0].url : null),
    media, source: 'reddit',
  };
}

// ================= MediaFire / GDrive / Videy (halaman publik) =================
export async function mediafire(net, input) {
  const url = parseUrl(input, ['mediafire.com'], 'MediaFire');
  if (/^\/folder\//.test(url.pathname)) throw fail('Folder MediaFire tidak didukung. Kirim tautan file satu per satu.');
  const html = await page(net, url.href, 'MediaFire');
  const btn = html.match(/<a[^>]+id="downloadButton"[^>]*>([^]*?)<\/a>/i)
    || html.match(/<a[^>]*href="([^"]+)"[^>]+id="downloadButton"[^>]*>([^]*?)<\/a>/i);
  const tag = html.match(/<a[^>]+id="downloadButton"[^>]*>/i)?.[0] || '';
  const scrambled = tag.match(/data-scrambled-url="([^"]+)"/)?.[1];
  const href = tag.match(/href="([^"]+)"/)?.[1];
  let downloadUrl = null;
  try { downloadUrl = mediaUrl(scrambled ? Buffer.from(scrambled, 'base64').toString('utf8') : unescapeHtml(href || '')); }
  catch { downloadUrl = null; }
  if (!downloadUrl || !hostIs(new URL(downloadUrl), ['mediafire.com'])) {
    throw fail('File MediaFire tidak ditemukan, dihapus, atau dilindungi kata sandi.');
  }
  let name = new URL(downloadUrl).pathname.split('/').at(-1);
  try { name = decodeURIComponent(name.replaceAll('+', ' ')); } catch { /* nama mentah */ }
  const sizeText = (btn?.[1] || btn?.[2] || '').match(/([\d.,]+)\s*(B|KB|MB|GB)\b/i);
  const units = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
  return {
    name: cleanText(name) || cleanText(metaContent(html, 'og:title')) || 'file',
    size: sizeText ? Math.round(Number(sizeText[1].replaceAll(',', '')) * units[sizeText[2].toUpperCase()]) : null,
    downloadUrl, source: 'mediafire',
  };
}

export async function gdrive(net, input) {
  const url = parseUrl(input, null, 'Google Drive');
  if (!/^(?:drive|docs|drive\.usercontent)\.google\.com$|\.googleusercontent\.com$/.test(url.hostname)) {
    throw fail('Gunakan URL Google Drive yang valid.');
  }
  if (/\/folders\//.test(url.pathname)) throw fail('Folder Google Drive tidak didukung. Kirim tautan file satu per satu.');
  const id = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]{10,120})/)?.[1] || url.searchParams.get('id');
  if (!/^[\w-]{10,120}$/.test(id || '')) throw fail('URL Google Drive harus mengarah ke sebuah file.');
  const direct = `https://drive.usercontent.google.com/download?id=${id}&export=download`;
  // Probe terbatas: file kecil/binary langsung terdeteksi dari content-type;
  // file besar memicu cap = tanda unduhan langsung; HTML = form konfirmasi
  // virus-scan (file besar) atau halaman login/kuota.
  try {
    const { bytes, contentType } = await net.fetchBytes(direct, {
      headers: { 'user-agent': UA }, maxBytes: 1024 * 1024, timeoutMs: 20_000,
    });
    if (!/text\/html/i.test(contentType)) return { id, name: id, downloadUrl: direct, source: 'gdrive' };
    const html = bytes.toString('utf8');
    const form = html.match(/<form[^>]+id="download-form"[^>]+action="([^"]+)"/i)
      || html.match(/<form[^>]+action="([^"]+)"[^>]+id="download-form"/i);
    if (!form) {
      throw fail(/quota|too many users/i.test(html)
        ? 'Kuota unduhan file Google Drive ini sudah habis. Coba lagi nanti.'
        : 'File Google Drive belum dibagikan untuk "siapa saja yang memiliki link", atau tidak ditemukan.');
    }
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
  } catch (e) {
    if (e.userError) throw e;
    if (/terlalu besar|melebihi batas/.test(e.message)) return { id, name: id, downloadUrl: direct, source: 'gdrive' };
    throw fail(`Google Drive tidak dapat dihubungi (${e.message}).`);
  }
}

export function videy(input) {
  const url = parseUrl(input, ['videy.co'], 'Videy');
  const id = url.searchParams.get('id') || url.pathname.match(/\/([\w-]+)\.(?:mp4|mov)$/)?.[1];
  if (!/^[\w-]{4,40}$/.test(id || '')) throw fail('URL Videy harus berisi ID video, contoh https://videy.co/v?id=7ZH1ZRIF.');
  // Player memuat CDN langsung (sumber videy.js); plugin spool mp4, fallback mov.
  return { id, candidates: [`https://cdn.videy.co/${id}.mp4`, `https://cdn.videy.co/${id}.mov`], source: 'videy' };
}

// ================= Spotify / Terabox (provider GET zenzxz dari sumber) =================
export async function spotifyDownload(net, input) {
  const url = parseUrl(input, ['open.spotify.com'], 'Spotify');
  if (!/^\/(?:intl-[a-z-]+\/)?track\/[a-zA-Z0-9]{22}\/?$/.test(url.pathname)) {
    throw fail('Gunakan URL track Spotify yang valid (album/playlist tidak didukung).');
  }
  const data = await apiJson(net, 'zenzxz', 'download/spotify', { url: url.href });
  const r = data?.result;
  if (!data?.status || !r?.download_url) throw fail('Provider Spotify gagal mengambil track ini. Coba lagi nanti.');
  return {
    title: cleanText(r.title), author: cleanText(r.artist, 160),
    duration: r.duration_ms ? r.duration_ms / 1000 : null,
    thumbnail: mediaUrl(r.thumbnail), downloadUrl: mediaUrl(r.download_url), source: 'zenzxz',
  };
}

export async function terabox(net, input) {
  const url = parseUrl(input, null, 'Terabox');
  const data = await apiJson(net, 'zenzxz', 'download/terabox', { url: url.href });
  const list = data?.result?.list;
  if (!data?.status || !Array.isArray(list) || !list.length) {
    throw fail('Provider Terabox gagal membaca tautan ini. Pastikan tautan share publik.');
  }
  return list.slice(0, 30).map((f) => ({
    name: cleanText(f.server_filename) || 'file',
    sizeText: cleanText(f.formatted_size, 40),
    downloadUrl: mediaUrl(f.direct_link),
  })).filter((f) => f.downloadUrl);
}

// ================= YouTube =================
// Info/search/playlist: GET yt-meta.convert1s.com + oembed (sumber
// real-y2mate.js). Download mp3/mp4: alur GET y2-mate.sc (sumber
// y2mate.js) — satu-satunya jalur download sumber tanpa POST; kualitas
// tetap (mp4 ±720p, mp3 standar), tidak ada pilihan bitrate/resolusi.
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
    { headers: { 'user-agent': UA } }).catch(() => {
    throw fail('Metadata YouTube tidak tersedia (video privat/dihapus/embed dimatikan).');
  });
  return {
    id, url, title: cleanText(data.title), author: cleanText(data.author_name, 160),
    thumbnail: mediaUrl(data.thumbnail_url) || ytThumb(id), source: 'oembed',
  };
}

export async function ytPlaylist(net, input) {
  const id = ytPlaylistId(input);
  if (!id) throw fail('Gunakan URL playlist YouTube atau ID playlist.');
  const data = await net.fetchJson(`https://yt-meta.convert1s.com/playlist?id=${encodeURIComponent(id)}`,
    { headers: { 'user-agent': UA, origin: 'https://real-y2mate.com', referer: 'https://real-y2mate.com/' } })
    .catch((e) => { throw fail(`Playlist YouTube tidak tersedia (${e.message}).`); });
  const seen = new Set(); const items = [];
  for (const item of Array.isArray(data.items) ? data.items.slice(0, 100) : []) {
    const vid = ytId(item?.id) || ytId(item?.videoId) || ytId(item?.url);
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);
    items.push({
      id: vid, title: cleanText(item.title) || vid,
      author: cleanText(item.channel, 160), url: `https://www.youtube.com/watch?v=${vid}`,
    });
  }
  return {
    id, title: cleanText(data.playlist?.title) || 'YouTube playlist',
    thumbnail: mediaUrl(data.playlist?.thumbnail) || (items[0] ? ytThumb(items[0].id) : null), items,
  };
}

export async function ytDownload(net, input, format = 'mp3', onProgress = () => {}) {
  const id = ytId(input);
  if (!id) throw fail('Gunakan URL YouTube/Shorts atau ID video 11 karakter.');
  if (!['mp3', 'mp4'].includes(format)) throw fail('Format YouTube lite: mp3 atau mp4.');
  const SITE = 'https://y2-mate.sc/';
  const headers = { 'user-agent': UA, origin: 'https://y2-mate.sc', referer: SITE };
  const withParams = (value, params = {}) => {
    const u = new URL(value);
    if (u.protocol !== 'https:') throw fail('Provider YouTube mengembalikan URL tidak valid.');
    for (const [k, v] of Object.entries({ ...params, _: Date.now() })) u.searchParams.set(k, v);
    return u.href;
  };
  const getJson = async (stage, url, extra = {}) => {
    onProgress(stage);
    const data = await net.fetchJson(url, { headers: { ...headers, ...extra }, timeoutMs: 30_000 })
      .catch((e) => { throw fail(`Provider YouTube gagal di tahap ${stage} (${e.message}). Coba lagi nanti.`); });
    if (Number(data?.error ?? data?.err ?? 0) !== 0) {
      throw fail(`Provider YouTube menolak konversi (error ${data.error ?? data.err}). Video mungkin dibatasi/durasi terlalu panjang.`);
    }
    return data;
  };
  const html = await net.fetchText(SITE, { headers, timeoutMs: 30_000 })
    .catch((e) => { throw fail(`Provider YouTube tidak dapat dihubungi (${e.message}).`); });
  const token = html.match(/\btoken\s*=\s*['"]([^'"]+)['"]/)?.[1];
  if (!token) throw fail('Provider YouTube berubah (token sesi tidak ditemukan). Fitur perlu diperbarui.');
  const init = await getJson('init', withParams('https://eta.etacloud.org/api/v1/init'), { 'x-init-token': token });
  if (!init.convertURL) throw fail('Provider YouTube tidak memberikan endpoint konversi.');
  let converted = await getJson('konversi', withParams(init.convertURL, { v: id, f: format }));
  if (Number(converted.redirect) === 1 && converted.redirectURL) {
    converted = await getJson('konversi', withParams(converted.redirectURL, { v: id, f: format }));
  }
  let title = cleanText(converted.title);
  if (converted.progressURL || !converted.downloadURL) {
    if (!converted.progressURL) throw fail('Provider YouTube tidak memberikan status konversi.');
    let ready = false;
    for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
      const progress = await getJson(`konversi ${Math.min(99, attempt * 3)}%`, withParams(converted.progressURL));
      title = cleanText(progress.title) || title;
      if (Number(progress.progress) >= 3) ready = true;
      else await new Promise((r) => setTimeout(r, 3000));
    }
    if (!ready) throw fail('Konversi YouTube belum selesai setelah ±2 menit. Coba lagi.');
  }
  if (!converted.downloadURL) throw fail('Provider YouTube tidak memberikan tautan unduhan.');
  const downloadUrl = new URL(withParams(converted.downloadURL, { v: id, f: format, r: 'y2-mate.sc' }));
  return {
    id, title, format, downloadUrl: downloadUrl.href,
    thumbnail: ytThumb(id), source: 'y2mate',
  };
}

export async function ytHubHealth(net) {
  const data = await net.fetchJson('https://ytdownloaderhub.com/health', { headers: { 'user-agent': UA } });
  return data;
}

// Deteksi platform socialdl (sumber ytDownloaderHub.detect).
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
