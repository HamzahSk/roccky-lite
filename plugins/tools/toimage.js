// commands: toimage
// description: sticker/webp jadi PNG lokal
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { IMG_MAX, resolveMedia, readBytes } from '../../lib/core/tools-shared.js';
import { rmSync } from 'node:fs';

export default {
  commands: ['toimage'],
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const media = await resolveMedia(ctx, {
      kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX,
    });
    if (!media) { await send(`Reply sticker/gambar webp dengan ${prefix}toimage, atau beri URL.`); return; }
    try {
      const outPath = net.tmpPath('.png');
      try {
        await new Bun.Image(readBytes(media)).png().write(outPath);
        await ui.sendMedia(client, jid, {
          type: 'image', media: outPath, mimetype: 'image/png', caption: '🖼️ PNG',
        });
      } finally { rmSync(outPath, { force: true }); }
    } finally { media.cleanup(); }
    return;
  },
};
