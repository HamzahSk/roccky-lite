// commands: bratvid, bratvidhd
// description: sticker brat animasi kata-per-kata (bratvidhd premium, HD lokal)
// Adaptasi .bratvid roccky_bot: frame gambar per kata kumulatif dari
// endpoint brat yang sama dengan .brat lite (aqul-brat, bratUrl di
// lib/net/scrapers/maker.js), dirangkai ffmpeg lokal jadi sticker
// WebP animasi 512x512. Sumber mengirim mp4 sebagai sticker (tidak
// standar WA); uji lokal 30 kata: WebP q60 hanya ~5 KB (frame flat
// putih/hitam ter-dedup libwebp_anim) vs mp4 320 ~9 KB, jadi sticker
// WebP asli lebih ringan dan valid. bratvidhd di roccky_bot memakai
// API faa hdvid (kemungkinan mati); di lite HD = render lokal
// kualitas lebih tinggi (q90 vs q60) + premium, bukan API upscale.
import { rmSync, writeFileSync } from 'node:fs';
import { bratUrl } from '../../lib/net/scrapers/maker.js';
import { convertMedia } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';

const MAX_CHARS = 150;
const MAX_WORDS = 30;
const FRAME_MAX_BYTES = 512 * 1024;
const STICKER_MAX_BYTES = 1048576;
const FRAME_SECONDS = 0.4;
// Frame terakhir tampil total 3 dtk (seperti sumber): 0,4 dtk dari
// list concat + clone 2,6 dtk via tpad. Durasi entri terakhir list
// concat tidak dihormati ffmpeg (uji lokal: total 12,4 dtk, bukan
// 15), tpad deterministik di semua versi. Total maks 30*0,4+2,6 =
// 14,6 dtk.
const HOLD_SECONDS = 2.6;
const PARALLEL = 4;

const quotePath = (path) => `'${String(path).replace(/'/g, "'\\''")}'`;
// runConvertJob hanya menampilkan pesan error ber-userError apa adanya.
const userError = (message) => Object.assign(new Error(message), { userError: true });

// Spool frame kata kumulatif ("satu", "satu dua", ...) maks 4
// sekaligus; satu frame gagal = seluruh job gagal jujur (refund oleh
// runConvertJob), frame yang sudah terunduh dibersihkan pemanggil.
async function fetchFrames(ctx, words, progress) {
  const frames = new Array(words.length);
  let next = 0;
  let done = 0;
  let failure = null;
  const worker = async () => {
    while (!failure && next < words.length) {
      const i = next++;
      const text = words.slice(0, i + 1).join(' ');
      let spool;
      try {
        spool = await ctx.net.spool(bratUrl(text), {
          maxBytes: FRAME_MAX_BYTES, timeoutMs: 30_000,
        });
      } catch (error) {
        failure = userError(
          `Frame kata ke-${i + 1} gagal diambil dari provider brat `
          + `(${error.message}). Coba lagi nanti.`);
        return;
      }
      if (!/^image\//i.test(spool.contentType || '') || !spool.size) {
        spool.cleanup();
        failure = userError(
          `Provider brat tidak mengembalikan gambar untuk frame kata `
          + `ke-${i + 1}. Coba lagi nanti.`);
        return;
      }
      frames[i] = spool;
      done += 1;
      progress.update(`Mengambil frame brat ${done}/${words.length}…`);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, words.length) }, worker));
  if (failure) {
    for (const frame of frames) frame?.cleanup();
    throw failure;
  }
  return frames;
}

export default {
  commands: ['bratvid', 'bratvidhd'],
  async run(ctx) {
    const { client, jid, command, text, prefix, ui } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const hd = command === 'bratvidhd';
    if (hd && await ctx.premiumGate(send)) return;
    const arg = text.trim().replace(/\s+/g, ' ');
    if (!arg) {
      await send(
        `Contoh: ${prefix}${command} i'm here\n`
        + 'Sticker brat animasi muncul kata per kata (maks 30 kata).'
        + (hd ? '\nHD di sini render lokal kualitas tinggi, bukan API upscale.' : ''));
      return;
    }
    if (arg.length > MAX_CHARS) {
      await send(`Teks terlalu panjang, maks ${MAX_CHARS} karakter.`);
      return;
    }
    const words = arg.split(' ');
    if (words.length > MAX_WORDS) {
      await send(`Terlalu banyak kata, maks ${MAX_WORDS} kata untuk bratvid.`);
      return;
    }
    await runConvertJob(ctx, {
      label: hd ? 'bratvidhd' : 'bratvid',
      cost: 1,
      work: async (progress) => {
        const frames = await fetchFrames(ctx, words, progress);
        const listPath = ctx.net.tmpPath('.txt');
        let result = null;
        try {
          // Entri trailing tanpa duration memaksa frame terakhir
          // ikut ter-flush oleh concat demuxer.
          const lines = frames.map(
            (f) => `file ${quotePath(f.path)}\nduration ${FRAME_SECONDS}`);
          lines.push(`file ${quotePath(frames.at(-1).path)}`);
          writeFileSync(listPath, `${lines.join('\n')}\n`);
          progress.update('Merender sticker brat…');
          // q60/q90 hampir selalu jauh di bawah 1 MB; retry turun
          // kualitas hanya bila hasil kebesaran untuk sticker WA.
          for (const q of hd ? [90, 60, 40] : [60, 40, 25]) {
            result = await convertMedia({
              inputs: [{ path: listPath, args: ['-f', 'concat', '-safe', '0'] }],
              outputArgs: [
                '-an',
                '-vf', 'fps=10,scale=512:512:force_original_aspect_ratio=decrease,'
                  + `pad=512:512:(ow-iw)/2:(oh-ih)/2:white,`
                  + `tpad=stop_mode=clone:stop_duration=${HOLD_SECONDS}`,
                '-c:v', 'libwebp_anim', '-lossless', '0',
                '-q:v', String(q), '-loop', '0',
              ],
              ext: 'webp',
              timeoutMs: 120_000,
              maxOutputBytes: 8 * 1048576,
              home: ctx.host.home,
              onQueued: (position) => progress.queued(position),
            });
            if (result.size <= STICKER_MAX_BYTES) break;
            result.cleanup();
            result = null;
          }
          if (!result) {
            throw userError(
              'Hasil bratvid terlalu besar untuk sticker WhatsApp '
              + '(>1 MB) walau kualitas sudah diturunkan. '
              + 'Coba teks lebih pendek.');
          }
          await ui.sendMedia(client, jid, {
            type: 'sticker', media: result.path,
            mimetype: 'image/webp', width: 512, height: 512,
          });
        } finally {
          result?.cleanup();
          rmSync(listPath, { force: true });
          for (const frame of frames) frame?.cleanup();
        }
      },
    });
  },
};
