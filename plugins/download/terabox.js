// commands: terabox
// description: daftar & download file Terabox dari link share
import { terabox } from '../../lib/net/scrapers/download/social.js';
import { fmtBytesOrNull } from '../../lib/core/format.js';
import { downloadContext, trunc } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['terabox'],
  category: 'download',
  async run(ctx) {
    const { client, jid, net, ui, prefix, state, sender } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, usage, job, input, tokens } = h;
    try {
      const key = `terabox:${sender}`;
      const pick = /^\d+$/.test(tokens[0] || '') ? Number(tokens[0]) : null;
      if (pick) {
        const saved = state.get(key);
        const item = saved?.exp > Date.now() ? saved.items[pick - 1] : null;
        if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Ulangi: ${prefix}terabox <url share>`);
        return job('Mengunduh Terabox', async () => {
          const size = await sendUrl(item.downloadUrl, {
            type: 'document', fileName: item.name, caption: `📄 ${item.name}`,
          });
          return `✅ ${item.name} terkirim (${fmtBytesOrNull(size) || '?'}).`;
        });
      }
      if (!input) return usage('https://www.1024tera.com/wap/share/filelist?surl=YrsEOjBk-sgaswPZ6NVozA');
      return job('Membaca Terabox', async () => {
        const items = await terabox(net, input);
        state.set(key, { items, exp: Date.now() + 10 * 60_000 });
        const body = ['🗃️ *Terabox*', '',
          ...items.map((f, i) => `${i + 1}. ${f.name}${f.sizeText ? ` (${f.sizeText})` : ''}\n   ketik ${prefix}terabox ${i + 1}`),
        ].join('\n');
        await ui.sendList(client, jid, {
          text: body, footer: 'Ketuk file untuk mengunduh (berlaku 10 menit)',
          buttonTitle: 'Pilih file',
          sections: [{
            title: 'File Terabox',
            rows: items.slice(0, 10).map((f, i) => ({
              title: trunc(f.name, 24), description: f.sizeText || '',
              id: `${prefix}terabox ${i + 1}`,
            })),
          }],
        }).catch(() => send(body));
        return '✅ Daftar Terabox terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
