// commands: stats, reload, db
// category: owner
// description: statistik proses, reload plugin & status database (owner saja)
// Tanpa eval/shell: owner hanya bisa lihat statistik dan reload plugin.
export default {
  commands: ['stats', 'reload', 'db'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command } = ctx;
    if (!ctx.isOwner) {
      await client.message.send(jid, ctx.config.owner
        ? 'Command ini khusus owner.'
        : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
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
