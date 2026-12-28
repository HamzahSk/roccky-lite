// commands: meloboom
// description: cari ringtone Meloboom
import { meloboom } from '../../lib/net/scrapers/explore.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['meloboom'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, sendUrl, resultList, job, arg, savePick, loadPick, pickNumber, usage } = h;
    try {
      if (pickNumber) {
        const item = loadPick('meloboom')?.[pickNumber - 1];
        if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}meloboom <kata>`);
        return job('Mengambil ringtone', async () => {
          await sendUrl(item.audio, { type: 'audio' });
          return `✅ ${item.title} terkirim.`;
        });
      }
      if (!arg) return usage('samsung');
      return job('Mencari ringtone Meloboom', async () => {
        const items = await meloboom(net, arg);
        savePick('meloboom', items);
        await resultList({
          heading: `📢 *Meloboom: ${arg}*`,
          lines: items.map((r, i) => `${i + 1}. ${r.title}\n   ketik ${prefix}meloboom ${i + 1}`),
          rows: items.map((r, i) => ({
            title: trunc(r.title, 24), description: 'Ringtone', id: `${prefix}meloboom ${i + 1}`,
          })),
        });
        return '✅ Hasil Meloboom terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
