// commands: reload
// description: reload plugin (owner saja)

export default {
  commands: ['reload'],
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
    if (command === 'reload') {
      const count = await ctx.host.reloadPlugins();
      await client.message.send(jid, `♻️ Plugin di-reload: ${count} command terdaftar.`);
      return;
    }
  },
};
