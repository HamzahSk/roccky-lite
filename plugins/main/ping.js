// commands: ping
// description: ping + RSS + uptime

export default {
  commands: ['ping'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'ping') {
      const n = state.get('pings', 0) + 1;
      state.set('pings', n);
      const rss = Math.round(process.memoryUsage().rss / 1048576);
      await send(`pong! 🏓 ping ke-${n} • RSS ${rss} MB • uptime ${ctx.fmt.uptime()}`);
    }
  },
};
