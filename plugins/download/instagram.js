// commands: instagram
// description: download Instagram foto/video
import { instagram } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, runSocialDownload } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['instagram'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    try {
      return runSocialDownload(ctx, h, {
        label: 'Instagram', example: 'https://www.instagram.com/p/CK0tLXyAzEI/', get: instagram,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
