// commands: list, progress, poll, album
// description: demo list/progress/poll/album

export default {
  commands: ['list', 'progress', 'poll', 'album'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'list') {
      await send(ui.listMessage('Pilih satu:', 'roccky-lite', 'Lihat opsi', [{
        title: 'Basic',
        rows: [
          { title: 'Ping', description: 'Tes kecepatan + RSS', id: `${prefix}ping` },
          { title: 'Help', description: 'Semua command', id: `${prefix}help` },
          { title: 'Progress', description: 'Pesan diedit 0→100%', id: `${prefix}progress` },
        ],
      }]));
    } else if (command === 'progress') {
      const progress = await ui.sendProgress(client, jid, '⏳ Mulai… 0%');
      for (const pct of [33, 66, 100]) {
        if (!ctx.dry) await Bun.sleep(600);
        await progress.update(pct === 100 ? '✅ Selesai 100%' : `⏳ Proses… ${pct}%`);
      }
    } else if (command === 'poll') {
      const [question, ...options] = text.split('|').map((s) => s.trim()).filter(Boolean);
      if (!question || options.length < 2) {
        await send(`Pakai: ${prefix}poll Pertanyaan? | Opsi A | Opsi B`);
        return;
      }
      await send(ui.pollMessage(question, options));
    }
    if (command === 'album') {
      const urls = text.split(/\s+/).filter((u) => /^https?:\/\//.test(u)).slice(0, 10);
      if (urls.length < 2) {
        await send(`Pakai: ${prefix}album <url gambar> <url gambar> … (2–10 URL)`);
        return;
      }
      const spooled = [];
      try {
        for (const url of urls) spooled.push(await ctx.net.spool(url, { maxBytes: 4 * 1048576 }));
        await ui.sendAlbum(client, jid, spooled.map((s, i) => ({
          media: s.path,
          mimetype: s.contentType.startsWith('image/') ? s.contentType : 'image/jpeg',
          caption: i === 0 ? '🖼️ Album roccky-lite' : undefined,
        })));
      } finally {
        for (const s of spooled) s.cleanup();
      }
    }
  },
};
