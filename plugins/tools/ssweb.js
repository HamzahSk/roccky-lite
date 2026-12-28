// commands: ssweb
// description: screenshot website (provider)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { urlIn, sendProviderImage } from '../../lib/core/tools-shared.js';
import { apiJson, pickUrl, sendApiMedia } from '../../lib/net/apis.js';

export default {
  commands: ['ssweb'],
  async run(ctx) {
    const { client, jid, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const url = urlIn(arg);
    if (!url) { await send(`Pakai: ${prefix}ssweb https://www.npmjs.com/package/baileys/`); return; }
    try {
      const data = await apiJson(net, 'nexray', 'tools/ssweb', { url },
        { timeoutMs: 45_000 });
      const out = data?.result?.url || pickUrl(data);
      if (!out || data?.status === false) throw new Error('provider tidak mengembalikan screenshot');
      await sendApiMedia(ctx, out, { type: 'image', caption: `📸 ${url}` });
    } catch (error) {
      if (error.code !== 'API_MEDIA') throw error;
      await sendProviderImage(ctx, 'nexray', 'tools/ssweb', { url }, `📸 ${url}`);
    }
    return;
  },
};
