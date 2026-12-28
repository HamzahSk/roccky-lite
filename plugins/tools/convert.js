// commands: tovideo, tovid, toaudio, tomp3, swm
// description: sticker jadi video, audio+gambar jadi video, video jadi MP3, watermark sticker
// Konversi lokal ffmpeg (lib/media/ffmpeg.js, antrean global 1 jalan)
// + progress/limit/refund lib/media/ffmpeg-command.js. Validasi input
// selalu sebelum runConvertJob agar usage salah tidak kena limit.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { convertMedia, probeDuration } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';
import { resolveMedia, urlIn } from '../../lib/core/tools-shared.js';

const MB = 1048576;
const INPUT_MAX = 16 * MB;
const fail = (message) => Object.assign(new Error(message), { userError: true });
const errText = (e) => `${e?.message || ''} ${e?.detail || ''}`;

// === EXIF sticker WhatsApp ===
// ui.sendMedia lite tidak punya opsi sticker pack name/publisher
// (mediaMessage hanya meneruskan field dikenal), jadi metadata pack
// ditulis sendiri ke chunk EXIF webp: header TIFF kecil + JSON
// {"sticker-pack-id","sticker-pack-name","sticker-pack-publisher"}
// ala WhatsApp. VP8X dibuat bila belum ada (file VP8/VP8L polos),
// flag EXIF (0x08) diset, chunk EXIF lama diganti.
function webpDims(chunks) {
  for (const { fourcc, data } of chunks) {
    if (fourcc === 'VP8X' && data.length >= 10) {
      return [data.readUIntLE(4, 3) + 1, data.readUIntLE(7, 3) + 1];
    }
    if (fourcc === 'VP8L' && data.length >= 5 && data[0] === 0x2f) {
      const bits = data.readUInt32LE(1);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    if (fourcc === 'VP8 ' && data.length >= 10
      && data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a) {
      return [data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff];
    }
  }
  return null;
}

function addStickerExif(input, pack, publisher) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'RIFF'
    || buf.toString('latin1', 8, 12) !== 'WEBP') {
    throw fail('File sticker bukan WebP yang valid.');
  }
  const chunks = [];
  for (let off = 12; off + 8 <= buf.length;) {
    const fourcc = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (off + 8 + size > buf.length) throw fail('File sticker WebP rusak (chunk terpotong).');
    chunks.push({ fourcc, data: buf.subarray(off + 8, off + 8 + size) });
    off += 8 + size + (size & 1);
  }
  const kept = chunks.filter((c) => c.fourcc !== 'EXIF');
  const vp8x = kept.find((c) => c.fourcc === 'VP8X');
  if (vp8x) {
    vp8x.data = Buffer.from(vp8x.data);
    vp8x.data[0] |= 0x08; // flag EXIF
  } else {
    const dims = webpDims(kept);
    if (!dims) throw fail('Ukuran sticker WebP tidak terbaca untuk metadata pack.');
    const data = Buffer.alloc(10);
    data[0] = 0x08;
    data.writeUIntLE(dims[0] - 1, 4, 3);
    data.writeUIntLE(dims[1] - 1, 7, 3);
    kept.unshift({ fourcc: 'VP8X', data });
  }
  const json = Buffer.from(JSON.stringify({
    'sticker-pack-id': randomUUID(),
    'sticker-pack-name': pack,
    'sticker-pack-publisher': publisher,
    emojis: [''],
  }), 'utf8');
  // TIFF: II*\0, IFD di offset 8, 1 entri tag 0x5741 tipe 7 (undefined),
  // count = panjang JSON, offset data 22 (tepat sesudah header ini).
  const head = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x16, 0x00, 0x00, 0x00,
  ]);
  head.writeUInt32LE(json.length, 14);
  kept.push({ fourcc: 'EXIF', data: Buffer.concat([head, json]) });

  const parts = [Buffer.from('WEBP', 'latin1')];
  for (const { fourcc, data } of kept) {
    const headChunk = Buffer.alloc(8);
    headChunk.write(fourcc, 0, 'latin1');
    headChunk.writeUInt32LE(data.length, 4);
    parts.push(headChunk, data);
    if (data.length & 1) parts.push(Buffer.alloc(1));
  }
  const body = Buffer.concat(parts);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

