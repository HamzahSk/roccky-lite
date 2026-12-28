// Scraper tools/stalker untuk roccky-lite (port dari roccky_bot
// plugins/tools/* + lib/scrapers/{uploader,iloveimg,imagetools,
// sfile-mobi}.js). Nol dependensi: FormData/Blob bawaan Bun.
//
// Transport: ctx.net lite hanya GET (spool/fetchJson, cap + SSRF guard),
// jadi unduhan URL pengguna tetap lewat ctx.net di plugin. POST multipart
// ke host TETAP (uguu/catbox/qu.ax/iLoveIMG/sfile) tidak bisa lewat
// ctx.net; helper di bawah memakai fetch global dengan allowlist host,
// timeout, redirect manual tercek, dan cap respons streaming. URL dari
// pengguna tidak pernah di-POST ke mana pun dari sini.
import { createHash } from 'node:crypto';

const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36';

// Host yang boleh menerima POST / mengembalikan file hasil. Suffix match
// per label (host === suffix atau berakhiran '.'+suffix).
const FIXED_HOSTS = [
  'uguu.se', 'catbox.moe', 'qu.ax', 'iloveimg.com', 'sfile.co', 'sfile.mobi',
];
const hostAllowed = (host) => FIXED_HOSTS.some(
  (s) => host === s || host.endsWith(`.${s}`));

async function readCapped(res, maxBytes) {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`respons terlalu besar (${Math.ceil(declared / 1048576)} MB)`);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('respons melebihi batas ukuran');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

