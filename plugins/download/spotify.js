// commands: spotify
// description: download lagu Spotify dari URL track
import { spotifyDownload } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['spotify'],
  category: 'download',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, card, infoLines, usage, job, input } = h;
    try {
      if (!input) return usage('https://open.spotify.com/track/3CBxVM0zGj41BQtE6m7gwb',
        `Cari lagu: ${prefix}spotsearch <judul> • Putar langsung: ${prefix}spotplay <judul>`);
      return job('Mengambil Spotify', async () => {
        const d = await spotifyDownload(net, input);
        if (!d.downloadUrl) throw fail('Provider Spotify tidak memberikan tautan audio.');
        const size = await sendUrl(d.downloadUrl, { type: 'audio', seconds: d.duration });
        await card({
          title: '🎵 Spotify', lines: infoLines(d, size), thumbnailUrl: d.thumbnail,
          buttons: [{ text: '🔁 Download lagi', id: `${prefix}spotify ${input}` }],
        });
        return '✅ Spotify terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
