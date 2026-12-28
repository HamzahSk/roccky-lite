// commands: limit
// description: saldo limit/energi/xp + peringkat
import { capacityOf, clearAfk, energyOf, isPremium, levelFromXp, me, numOf, sqlScalar } from '../../lib/core/user-shared.js';

export default {
  commands: ['limit'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'limit') {
      const u = await ctx.db.users.get(id);
      const level = levelFromXp(u.xp);
      const rank = sqlScalar(ctx,
        "SELECT COUNT(*) + 1 FROM users WHERE COALESCE(json_extract(doc, '$.xp'), 0) > ?",
        [Number(u.xp) || 0]);
      const total = sqlScalar(ctx, 'SELECT COUNT(*) FROM users');
      await send([
        `👤 *Limit* ${u.name ? `— ${u.name}` : `@${numOf(id)}`}`,
        `🎟️ Limit: *${u.limit}/${capacityOf(ctx, u)}*${isPremium(ctx, u) ? ' (premium/owner)' : ''} • 🔋 Energi: ${energyOf(u)}/100`,
        `✨ XP ${u.xp} • Level ${level} (level berikutnya di ${100 * level * level} XP)`,
        rank && total ? `🏆 Peringkat XP: ${rank} dari ${total} pengguna` : null,
        `Klaim limit: ${prefix}claim • Isi energi: ${prefix}chargeenergy • Papan peringkat: ${prefix}leaderboard`,
      ].filter(Boolean).join('\n'), { mentions: [id] });
      return;
    }
  },
};
