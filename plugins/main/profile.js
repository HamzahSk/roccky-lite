// commands: profile
// description: profil user (premium/limit/xp)

export default {
  commands: ['profile'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'profile') {
      const me = ctx.senderAlt || ctx.sender || jid;
      const u = await ctx.db.users.get(me);
      const premium = u.premium || u.premiumUntil > Date.now();
      await send([
        `👤 *Profil* ${u.name ? `— ${u.name}` : ''}`,
        `⭐ Premium: ${premium ? 'ya' : 'tidak'} • 🎟️ Limit: ${u.limit}`,
        `✨ XP ${u.xp} • Level ${u.level} • 💰 Money ${u.money}`,
        `⌨️ Command dipakai: ${u.commandCount}${u.banned ? ' • ⛔ banned' : ''}`,
      ].join('\n'));
    }
  },
};
