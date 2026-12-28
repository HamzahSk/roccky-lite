// commands: channelid
// description: info + ID channel WA
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean, isHttpUrl, urlIn } from '../../lib/core/tools-shared.js';

export default {
  commands: ['channelid'],
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const code = (urlIn(arg) || arg).match(/\/channel\/([A-Za-z0-9]+)/)?.[1]
      || (/^[A-Za-z0-9]{10,}$/.test(arg) ? arg : '');
    if (!code) {
      await send(`Pakai: ${prefix}channelid https://whatsapp.com/channel/0029VbBeIi33AzNKAeODXg16`);
      return;
    }
    if (typeof client.newsletter?.fetchByInvite !== 'function') {
      await send('❌ Fitur info channel tidak tersedia di client ini.');
      return;
    }
    const meta = await client.newsletter.fetchByInvite(code);
    const lines = [`📢 *${clean(meta.name, 100) || 'Channel'}*`, `ID: ${meta.jid}`];
    if (meta.subscribersCount != null) lines.push(`Pengikut: ${ctx.fmt.num(meta.subscribersCount)}`);
    if (meta.state) lines.push(`Status: ${clean(meta.state, 40)}`);
    if (meta.verification) lines.push(`Verifikasi: ${clean(meta.verification, 40)}`);
    if (meta.description) lines.push(clean(meta.description, 300));
    const thumb = meta.preview?.url || meta.picture?.url;
    if (thumb && isHttpUrl(thumb)) {
      await ui.sendCard(client, jid, {
        title: clean(meta.name, 60) || 'Channel', body: lines.join('\n'),
        thumbnailUrl: thumb, net,
      });
    } else await send(lines.join('\n'));
    return;
  },
};