// Kirim hasil convertMedia lalu cleanup file hasilnya selalu.
async function sendConverted(ctx, result, opts) {
  try {
    await ctx.ui.sendMedia(ctx.client, ctx.jid, { media: result.path, ...opts });
  } finally { result.cleanup(); }
}

const inputCap = (ctx) => Math.min(ctx.config?.mediaMaxBytes || INPUT_MAX, INPUT_MAX);
const queued = (progress) => (pos) => progress.queued(pos);

async function toVideo(ctx, send) {
  const { prefix, text, net } = ctx;
  const media = await resolveMedia(ctx, {
    kinds: ['stickerMessage', 'imageMessage', 'audioMessage', 'documentMessage'],
    maxBytes: inputCap(ctx), allowUrl: false,
  });
  if (!media) {
    await send(`🎬 *${prefix}tovideo*\n`
      + `• Reply sticker → video MP4 (maks 10 detik)\n`
      + `• Reply audio + ${prefix}tovideo <url gambar> → video gambar statis 720p (audio maks 10 menit)\n`
      + `• Reply gambar + ${prefix}tovideo <url audio> → sama\n`
      + `• Reply audio saja → video waveform (maks 5 menit)`);
    return;
  }
  try {
    const mime = media.mimetype || '';
    const isSticker = media.key === 'stickerMessage' || /^image\/webp/i.test(mime);
    const isAudio = media.key === 'audioMessage' || /^audio\//i.test(mime);
    const isImage = media.key === 'imageMessage' || /^image\//i.test(mime);
    const url = urlIn(text);
    if (!isSticker && !isAudio && !isImage) {
      await send(`Reply sticker, audio, atau gambar untuk ${prefix}tovideo. Ketik ${prefix}tovideo tanpa reply untuk contoh.`);
      return;
    }
    if (isImage && !isSticker && !url) {
      await send(`🖼️ Gambar saja belum cukup: beri URL audio, contoh reply gambar lalu ${prefix}tovideo https://…/lagu.mp3\nAtau reply audio saja untuk video waveform.`);
      return;
    }
    // Pasangan dari URL diunduh sebelum job: URL rusak/bukan media
    // tidak menghabiskan limit. Cap pasangan 8 MB (total tetap ringan).
    let pair = null;
    if ((isAudio || (isImage && !isSticker)) && url) {
      pair = await net.spool(url, { maxBytes: 8 * MB, timeoutMs: 30_000 });
      const want = isAudio ? /^image\//i : /^(audio|video)\//i;
      if (pair.contentType && !want.test(pair.contentType)) {
        pair.cleanup();
        await send(isAudio
          ? '❌ URL itu bukan gambar. Beri URL gambar (jpg/png/webp) untuk cover videonya.'
          : '❌ URL itu bukan audio. Beri URL file audio (mp3/m4a/ogg).');
        return;
      }
    }
    try {
      const home = ctx.host?.home;
      await runConvertJob(ctx, {
        label: 'Membuat video',
        cost: 1,
        work: async (progress) => {
          let result;
          let caption;
          if (isSticker) {
            // Adaptasi STICKER_TO_VIDEO roccky_bot.
            result = await convertMedia({
              inputs: [{ path: media.path, args: [] }],
              outputArgs: [
                '-t', '10', '-an', '-sn',
                '-vf', 'scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:-1:-1:color=black,format=yuv420p',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
                '-movflags', '+faststart',
              ],
              ext: 'mp4', timeoutMs: 180_000, maxOutputBytes: 32 * MB,
              home, onQueued: queued(progress),
            });
            caption = '🎬 Sticker jadi video.';
          } else if (pair) {
            const imagePath = isAudio ? pair.path : media.path;
            const audioPath = isAudio ? media.path : pair.path;
            result = await convertMedia({
              inputs: [
                { path: imagePath, args: ['-loop', '1', '-framerate', '2'] },
                { path: audioPath, args: [] },
              ],
              outputArgs: [
                '-map', '0:v:0', '-map', '1:a:0',
                '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:-1:-1:color=black,format=yuv420p',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
                '-c:a', 'aac', '-b:a', '128k',
                '-t', '600', '-shortest', '-movflags', '+faststart',
              ],
              ext: 'mp4', timeoutMs: 180_000, maxOutputBytes: 32 * MB,
              home, onQueued: queued(progress),
            }).catch((e) => {
              // Fondasi hanya meneruskan baris stderr terakhir, jadi
              // petakan kode FFMPEG_FAILED, bukan teks "matches no streams".
              if (e?.code === 'FFMPEG_FAILED' || /matches no streams|stream map/i.test(errText(e))) {
                throw fail('Audio/gambar pasangan tidak terbaca (tidak ada track yang cocok). Coba file lain.');
              }
              throw e;
            });
            caption = '🎬 Video dari audio + gambar (maks 10 menit).';
          } else {
            // Audio saja: visualisasi showwaves 720p. Rate 15 + crf 30
            // terukur ~5x realtime di VM; cap 5 menit agar panel
            // low-spec tetap selesai di bawah timeout 180 detik.
            result = await convertMedia({
              inputs: [{ path: media.path, args: [] }],
              outputArgs: [
                '-filter_complex', '[0:a]showwaves=s=1280x720:mode=line:rate=15:colors=0x25D366,format=yuv420p[v]',
                '-map', '[v]', '-map', '0:a:0',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30',
                '-c:a', 'aac', '-b:a', '128k',
                '-t', '300', '-shortest', '-movflags', '+faststart',
              ],
              ext: 'mp4', timeoutMs: 180_000, maxOutputBytes: 32 * MB,
              home, onQueued: queued(progress),
            });
            caption = '🎬 Video waveform dari audio (maks 5 menit; beri URL gambar untuk sampai 10 menit).';
          }
          await sendConverted(ctx, result, {
            type: 'video', mimetype: 'video/mp4', caption,
          });
          return '✅ Video terkirim.';
        },
      });
    } finally { pair?.cleanup(); }
  } finally { media.cleanup(); }
}

