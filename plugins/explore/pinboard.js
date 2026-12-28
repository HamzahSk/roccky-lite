// commands: pinboard
// description: lihat isi board Pinterest
import { pinBoard } from '../../lib/net/scrapers/explore.js';
import { exploreContext, pinList, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['pinboard'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, job, tokens, usage } = h;
    try {
      const [boardId, boardUrl] = tokens;
      if (!boardId || !boardUrl) return usage(`<id board> /username/nama-board/ (dari ${prefix}pinstalk)`);
      return job('Membaca board Pinterest', async () => {
        const pins = await pinBoard(net, boardId, boardUrl, 20);
        if (!pins.length) throw fail('Board ini kosong atau tidak publik.');
        await pinList(ctx, h, '📌 *Isi board Pinterest*', pins);
        return '✅ Board terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
