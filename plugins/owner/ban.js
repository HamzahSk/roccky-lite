// commands: ban, unban
// description: ban/cabut ban user dari bot (owner)
import { manageGate, targetOf, protectedReason, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['ban', 'unban']);

export default {
  commands: ['ban', 'unban'],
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
      if (command === 'ban' || command === 'unban') {
        const on = command === 'ban';
        if (Boolean(u.banned) === on) {
          await send(on ? `@${numOf(id)} sudah di-ban.` : `@${numOf(id)} tidak di-ban.`, { mentions: [id] });
          return;
        }
        await ctx.db.users.upsert(id, { banned: on });
        await send(on
          ? `⛔ @${numOf(id)} di-ban. Command admin/manage menolaknya dan pesannya di grup di-revoke bila sampai hook; gate semua plugin butuh host.`
          : `✅ Ban @${numOf(id)} dicabut.`, { mentions: [id] });
        return;
      }
  },
};
