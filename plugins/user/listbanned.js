// commands: listbanned
// description: daftar user dibanned
import { clearAfk, me, numOf, sqlDocs } from '../../lib/core/user-shared.js';

export default {
  commands: ['listbanned'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'listbanned') {
      const rows = sqlDocs(ctx,
        "SELECT doc FROM users WHERE json_extract(doc, '$.banned') = 1 LIMIT 50");
      if (!rows?.length) { await send('🚫 Belum ada user yang dibanned.'); return; }
      await send(`🚫 *BANNED LIST* (${rows.length})\n${rows.map((u) => `• @${numOf(u.id)}${u.name ? ` (${u.name})` : ''}`).join('\n')}`,
        { mentions: rows.map((u) => u.id) });
      return;
    }
  },
};
