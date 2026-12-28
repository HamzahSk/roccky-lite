// commands: sewa
// description: sewa bot per grup (cek untuk semua, add/del khusus owner)

export default {
  commands: ['sewa'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    if (command === 'sewa') {
      const [sub, dur] = text.trim().toLowerCase().split(/\s+/);
      const g = await ctx.db.groups.get(jid, { light: true });
      if (sub === 'cek' || !sub) {
        await send(g.rentUntil && g.rentUntil > Date.now()
          ? `🏠 Sewa grup ini aktif sampai *${ctx.events.fmtDate(g.rentUntil)}* (sisa ${ctx.events.fmtRemaining(g.rentUntil - Date.now())}).`
          : '🏠 Grup ini belum sewa / sewa sudah habis. Hubungi owner untuk sewa bot.');
        return;
      }
      if (!ctx.isOwner) { await send('Command sewa add/del khusus owner.'); return; }
      if (sub === 'add') {
        const ms = ctx.events.parseDuration(dur);
        if (ms === undefined) { await send(`Pakai: ${prefix}sewa add <7d/30d/1y/permanent>`); return; }
        const doc = await ctx.events.setRent(jid, ms, ctx.senderAlt || ctx.sender);
        await send(`🏠 Sewa grup aktif ${ms == null ? '*permanen*' : `sampai *${ctx.events.fmtDate(doc.rentUntil)}* (sisa ${ctx.events.fmtRemaining(doc.rentUntil - Date.now())})`}. Bot pamit keluar saat habis.`);
        return;
      }
      if (sub === 'del') {
        await ctx.events.clearRent(jid);
        await send('🏠 Sewa grup dihapus (bot tidak keluar otomatis).');
        return;
      }
      await send(`Pakai: ${prefix}sewa add <durasi> | ${prefix}sewa del | ${prefix}sewa cek`);
      return;
    }
  },
};
