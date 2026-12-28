// commands: videy
// description: download video Videy
import { videy } from '../../lib/net/scrapers/download/social.js';
import { fmtBytesOrNull } from '../../lib/core/format.js';
import { downloadContext, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['videy'],
  category: 'download',
  async run(ctx) {
    const h = downloadContext(ctx);
    const { send, sendUrl, usage, job, input } = h;
    try {
      if (!input) return usage('https://videy.co/v?id=7ZH1ZRIF');
      return job('Mengambil Videy', async () => {
        const d = videy(input);
        let lastError;
        for (const url of d.candidates) {
          try {
            const size = await sendUrl(url, { type: 'video', caption: '🎬 Videy' });
            return `✅ Videy terkirim (${fmtBytesOrNull(size) || '?'}).`;
          } catch (e) { lastError = e; }
        }
        throw fail(`Video Videy tidak ditemukan atau sudah dihapus (${lastError?.message || 'CDN menolak'}).`);
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
