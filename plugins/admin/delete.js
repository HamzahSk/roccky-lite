// commands: delete
// description: hapus pesan yang di-reply (admin)
import { adminPreamble, numOf } from '../../lib/core/group-moderation.js';

export default {
  commands: ['delete'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'delete') {
      const { ci } = ctx.quotedMessage();
      if (!ci.stanzaId) { await send(`Reply pesan yang mau dihapus dengan ${prefix}delete`); return; }
      const participant = ci.participant || ctx.quotedSender || undefined;
      await send({
        type: 'revoke',
        target: {
          remoteJid: jid, id: ci.stanzaId,
          fromMe: Boolean(ctx.config.phone && numOf(participant) === ctx.config.phone),
          participant,
        },
      });
      await send('🗑️ Pesan dihapus (butuh bot admin untuk pesan orang lain).');
      return;
    }
  },
};
