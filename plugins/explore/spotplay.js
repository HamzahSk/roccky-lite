// commands: spotplay
// description: cari & putar lagu Spotify teratas
import { spotifySearch } from '../../lib/net/scrapers/explore.js';
import { spotifyDownload } from '../../lib/net/scrapers/download/social.js';
import { fmtBytesOrNull, fmtClock } from '../../lib/core/format.js';
import { exploreContext, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['spotplay'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, card, job, arg, usage } = h;
    try {
      if (!arg) return usage('abnormal heat');
      return job('Memutar Spotify', async () => {
        const [first] = await spotifySearch(net, arg);
        const d = await spotifyDownload(net, first.url);
        if (!d.downloadUrl) throw fail('Provider Spotify tidak memberikan tautan audio.');
        const size = await sendUrl(d.downloadUrl, { type: 'audio', seconds: d.duration });
        await card({
          title: '🎵 Spotify',
          lines: [d.title, d.author && `👤 ${d.author}`,
            fmtClock(d.duration) && `⏱️ ${fmtClock(d.duration)}`,
            fmtBytesOrNull(size) && `📦 ${fmtBytesOrNull(size)}`],
          thumbnailUrl: d.thumbnail,
          buttons: [
            { text: '🔎 Hasil lain', id: `${prefix}spotsearch ${arg}` },
            { text: '🔁 Putar lagi', id: `${prefix}spotplay ${arg}` },
          ],
        });
        return '✅ Spotify terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