// Request ke host tetap: redirect manual maks 3x, tiap hop harus tetap
// https + host allowlist (cookie/token sesi tidak bocor ke host lain).
export async function fixedRequest(rawUrl, {
  method = 'GET', headers = {}, body, timeoutMs = 30_000,
  maxBytes = 1024 * 1024, fetchImpl,
} = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  let url = new URL(rawUrl);
  const setCookies = [];
  for (let hop = 0; hop <= 3; hop += 1) {
    if (url.protocol !== 'https:' || !hostAllowed(url.hostname.toLowerCase())) {
      throw new Error(`host tidak diizinkan: ${url.hostname}`);
    }
    const res = await doFetch(url, {
      method: hop === 0 ? method : 'GET',
      headers: { 'user-agent': UA, ...headers },
      body: hop === 0 ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    for (const c of res.headers.getSetCookie?.() || []) setCookies.push(c);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      url = new URL(res.headers.get('location'), url);
      continue;
    }
    return {
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      bytes: await readCapped(res, maxBytes),
      setCookies,
    };
  }
  throw new Error('terlalu banyak redirect');
}

const fixedJson = async (url, opts) => {
  const r = await fixedRequest(url, opts);
  let json = null;
  try { json = JSON.parse(r.bytes.toString('utf8')); } catch { /* bukan JSON */ }
  return { ...r, json, text: r.bytes.toString('utf8') };
};

// --- Deteksi tipe dari magic bytes (pengganti file-type) ---------------
const SIGNATURES = [
  [/^\x89PNG/, 'png', 'image/png'],
  [/^\xff\xd8\xff/, 'jpg', 'image/jpeg'],
  [/^GIF8[79]a/, 'gif', 'image/gif'],
  [/^RIFF....WEBP/s, 'webp', 'image/webp'],
  [/^RIFF....WAV/s, 'wav', 'audio/wav'],
  [/^....ftyp/, 'mp4', 'video/mp4'],
  [/^\x1aE\xdf\xa3/, 'webm', 'video/webm'],
  [/^ID3|^\xff[\xfb\xf3\xf2]/, 'mp3', 'audio/mpeg'],
  [/^OggS/, 'ogg', 'audio/ogg'],
  [/^%PDF/, 'pdf', 'application/pdf'],
  [/^PK\x03\x04/, 'zip', 'application/zip'],
];
export function detectType(bytes) {
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1');
  for (const [re, ext, mime] of SIGNATURES) if (re.test(head)) return { ext, mime };
  return null;
}
const extOfMime = (mime) => ({
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'video/mp4': 'mp4', 'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg', 'application/pdf': 'pdf',
}[String(mime || '').split(';')[0].trim().toLowerCase()] || 'bin');

// --- Uploader publik tanpa key (uguu/catbox/qu.ax) ---------------------
// Sama seperti roccky_bot lib/scrapers/uploader.js. File yang diunggah
// jadi PUBLIK di host tersebut — plugin wajib memperingatkan user.
async function uploadTo(host, bytes, { mime, fileName, fetchImpl } = {}) {
  const detected = detectType(bytes);
  const ext = detected?.ext || extOfMime(mime);
  const type = detected?.mime || mime || 'application/octet-stream';
  const name = fileName || `${Date.now()}.${ext}`;
  const form = new FormData();
  const blob = new Blob([bytes], { type });
  let url;
  if (host === 'catbox') {
    form.append('reqtype', 'fileupload');
    form.append('fileToUpload', blob, name);
    url = 'https://catbox.moe/user/api.php';
  } else if (host === 'quax') {
    form.append('files[]', blob, name);
    url = 'https://qu.ax/upload.php';
  } else {
    form.append('files[]', blob, name);
    url = 'https://uguu.se/upload.php';
  }
  const origin = new URL(url).origin;
  const r = await fixedJson(url, {
    method: 'POST', body: form, fetchImpl, timeoutMs: 60_000,
    headers: { origin, referer: `${origin}/` },
  });
  if (r.status < 200 || r.status >= 300) throw new Error(`${host} HTTP ${r.status}`);
  let out = host === 'catbox' ? r.text.trim() : r.json?.files?.[0]?.url;
  if (!/^https?:\/\//.test(out || '')) throw new Error(`${host} tidak mengembalikan URL`);
  if (host === 'quax') {
    // qu.ax mengembalikan URL viewer; file asli di /x/<id>.<ext>.
    try {
      const parsed = new URL(out);
      const id = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (parsed.hostname === 'qu.ax' && id && !id.includes('/') && !id.includes('.')) {
        out = `https://qu.ax/x/${id}.${ext}`;
      }
    } catch { /* kembalikan apa adanya */ }
  }
  return out.trim();
}

export const uguu = (bytes, opts) => uploadTo('uguu', bytes, opts);
export const catbox = (bytes, opts) => uploadTo('catbox', bytes, opts);
export const quax = (bytes, opts) => uploadTo('quax', bytes, opts);

// Urutan fallback dari bukti live 2026-12-28 (upload 1x1 PNG asli):
// catbox OK 4,7 dtk, qu.ax OK 15,9 dtk, uguu ECONNRESET (DNS lame
// delegation) — uguu terakhir. File hanya ke SATU host (yang pertama
// sukses), tidak disebar ke semua host sekaligus.
export const UPLOAD_ORDER = [
  ['catbox.moe', catbox], ['qu.ax', quax], ['uguu.se', uguu],
];
export async function uploadForProvider(bytes, opts) {
  let lastError;
  for (const [host, fn] of UPLOAD_ORDER) {
    try { return { url: await fn(bytes, opts), host }; }
    catch (error) { lastError = error; }
  }
  throw lastError || new Error('semua host upload gagal');
}

// --- iLoveIMG upscale guest (.hd gambar) --------------------------------
// Alur sama dengan roccky_bot: halaman tool menyisipkan token JWT publik
// + taskId + daftar server; upload -> process -> poll -> download.
// Batas gratis: 6 MB, multiplier 2|4.
export function normalizeMultiplier(value = 2) {
  const v = String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (['2', '2x', 'x2'].includes(v)) return 2;
  if (['4', '4x', 'x4', 'hd'].includes(v)) return 4;
  throw new Error('Skala HD hanya 2x atau 4x. Contoh: .hd 4');
}

export async function iloveimgUpscale(bytes, {
  multiplier = 2, mime, fetchImpl, maxDownloadBytes = 16 * 1048576,
  pollIntervalMs = 1500, pollTimeoutMs = 120_000,
} = {}) {
  if (bytes.length > 6 * 1048576) throw new Error('Gambar melebihi batas gratis iLoveIMG (6 MB).');
  const page = await fixedRequest('https://www.iloveimg.com/id/tingkatkan-gambar', {
    fetchImpl, maxBytes: 2 * 1048576, timeoutMs: 30_000,
    headers: { accept: 'text/html' },
  });
  if (page.status < 200 || page.status >= 300) throw new Error(`iLoveIMG HTTP ${page.status}`);
  const html = page.bytes.toString('utf8');
  const token = html.match(/"token"\s*:\s*"([A-Za-z0-9._-]+)"/)?.[1];
  const taskId = html.match(/ilovepdfConfig\.taskId\s*=\s*'([A-Za-z0-9_-]+)'/)?.[1]
    || html.match(/"taskId"\s*:\s*"([A-Za-z0-9_-]+)"/)?.[1];
  if (!token || !taskId) throw new Error('Halaman iLoveIMG tidak memuat token/taskId.');
  let servers = ['api1g', 'api2g', 'api3g'];
  try {
    const parsed = JSON.parse(html.match(/"servers"\s*:\s*(\[[^\]]*\])/)?.[1] || '[]');
    const clean = parsed.filter((s) => /^[a-z0-9-]+$/i.test(s));
    if (clean.length) servers = clean;
  } catch { /* pakai default */ }
  // Cookie sesi halaman (__cf_bm dll) diteruskan ke API: tanpa itu
  // upload ke api1g ECONNRESET dari workspace (live 2026-12-28);
  // dengan cookie + server berikutnya upload 200. Server dirotasi
  // maks 3x khusus langkah upload (transport gagal / tanpa filename),
  // process+download tetap di server yang menerima upload.
  const cookie = (page.setCookies || []).map((c) => c.split(';')[0]).join('; ');
  const auth = {
    authorization: `Bearer ${token}`, accept: 'application/json',
    origin: 'https://www.iloveimg.com',
    referer: 'https://www.iloveimg.com/id/tingkatkan-gambar',
    ...(cookie ? { cookie } : {}),
  };
  const detected = detectType(bytes);
  const name = `gambar.${detected?.ext || extOfMime(mime)}`;

  let api = null;
  let serverFilename = null;
  let lastError = null;
  for (const server of [...new Set(servers)].slice(0, 3)) {
    const upForm = new FormData();
    upForm.append('task', taskId);
    upForm.append('file', new Blob([bytes], { type: detected?.mime || mime || 'image/jpeg' }), name);
    upForm.append('v', '1');
    try {
      const up = await fixedJson(`https://${server}.iloveimg.com/v1/upload`, {
        method: 'POST', body: upForm, headers: auth, fetchImpl, timeoutMs: 60_000,
      });
      if (up.json?.server_filename) {
        api = `https://${server}.iloveimg.com/v1`;
        serverFilename = up.json.server_filename;
        break;
      }
      lastError = new Error(up.json?.message || 'Upload iLoveIMG gagal.');
    } catch (error) { lastError = error; }
  }
  if (!serverFilename) throw lastError || new Error('Upload iLoveIMG gagal.');

  const procForm = new FormData();
  procForm.append('task', taskId);
  procForm.append('tool', 'upscaleimage');
  procForm.append('packaged_filename', 'iloveimg-upscaled');
  procForm.append('multiplier', String(multiplier));
  procForm.append('files[0][server_filename]', serverFilename);
  procForm.append('files[0][filename]', name);
  let proc = await fixedJson(`${api}/process`, {
    method: 'POST', body: procForm, headers: auth, fetchImpl, timeoutMs: 120_000,
  });
  const deadline = Date.now() + pollTimeoutMs;
  while (['TaskProcessing', 'TaskQueue', 'TaskStarting', 'TaskWaiting']
    .includes(proc.json?.status)) {
    if (Date.now() > deadline) throw new Error('iLoveIMG melewati batas waktu proses.');
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    proc = await fixedJson(`${api}/task/${taskId}`, {
      headers: auth, fetchImpl, timeoutMs: 30_000,
    });
  }
  if (proc.json?.status !== 'TaskSuccess') {
    throw new Error(proc.json?.status_message || proc.json?.message
      || 'iLoveIMG tidak menyelesaikan tugas upscale.');
  }
  const dl = await fixedRequest(`${api}/download/${taskId}`, {
    headers: { ...auth, accept: '*/*' }, fetchImpl,
    timeoutMs: 60_000, maxBytes: maxDownloadBytes,
  });
  if (dl.status < 200 || dl.status >= 300 || !dl.bytes.length
    || /json|html/.test(dl.contentType)) {
    throw new Error(`Unduhan hasil iLoveIMG gagal (HTTP ${dl.status}).`);
  }
  return { bytes: dl.bytes, contentType: dl.contentType };
}

// --- ImageTools.org: katalog + galeri + ytthumb -------------------------
// Katalog statis dari roccky_bot; kolom `local` di lite = operasi yang
// benar-benar bisa Bun.Image (subset jujur, bukan 40 tool sharp lama).
export const LOCAL_OPS = [
  'resize', 'rotate', 'flip', 'flop', 'grayscale', 'brightness',
  'saturation', 'convert', 'compress', 'strip-metadata',
];
const CATEGORY_DATA = [
  { id: 'resize', name: 'Resize and crop', tools: [['crop', 'Crop Images'], ['deskew', 'Deskew Images'], ['extent', 'Extend Images'], ['flip-flop', 'Flip or Flop'], ['rescale', 'Rescale Images'], ['resize', 'Resize Images'], ['rotate', 'Rotate Images'], ['shave', 'Shave Images'], ['trim', 'Trim Images']] },
  { id: 'convert', name: 'Convert and compress', tools: [['compress', 'Compress Images'], ['convert', 'Convert Images'], ['strip-metadata', 'Strip Metadata']] },
  { id: 'color', name: 'Adjust color and light', tools: [['auto-enhance', 'Auto Enhance'], ['brightness', 'Edit Brightness'], ['change-color', 'Change Colors'], ['color-transparent', 'Color to Transparent'], ['contrast', 'Contrast'], ['level', 'Level Colors'], ['linear-stretch', 'Linear Stretch Colors'], ['modulate', 'Modulate Images'], ['normalize', 'Normalize Images'], ['quantize', 'Quantize Colors'], ['remove-contrast', 'Remove Contrast'], ['transparent-color', 'Transparent to Color']] },
  { id: 'effects', name: 'Effects', tools: [['add-noise', 'Add Noise'], ['blur', 'Blur Images'], ['canny-edge', 'Edge Detection'], ['charcoal', 'Charcoal Effect'], ['emboss', 'Emboss Effect'], ['grayscale', 'Grayscale'], ['morphology', 'Morphology'], ['negate', 'Negate Colors'], ['oil-paint', 'Oil Paint Images'], ['sepia', 'Sepia Effect'], ['sharpen', 'Sharpen Images'], ['sketch', 'Sketch Effect'], ['solarize', 'Solarize Effect'], ['threshold', 'Threshold Colors'], ['wave', 'Wave Effect']] },
  { id: 'combine', name: 'Combine and mark', tools: [['add-border', 'Add Border'], ['annotate', 'Add Watermark'], ['compare', 'Compare Images'], ['composite', 'Composite Images'], ['vignette', 'Vignette Images']] },
  { id: 'download', name: 'Image downloaders', tools: [['gallery-downloader', 'Gallery Downloader'], ['pinterest-image-downloader', 'Pinterest Image Downloader'], ['reddit-image-downloader', 'Reddit Image Downloader'], ['twitter-image-downloader', 'Twitter/X Image Downloader'], ['youtube-thumbnail-downloader', 'YouTube Thumbnail Downloader']] },
];
const CONVERT_PAGES = ['avif', 'avif-to-jpg', 'avif-to-png', 'bmp', 'gif', 'heic-to-jpg', 'heic-to-png', 'ico', 'jpeg', 'jpg-to-png', 'jpg-to-webp', 'jxl', 'png', 'png-to-jpg', 'png-to-webp', 'svg', 'tga', 'tiff', 'webp', 'webp-to-jpg', 'webp-to-png'];
const LOCAL_SLUGS = new Set(['resize', 'rotate', 'flip-flop', 'compress', 'convert', 'strip-metadata', 'brightness', 'modulate', 'grayscale']);
export const imageToolsCatalog = () => ({
  categories: CATEGORY_DATA.map(({ id, name, tools }) => ({ id, name, count: tools.length })),
  tools: CATEGORY_DATA.flatMap((c) => c.tools.map(([slug, name]) => ({
    slug, name, category: c.id, categoryName: c.name,
    url: `https://www.imagetools.org/${slug}`,
    local: LOCAL_SLUGS.has(slug), downloader: c.id === 'download',
  }))),
  convertPages: CONVERT_PAGES.map((s) => ({ slug: `convert/${s}`, url: `https://www.imagetools.org/convert/${s}` })),
});
export function searchImageTools(query) {
  const terms = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return imageToolsCatalog().tools.filter((t) => terms.every(
    (term) => `${t.slug} ${t.name} ${t.category} ${t.categoryName}`.toLowerCase().includes(term)));
}

// Galeri: GET api.imagetools.org/api/extract-images?url=... lewat ctx.net
// (SSRF guard + cap host). Wajib header origin/referer situsnya sendiri:
// tanpa itu API balas 403 "Requests must come from a supported site."
// (live 2026-12-28: tanpa header 403, dengan header 200 total=47).
// Respons dibersihkan: hanya URL http(s) unik.
export async function extractImages(net, input) {
  const data = await net.fetchJson(
    `https://api.imagetools.org/api/extract-images?url=${encodeURIComponent(input)}`,
    {
      maxBytes: 512 * 1024, timeoutMs: 20_000,
      headers: {
        origin: 'https://www.imagetools.org',
        referer: 'https://www.imagetools.org/gallery-downloader',
      },
    });
  if (!data || typeof data !== 'object' || data.error
    || (data.images != null && !Array.isArray(data.images))) {
    throw new Error(String(data?.error || data?.message || 'ImageTools tidak mengembalikan galeri yang valid.').slice(0, 160));
  }
  const seen = new Set();
  const images = [];
  for (const [i, image] of (data.images || []).entries()) {
    if (!image || typeof image.url !== 'string') continue;
    let address;
    try { address = new URL(image.url, input); } catch { continue; }
    if (!['http:', 'https:'].includes(address.protocol)) continue;
    if (seen.has(address.href)) continue;
    seen.add(address.href);
    images.push({
      index: i + 1, url: address.href,
      filename: typeof image.filename === 'string'
        ? image.filename.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) : '',
    });
  }
  const total = Number(data.total);
  return {
    title: typeof data.title === 'string' ? data.title.slice(0, 200) : '',
    total: Number.isSafeInteger(total) && total >= 0 ? total : images.length,
    images,
  };
}

