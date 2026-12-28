// commands: cekprem, buyprem
// description: cek status & info beli premium

export default {
  commands: ['cekprem', 'buyprem'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'cekprem') {
      const { id } = ctx.events.resolveTarget(ctx);
      const target = id || ctx.senderAlt || ctx.sender || jid;
      const u = await ctx.db.users.get(target);
      const active = ctx.events.isPremiumUser(u);
      await send(active
        ? `⭐ @${target.split('@')[0]} premium ${u.premiumUntil ? `sampai *${ctx.events.fmtDate(u.premiumUntil)}* (sisa ${ctx.events.fmtRemaining(u.premiumUntil - Date.now())})` : '*permanen*'}.`
        : `🌱 @${target.split('@')[0]} belum premium. Ketik ${prefix}buyprem untuk info.`,
        { mentions: [target] });
    } else if (command === 'buyprem') {
      const info = await ctx.db.settings.get('premInfo', '');
      const owner = ctx.config.owner;
      await send([
        '⭐ *Premium roccky-lite*',
        info || 'Harga & paket tanya langsung ke owner ya.',
        owner ? `Chat owner: https://wa.me/${owner}` : 'Owner belum diset di config bot.',
        'Pembayaran manual: chat owner → bayar → premium diaktifkan owner.',
      ].join('\n'));
    }
  },
};
