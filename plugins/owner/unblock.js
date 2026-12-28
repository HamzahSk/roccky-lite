// commands: unblock
// description: buka blokir user (owner saja)

export default {
  commands: ['unblock'],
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
    if (command === 'unblock') {
      const { id } = ctx.events.resolveTarget(ctx);
      if (!id) { await send(`Pakai: ${ctx.prefix}unblock 628xxx`); return; }
      await client.privacy.unblockUser(id);
      await send(`✅ @${id.split('@')[0]} dibuka blokirnya.`, { mentions: [id] });
      return;
    }
  },
};
