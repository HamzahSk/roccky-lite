// commands: leaderboard
// description: papan peringkat XP
import { clearAfk, levelFromXp, me, numOf, sqlDocs } from '../../lib/core/user-shared.js';

export default {
  commands: ['leaderboard'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'leaderboard') {
      let rows = sqlDocs(ctx,
        "SELECT doc FROM users ORDER BY COALESCE(json_extract(doc, '$.xp'), 0) DESC, COALESCE(json_extract(doc, '$.limit'), 0) DESC LIMIT 10");
      if (!rows?.length) rows = [await ctx.db.users.get(id)];
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((u, i) => (
        `${medals[i] || `${i + 1}.`} ${u.name || `@${numOf(u.id)}`} — ✨ ${u.xp || 0} XP • Lv ${levelFromXp(u.xp)} • 🎟️ ${u.limit ?? 0}`));
      await send(`🏆 *LEADERBOARD* (top ${rows.length} XP)\n\n${lines.join('\n')}\n\nPosisi kamu: ${prefix}limit`,
        { mentions: rows.map((u) => u.id).filter((x) => String(x).includes('@')) });
      return;
    }
  },
};
