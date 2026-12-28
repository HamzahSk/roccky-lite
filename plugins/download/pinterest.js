// commands: pin
// description: download pin Pinterest dari URL/ID
import { getPin } from '../../lib/net/scrapers/download/social.js';
import { fmtBytesOrNull } from '../../lib/core/format.js';
import { downloadContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['pin'],
  category: 'download',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendMediaList, card, usage, job, input, tokens } = h;
    try {
      const pinInput = input || tokens[0];
      if (!pinInput) return usage('https://pin.it/5fXaAWE/', `Atau ID pin: ${prefix}pin 543387511310747191`);
      return job('Mengambil pin Pinterest', async () => {
        const pin = await getPin(net, pinInput);
        const media = pin.media.filter((m) => m.type !== 'hls')
          .map((m) => ({ type: m.type === 'video' ? 'video' : 'image', url: m.url, gif: m.type === 'gif' }));
        if (!media.length) throw fail(`Pin ini hanya tersedia sebagai stream HLS, belum ada MP4 yang bisa dikirim bot.\n${pin.url || ''}`);
        const caption = [pin.title || 'Pinterest pin',
          pin.pinner?.username && `📌 @${pin.pinner.username}${pin.saves ? ` • ${pin.saves.toLocaleString('id-ID')} saves` : ''}`,
          pin.url].filter(Boolean).join('\n');
        const size = await sendMediaList(media, trunc(caption, 300));
        await card({
          title: '📌 Pinterest',
          lines: [pin.title, pin.pinner?.username && `👤 @${pin.pinner.username}`,
            fmtBytesOrNull(size) && `📦 ${fmtBytesOrNull(size)}`, pin.url],
          thumbnailUrl: pin.cover,
          buttons: [
            { text: '🖼️ Mirip', id: `${prefix}pinmirip ${pin.url || pin.id}` },
            { text: '🔁 Download lagi', id: `${prefix}pin ${pin.id}` },
          ],
        });
        return '✅ Pin terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