async function toAudio(ctx, send) {
  const { prefix } = ctx;
  const media = await resolveMedia(ctx, {
    kinds: ['videoMessage', 'audioMessage', 'documentMessage'],
    maxBytes: inputCap(ctx), allowUrl: true,
  });
  if (!media) {
    await send(`🎵 Reply video/audio dengan ${prefix}toaudio untuk menjadikannya MP3 128kbps (maks 15 menit), atau beri URL media.`);
    return;
  }
  try {
    const home = ctx.host?.home;
    const duration = await probeDuration(media.path, { home }).catch(() => null);
    if (duration && duration > 900) {
      await send(`❌ Media ${Math.round(duration / 60)} menit, melebihi batas ${prefix}toaudio 15 menit. Potong dulu ya.`);
      return;
    }
    await runConvertJob(ctx, {
      label: 'Membuat MP3',
      cost: 1,
      work: async (progress) => {
        const result = await convertMedia({
          inputs: [{ path: media.path, args: [] }],
          outputArgs: [
            '-map', '0:a:0', '-c:a', 'libmp3lame', '-b:a', '128k',
            '-ac', '2', '-t', '900',
          ],
          ext: 'mp3', timeoutMs: 120_000, maxOutputBytes: 16 * MB,
          home, onQueued: queued(progress),
        }).catch((e) => {
          if (e?.code === 'FFMPEG_FAILED'
            || /matches no streams|stream map|does not contain/i.test(errText(e))) {
            throw fail('Media ini tidak punya track audio (atau formatnya tidak terbaca), jadi tidak bisa dijadikan MP3.');
          }
          throw e;
        });
        await sendConverted(ctx, result, {
          type: 'audio', mimetype: 'audio/mpeg',
          seconds: duration ? Math.round(Math.min(duration, 900)) : undefined,
        });
        return '✅ MP3 terkirim.';
      },
    });
  } finally { media.cleanup(); }
}

