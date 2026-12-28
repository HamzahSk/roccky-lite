// commands: couple
// description: pasangan acak anggota grup
import { adminPreamble, meta, numOf } from '../../lib/core/group-moderation.js';

export default {
  commands: ['couple'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'couple') {
      const m = await meta(ctx);
      const members = (m.participants || []).map((p) => p.phoneNumber || p.jid).filter(Boolean);
      if (members.length < 2) { await send('Anggota grup kurang dari 2.'); return; }
      const a = members[Math.floor(Math.random() * members.length)];
      let b = a;
      while (b === a) b = members[Math.floor(Math.random() * members.length)];
      await send(`🎲 *Random Best Couple*: @${numOf(a)} 💞 @${numOf(b)}`, { mentions: [a, b] });
      return;
    }
  },
};
