// commands: setprempayment, setpremprice
// description: harga & info pembayaran premium (owner)
import {
  manageGate, PREM_PACKAGES, composePremInfo, fmtPrice,
} from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set(['setpremprice', 'setprempayment']);

export default {
  commands: ['setprempayment', 'setpremprice'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- harga & pembayaran premium (owner) ------------------------------
    if (command === 'setpremprice' || command === 'setprempayment') {
      if (command === 'setprempayment') {
        if (!arg) {
          const cur = await ctx.db.settings.get('premPayment', '');
          await send(`Pakai: ${prefix}setprempayment <info pembayaran> (ketik "hapus" untuk mengosongkan)${cur ? `\nSaat ini: ${cur}` : '\nSaat ini belum diatur.'}`);
          return;
        }
        await ctx.db.settings.set('premPayment',
          arg.toLowerCase() === 'hapus' ? '' : arg.slice(0, 500));
        await composePremInfo(ctx);
        await send(arg.toLowerCase() === 'hapus'
          ? '✅ Info pembayaran premium dikosongkan.'
          : `✅ Info pembayaran premium diatur: ${arg.slice(0, 500)}`);
        return;
      }
      const [pkgToken, ...priceParts] = arg.split(/\s+/);
      const pkg = PREM_PACKAGES.find((p) =>
        p.id === String(pkgToken || '').toLowerCase().replace(/d$/, '')
        || (['permanen', 'permanent'].includes(String(pkgToken || '').toLowerCase()) && p.id === 'permanent'));
      const price = priceParts.join(' ').trim();
      if (!pkg || !price) {
        const prices = await ctx.db.settings.get('premPrices', {});
        await send(`Pakai: ${prefix}setpremprice <7|30|90|permanen> <harga> (harga "hapus" untuk mengosongkan)\nHarga saat ini:\n${PREM_PACKAGES.map((p) => `• ${p.label}: ${prices?.[p.id] || 'belum diatur'}`).join('\n')}`);
        return;
      }
      const prices = { ...(await ctx.db.settings.get('premPrices', {})) };
      if (price.toLowerCase() === 'hapus') delete prices[pkg.id];
      else prices[pkg.id] = fmtPrice(price);
      await ctx.db.settings.set('premPrices', prices);
      await composePremInfo(ctx);
      await send(prices[pkg.id]
        ? `✅ Harga premium ${pkg.label}: ${prices[pkg.id]} (tampil di ${prefix}buyprem).`
        : `✅ Harga premium ${pkg.label} dikosongkan.`);
      return;
    }
  },
};
