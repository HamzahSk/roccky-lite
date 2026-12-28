// commands: stickerly
// description: cari & kirim sticker Sticker.ly
import { stickerlySearch } from '../../lib/net/scrapers/explore.js';
import { exploreContext, runStickerSearch } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['stickerly'],
  category: 'explore',
  async run(ctx) {
    const h = exploreContext(ctx);
    try {
      return runStickerSearch(ctx, h, { label: 'Sticker.ly', search: stickerlySearch });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
