// commands: sticker
// description: buat sticker dari URL/reply gambar
// Sticker memakai Bun.Image bawaan runtime (resize+webp), tanpa sharp.
import { rmSync } from 'node:fs';

export default {
  commands: ['sticker'],
  category: 'media',
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const [url] = text.trim().split(/\s+/).filter(Boolean);
    // Sumber: URL gambar, gambar yang di-quote, atau caption di gambar.
    const quoted = ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const direct = ctx.event?.message?.imageMessage;
    let inputPath = null;
    let cleanup = () => {};
    if (/^https?:\/\//.test(url || '')) {
      const spool = await net.spool(url, { maxBytes: 5 * 1048576 });
      inputPath = spool.path;
      cleanup = () => spool.cleanup();
    } else if (quoted?.imageMessage || direct) {
      inputPath = net.tmpPath('.img');
      cleanup = () => rmSync(inputPath, { force: true });
      await client.message.downloadToFile(
        direct ? ctx.event : { imageMessage: quoted.imageMessage }, inputPath,
        { maxBytes: 5 * 1048576 });
    } else {
      await send(`Pakai: ${prefix}sticker <url gambar>, atau reply gambar dengan ${prefix}sticker`);
      return;
    }
    const outPath = net.tmpPath('.webp');
    try {
      const image = new Bun.Image(await Bun.file(inputPath).arrayBuffer());
      const meta = await image.metadata();
      if (!meta.width || meta.width > 4096 || meta.height > 4096) {
        await send('Gambar terlalu besar untuk sticker (maks 4096×4096).');
        return;
      }
      await new Bun.Image(await Bun.file(inputPath).arrayBuffer())
        .resize(512, 512).webp().write(outPath);
      await ui.sendMedia(client, jid, { type: 'sticker', media: outPath, mimetype: 'image/webp' });
    } finally {
      cleanup();
      rmSync(outPath, { force: true });
    }
  },
};
