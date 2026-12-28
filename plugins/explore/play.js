// commands: play, playvideo
// description: cari & putar YouTube teratas (audio/video)
import { ytSearch } from '../../lib/net/scrapers/explore.js';
import { ytDownload } from '../../lib/net/scrapers/download/youtube.js';
import { fmtClock } from '../../lib/core/format.js';
import { exploreContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['play', 'playvideo'],
  category: 'explore',
  async run(ctx) {
    const { command, net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, preview, buttons, job, arg, usage } = h;
    try {
      if (!arg) return usage(command === 'play' ? 'abnormal heat' : 'mayonaka');
      const asVideo = command === 'playvideo';
      return job(`Mencari & memutar YouTube ${asVideo ? 'video' : 'audio'}`, async (p) => {
        const [first] = await ytSearch(net, arg, 5);
        if (first.duration > 1440) {
          throw fail(`Video teratas "${first.title}" berdurasi ${fmtClock(first.duration)} (maks 24 menit). `
            + `Pilih lain: ${prefix}ytsearch ${arg}`);
        }
        // 1) Preview link (externalAdReply): thumbnail + judul + durasi,
        //    bukan pesan gambar. Ukuran belum diketahui di titik ini.
        await preview({
          title: first.title,
          body: [first.author, fmtClock(first.duration) && `⏱️ ${fmtClock(first.duration)}`]
            .filter(Boolean).join(' • '),
          lines: [
            `${asVideo ? '🎬' : '🎵'} *${trunc(first.title, 200)}*`,
            first.author && `👤 ${first.author}`,
            fmtClock(first.duration) && `⏱️ ${fmtClock(first.duration)}`,
            asVideo ? '⏳ Mengirim video…' : '⏳ Mengirim audio…',
          ],
          thumbnailUrl: first.thumbnail,
          sourceUrl: first.url,
          mediaType: asVideo ? 2 : 1,
        });
        const d = await ytDownload(net, first.url, asVideo ? 'mp4' : 'mp3',
          (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
        // 2) Audionya/videonya (sniff mimetype+durasi di sendMedia).
        await sendUrl(d.downloadUrl, {
          type: asVideo ? 'video' : 'audio', caption: trunc(first.title, 300),
          seconds: first.duration || undefined,
        });
        // 3) Tombol format lain, tanpa thumbnail (preview sudah di atas).
        await buttons({
          title: asVideo ? '🎬 YouTube video' : '🎵 YouTube audio',
          buttons: [
            { text: '🎵 MP3', id: `${prefix}ytmp3 ${first.url}` },
            { text: '🎬 MP4', id: `${prefix}ytmp4 ${first.url}` },
            { text: '🔎 Hasil lain', id: `${prefix}ytsearch ${arg}` },
          ],
        });
        return '✅ YouTube terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
