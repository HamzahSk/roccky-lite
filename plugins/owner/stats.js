// commands: stats
// description: statistik bot (owner saja)
// Tanpa eval/shell: owner hanya bisa lihat statistik dan reload plugin.

export default {
  commands: ['stats'],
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
    const mem = process.memoryUsage();
    const q = ctx.host.queueStats();
    const s = await ctx.db.stats().catch(() => null);
    await client.message.send(jid, [
      '📊 *roccky-lite stats*',
      `RSS ${ctx.fmt.bytes(mem.rss)} • heap ${ctx.fmt.bytes(mem.heapUsed)}`,
      `Uptime ${ctx.fmt.uptime()} • Bun ${Bun.version}`,
      `Command ${ctx.registry.size} • plugin termuat ${ctx.registry.loadedCount()}/${ctx.registry.entries.length} file`,
      `Antrean: jalan ${q.running}/${q.concurrency} • tunggu ${q.waiting}/${q.cap} • selesai ${q.done} • ditolak ${q.rejected}`,
      s ? `Database: ${s.mode} • users ${s.counts.users} • chats ${s.counts.chats} • groups ${s.counts.groups}` : null,
    ].filter(Boolean).join('\n'));
  },
};
