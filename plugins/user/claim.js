// commands: claim
// description: klaim limit berkala
import { capacityOf, clearAfk, me } from '../../lib/core/user-shared.js';
const CLAIM_COOLDOWN_MS = 2 * 60 * 60 * 1000; // sumber: 2 jam

export default {
  commands: ['claim'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'claim') {
      const u = await ctx.db.users.get(id);
      const capacity = capacityOf(ctx, u);
      const cooldownLeft = CLAIM_COOLDOWN_MS - (Date.now() - (u.lastClaim || 0));
      if (u.lastClaim && cooldownLeft > 0) {
        await send(`⏰ Kamu bisa klaim lagi dalam ${ctx.fmt.dur(cooldownLeft)}. Saldo limit: ${u.limit}/${capacity}.`);
        return;
      }
      if ((Number(u.limit) || 0) >= capacity) {
        await send(`💭 Saldo limit sudah mencapai jatahmu (${u.limit}/${capacity}). Pakai dulu ya, atau naikkan jatah lewat premium: ${prefix}premium`);
        return;
      }
      const reward = Math.min(capacity - u.limit, Math.max(1, Math.floor(capacity * 0.2)));
      const after = await ctx.db.users.inc(id, 'limit', reward);
      await ctx.db.users.upsert(id, { lastClaim: Date.now() });
      await send(`🎁 Kamu mendapat +${reward} limit!\nSaldo: ${after.limit}/${capacity}. Klaim kembali setiap 2 jam.`);
      return;
    }
  },
};
