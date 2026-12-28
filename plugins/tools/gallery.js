// commands: gallery, pinterestimg, redditimg, twitterimg
// description: ekstrak gambar galeri/Pinterest/Reddit/Twitter
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean, urlIn } from '../../lib/core/tools-shared.js';
import { sendApiMedia } from '../../lib/net/apis.js';
import { extractImages, imageToolsPlatform } from '../../lib/net/scrapers/tools.js';

export default {
  commands: ['gallery', 'pinterestimg', 'redditimg', 'twitterimg'],
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    const platform = { gallery: 'gallery', pinterestimg: 'pinterest', redditimg: 'reddit', twitterimg: 'twitter' }[command];
    const url = urlIn(arg)
      || urlIn(ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation);
    if (!url) {
      await send(`Pakai: ${prefix}${command} <url> [--page 2|--send 1,3] (maks 3 gambar terkirim)`);
      return;
    }
    if (platform !== 'gallery') imageToolsPlatform(url, platform);
    let page = 1;
    const sendIdx = [];
    for (let i = 0; i < args.length; i += 1) {
      const flag = args[i].match(/^--(page|send)(?:=(.*))?$/i);
      if (!flag) continue;
      const value = flag[2] ?? args[i + 1];
      if (flag[1].toLowerCase() === 'page') page = Math.max(1, Math.min(1000, Number(value) || 1));
      else {
        for (const part of String(value || '1').split(',')) {
          const [a, b = a] = part.split('-').map(Number);
          for (let n = a; n <= b && sendIdx.length < 3; n += 1) {
            if (n >= 1 && !sendIdx.includes(n)) sendIdx.push(n);
          }
        }
      }
    }
    const result = await extractImages(net, url);
    if (!result.images.length) {
      await send('❌ Tidak ada gambar yang bisa diekstrak dari URL ini.');
      return;
    }
    if (sendIdx.length) {
      const failed = [];
      for (const index of sendIdx) {
        const image = result.images.find((im) => im.index === index);
        if (!image) { failed.push(`#${index}`); continue; }
        try {
          await sendApiMedia(ctx, image.url, {
            type: 'image',
            caption: `🖼️ #${image.index}${image.filename ? ` • ${clean(image.filename, 80)}` : ''}`,
          });
        } catch { failed.push(`#${index}`); }
      }
      if (failed.length) await send(`⚠️ Gagal mengunduh ${failed.join(', ')}. URL mungkin kedaluwarsa.`);
      return;
    }
    const pageSize = 10;
    const pages = Math.ceil(result.images.length / pageSize);
    if (page > pages) { await send(`❌ Halaman tidak tersedia. Total ${pages} halaman.`); return; }
    const items = result.images.slice((page - 1) * pageSize, page * pageSize);
    await ui.sendList(client, jid, {
      text: `🖼️ *Galeri* ${clean(result.title, 80) || 'Tanpa judul'}\n`
        + `Total: ${result.total} • Halaman ${page}/${pages}\n\n`
        + items.map((im) => `#${im.index} ${clean(im.filename, 60) || 'Gambar'}\n${im.url}`).join('\n\n')
        + `\n\nKirim manual: ${prefix}${command} ${url} --send ${items[0].index}`,
      buttonTitle: 'Kirim gambar',
      sections: [{
        title: `Halaman ${page}`,
        rows: items.map((im) => ({
          title: `#${im.index} ${clean(im.filename, 40) || 'Gambar'}`,
          description: 'kirim gambar ini',
          id: `${prefix}${command} ${url} --send ${im.index}`,
        })),
      }],
    });
    return;
  },
};
