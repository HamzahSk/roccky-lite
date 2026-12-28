// commands: transferlimit, tflimit
// description: transfer limit ke user lain
import { clearAfk, me, numOf, sqlScalar } from '../../lib/core/user-shared.js';

export default {
  commands: ['transferlimit', 'tflimit'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'transferlimit' || command === 'tflimit') {
      const { id: target, rest } = ctx.events.resolveTarget(ctx);
      const amountToken = String(rest || '').split(/\s+/).find((t) => /^\d+$/.test(t));
      const amount = amountToken ? Number(amountToken) : NaN;
      if (!target || !Number.isSafeInteger(amount) || amount <= 0 || amount > 10000) {
        await send(`👉 Pakai ${prefix}transferlimit @pengguna <jumlah>, ${prefix}transferlimit 628xxx <jumlah>, atau balas pesan target dengan ${prefix}transferlimit <jumlah>. Penerima harus sudah pernah memakai bot.`);
        return;
      }
      if (numOf(target) === numOf(id)) { await send('❌ Tidak bisa mengirim limit ke diri sendiri.'); return; }
      const exists = sqlScalar(ctx, 'SELECT COUNT(*) FROM users WHERE id = ?', [target]);
      if (exists === 0) {
        await send('❌ Penerima belum pernah memakai bot, transfer dibatalkan (limit tidak terpotong).');
        return;
      }
      const u = await ctx.db.users.get(id);
      if ((Number(u.limit) || 0) < amount) {
        await send(`❌ Saldo limit kamu ${u.limit}, tidak cukup untuk transfer ${amount}.`);
        return;
      }
      // Dua inc berurutan; antrean per chat membuat balapan sangat kecil,
      // tapi transfer bersamaan dari chat berbeda tetap mungkin — dicatat.
      const after = await ctx.db.users.inc(id, 'limit', -amount);
      await ctx.db.users.inc(target, 'limit', amount);
      await send(`✅ Berhasil mentransfer ${amount} limit ke @${numOf(target)}.\nSisa limit kamu: ${after.limit}.`,
        { mentions: [target] });
      return;
    }
  },
};
