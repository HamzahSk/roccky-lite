import { quickReplyMessage, listMessage, sendProgress } from '../lib/interactive.js';

export default {
  commands: ['ping', 'menu', 'buttons', 'list', 'progress'],
  async run(ctx) {
    const { client, jid, command, state } = ctx;
    if (command === 'ping') {
      const n = state.get('pings', 0) + 1;
      state.set('pings', n);
      const rss = Math.round(process.memoryUsage().rss / 1048576);
      await client.message.send(jid, `pong! 🏓 ping ke-${n} • RSS ${rss} MB`);
    } else if (command === 'menu' || command === 'buttons') {
      await client.message.send(jid, quickReplyMessage(
        'Menu roccky-lite', 'Bun + zapo-js',
        [{ text: '🏓 Ping', id: '.ping' }, { text: '📋 List', id: '.list' }, { text: '⏳ Progress', id: '.progress' }],
      ));
    } else if (command === 'list') {
      await client.message.send(jid, listMessage('Pilih satu:', 'roccky-lite', 'Lihat opsi', [{
        title: 'Contoh',
        rows: [
          { title: 'Ping', description: 'Tes kecepatan', id: '.ping' },
          { title: 'Menu', description: 'Tombol cepat', id: '.menu' },
        ],
      }]));
    } else if (command === 'progress') {
      const progress = await sendProgress(client, jid, '⏳ Mulai… 0%');
      for (const pct of [33, 66, 100]) {
        await Bun.sleep(700);
        await progress.update(pct === 100 ? '✅ Selesai 100%' : `⏳ Proses… ${pct}%`);
      }
    }
  },
};
