// commands: ttphoto
// description: cari foto TikTok
import { ttPhotoSearch } from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['ttphoto'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, sendAlbumUrls, resultList, job, arg, savePick, loadPick, pickNumber, usage } = h;
    try {
      if (pickNumber) {
        const item = loadPick('ttphoto')?.[pickNumber - 1];
        if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}ttphoto <kata>`);
        return job('Mengambil foto TikTok', async () => {
          await sendAlbumUrls(item.images, trunc(item.title || 'Foto TikTok', 300));
          if (item.music) await sendUrl(item.music, { type: 'audio' }).catch(() => {});
          return '✅ Foto TikTok terkirim.';
        });
      }
      if (!arg) return usage('nature');
      return job('Mencari foto TikTok', async () => {
        const items = await ttPhotoSearch(net, arg);
        savePick('ttphoto', items);
        await resultList({
          heading: `🖼️ *Foto TikTok: ${arg}*`,
          lines: items.map((r, i) => `${i + 1}. ${r.title || r.id}${r.author ? ` — ${r.author}` : ''} (${r.images.length} foto)\n   ketik ${prefix}ttphoto ${i + 1}`),
          rows: items.map((r, i) => ({
            title: trunc(r.title || r.id, 24),
            description: [r.author, `${r.images.length} foto`].filter(Boolean).join(' • '),
            id: `${prefix}ttphoto ${i + 1}`,
          })),
        });
        return '✅ Hasil foto TikTok terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
