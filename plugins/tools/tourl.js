// commands: tourl, sfileupl
// description: upload media ke URL publik / Sfile
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean, isHttpUrl, resolveMedia, readBytes } from '../../lib/core/tools-shared.js';
import { UPLOAD_ORDER, detectType, sfileUpload } from '../../lib/net/scrapers/tools.js';

export default {
  commands: ['tourl', 'sfileupl'],
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const media = await resolveMedia(ctx, {
      maxBytes: ctx.config.mediaMaxBytes, allowUrl: false,
    });
    if (!media) {
      await send(`Reply/kirim media dengan caption ${prefix}${command}. `
        + '⚠️ File akan diunggah ke layanan publik dan bisa diakses siapa pun yang punya link-nya.');
      return;
    }
    try {
      const bytes = readBytes(media);
      const detected = detectType(bytes);
      const ext = detected?.ext
        || (media.mimetype.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
      const fileName = (media.fileName || `upload_${Date.now()}.${ext}`)
        .replace(/[^\w.\- ]+/g, '_').slice(0, 100);
      if (command === 'sfileupl') {
        const result = await sfileUpload(fileName, bytes, arg || 'ROCCKYREC');
        if (result.status === 'success' && result.share_url) {
          await send(`💾 *Sfile.co*\n${result.share_url}\n`
            + '⚠️ File publik: siapa pun yang punya link ini bisa mengunduhnya.');
        } else if (result.chunk_received) {
          await send('⚠️ File terkirim ke server Sfile (chunk received), tetapi belum ada tautan berbagi, jadi upload belum terkonfirmasi selesai. Coba lagi nanti.');
        } else {
          await send(`❌ ${clean(result.message, 200) || 'Upload Sfile gagal.'}`);
        }
        return;
      }
      // Sekuensial urutan bukti live (catbox > qu.ax > uguu), berhenti
      // di host pertama yang sukses: file tidak disebar ke 3 host.
      let uploaded = null;
      for (const [host, fn] of UPLOAD_ORDER) {
        try {
          const url = await fn(bytes, { mime: media.mimetype, fileName });
          if (isHttpUrl(url)) { uploaded = { host, url: url.trim() }; break; }
        } catch { /* coba host berikutnya */ }
      }
      if (!uploaded) {
        await send('❌ Upload gagal ke semua host (catbox, qu.ax, uguu). Coba lagi nanti.');
        return;
      }
      await send(`💾 *TO URL* (${uploaded.host})\n${uploaded.url}\n`
        + '⚠️ File publik: siapa pun yang punya link ini bisa mengaksesnya.');
    } finally { media.cleanup(); }
    return;
  },
};
