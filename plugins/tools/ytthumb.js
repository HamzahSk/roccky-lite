// commands: ytthumb
// description: thumbnail YouTube semua ukuran
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { IMG_MAX, urlIn } from '../../lib/core/tools-shared.js';
import { youtubeThumbnail } from '../../lib/net/scrapers/tools.js';

export default {
  commands: ['ytthumb'],
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    const input = args.find((a) => !['max', 'sd', 'hq', 'mq', 'default', 'list'].includes(a.toLowerCase()))
      || urlIn(ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation);
    if (!input) { await send(`Pakai: ${prefix}ytthumb <url|id> [max|sd|hq|mq|default|list]`); return; }
    const result = youtubeThumbnail(input);
    if (args.some((a) => a.toLowerCase() === 'list')) {
      await send(`🖼️ *YouTube • ${result.videoId}*\n`
        + result.thumbnails.map((t) => `${t.size}: ${t.url}`).join('\n'));
      return;
    }
    const sizeMap = { max: 'maxresdefault', sd: 'sddefault', hq: 'hqdefault', mq: 'mqdefault', default: 'default' };
    const wanted = sizeMap[args.map((a) => a.toLowerCase()).find((a) => sizeMap[a])] || 'maxresdefault';
    const start = result.thumbnails.findIndex((t) => t.size === wanted);
    for (const item of result.thumbnails.slice(start)) {
      try {
        const spool = await net.spool(item.url, { maxBytes: IMG_MAX });
        try {
          if (!/^image\//.test(spool.contentType || '')) throw new Error('bukan gambar');
          await ui.sendMedia(client, jid, {
            type: 'image', media: spool.path, mimetype: spool.contentType,
            caption: `🖼️ YouTube • ${item.size}${item.size !== wanted ? ' (fallback)' : ''}`,
          });
          return;
        } finally { spool.cleanup(); }
      } catch { /* coba ukuran berikutnya */ }
    }
    await send('❌ Thumbnail tidak tersedia. Video mungkin privat/dihapus.');
    return;
  },
};
