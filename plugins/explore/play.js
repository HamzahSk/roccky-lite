// commands: play, playvideo
// description: cari & putar YouTube teratas (audio/video)
import { ytSearch } from '../../lib/net/scrapers/explore.js';
import { ytDownload } from '../../lib/net/scrapers/download/youtube.js';
import { fmtBytesOrNull, fmtClock } from '../../lib/core/format.js';
import { exploreContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['play', 'playvideo'],
  category: 'explore',
  async run(ctx) {
    const { command, net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, card, job, arg, usage } = h;
    try {
      if (!arg) return usage(command === 'play' ? 'abnormal heat' : 'mayonaka');
      const asVideo = command === 'playvideo';
      return job(`Mencari & memutar YouTube ${asVideo ? 'video' : 'audio'}`, async (p) => {
        const [first] = await ytSearch(net, arg, 5);
        if (first.duration > 1440) {
          throw fail(`Video teratas "${first.title}" berdurasi ${fmtClock(first.duration)} (maks 24 menit). `
            + `Pilih lain: ${prefix}ytsearch ${arg}`);
        }
        const d = await ytDownload(net, first.url, asVideo ? 'mp4' : 'mp3',
          (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
        const size = await sendUrl(d.downloadUrl, {
          type: asVideo ? 'video' : 'audio', caption: trunc(first.title, 300),
        });
        await card({
          title: asVideo ? '🎬 YouTube video' : '🎵 YouTube audio',
          lines: [first.title, first.author && `👤 ${first.author}`,
            fmtClock(first.duration) && `⏱️ ${fmtClock(first.duration)}`,
            fmtBytesOrNull(size) && `📦 ${fmtBytesOrNull(size)}`],
          thumbnailUrl: first.thumbnail,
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
