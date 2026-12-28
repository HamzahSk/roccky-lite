// commands: stats, reload, db, anticall, unblock, addprem, delprem, listprem
// category: owner
// description: stats/db/anticall/premium (owner saja)
// Tanpa eval/shell: owner hanya bisa lihat statistik dan reload plugin.
export default {
  commands: ['stats', 'reload', 'db', 'anticall', 'unblock', 'addprem', 'delprem', 'listprem'],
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
    if (command === 'unblock') {
      const { id } = ctx.events.resolveTarget(ctx);
      if (!id) { await send(`Pakai: ${ctx.prefix}unblock 628xxx`); return; }
      await client.privacy.unblockUser(id);
      await send(`✅ @${id.split('@')[0]} dibuka blokirnya.`, { mentions: [id] });
      return;
    }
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
    if (command === 'reload') {
      const count = await ctx.host.reloadPlugins();
      await client.message.send(jid, `♻️ Plugin di-reload: ${count} command terdaftar.`);
      return;
    }
    if (command === 'db') {
      const s = await ctx.db.stats();
      await client.message.send(jid, [
        '🗄️ *Database roccky-lite*',
        `Mode: *${s.mode}*${s.host ? ` • ${s.host}` : ''}`,
        `Users ${s.counts.users} • Chats ${s.counts.chats} • Groups ${s.counts.groups} • Settings ${s.counts.settings}`,
        s.mode === 'local'
          ? 'Mongo belum diset (env MONGODB_URI) — semua data di SQLite lokal.'
          : 'SQLite lokal selalu jadi mirror/fallback.',
      ].join('\n'));
      return;
    }
    const mem = process.memoryUsage();
    const q = ctx.host.queueStats();
    const s = await ctx.db.stats().catch(() => null);
    await client.message.send(jid, [
      '📊 *roccky-lite stats*',
      `RSS ${Math.round(mem.rss / 1048576)} MB • heap ${Math.round(mem.heapUsed / 1048576)} MB`,
      `Uptime ${Math.floor(process.uptime() / 60)} mnt • Bun ${Bun.version}`,
      `Command ${ctx.registry.size} • plugin termuat ${ctx.registry.loadedCount()}/${ctx.registry.entries.length} file`,
      `Antrean: jalan ${q.running}/${q.concurrency} • tunggu ${q.waiting}/${q.cap} • selesai ${q.done} • ditolak ${q.rejected}`,
      s ? `Database: ${s.mode} • users ${s.counts.users} • chats ${s.counts.chats} • groups ${s.counts.groups}` : null,
    ].filter(Boolean).join('\n'));
  },
};
