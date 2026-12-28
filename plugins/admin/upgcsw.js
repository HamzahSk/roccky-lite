// commands: upgcsw
// description: kirim status grup (admin)
import { adminPreamble, sendGroupStatus } from '../../lib/core/group-moderation.js';

export default {
  commands: ['upgcsw'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'upgcsw') {
      const media = await ctx.downloadMedia().catch(() => null);
      if (!media && !arg) { await send(`Pakai: ${prefix}upgcsw <teks>, atau reply media dengan ${prefix}upgcsw [caption]`); return; }
      try {
        await sendGroupStatus(ctx, jid, { text: arg || media?.caption || '', media });
        await send('✅ Status grup terkirim.');
      } finally { media?.cleanup(); }
      return;
    }
  },
};
