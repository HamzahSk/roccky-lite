// commands: mediafire
// description: download file MediaFire
import { mediafire } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, runFileDownload } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['mediafire'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    try {
      return runFileDownload(ctx, h, {
        label: 'MediaFire',
        example: 'https://www.mediafire.com/file/1fqjqg7e8e2v3ao/YOWA.apk/file/',
        get: mediafire,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
