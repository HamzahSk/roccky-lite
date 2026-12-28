// commands: twitter
// description: download X/Twitter foto/video
import { twitter } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, runSocialDownload } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['twitter'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    try {
      return runSocialDownload(ctx, h, {
        label: 'X/Twitter', example: 'https://twitter.com/mosidik/status/1475812845249957889', get: twitter,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
