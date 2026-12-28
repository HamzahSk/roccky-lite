// Thumbnail header card (menu dll): resolusi + cache descriptor upload.
//
// Urutan fallback (tidak pernah menggagalkan pesan):
//   1. thumbnailUrl (di-spool via ctx.net, cap unduh 4 MB) atau
//      thumbnailPath (file lokal) — yang >512 KB di-resize sekali
//      (Bun.Image, maks 720px, JPEG q80) ke .auth/tmp lalu dipakai ulang.
//   2. thumbnailFallbackPath (default menu: media/profile.jpg lokal)
//      bila sumber utama gagal diunduh/dibaca/bukan gambar/upload gagal.
//   3. null -> pemanggil mengirim card header teks saja.
// Descriptor hasil upload di-cache per sumber (TTL 6 jam, maks 8 entri):
// .menu berulang tidak fetch/resize/upload tiap kali. URL media WA
// kedaluwarsa dalam hitungan hari, jadi TTL dibatasi; file lokal yang
// berubah di disk (mtime/size) membatalkan cache-nya.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';

// Cap thumbnail card: header gambar tidak boleh membebani RAM/bandwidth
// panel 562 MB. Lebih dari ini = di-resize; hasil resize tetap lebih =
// tanpa thumbnail (bukan gagal).
export const THUMBNAIL_MAX_BYTES = 512 * 1024;
const THUMBNAIL_DOWNLOAD_MAX_BYTES = 4 * 1024 * 1024;
const THUMB_CACHE_TTL_MS = 6 * 3600_000;
const thumbCache = new Map();

const thumbStamp = (path) => {
  try { const st = statSync(path); return `${st.mtimeMs}:${st.size}`; }
  catch { return ''; }
};

// File > cap di-resize sekali (Bun.Image) ke .auth/tmp; hasil resize
// tetap > cap atau bukan gambar = null.
async function preparedThumbPath(path, home) {
  const st = statSync(path);
  if (st.size <= THUMBNAIL_MAX_BYTES) return { path, resized: false };
  const key = createHash('sha1').update(`${path}:${st.mtimeMs}:${st.size}`).digest('hex').slice(0, 16);
  const dir = home ? join(home, '.auth', 'tmp') : dirname(path);
  const out = join(dir, `thumb-${key}.jpg`);
  if (!existsSync(out)) {
    mkdirSync(dir, { recursive: true });
    const bytes = await Bun.file(path).arrayBuffer();
    const meta = await new Bun.Image(bytes).metadata();
    if (!meta.width || !meta.height) return null;
    const scale = Math.min(1, 720 / Math.max(meta.width, meta.height));
    await new Bun.Image(bytes)
      .resize(Math.max(1, Math.round(meta.width * scale)),
        Math.max(1, Math.round(meta.height * scale)))
      .jpeg({ quality: 80 }).write(out);
  }
  if (statSync(out).size > THUMBNAIL_MAX_BYTES) return null;
  return { path: out, resized: true };
}

// Satu sumber -> descriptor upload WA, atau null bila gagal apa pun
// (spool, cap, bukan gambar, upload, client tanpa upload).
async function resolveOne(client, { url, path, mimetype, net, home }) {
  const cacheKey = path ? `path:${path}` : url ? `url:${url}` : null;
  if (!cacheKey) return null;
  const hit = thumbCache.get(cacheKey);
  if (hit && Date.now() - hit.at < THUMB_CACHE_TTL_MS) {
    // File lokal berubah di disk -> cache basi, upload ulang.
    if (!path || hit.stamp === thumbStamp(path)) return hit.descriptor;
  }
  let spool = null;
  try {
    let file = path;
    let mime = mimetype;
    if (!file && url) {
      if (!net?.spool) return null; // tanpa ctx.net tidak fetch URL liar
      spool = await net.spool(url, { maxBytes: THUMBNAIL_DOWNLOAD_MAX_BYTES });
      file = spool.path;
      mime = mime || spool.contentType;
    }
    if (!file) return null;
    const prepared = await preparedThumbPath(file, home);
    if (!prepared) return null;
    mime = prepared.resized
      ? 'image/jpeg'
      : String(mime || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) return null;
    const up = await client.message.upload(prepared.path, { type: 'image', mimetype: mime });
    if (!up?.url || !up?.directPath || !up?.mediaKey) return null;
    const descriptor = {
      url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
      fileSha256: up.fileSha256, fileEncSha256: up.fileEncSha256,
      fileLength: up.fileLength, mediaKeyTimestamp: up.mediaKeyTimestamp,
      mimetype: up.mimetype || mime,
    };
    if (thumbCache.size >= 8) thumbCache.delete(thumbCache.keys().next().value);
    thumbCache.set(cacheKey, {
      descriptor, at: Date.now(), stamp: path ? thumbStamp(path) : '',
    });
    return descriptor;
  } catch {
    return null;
  } finally {
    spool?.cleanup();
  }
}

// resolveHeaderImage(client, { thumbnailUrl, thumbnailPath,
//   thumbnailFallbackPath, thumbnailMimetype, net, home })
// Sumber utama dulu, lalu fallback lokal, lalu null (header teks).
export async function resolveHeaderImage(client, opts = {}) {
  if (typeof client?.message?.upload !== 'function') return null;
  const { thumbnailUrl, thumbnailPath, thumbnailFallbackPath, thumbnailMimetype, net, home } = opts;
  const primary = await resolveOne(client, {
    url: thumbnailUrl, path: thumbnailPath, mimetype: thumbnailMimetype, net, home,
  });
  if (primary) return primary;
  if (thumbnailFallbackPath && thumbnailFallbackPath !== thumbnailPath) {
    return resolveOne(client, { path: thumbnailFallbackPath, net, home });
  }
  return null;
}
