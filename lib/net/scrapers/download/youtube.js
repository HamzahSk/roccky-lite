// Scraper download YouTube — dipecah dari download.js lama (v0.7.0).
// Helper bersama (fail/chain/postJson/nexray/dll) di ./social.js;
// API publik lama tetap lewat ./index.js (re-export).
import { createHmac } from 'node:crypto';
import {
  UA, chain, cleanText, detailOf, fail, mediaUrl, nexResult, nexray,
  parseDurationText, postJson, sleep,
} from './social.js';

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
    id, title: job.title, duration: job.duration || null, format, downloadUrl: job.downloadUrl,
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
  return { id, title: out.title, duration: out.duration || null, format, downloadUrl: out.downloadUrl, thumbnail: ytThumb(id), source: 'savefrom' };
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
