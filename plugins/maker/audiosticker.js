// commands: audiosticker, asticker, stickeraudio, stikaudio
// description: audio/voice note jadi sticker waveform animasi
// Versi lite .audiosticker: sticker visual waveform (showwaves
// cline hijau di latar hitam) dirender ffmpeg lokal jadi WebP
// animasi 512x512, tanpa sharp. Sticker WA tidak membawa audio,
// jadi yang dikirim visual gelombangnya saja. Durasi dipotong 10
// dtk pertama; hasil dibatasi 1 MB (retry fps/kualitas lebih
// rendah). Uji lokal: musik stereo 10 dtk fps15 q60 = ~946 KB,
// q40/fps10 = ~546 KB; format rgba jauh lebih kecil dari yuv420p
// (1,65 MB) dan mode cline lebih kecil dari p2p.
import { resolveMedia } from '../../lib/core/tools-shared.js';
import { convertMedia, probeDuration } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';

const INPUT_MAX_BYTES = 16 * 1048576;
const STICKER_MAX_BYTES = 1048576;
const MAX_SECONDS = 10;
// Percobaan render berurutan sampai hasil <= 1 MB.
// runConvertJob hanya menampilkan pesan error ber-userError apa adanya.
const userError = (message) => Object.assign(new Error(message), { userError: true });
const ATTEMPTS = [
  { fps: 15, q: 60 },
  { fps: 10, q: 40 },
  { fps: 10, q: 25 },
];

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
        + 'menjadikannya sticker waveform animasi (maks 10 detik pertama).');
      return;
    }
    try {
      await runConvertJob(ctx, {
        label: 'audiosticker',
        cost: 1,
        work: async (progress) => {
          const duration = await probeDuration(media.path, { home: ctx.host.home })
            .catch(() => null);
          if (duration && duration > MAX_SECONDS + 0.5) {
            progress.update(
              `Audio ${Math.round(duration)} detik — sticker memakai `
              + `${MAX_SECONDS} detik pertama…`);
          } else {
            progress.update('Merender sticker waveform…');
          }
          let result = null;
          for (const { fps, q } of ATTEMPTS) {
            try {
              result = await convertMedia({
                inputs: [{ path: media.path, args: ['-t', String(MAX_SECONDS)] }],
                outputArgs: [
                  '-filter_complex',
                  '[0:a]aresample=44100,aformat=channel_layouts=mono,'
                    + `showwaves=s=512x512:mode=cline:rate=${fps}`
                    + ':colors=0x25D366:draw=full:scale=sqrt,format=rgba[v]',
                  '-map', '[v]', '-an',
                  '-c:v', 'libwebp_anim', '-lossless', '0',
                  '-q:v', String(q), '-loop', '0',
                ],
                ext: 'webp',
                timeoutMs: 120_000,
                maxOutputBytes: 8 * 1048576,
                home: ctx.host.home,
                onQueued: (position) => progress.queued(position),
              });
            } catch (error) {
              if (error.userError) throw error;
              throw userError(
                'Gagal membuat sticker audio — pastikan file berisi '
                + `track audio yang valid. (${String(error.message).slice(0, 160)})`);
            }
            if (result.size <= STICKER_MAX_BYTES) break;
            result.cleanup();
            result = null;
            progress.update('Hasil terlalu besar, render ulang lebih ringan…');
          }
          if (!result) {
            throw userError(
              'Hasil sticker audio tetap >1 MB walau kualitas sudah '
              + 'diturunkan. Coba audio lebih pendek.');
          }
          try {
            await ui.sendMedia(client, jid, {
              type: 'sticker', media: result.path,
              mimetype: 'image/webp', width: 512, height: 512,
            });
          } finally { result.cleanup(); }
        },
      });
    } finally { media.cleanup(); }
  },
};
