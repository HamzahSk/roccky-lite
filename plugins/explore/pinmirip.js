// commands: pinmirip
// description: cari pin Pinterest serupa (visual search)
import { pinSimilar } from '../../lib/net/scrapers/explore.js';
import { exploreContext, pinList, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['pinmirip'],
  category: 'explore',
  async run(ctx) {
    const { net } = ctx;
    const h = exploreContext(ctx);
    const { send, job, tokens, usage } = h;
    try {
      if (!tokens[0]) return usage('https://www.pinterest.com/pin/543387511310747191/');
      return job('Mencari pin serupa', async () => {
        const pins = await pinSimilar(net, tokens[0], 20);
        if (!pins.length) throw fail('Tidak ada pin serupa yang ditemukan.');
        await pinList(ctx, h, '📌 *Pin serupa (visual search)*', pins);
        return '✅ Pin serupa terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
