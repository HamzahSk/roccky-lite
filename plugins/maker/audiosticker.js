// commands: audiosticker, asticker, stickeraudio, stikaudio
// description: audio/voice note jadi sticker audio waveform animasi
// .audiosticker lite — diperbaiki v0.11.0 mengikuti referensi
// BOTCAHX/RTXZY-MD plugins/sticker-sa.js (sticker audio asli):
// visual WebP 512x512 + track Opus (maks 10 dtk, 64k mono 48kHz)
// ditempel sebagai unknown field 26 stickerMessage, isAnimated
// eksplisit. Visual di sini waveform showwaves dari audionya.
//
// Penyebab error live versi lama yang paling mungkin: render
// libwebp_anim fps15 q60 format=rgba 512x512 selama 10 dtk sangat
// berat untuk panel 35% CPU (retry sampai 3x120 dtk) dan hasil
// gampang >1 MB; encoder libwebp_anim/showwaves juga belum tentu
// ada di build ffmpeg panel. Pola RTXZY jauh lebih ringan:
// libwebp (bukan libwebp_anim), format=yuva420p, fps10 q50 lalu
// retry fps8 q35 (di sini + fps6 q25), loop 0, cap 1 MB.
// Bila animasi tetap gagal (filter/encoder tidak ada), fallback
// jujur: waveform statis showwavespic -> WebP statis, tetap
// dikirim sebagai sticker (dengan audio bila embed berhasil);
// bila embed audio gagal, sticker visual saja + catatan.
import { readFileSync } from 'node:fs';
import { resolveMedia } from '../../lib/core/tools-shared.js';
import { convertMedia, probeDuration } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';
import { encodeStickerAudioUnknown } from '../../lib/media/interactive.js';

const INPUT_MAX_BYTES = 16 * 1048576;
const STICKER_MAX_BYTES = 1048576;
const MAX_SECONDS = 10;
const userError = (message) => Object.assign(new Error(message), { userError: true });
// Percobaan render pola RTXZY motionRecipe (q50/fps10 -> q35/fps8),
// ditambah satu tingkat lebih ringan agar tetap <=1 MB.
export const AUDIO_STICKER_ATTEMPTS = [
  { fps: 10, q: 50 },
  { fps: 8, q: 35 },
  { fps: 6, q: 25 },
];
export const audioStickerFilter = (fps) =>
  '[0:a]aresample=48000,aformat=channel_layouts=mono,'
  + `showwaves=s=512x512:mode=cline:rate=${fps}`
  + ':colors=0x25D366:draw=full,format=yuva420p[v]';
export const inspectWebp = (bytes) => {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (buffer.length <= 29 || buffer.toString('latin1', 0, 4) !== 'RIFF'
    || buffer.toString('latin1', 8, 12) !== 'WEBP') return null;
  const chunk = buffer.toString('latin1', 12, 16);
  if (chunk === 'VP8X') {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
      animated: (buffer[20] & 2) !== 0,
    };
  }
  if (chunk === 'VP8 ') {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
      animated: false,
    };
  }
  if (chunk === 'VP8L') {
    return {
      width: 1 + (buffer[21] | ((buffer[22] & 0x3f) << 8)),
      height: 1 + ((buffer[22] >> 6) | (buffer[23] << 2) | ((buffer[24] & 0x0f) << 10)),
      animated: false,
    };
  }
  return null;
};

async function renderAnimated(ctx, media, progress) {
  let lastError = null;
  for (const { fps, q } of AUDIO_STICKER_ATTEMPTS) {
    let result = null;
    try {
      result = await convertMedia({
        inputs: [{ path: media.path, args: ['-t', String(MAX_SECONDS)] }],
        outputArgs: [
          '-filter_complex', audioStickerFilter(fps),
          '-map', '[v]', '-an',
          '-c:v', 'libwebp', '-lossless', '0',
          '-q:v', String(q), '-loop', '0',
        ],
        ext: 'webp',
        timeoutMs: 60_000,
        maxOutputBytes: 4 * 1048576,
        home: ctx.host.home,
        onQueued: (position) => progress.queued(position),
      });
    } catch (error) {
      if (error.code === 'FFMPEG_BUSY' || error.code === 'FFMPEG_TIMEOUT') throw error;
      lastError = error;
      continue; // coba fps/kualitas lebih ringan / encoder lain
    }
    const meta = inspectWebp(readFileSync(result.path).subarray(0, 64));
    if (meta?.animated && meta.width === 512 && meta.height === 512
      && result.size <= STICKER_MAX_BYTES) {
      return { ...result, animated: true };
    }
    result.cleanup();
    if (result.size > STICKER_MAX_BYTES) {
      progress.update('Hasil terlalu besar, render ulang lebih ringan…');
    } else {
      lastError = new Error('hasil WebP bukan animasi 512x512');
    }
  }
  if (lastError) {
    console.error('[lite] audiosticker animasi gagal, fallback statis:', lastError.message);
  }
  return null;
}

