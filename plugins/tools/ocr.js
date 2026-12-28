// commands: ocr, qr2text
// description: OCR teks + baca QR dari gambar
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { IMG_MAX, clean, resolveMedia, providerImageUrl } from '../../lib/core/tools-shared.js';
import { apiJson, pickText } from '../../lib/net/apis.js';

export default {
  commands: ['ocr', 'qr2text'],
  async run(ctx) {
    const { client, jid, command, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const media = await resolveMedia(ctx, { kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX });
    if (!media) {
      await send(`Kirim/reply gambar atau beri URL: ${prefix}${command} <url gambar>`);
      return;
    }
    try {
      const { url } = await providerImageUrl(ctx, media);
      const data = command === 'ocr'
        ? await apiJson(net, 'nexray', 'tools/ocr', { url }, { timeoutMs: 30_000 })
        : await apiJson(net, 'faa', 'qr-detect', { url }, { timeoutMs: 20_000 });
      const result = command === 'ocr'
        ? (data?.result?.text || pickText(data?.result))
        : (typeof data?.result === 'string' ? data.result : pickText(data));
      if (!result || data?.status === false) {
        await send(command === 'ocr' ? '❌ Teks tidak terbaca dari gambar.' : '❌ QR tidak terbaca dari gambar.');
        return;
      }
      await send(`${command === 'ocr' ? '🔎 *OCR*' : '🔳 *Isi QR*'}\n${clean(result, 3000)}`);
    } finally { media.cleanup(); }
    return;
  },
};
