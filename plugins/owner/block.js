// commands: block
// description: blokir user di WhatsApp bot (owner)
import { manageGate, targetOf, protectedReason, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['block']);

export default {
  commands: ['block'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    const { id, rest } = targetOf(ctx);
    if (!id) { await send(`Pakai: ${prefix}${command} @tag / 628xxx / reply pesan`); return; }
    const prot = await protectedReason(ctx, id);
    if (prot) { await send(`❌ Tidak bisa mengelola data ${prot}.`); return; }
    const u = await ctx.db.users.get(id);
      if (command === 'block') {
        await client.privacy.blockUser(id);
        await send(`🚫 @${numOf(id)} diblokir. Buka lagi: ${prefix}unblock ${numOf(id)}`, { mentions: [id] });
        return;
      }
  },
};
