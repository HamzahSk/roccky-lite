// commands: spotsearch
// description: cari lagu Spotify
import { spotifySearch } from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['spotsearch'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, resultList, job, arg, usage } = h;
    try {
      if (!arg) return usage('heat abnormal');
      return job('Mencari Spotify', async () => {
        const items = await spotifySearch(net, arg);
        await resultList({
          heading: `🎶 *Spotify: ${arg}*`,
          lines: items.map((r, i) => `${i + 1}. ${r.title}${r.artist ? ` — ${r.artist}` : ''}\n   ketik ${prefix}spotify ${r.url}`),
          rows: items.map((r) => ({
            title: trunc(r.title, 24), description: r.artist || '', id: `${prefix}spotify ${r.url}`,
          })),
          footer: 'Ketuk lagu untuk mengunduh MP3',
        });
        return '✅ Hasil Spotify terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
