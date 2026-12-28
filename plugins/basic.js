// Plugin contoh eksternal: tanpa import apa pun — helper dari ctx.ui host,
// jadi file ini jalan apa adanya di samping binary (tanpa node_modules/lib).
export default {
  commands: ['ping', 'menu', 'buttons', 'list', 'progress'],
  async run(ctx) {
    const { client, jid, command, state, ui } = ctx;
    if (command === 'ping') {
      const n = state.get('pings', 0) + 1;
      state.set('pings', n);
      const rss = Math.round(process.memoryUsage().rss / 1048576);
      await client.message.send(jid, `pong! 🏓 ping ke-${n} • RSS ${rss} MB`);
    } else if (command === 'menu' || command === 'buttons') {
      await client.message.send(jid, ui.quickReplyMessage(
        'Menu roccky-lite', 'Bun + zapo-js',
        [{ text: '🏓 Ping', id: '.ping' }, { text: '📋 List', id: '.list' }, { text: '⏳ Progress', id: '.progress' }],
      ));
    } else if (command === 'list') {
      await client.message.send(jid, ui.listMessage('Pilih satu:', 'roccky-lite', 'Lihat opsi', [{
        title: 'Contoh',
        rows: [
          { title: 'Ping', description: 'Tes kecepatan', id: '.ping' },
          { title: 'Menu', description: 'Tombol cepat', id: '.menu' },
        ],
      }]));
    } else if (command === 'progress') {
      const progress = await ui.sendProgress(client, jid, '⏳ Mulai… 0%');
      for (const pct of [33, 66, 100]) {
        await Bun.sleep(700);
        await progress.update(pct === 100 ? '✅ Selesai 100%' : `⏳ Proses… ${pct}%`);
      }
    }
  },
};