export function imageToolsPlatform(input, platform) {
  const host = new URL(input).hostname.toLowerCase();
  const ok = platform === 'pinterest'
    ? /(^|\.)(pinterest\.(com|[a-z]{2}|co\.[a-z]{2})|pin\.it)$/.test(host)
    : platform === 'reddit' ? /(^|\.)(reddit\.com|redd\.it)$/.test(host)
      : platform === 'twitter' ? /(^|\.)(twitter\.com|x\.com|t\.co)$/.test(host) : true;
  if (!ok) throw new Error(`Gunakan URL ${platform === 'twitter' ? 'Twitter/X' : platform} yang valid.`);
}

const YT_SIZES = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault', 'default'];
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be', 'www.youtu.be']);
export function youtubeThumbnail(input) {
  const value = String(input || '').trim();
  let id;
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) id = value;
  else {
    let url;
    try { url = new URL(value); } catch { throw new Error('Masukkan URL YouTube atau ID video 11 karakter.'); }
    if (!['http:', 'https:'].includes(url.protocol)
      || !YT_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) {
      throw new Error('URL harus berasal dari YouTube/youtu.be.');
    }
    if (url.hostname.toLowerCase().endsWith('youtu.be')) id = url.pathname.split('/')[1];
    else if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/)?.[1];
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id || '')) throw new Error('ID video YouTube tidak valid (harus 11 karakter).');
  return { videoId: id, thumbnails: YT_SIZES.map((size) => ({ size, url: `https://img.youtube.com/vi/${id}/${size}.jpg` })) };
}

