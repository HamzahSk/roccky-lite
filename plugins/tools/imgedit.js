// commands: imgedit
// description: edit gambar lokal (Bun.Image)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { IMG_MAX, clean, resolveMedia, readBytes } from '../../lib/core/tools-shared.js';
import { LOCAL_OPS } from '../../lib/net/scrapers/tools.js';
import { readFileSync, rmSync } from 'node:fs';

export default {
  commands: ['imgedit'],
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    const [opRaw = '', ...tokens] = args;
    const op = opRaw.toLowerCase();
    if (!op || ['help', 'bantuan', 'list'].includes(op)) {
      await send('🖼️ *Edit gambar lokal* (Bun.Image)\nKirim/reply gambar:\n'
        + `${prefix}imgedit resize 800x600\n${prefix}imgedit rotate 90\n`
        + `${prefix}imgedit grayscale | flip | flop\n`
        + `${prefix}imgedit brightness 1.2 | saturation 0.5\n`
        + `${prefix}imgedit convert png|jpg|webp|avif\n`
        + `${prefix}imgedit compress 70 (kualitas JPEG)\n`
        + `${prefix}imgedit strip-metadata\nMaks 8 MB.`);
      return;
    }
    if (!LOCAL_OPS.includes(op)) {
      await send(`Tool "${clean(op, 40)}" tidak tersedia lokal di lite. Yang bisa: ${LOCAL_OPS.join(', ')}. `
        + `Katalog web: ${prefix}imagetools info ${clean(op, 40)}`);
      return;
    }
    const media = await resolveMedia(ctx, { kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX });
    if (!media) { await send(`Kirim/reply gambar dengan ${prefix}imgedit ${op}.`); return; }
    try {
      const bytes = readBytes(media);
      const meta = await new Bun.Image(bytes).metadata();
      if (!meta.width || meta.width > 4096 || meta.height > 4096) {
        await send('Gambar terlalu besar untuk diedit lokal (maks 4096×4096).');
        return;
      }
      let image = new Bun.Image(bytes);
      let format = 'png';
      let mime = 'image/png';
      if (op === 'resize') {
        const m = (tokens[0] || '').match(/^(\d{1,4})x(\d{1,4})$/i);
        if (!m) { await send(`Pakai: ${prefix}imgedit resize 800x600`); return; }
        image = image.resize(Math.min(4096, +m[1]), Math.min(4096, +m[2]));
      } else if (op === 'rotate') {
        const deg = Number(tokens[0]);
        if (![90, 180, 270, -90].includes(deg)) { await send(`Pakai: ${prefix}imgedit rotate 90|180|270`); return; }
        image = image.rotate(deg);
      } else if (op === 'flip') image = image.flip();
      else if (op === 'flop') image = image.flop();
      else if (op === 'grayscale') image = image.modulate({ saturation: 0 });
      else if (op === 'brightness' || op === 'saturation') {
        const value = Number(tokens[0]);
        if (!Number.isFinite(value) || value < 0 || value > 3) {
          await send(`Pakai: ${prefix}imgedit ${op} 0.5–2 (1 = normal)`); return;
        }
        image = image.modulate({ [op]: value });
      } else if (op === 'convert') {
        format = (tokens[0] || '').toLowerCase().replace('jpeg', 'jpg');
        if (!['png', 'jpg', 'webp', 'avif'].includes(format)) {
          await send(`Pakai: ${prefix}imgedit convert png|jpg|webp|avif`); return;
        }
        mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' }[format];
        image = format === 'jpg' ? image.jpeg() : image[format]();
      } else if (op === 'compress') {
        const quality = Math.max(10, Math.min(95, Number(tokens[0]) || 70));
        format = 'jpg'; mime = 'image/jpeg';
        image = image.jpeg({ quality });
      }
      // strip-metadata = encode ulang PNG (metadata lama tidak ikut).
      const outPath = net.tmpPath(`.${format}`);
      try {
        await image.write(outPath);
        const outMeta = await new Bun.Image(readFileSync(outPath)).metadata().catch(() => ({}));
        await ui.sendMedia(client, jid, {
          type: 'image', media: outPath, mimetype: mime,
          caption: `✅ ${op}${outMeta.width ? ` • ${outMeta.width}×${outMeta.height}` : ''}`,
        });
      } finally { rmSync(outPath, { force: true }); }
    } finally { media.cleanup(); }
    return;
  },
};
