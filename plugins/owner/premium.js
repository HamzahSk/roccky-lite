// commands: addprem, delprem, listprem
// description: kelola premium user (owner saja)

export default {
  commands: ['addprem', 'delprem', 'listprem'],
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
    if (command === 'addprem' || command === 'delprem') {
      const { id, rest } = ctx.events.resolveTarget(ctx);
      if (!id) { await send(`Pakai: ${ctx.prefix}${command} @tag/628xxx ${command === 'addprem' ? '<7d/30d/1y/permanent>' : ''}`); return; }
      if (command === 'delprem') {
        await ctx.events.revokePremium(id);
        await send(`⭐ Premium @${id.split('@')[0]} dicabut.`, { mentions: [id] });
        return;
      }
      const ms = ctx.events.parseDuration(rest.split(/\s+/)[0]);
      if (ms === undefined) { await send(`Durasi tidak valid. Contoh: ${ctx.prefix}addprem @tag 30d (atau 7d/12h/1y/permanent)`); return; }
      const doc = await ctx.events.grantPremium(id, ms);
      await send(`⭐ @${id.split('@')[0]} premium ${ms == null ? '*permanen*' : `sampai *${ctx.events.fmtDate(doc.premiumUntil)}* (sisa ${ctx.events.fmtRemaining(doc.premiumUntil - Date.now())})`}.`,
        { mentions: [id] });
      client.message.send(id, `⭐ Kamu sekarang *premium* ${ms == null ? 'permanen' : `sampai ${ctx.events.fmtDate(doc.premiumUntil)}`}!`).catch(() => {});
      return;
    }

    if (command === 'listprem') {
      const list = await ctx.db.listPremium(20);
      if (!list.length) { await send('Belum ada user premium.'); return; }
      const lines = list.map((u, i) => `${i + 1}. @${u.id.split('@')[0]} — ${u.premiumUntil ? ctx.events.fmtRemaining(u.premiumUntil - Date.now()) : 'permanen'}`);
      await send(`⭐ *User premium* (${list.length})\n${lines.join('\n')}`,
        { mentions: list.map((u) => u.id) });
      return;
    }
  },
};
