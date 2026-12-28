// commands: gdrive
// description: download file Google Drive
import { gdrive } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, runFileDownload } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['gdrive'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    try {
      return runFileDownload(ctx, h, {
        label: 'Google Drive',
        example: 'https://drive.google.com/file/d/1YTD7Ymux9puFNqu__5WPlYdFZHcGI3Wz/view',
        get: gdrive,
      });
    } catch (e) {
      await h.send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
