// commands: +warn, -warn
// description: warn anggota, 5x = kick (admin)
import {
  adminPreamble, targets, protectedReason, addWarn, resetWarn, kickOne, numOf, WARN_MAX,
} from '../../lib/core/group-moderation.js';

export default {
  commands: ['+warn', '-warn'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === '+warn' || command === '-warn') {
      const [target] = targets(ctx);
      if (!target) { await send(`Pakai: ${prefix}${command} @tag / 628xxx / reply pesan`); return; }
      const prot = await protectedReason(ctx, target);
      if (prot) { await send(`❌ Tidak bisa warn ${prot}.`); return; }
      if (command === '-warn') {
        const g = await ctx.db.groups.get(jid, { light: true });
        const entry = (g.warns || {})[numOf(target)];
        if (!entry?.point) { await send(`@${numOf(target)} belum punya warn.`, { mentions: [target] }); return; }
        entry.point -= 1;
        const warns = { ...(g.warns || {}), [numOf(target)]: entry };
        if (!entry.point) delete warns[numOf(target)];
        await ctx.db.groups.upsert(jid, { warns });
        await send(`✅ Warn @${numOf(target)} sekarang ${entry.point}/${WARN_MAX}.`, { mentions: [target] });
        return;
      }
      const point = await addWarn(ctx, target, 'manual');
      if (point >= WARN_MAX) {
        await resetWarn(ctx, target);
        const ok = await kickOne(ctx, target).catch(() => false);
        await send(`⛔ @${numOf(target)} warn ${WARN_MAX}/${WARN_MAX} — ${ok ? 'dikeluarkan dari grup.' : 'gagal dikeluarkan (bot bukan admin?).'}`, { mentions: [target] });
      } else {
        await send(`⚠️ @${numOf(target)} warn ${point}/${WARN_MAX}.`, { mentions: [target] });
      }
      return;
    }
  },
};
