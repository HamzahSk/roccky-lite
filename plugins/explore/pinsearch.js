// commands: pinimg, pinvid, pingif
// description: cari gambar/video/GIF Pinterest
import { pinSearch, pinSearchVideos, pinSearchGifs } from '../../lib/net/scrapers/explore.js';
import { exploreContext, pinList, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['pinimg', 'pinvid', 'pingif'],
  category: 'explore',
  async run(ctx) {
    const { command, net } = ctx;
    const h = exploreContext(ctx);
    const { send, job, arg, usage } = h;
    try {
      const limitMatch = arg.match(/--jumlah[=\s](\d+)/);
      const query = arg.replace(/--jumlah[=\s]\d+/, '').trim();
      if (!query) return usage('fern x stark --jumlah 5');
      const label = { pinimg: 'gambar', pinvid: 'video', pingif: 'GIF' }[command];
      return job(`Mencari ${label} Pinterest`, async () => {
        const limit = Math.min(20, Math.max(1, Number(limitMatch?.[1]) || 10));
        const pins = command === 'pinvid' ? await pinSearchVideos(net, query, limit)
          : command === 'pingif' ? await pinSearchGifs(net, query, limit)
            : await pinSearch(net, query, limit);
        if (!pins.length) throw fail(`Tidak ada ${label} Pinterest untuk "${query}".`);
        await pinList(ctx, h, `📌 *Pinterest ${label}: ${query}*`, pins);
        return '✅ Hasil Pinterest terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
