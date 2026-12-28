// commands: ytsearch
// description: cari video YouTube
import { ytSearch } from '../../lib/net/scrapers/explore.js';
import { fmtClock } from '../../lib/core/format.js';
import { exploreContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['ytsearch'],
  category: 'explore',
  async run(ctx) {
    const { client, jid, net, ui, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, job, arg, usage } = h;
    try {
      if (!arg) return usage('abnormal heat');
      return job('Mencari YouTube', async () => {
        const items = await ytSearch(net, arg, 10);
        const body = [`🎥 *YouTube: ${arg}*`, '',
          ...items.map((r, i) => `${i + 1}. ${r.title}`
            + `\n   ${[r.author, fmtClock(r.duration), r.views && `${r.views.toLocaleString('id-ID')} views`, r.ago].filter(Boolean).join(' • ')}`
            + `\n   🎬 ketik ${prefix}ytmp4 ${r.url} • 🎵 ketik ${prefix}ytmp3 ${r.url}`)].join('\n');
        await ui.sendList(client, jid, {
          text: body, footer: 'Ketuk hasil untuk mengunduh', buttonTitle: 'Pilih hasil',
          sections: [
            {
              title: '🎬 Video MP4',
              rows: items.map((r) => ({
                title: trunc(r.title, 24),
                description: [r.author, fmtClock(r.duration)].filter(Boolean).join(' • '),
                id: `${prefix}ytmp4 ${r.url}`,
              })),
            },
            {
              title: '🎵 Audio MP3',
              rows: items.map((r) => ({
                title: trunc(r.title, 24),
                description: [r.author, fmtClock(r.duration)].filter(Boolean).join(' • '),
                id: `${prefix}ytmp3 ${r.url}`,
              })),
            },
          ],
        }).catch(() => send(body));
        return '✅ Hasil YouTube terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