// Fallback statis: satu frame waveform (showwavespic) -> WebP statis
// 512x512 libwebp q80 (pola stillRecipe RTXZY). Tetap sticker valid.
async function renderStatic(ctx, media, progress) {
  const png = await convertMedia({
    inputs: [{ path: media.path, args: ['-t', String(MAX_SECONDS)] }],
    outputArgs: [
      '-filter_complex',
      '[0:a]aresample=48000,aformat=channel_layouts=mono,'
        + 'showwavespic=s=512x512:colors=0x25D366,format=rgba[v]',
      '-map', '[v]', '-an', '-frames:v', '1',
    ],
    ext: 'png',
    timeoutMs: 60_000,
    maxOutputBytes: 4 * 1048576,
    home: ctx.host.home,
    onQueued: (position) => progress.queued(position),
  });
  try {
    const webp = await convertMedia({
      inputs: [{ path: png.path }],
      outputArgs: [
        '-frames:v', '1',
        '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,'
          + 'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba',
        '-c:v', 'libwebp', '-lossless', '0', '-q:v', '80',
      ],
      ext: 'webp',
      timeoutMs: 60_000,
      maxOutputBytes: STICKER_MAX_BYTES,
      home: ctx.host.home,
      onQueued: (position) => progress.queued(position),
    });
    const meta = inspectWebp(readFileSync(webp.path).subarray(0, 64));
    if (!meta || meta.width !== 512 || meta.height !== 512) {
      webp.cleanup();
      throw new Error('hasil WebP statis tidak valid');
    }
    return { ...webp, animated: false };
  } finally { png.cleanup(); }
}

// Track audio sticker: Opus 64k mono 48kHz maks 10 dtk (OPUS_ARGS RTXZY).
async function renderOpus(ctx, media, progress) {
  return convertMedia({
    inputs: [{ path: media.path, args: ['-t', String(MAX_SECONDS)] }],
    outputArgs: [
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1',
      '-f', 'ogg',
    ],
    ext: 'ogg',
    timeoutMs: 60_000,
    maxOutputBytes: 2 * 1048576,
    home: ctx.host.home,
    onQueued: (position) => progress.queued(position),
  });
}

export default {
  commands: ['audiosticker', 'asticker', 'stickeraudio', 'stikaudio'],
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const media = await resolveMedia(ctx, {
      kinds: ['audioMessage', 'videoMessage'],
      maxBytes: Math.min(ctx.config?.mediaMaxBytes || INPUT_MAX_BYTES, INPUT_MAX_BYTES),
      allowUrl: false,
    });
    if (!media) {
      await send(
        `Reply audio/voice note dengan ${prefix}${command} untuk `
        + 'menjadikannya sticker audio waveform (maks 10 detik pertama).');
      return;
    }
    try {
      await runConvertJob(ctx, {
        label: 'audiosticker',
        cost: 1,
        work: async (progress) => {
          const duration = await probeDuration(media.path, { home: ctx.host.home })
            .catch(() => null);
          progress.update(duration && duration > MAX_SECONDS + 0.5
            ? `Audio ${Math.round(duration)} detik — sticker memakai ${MAX_SECONDS} detik pertama…`
            : 'Merender sticker audio…');
          const seconds = Math.min(MAX_SECONDS, Math.max(1, Math.round(duration || MAX_SECONDS)));
          let visual = await renderAnimated(ctx, media, progress);
          let staticNote = '';
          if (!visual) {
            visual = await renderStatic(ctx, media, progress).catch((error) => {
              if (error.userError) throw error;
              throw userError(
                'Gagal membuat sticker audio — pastikan file berisi '
                + `track audio yang valid. (${String(error.message).slice(0, 160)})`);
            });
            staticNote = 'ℹ️ Animasi waveform tidak didukung ffmpeg panel, sticker dikirim statis ya.';
          }
          let opus = null;
          try {
            opus = await renderOpus(ctx, media, progress);
            const descriptor = await client.message.upload(opus.path, {
              type: 'ptt', mimetype: 'audio/ogg; codecs=opus',
            });
            const unknown = encodeStickerAudioUnknown(descriptor, { seconds });
            await ui.sendMedia(client, jid, {
              type: 'sticker', media: visual.path,
              mimetype: 'image/webp', width: 512, height: 512,
              isAnimated: visual.animated,
              stickerAudioUnknown: unknown,
            });
          } catch (error) {
            // Embed audio gagal (upload/proto ditolak): sticker visual
            // tetap dikirim, bukan error total.
            console.error('[lite] audiosticker embed audio gagal:', error.message);
            await ui.sendMedia(client, jid, {
              type: 'sticker', media: visual.path,
              mimetype: 'image/webp', width: 512, height: 512,
              isAnimated: visual.animated,
            });
            await send('ℹ️ Sticker terkirim tanpa suara (embed audio ditolak WhatsApp/panel).')
              .catch(() => {});
          } finally {
            opus?.cleanup();
            visual.cleanup();
          }
          if (staticNote) await send(staticNote).catch(() => {});
        },
      });
    } finally { media.cleanup(); }
  },
};