async function stickerWatermark(ctx, send) {
  const { prefix, text, net } = ctx;
  const [packRaw = '', publisherRaw = ''] = text.split('|');
  const pack = packRaw.trim().slice(0, 128);
  const publisher = publisherRaw.trim().slice(0, 128);
  if (!pack) {
    await send(`🏷️ Reply sticker/gambar/video pendek dengan ${prefix}swm <nama pack> | <publisher>\nContoh: ${prefix}swm Pack Rocky | Riko\n(Khusus premium, limit 1)`);
    return;
  }
  if (await ctx.premiumGate(send)) return;
  const media = await resolveMedia(ctx, {
    kinds: ['stickerMessage', 'imageMessage', 'videoMessage', 'documentMessage'],
    maxBytes: inputCap(ctx), allowUrl: false,
  });
  if (!media) {
    await send(`Reply sticker, gambar, atau video pendek dengan ${prefix}swm ${pack}${publisher ? ` | ${publisher}` : ''}`);
    return;
  }
  try {
    const home = ctx.host?.home;
    const isWebp = media.key === 'stickerMessage' || /^image\/webp/i.test(media.mimetype || '');
    // Video, GIF, dan webp >1 MB lewat jalur animasi (webp besar
    // dikecilkan ulang, animasinya dipertahankan).
    const isVideo = media.key === 'videoMessage' || /^video\//i.test(media.mimetype || '')
      || /^image\/gif/i.test(media.mimetype || '') || (isWebp && media.size > MB);
    await runConvertJob(ctx, {
      label: 'Membuat sticker watermark',
      cost: 1,
      work: async (progress) => {
        let webp;
        let dims = {};
        if (isWebp && media.size <= MB) {
          // Sticker webp asli: cukup ganti metadata pack-nya.
          webp = readFileSync(media.path);
        } else if (isVideo) {
          // Animasi maks 10 dtk fps 15 512px; hasil >1 MB dicoba
          // sekali lagi lebih kecil (320px, q35, fps 12).
          const attempt = (px, q, fps) => convertMedia({
            inputs: [{ path: media.path, args: [] }],
            outputArgs: [
              '-t', '10',
              '-vf', `fps=${fps},scale=${px}:${px}:force_original_aspect_ratio=decrease,format=rgba,pad=${px}:${px}:-1:-1:color=0x00000000`,
              '-c:v', 'libwebp_anim', '-loop', '0', '-q:v', String(q), '-an',
            ],
            ext: 'webp', timeoutMs: 120_000, maxOutputBytes: MB - 8192,
            home, onQueued: queued(progress),
          });
          let result = null;
          try {
            result = await attempt(512, 60, 15);
            if (result.size > MB - 8192) { result.cleanup(); result = null; }
          } catch (e) {
            // Retry kecil hanya untuk kegagalan ukuran/timeout;
            // file rusak langsung jujur, tidak buang antrean dua kali.
            if (e?.code === 'FFMPEG_FAILED') {
              throw fail('Video/GIF ini tidak terbaca untuk dijadikan sticker. Coba file lain.');
            }
            result = null;
          }
          if (!result) {
            progress.update('⏳ Hasil sticker terlalu besar, mengecilkan…');
            result = await attempt(320, 35, 12).catch(() => {
              throw fail('Video terlalu ramai/panjang untuk sticker animasi di bawah 1 MB. Coba video lebih pendek/sederhana.');
            });
            dims = { width: 320, height: 320 };
          } else {
            dims = { width: 512, height: 512 };
          }
          try { webp = readFileSync(result.path); } finally { result.cleanup(); }
        } else {
          const result = await convertMedia({
            inputs: [{ path: media.path, args: [] }],
            outputArgs: [
              '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:-1:-1:color=0x00000000',
              '-c:v', 'libwebp', '-lossless', '0', '-q:v', '80',
              '-preset', 'picture', '-an', '-frames:v', '1',
            ],
            ext: 'webp', timeoutMs: 60_000, maxOutputBytes: MB - 8192,
            home, onQueued: queued(progress),
          });
          try { webp = readFileSync(result.path); } finally { result.cleanup(); }
          dims = { width: 512, height: 512 };
        }
        const outPath = net.tmpPath('.webp');
        try {
          writeFileSync(outPath, addStickerExif(webp, pack, publisher));
          await ctx.ui.sendMedia(ctx.client, ctx.jid, {
            type: 'sticker', media: outPath, mimetype: 'image/webp', ...dims,
          });
        } finally { rmSync(outPath, { force: true }); }
        return `✅ Sticker pack “${pack}” terkirim.`;
      },
    });
  } finally { media.cleanup(); }
}

export default {
  commands: ['tovideo', 'tovid', 'toaudio', 'tomp3', 'swm'],
  category: 'tools',
  async run(ctx) {
    const send = (content, opts) => ctx.client.message.send(ctx.jid, content, opts);
    if (ctx.command === 'tovideo' || ctx.command === 'tovid') return toVideo(ctx, send);
    if (ctx.command === 'toaudio' || ctx.command === 'tomp3') return toAudio(ctx, send);
    return stickerWatermark(ctx, send);
  },
};
