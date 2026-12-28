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
    const { send, sendUrl, preview, job, arg, usage } = h;
    try {
      if (!arg) return usage(command === 'play' ? 'abnormal heat' : 'mayonaka');
      const asVideo = command === 'playvideo';
      return job(`Mencari & memutar YouTube ${asVideo ? 'video' : 'audio'}`, async (p) => {
        const [first] = await ytSearch(net, arg, 5);
        if (first.duration > 1440) {
          throw fail(`Video teratas "${first.title}" berdurasi ${fmtClock(first.duration)} (maks 24 menit). `
            + `Pilih lain: ${prefix}ytsearch ${arg}`);
        }
        // 1) Pesan teks metadata + thumbnail preview link (tanpa
        //    tombol), dikirim duluan selagi audio disiapkan.
        await preview({
          title: first.title,
          body: [first.author, fmtClock(first.duration) && `⏱️ ${fmtClock(first.duration)}`]
            .filter(Boolean).join(' • '),
          lines: [
            `${asVideo ? '🎬' : '🎵'} *${trunc(first.title, 200)}*`,
            first.author && `👤 ${first.author}`,
            fmtClock(first.duration) && `⏱️ ${fmtClock(first.duration)}`,
            asVideo ? '🎞️ MP4 ±720p' : '🎞️ MP3 128kbps',
          ],
          thumbnailUrl: first.thumbnail,
          sourceUrl: first.url,
        });
        const d = await ytDownload(net, first.url, asVideo ? 'mp4' : 'mp3',
          (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
        // 2) Baru audionya/videonya (sniff mimetype+durasi di sendMedia).
        await sendUrl(d.downloadUrl, {
          type: asVideo ? 'video' : 'audio', caption: trunc(first.title, 300),
          seconds: first.duration || undefined,
        });
        return '✅ Terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