// --- sfile.co upload guest (tanpa key/akun) -----------------------------
// Sama seperti roccky_bot: cookie sesi segar dari sfile.co (PHPSESSID),
// check-hash MD5, lalu upload Flow.js satu chunk. Hanya share_url asli
// yang berarti sukses; "Chunk received" = belum terkonfirmasi.
export async function sfileUpload(filename, bytes, description = '', { fetchImpl } = {}) {
  if (!bytes?.length) throw new Error('File kosong.');
  const hash = createHash('md5').update(bytes).digest('hex');
  const cookies = new Map();
  const merge = (setCookies) => {
    for (const c of setCookies || []) {
      const pair = c.split(';')[0].trim();
      const eq = pair.indexOf('=');
      if (eq > 0) cookies.set(pair.slice(0, eq), pair);
    }
  };
  const home = await fixedRequest('https://sfile.co', { fetchImpl, maxBytes: 2 * 1048576 });
  merge(home.setCookies);
  if (home.status >= 300 || !cookies.has('PHPSESSID')) {
    throw new Error(`Sesi Sfile tidak didapat (HTTP ${home.status}).`);
  }
  const page = await fixedRequest('https://sfile.co/user/v1/uploads', {
    fetchImpl, maxBytes: 2 * 1048576,
    headers: { cookie: [...cookies.values()].join('; '), referer: 'https://sfile.co/user/v1/' },
  });
  merge(page.setCookies);
  if (page.status >= 300 || !cookies.get('PHPSESSID')?.split('=')[1]) {
    throw new Error(`Sesi Sfile tidak didapat (HTTP ${page.status}).`);
  }
  const cookie = [...cookies.values()].join('; ');
  const uploadUrl = 'https://sfile.co/upload/resume_v2.php';
  const common = {
    cookie, origin: 'https://sfile.co',
    referer: 'https://sfile.co/user/v1/uploads', 'x-requested-with': 'XMLHttpRequest',
  };
  const check = await fixedJson(uploadUrl, {
    method: 'POST', fetchImpl, timeoutMs: 30_000,
    headers: { ...common, 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: new URLSearchParams({ intent: 'check-hash', file_hash: hash, file_name: filename || '' }),
  });
  if (check.status >= 300 || check.json?.status !== 'success') {
    const reason = check.json?.reason;
    if (reason === 'duplicate_hash') return { status: 'error', reason, message: 'File sudah ada di Sfile (hash sama).' };
    if (reason === 'duplicate_name') return { status: 'error', reason, message: 'File dengan nama ini sudah ada di Sfile.' };
    if (reason === 'daily_limit_reached') return { status: 'error', reason, message: 'Batas upload harian Sfile tercapai.' };
    throw new Error(check.json?.message || 'Gagal check hash Sfile.');
  }
  const name = check.json.file_name || filename;
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), name);
  form.append('flowChunkNumber', '1');
  form.append('flowChunkSize', String(bytes.length));
  form.append('flowCurrentChunkSize', String(bytes.length));
  form.append('flowTotalSize', String(bytes.length));
  form.append('flowIdentifier', `${bytes.length}-${hash}`);
  form.append('flowFilename', name);
  form.append('flowRelativePath', name);
  form.append('flowTotalChunks', '1');
  form.append('des', description || '');
  form.append('file_hash', hash);
  form.append('desired_name', name);
  const up = await fixedJson(uploadUrl, {
    method: 'POST', body: form, headers: common, fetchImpl, timeoutMs: 120_000,
  });
  const result = up.json || {};
  if (/^https?:\/\//.test(result.share_url || '')) {
    return { status: 'success', share_url: result.share_url.trim() };
  }
  if (/^Chunk received\.?$/.test(result.message || '')) {
    return { status: 'success', chunk_received: true, message: 'Chunk received' };
  }
  throw new Error(result.message || 'Upload Sfile gagal.');
}

