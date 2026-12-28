// commands: -user
// description: reset data user (owner, konfirmasi)
import { manageGate, targetOf, protectedReason, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['-user']);

export default {
  commands: ['-user'],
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
      // -user: reset data user (konfirmasi tombol/teks).
      if (rest.toLowerCase() !== 'confirm') {
        const body = `⚠️ Reset semua data @${numOf(id)} (limit/premium/partner/ban/xp)? Ketik ${prefix}-user ${numOf(id)} confirm`;
        try {
          await ctx.ui.sendButtons(client, jid, {
            text: body, footer: 'roccky-lite',
            buttons: [{ text: '🗑️ Ya, reset', id: `${prefix}-user ${numOf(id)} confirm` }],
            mentions: [id],
          });
        } catch { await send(body, { mentions: [id] }); }
        return;
      }
      await ctx.db.users.upsert(id, {
        name: '', premium: false, premiumUntil: 0, limit: 20, xp: 0, level: 1,
        money: 0, banned: false, warn: 0, registered: false, partner: false,
        commandCount: 0, limitDate: '', premiumRemindedFor: 0, afk: -1, afkReason: '',
      });
      await send(`🗑️ Data @${numOf(id)} direset.`, { mentions: [id] });
      return;
  },
};
