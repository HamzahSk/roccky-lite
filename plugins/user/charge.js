// commands: chargeenergy, charge
// description: charge energi pakai limit
import { clearAfk, energyOf, me, todayKey } from '../../lib/core/user-shared.js';
const CHARGE_AMOUNT = 15;
const CHARGE_COST = 3;
const CHARGE_COOLDOWN_MS = 5 * 60 * 1000;

export default {
  commands: ['chargeenergy', 'charge'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'chargeenergy' || command === 'charge') {
      const u = await ctx.db.users.get(id);
      const energy = energyOf(u);
      if (energy >= 100) {
        await send('🔋 Energi sudah penuh (100/100), tidak perlu charge.');
        return;
      }
      const cooldownLeft = CHARGE_COOLDOWN_MS - (Date.now() - (u.lastCharge || 0));
      if (u.lastCharge && cooldownLeft > 0) {
        await send(`⏰ Bisa charge lagi dalam ${ctx.fmt.dur(cooldownLeft)}. Energi sekarang ${energy}/100.`);
        return;
      }
      const cost = ctx.isOwner ? 0 : CHARGE_COST;
      if ((Number(u.limit) || 0) < cost) {
        await send(`❌ Charge butuh ${cost} limit, saldo kamu ${u.limit}. Klaim: ${prefix}claim`);
        return;
      }
      const next = Math.min(100, energy + CHARGE_AMOUNT);
      if (cost) await ctx.db.users.inc(id, 'limit', -cost);
      await ctx.db.users.upsert(id, { energy: next, energyDate: todayKey(), lastCharge: Date.now() });
      await send(`✨ Energi +${next - energy} → *${next}/100*${cost ? ` • limit -${cost} (sisa ${(Number(u.limit) || 0) - cost})` : ''}.`);
      return;
    }
  },
};
