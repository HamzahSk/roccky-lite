// commands: db
// description: info database (owner saja)

export default {
  commands: ['db'],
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
  },
};