// --- Morse (lokal, dari lib/constants.js roccky_bot) --------------------
export const MORSE = Object.freeze({
  a: '•–', b: '–•••', c: '–•–•', d: '–••', e: '•', f: '••–•', g: '––•',
  h: '••••', i: '••', j: '•–––', k: '–•–', l: '•–••', m: '––', n: '–•',
  o: '–––', p: '•––•', q: '––•–', r: '•–•', s: '•••', t: '–', u: '••–',
  v: '•••–', w: '•––', x: '–••–', y: '–•––', z: '––••',
  1: '•––––', 2: '••–––', 3: '•••––', 4: '••••–', 5: '•••••',
  6: '–••••', 7: '––•••', 8: '–––••', 9: '––––•', 0: '–––––',
  '.': '•–•–•–', ',': '––••––', '?': '••––••', "'": '•––––•',
  '!': '–•–•––', '/': '–••–•', '(': '–•––•', ')': '–•––•–',
  '&': '•–•••', ':': '–––•••', ';': '–•–•–•', '=': '–•••–',
  '+': '•–•–•', '-': '–••••–', _: '••––•–', '"': '•–••–•',
  $: '•••–••–', '@': '•––•–•',
});
const DE_MORSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
export const encodeMorse = (text) => String(text).toLowerCase().split(/\s+/)
  .map((word) => [...word].map((ch) => MORSE[ch] || ch).join(' '))
  .join(' / ');
export const decodeMorse = (text) => String(text)
  // Terima varian ASCII (.-) selain bullet/en-dash bawaan roccky_bot.
  .replace(/\./g, '•').replace(/-/g, '–')
  .split(/\s*\/\s*/)
  .map((word) => word.split(/\s+/).map((code) => DE_MORSE[code] || code).join(''))
  .join(' ');
