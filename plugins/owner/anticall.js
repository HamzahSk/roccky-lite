// commands: anticall
// description: anticall on/off (owner saja)

export default {
  commands: ['anticall'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command } = ctx;
    if (!ctx.isOwner) {
      await client.message.send(jid, ctx.config.owner
        ? 'Command ini khusus owner.'
        : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
      return;
    }
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'anticall') {
      const arg = ctx.text.trim().toLowerCase();
      if (arg === 'on' || arg === 'off') {
        await ctx.db.settings.set('anticall', arg === 'on');
        await send(`📵 Anticall ${arg.toUpperCase()} — penelepon (selain owner/premium) diperingatkan lalu diblokir.`);
      } else {
        const on = await ctx.db.settings.get('anticall', true);
        await send(`📵 Anticall: *${on ? 'ON' : 'OFF'}* — pakai ${ctx.prefix}anticall on/off`);
      }
      return;
    }
  },
};
