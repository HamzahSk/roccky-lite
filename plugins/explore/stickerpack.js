// commands: stickerpack
// description: cari & kirim sticker pack
import { stickerPackSearch, stickerPackDetail } from '../../lib/net/scrapers/explore.js';
import { exploreContext, runStickerSearch } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['stickerpack'],
  category: 'explore',
  async run(ctx) {
    const h = exploreContext(ctx);
    try {
      return runStickerSearch(ctx, h, {
        label: 'Sticker pack', search: stickerPackSearch, detail: stickerPackDetail,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
