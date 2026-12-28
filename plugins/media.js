// commands: dl, sticker
// category: media
// description: download media dari URL langsung, buat sticker dari gambar
// Media selalu lewat spool disk (ctx.net.spool) dan dikirim dari path —
// tidak ada Buffer utuh untuk file besar. Sticker memakai Bun.Image
// bawaan runtime (resize+webp), tanpa sharp/ffmpeg.
import { rmSync } from 'node:fs';

const TYPE_BY_MIME = [
  [/^image\//, 'image'], [/^video\//, 'video'], [/^audio\//, 'audio'],
];
const extOf = (url, contentType) => {
  const fromUrl = new URL(url).pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0];
  if (fromUrl) return fromUrl.toLowerCase();
  const sub = (contentType || '').split('/')[1]?.split(';')[0];
  return sub ? `.${sub.replace('jpeg', 'jpg')}` : '';
};

export default {
  commands: ['dl', 'sticker'],
  category: 'media',
  async run(ctx) {
    const { client, jid, command, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const url = text.trim().split(/\s+/)[0];

    if (command === 'dl') {
      if (!/^https?:\/\//.test(url || '')) {
        await send(`Pakai: ${prefix}dl <url media langsung> (maks ${Math.round(ctx.config.mediaMaxBytes / 1048576)} MB)`);
        return;
      }
      const spool = await net.spool(url);
      try {
        const type = TYPE_BY_MIME.find(([re]) => re.test(spool.contentType))?.[1] || 'document';
        await send({
          type,
          media: spool.path,
          mimetype: spool.contentType || 'application/octet-stream',
          fileName: type === 'document' ? `roccky-lite${extOf(url, spool.contentType)}` : undefined,
          caption: type === 'document' ? undefined : `⬇️ ${(spool.size / 1048576).toFixed(1)} MB`,
        });
      } finally { spool.cleanup(); }
      return;
    }

    if (command === 'sticker') {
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
        await send({ type: 'sticker', media: outPath, mimetype: 'image/webp' });
      } finally {
        cleanup();
        rmSync(outPath, { force: true });
      }
    }
  },
};
