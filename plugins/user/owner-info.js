// commands: owner
// description: kontak owner bot
import { clearAfk, me } from '../../lib/core/user-shared.js';

export default {
  commands: ['owner'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'owner') {
      const owner = ctx.config?.owner;
      await send(owner
        ? `👑 *Owner roccky-lite*\nChat langsung: https://wa.me/${owner}\nSampaikan pertanyaanmu dengan sopan ya.`
        : '👑 Owner belum diset di config bot (env OWNER_NUMBER).');
      return;
    }
  },
};
