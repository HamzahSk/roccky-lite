// commands: +partner, -partner
// description: angkat/cabut partner bot (owner)
import { manageGate, targetOf, protectedReason, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['+partner', '-partner']);

export default {
  commands: ['+partner', '-partner'],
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
      if (command === '+partner' || command === '-partner') {
        const on = command === '+partner';
        if (Boolean(u.partner) === on) {
          await send(on ? `@${numOf(id)} sudah partner.` : `@${numOf(id)} bukan partner.`, { mentions: [id] });
          return;
        }
        await ctx.db.users.upsert(id, { partner: on });
        await send(on
          ? `🤝 @${numOf(id)} sekarang partner (bisa ${prefix}groups, ${prefix}+limit, ${prefix}+premium, ${prefix}upch, dll).`
          : `🤝 @${numOf(id)} bukan partner lagi.`, { mentions: [id] });
        return;
      }
  },
};
