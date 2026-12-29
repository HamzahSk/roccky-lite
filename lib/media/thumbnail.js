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

// Header card WAJIB bentuk yang dikenali klien WA (pelajaran
// .tviral detail 2026-12-29: cover JPEG asli 3414x1922/2,4 MB dan
// 622x1106/497 KB terkirim sebagai header tanpa jpegThumbnail/
// dimensi -> klien menampilkan "version doesn't support it",
// padahal list/menu render). Baileys prepareWAMessageMedia selalu
// menormalisasi header: JPEG ter-resize + jpegThumbnail + width/
// height. Di sini sama: gambar apa pun -> JPEG maks sisi 720 q80
// (yang sudah JPEG kecil <=720px dipakai apa adanya), plus
// jpegThumbnail maks sisi 320 <=64 KB dan dimensi hasil akhir.
// Bukan gambar / metadata gagal = null (header teks, bukan pesan
// unsupported).
const HEADER_MAX_EDGE = 720;
const JPEG_THUMB_MAX_BYTES = 64 * 1024;
async function preparedThumbPath(path, home) {
  const st = statSync(path);
  const bytes = await Bun.file(path).arrayBuffer();
  const meta = await new Bun.Image(bytes).metadata();
  if (!meta.width || !meta.height) return null;
  const scale = Math.min(1, HEADER_MAX_EDGE / Math.max(meta.width, meta.height));
  const width = Math.max(1, Math.round(meta.width * scale));
  const height = Math.max(1, Math.round(meta.height * scale));
  let out = path;
  let resized = false;
  const keepOriginal = meta.format === 'jpeg' && scale === 1
    && st.size <= THUMBNAIL_MAX_BYTES;
  if (!keepOriginal) {
    const key = createHash('sha1').update(`${path}:${st.mtimeMs}:${st.size}`).digest('hex').slice(0, 16);
    const dir = home ? join(home, '.auth', 'tmp') : dirname(path);
    out = join(dir, `thumb-${key}.jpg`);
    if (!existsSync(out)) {
      mkdirSync(dir, { recursive: true });
      await new Bun.Image(bytes).resize(width, height)
        .jpeg({ quality: 80 }).write(out);
    }
    resized = true;
    if (statSync(out).size > THUMBNAIL_MAX_BYTES) return null;
  }
  // jpegThumbnail inline kecil (syarat render header interaktif).
  const thumbScale = Math.min(1, 320 / Math.max(meta.width, meta.height));
  let jpegThumbnail = new Uint8Array(await new Bun.Image(bytes)
    .resize(Math.max(1, Math.round(meta.width * thumbScale)),
      Math.max(1, Math.round(meta.height * thumbScale)))
    .jpeg({ quality: 65 }).bytes());
  if (jpegThumbnail.length > JPEG_THUMB_MAX_BYTES) {
    const s2 = Math.min(1, 240 / Math.max(meta.width, meta.height));
    jpegThumbnail = new Uint8Array(await new Bun.Image(bytes)
      .resize(Math.max(1, Math.round(meta.width * s2)),
        Math.max(1, Math.round(meta.height * s2)))
      .jpeg({ quality: 50 }).bytes());
  }
  if (!jpegThumbnail.length || jpegThumbnail.length > JPEG_THUMB_MAX_BYTES) return null;
  return { path: out, resized, width, height, jpegThumbnail };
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
    // Header selalu JPEG ternormalisasi (lihat preparedThumbPath);
    // mimetype sumber (webp/png/octet-stream) tidak diteruskan.
    mime = 'image/jpeg';
    const up = await client.message.upload(prepared.path, { type: 'image', mimetype: mime });
    if (!up?.url || !up?.directPath || !up?.mediaKey) return null;
    const descriptor = {
      url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
      fileSha256: up.fileSha256, fileEncSha256: up.fileEncSha256,
      fileLength: up.fileLength, mediaKeyTimestamp: up.mediaKeyTimestamp,
      mimetype: mime,
      jpegThumbnail: prepared.jpegThumbnail,
      width: prepared.width, height: prepared.height,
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
