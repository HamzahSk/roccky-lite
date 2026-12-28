// commands: addlimit, dellimit, setlimit, +limit, -limit
// description: atur limit user (set/add/del owner, +/- partner)
import { manageGate, targetOf, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['setlimit', 'addlimit', 'dellimit']);

export default {
  commands: ['addlimit', 'dellimit', 'setlimit', '+limit', '-limit'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- limit (owner & partner berbagi logika) --------------------------
    if (['setlimit', 'addlimit', 'dellimit', '+limit', '-limit'].includes(command)) {
      const { id, rest } = targetOf(ctx);
      const amount = Number((rest.match(/\d+/) || [])[0]);
      if (!id || !Number.isSafeInteger(amount) || amount < 0 || amount > 999_999) {
        await send(`Pakai: ${prefix}${command} @tag/628xxx <jumlah 0-999999> (atau reply pesan target)`);
        return;
      }
      const u = await ctx.db.users.get(id);
      const balance = command === 'setlimit' ? amount
        : ['addlimit', '+limit'].includes(command)
          ? Math.min(999_999, (u.limit || 0) + amount)
          : Math.max(0, (u.limit || 0) - amount);
      await ctx.db.users.upsert(id, { limit: balance });
      await send(`🎟️ Limit @${numOf(id)} sekarang *${balance}*.`, { mentions: [id] });
      return;
    }
  },
};
