// commands: ytcut, ytclip, youtubecut
// description: potong klip YouTube maks 60 detik
// Provider lite tidak mendukung unduh sebagian (range), jadi video
// penuh diunduh dulu (cap config.mediaMaxBytes) baru dipotong lokal
// ffmpeg — jujur di usage: video panjang bisa lama / ditolak cap.
import { ytDownload, ytId } from '../../lib/net/scrapers/download/youtube.js';
import { convertMedia } from '../../lib/media/ffmpeg.js';
import { runConvertJob } from '../../lib/media/ffmpeg-command.js';

const MB = 1048576;
const fail = (message) => Object.assign(new Error(message), { userError: true });

// "90" | "1:30" | "01:02:03" (+ desimal opsional) -> detik | null.
// Komponen menit/detik di belakang harus < 60 ("1:90" tidak valid).
function parseTime(token) {
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(token)) return null;
  const parts = token.split(':').map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

const fmtTime = (sec) => {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
};

export default {
  commands: ['ytcut', 'ytclip', 'youtubecut'],
  category: 'download',
  async run(ctx) {
    const { client, jid, text, prefix, ui, net } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const target = tokens.find((t) => ytId(t));
    const times = tokens
      .filter((t) => t !== target)
      .map(parseTime)
      .filter((v) => v !== null);
    const [start, end] = times;
    const duration = end - start;
    // Validasi penuh sebelum job: usage salah tidak kena limit.
    if (!target || times.length !== 2 || !(duration >= 1 && duration <= 60) || end > 7200) {
      await send(`✂️ *${prefix}ytcut <url YouTube> <mulai> <akhir>*\n`
        + `Contoh: ${prefix}ytcut https://youtu.be/jNQXAC9IVRw 0:10 0:25\n`
        + 'Waktu boleh detik, mm:ss, atau hh:mm:ss. Potongan 1–60 detik, akhir maks 2:00:00.\n'
        + 'Catatan: video penuh diunduh dulu (provider tidak mendukung unduh sebagian), jadi video panjang bisa lama atau melebihi batas ukuran bot.');
      return;
    }
    await runConvertJob(ctx, {
      label: 'Memotong YouTube',
      cost: 1,
      work: async (progress) => {
        const d = await ytDownload(net, target, 'mp4',
          (stage) => progress.update(`⏳ YouTube: ${stage}…`));
        if (d.duration && end > d.duration) {
          throw fail(`Waktu akhir ${fmtTime(end)} melebihi durasi video (${fmtTime(d.duration)}).`);
        }
        progress.update('⏳ Mengunduh video penuh untuk dipotong…');
        const cap = ctx.config?.mediaMaxBytes || 16 * MB;
        let spool;
        try {
          spool = await net.spool(d.downloadUrl, { maxBytes: cap, timeoutMs: 120_000 });
        } catch (e) {
          if (/melebihi|batas|too large|max|size|ukuran/i.test(`${e?.message || ''} ${e?.detail || ''}`)) {
            throw fail(`Video penuhnya melebihi batas ${Math.round(cap / MB)} MB bot, jadi tidak bisa dipotong di sini (provider tidak mendukung unduh sebagian). Coba video lebih pendek/kecil.`);
          }
          throw e;
        }
        try {
          const result = await convertMedia({
            inputs: [{ path: spool.path, args: ['-ss', String(start)] }],
            outputArgs: [
              '-t', String(duration),
              '-vf', 'scale=min(854\\,iw):-2',
              '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
              '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
            ],
            ext: 'mp4', timeoutMs: 180_000, maxOutputBytes: 32 * MB,
            home: ctx.host?.home,
            onQueued: (pos) => progress.queued(pos),
          });
          try {
            await ui.sendMedia(client, jid, {
              type: 'video', media: result.path, mimetype: 'video/mp4',
              caption: `✂️ ${String(d.title || 'YouTube').slice(0, 200)}\n⏱️ ${fmtTime(start)}–${fmtTime(end)} (${Math.round(duration)} detik)`,
              seconds: Math.round(duration),
            });
          } finally { result.cleanup(); }
        } finally { spool.cleanup(); }
        return '✅ Klip terkirim.';
      },
    });
  },
};
