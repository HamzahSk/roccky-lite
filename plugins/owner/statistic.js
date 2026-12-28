// commands: statistic
// description: statistik runtime bot detail (owner saja)
// Angka nyata lite saja (proses/registry/antrean/db) — tidak ada
// counter pesan/command karangan; ringkasnya ada di .stats.
export default {
  commands: ['statistic'],
  category: 'owner',
  async run(ctx) {
    const { client, jid } = ctx;
    if (!ctx.isOwner) {
      await client.message.send(jid, ctx.config.owner
        ? 'Command ini khusus owner.'
        : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
      return;
    }
    const mem = process.memoryUsage();
    const q = ctx.host.queueStats();
    const s = await ctx.db.stats().catch(() => null);
    const hooks = ctx.config.features?.hooksAllMessages;
    await client.message.send(jid, [
      '📈 *roccky-lite statistic*',
      `Versi v${ctx.host?.version || '-'} • Bun ${Bun.version} • ${process.platform}/${process.arch}`,
      `Uptime ${ctx.fmt.uptime()} • prefix *${ctx.prefix}* • hooksAllMessages ${hooks ? 'ON' : 'OFF'}`,
      `RSS ${ctx.fmt.bytes(mem.rss)} • heap ${ctx.fmt.bytes(mem.heapUsed)}/${ctx.fmt.bytes(mem.heapTotal)} • external ${ctx.fmt.bytes(mem.external)}`,
      `Command terdaftar ${ctx.registry.size} • plugin termuat ${ctx.registry.loadedCount()}/${ctx.registry.entries.length} file (lazy)`,
      `Antrean: jalan ${q.running}/${q.concurrency} • tunggu ${q.waiting}/${q.cap} • selesai ${q.done} • ditolak ${q.rejected}`,
      s
        ? `Database: ${s.mode} • users ${s.counts.users} • chats ${s.counts.chats} • groups ${s.counts.groups} • settings ${s.counts.settings ?? '-'}`
        : 'Database: statistik tidak tersedia',
      `Chatbot opt-in chat ini: ${ctx.state.get(`chatbot:${jid}`, false) ? 'ON' : 'OFF'} • cover lokal: ${ctx.state.get('cover:local', false) ? 'ON' : 'OFF'}`,
    ].join('\n'));
  },
};
