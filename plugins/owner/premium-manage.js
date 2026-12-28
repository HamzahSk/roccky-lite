// commands: +premium, -premium
// description: beri/cabut premium user (partner)
import { manageGate, targetOf, protectedReason, numOf } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set([]);

export default {
  commands: ['+premium', '-premium'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- partner: premium --------------------------------------------------
    if (command === '+premium' || command === '-premium') {
      const { id, rest } = targetOf(ctx);
      if (!id) { await send(`Pakai: ${prefix}${command} @tag/628xxx ${command === '+premium' ? '<7d/30d/1y/permanent>' : ''}`); return; }
      const prot = await protectedReason(ctx, id);
      if (prot) { await send(`❌ ${prot} sudah akses tanpa batas.`); return; }
      if (command === '-premium') {
        await ctx.events.revokePremium(id);
        await send(`⭐ Premium @${numOf(id)} dicabut.`, { mentions: [id] });
        client.message.send(id, '⭐ Akses premium kamu telah dicabut.').catch(() => {});
        return;
      }
      const ms = ctx.events.parseDuration(rest.split(/\s+/)[0]);
      if (ms === undefined) {
        await send(`Durasi tidak valid. Contoh: ${prefix}+premium @tag 30d (atau 7d/12h/1y/permanent)`);
        return;
      }
      const doc = await ctx.events.grantPremium(id, ms);
      await send(`⭐ @${numOf(id)} premium ${ms == null ? '*permanen*' : `sampai *${ctx.events.fmtDate(doc.premiumUntil)}* (sisa ${ctx.events.fmtRemaining(doc.premiumUntil - Date.now())})`}.`,
        { mentions: [id] });
      client.message.send(id, `⭐ Kamu sekarang *premium* ${ms == null ? 'permanen' : `sampai ${ctx.events.fmtDate(doc.premiumUntil)}`}!`).catch(() => {});
      return;
    }
  },
};
