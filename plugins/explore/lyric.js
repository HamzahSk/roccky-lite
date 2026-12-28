// commands: lyric
// description: cari lirik lagu
import { lyricSearch } from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['lyric'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, resultList, job, arg, savePick, loadPick, pickNumber, usage } = h;
    try {
      if (pickNumber) {
        const items = loadPick('lyric');
        const item = items?.[pickNumber - 1];
        if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}lyric <judul>`);
        return send(`🎼 *${item.track}*${item.artist ? ` — ${item.artist}` : ''}\n\n${item.lyrics}`);
      }
      if (!arg) return usage('Army dreamers');
      return job('Mencari lirik', async () => {
        const items = await lyricSearch(net, arg);
        savePick('lyric', items);
        await resultList({
          heading: `🎼 *Lirik: ${arg}*`,
          lines: items.map((r, i) => `${i + 1}. ${r.track}${r.artist ? ` — ${r.artist}` : ''}\n   ketik ${prefix}lyric ${i + 1}`),
          rows: items.map((r, i) => ({
            title: trunc(r.track, 24), description: r.artist || '', id: `${prefix}lyric ${i + 1}`,
          })),
        });
        return '✅ Hasil lirik terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
