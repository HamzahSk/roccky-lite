// commands: wallcraft
// description: cari wallpaper WallCraft
import { wallcraftSearch } from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['wallcraft'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, resultList, job, arg, savePick, loadPick, pickNumber, usage } = h;
    try {
      if (pickNumber) {
        const item = loadPick('wallcraft')?.[pickNumber - 1];
        if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}wallcraft <kata>`);
        return job('Mengambil wallpaper', async () => {
          await sendUrl(item.url, { type: 'image', caption: item.description || undefined });
          return '✅ Wallpaper terkirim.';
        });
      }
      if (!arg) return usage('nature');
      return job('Mencari wallpaper WallCraft', async () => {
        const items = await wallcraftSearch(net, arg);
        savePick('wallcraft', items);
        await resultList({
          heading: `🖼️ *WallCraft: ${arg}*`,
          lines: items.map((r, i) => `${i + 1}. ${r.id}${r.tags.length ? ` — ${r.tags.join(', ')}` : ''}\n   ketik ${prefix}wallcraft ${i + 1}`),
          rows: items.map((r, i) => ({
            title: trunc(r.tags[0] || r.id, 24), description: r.tags.join(', '),
            id: `${prefix}wallcraft ${i + 1}`,
          })),
        });
        return '✅ Hasil WallCraft terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
