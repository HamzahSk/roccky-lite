// commands: totalchat
// description: statistik chat grup + teraktif sesi ini
// hooks: message
import { adminPreamble, numOf, jidOf } from '../../lib/core/group-moderation.js';

const sessionChat = new Map(); // jid -> Map(senderNum -> count)

export default {
  commands: ['totalchat'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'totalchat') {
      const chat = await ctx.db.chats.get(jid).catch(() => ({}));
      const session = sessionChat.get(jid);
      const top = session
        ? [...session.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
        : [];
      await send([
        '💬 *Total chat grup*',
        `Pesan tercatat bot: *${chat.messageCount || 0}* (sejak bot masuk, ter-throttle)`,
        top.length
          ? `Teraktif sesi ini:\n${top.map(([n, c], i) => `${i + 1}. @${n} — ${c} pesan`).join('\n')}`
          : 'Rincian per user sesi ini belum ada (butuh features.hooksAllMessages=true agar semua pesan terhitung).',
      ].join('\n'), top.length ? { mentions: top.map(([n]) => jidOf(n)) } : undefined);
    }
  },

  // Hitungan sesi untuk totalchat (dulu bagian onMessage admin.js;
  // syarat sama: pesan grup, bukan owner).
  async onMessage(ctx) {
    const { jid } = ctx;
    if (!jid.endsWith('@g.us') || ctx.isOwner) return;
    const senderNum = numOf(ctx.senderAlt || ctx.sender);
    // Hitungan sesi untuk totalchat (bounded).
    let perGroup = sessionChat.get(jid);
    if (!perGroup) {
      if (sessionChat.size > 64) sessionChat.clear();
      perGroup = new Map(); sessionChat.set(jid, perGroup);
    }
    if (perGroup.size > 512 && !perGroup.has(senderNum)) perGroup.clear();
    perGroup.set(senderNum, (perGroup.get(senderNum) || 0) + 1);

  },
};
