// commands: reddit
// description: download Reddit foto/video
import { reddit } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, runSocialDownload } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['reddit'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    try {
      return runSocialDownload(ctx, h, {
        label: 'Reddit', example: 'https://www.reddit.com/r/.../comments/...', get: reddit,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
