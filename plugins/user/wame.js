// commands: wame
// description: link wa.me dengan pesan
import { clearAfk, me, numOf } from '../../lib/core/user-shared.js';

export default {
  commands: ['wame'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'wame') {
      const { id: target, rest } = ctx.events.resolveTarget(ctx);
      const who = target || id;
      const message = String(rest || '').replace(/^@\d+\s*/, '').trim() || 'Hello!';
      await send(`https://wa.me/${numOf(who)}?text=${encodeURIComponent(message)}`);
      return;
    }
  },
};
