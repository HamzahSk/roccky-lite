// commands: ping, menu, buttons, list, progress, help, album, poll, profile, cekprem, buyprem
// category: basic
// description: ping/menu/help/button/list/progress/album/poll/profile
// Plugin eksternal tanpa import apa pun — helper dari ctx host, jadi file
// ini jalan apa adanya di samping binary maupun dari source Wispbyte.
const uptime = () => {
  const s = Math.floor(process.uptime());
  return s < 60 ? `${s} dtk` : s < 3600 ? `${Math.floor(s / 60)} mnt` : `${Math.floor(s / 3600)} jam ${Math.floor(s % 3600 / 60)} mnt`;
};

export default {
  commands: ['ping', 'menu', 'buttons', 'list', 'progress', 'help', 'album', 'poll', 'profile', 'cekprem', 'buyprem'],
  category: 'basic',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);

    if (command === 'ping') {
      const n = state.get('pings', 0) + 1;
      state.set('pings', n);
      const rss = Math.round(process.memoryUsage().rss / 1048576);
      await send(`pong! 🏓 ping ke-${n} • RSS ${rss} MB • uptime ${uptime()}`);
    } else if (command === 'help') {
      // Dibangun dari header registry — plugin lain tidak perlu di-import.
      const byCategory = new Map();
      for (const entry of ctx.registry.entries) {
        const list = byCategory.get(entry.category) || [];
        list.push(`• ${entry.commands.map((c) => prefix + c).join(' / ')}${entry.description ? ` — ${entry.description}` : ''}`);
        byCategory.set(entry.category, list);
      }
      const body = [...byCategory.entries()]
        .map(([cat, lines]) => `*${cat}*\n${lines.join('\n')}`).join('\n\n');
      await send(`🤖 *roccky-lite* — command:\n\n${body}`);
    } else if (command === 'menu' || command === 'buttons') {
      await send(ui.quickReplyMessage(
        'Menu roccky-lite', 'Bun + zapo-js • sangat ringan',
        [{ text: '🏓 Ping', id: `${prefix}ping` }, { text: '📖 Help', id: `${prefix}help` }, { text: '📋 List', id: `${prefix}list` }],
      ));
    } else if (command === 'list') {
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
    } else if (command === 'profile') {
      const me = ctx.senderAlt || ctx.sender || jid;
      const u = await ctx.db.users.get(me);
      const premium = u.premium || u.premiumUntil > Date.now();
      await send([
        `👤 *Profil* ${u.name ? `— ${u.name}` : ''}`,
        `⭐ Premium: ${premium ? 'ya' : 'tidak'} • 🎟️ Limit: ${u.limit}`,
        `✨ XP ${u.xp} • Level ${u.level} • 💰 Money ${u.money}`,
        `⌨️ Command dipakai: ${u.commandCount}${u.banned ? ' • ⛔ banned' : ''}`,
      ].join('\n'));
    } else if (command === 'cekprem') {
      const { id } = ctx.events.resolveTarget(ctx);
      const target = id || ctx.senderAlt || ctx.sender || jid;
      const u = await ctx.db.users.get(target);
      const active = ctx.events.isPremiumUser(u);
      await send(active
        ? `⭐ @${target.split('@')[0]} premium ${u.premiumUntil ? `sampai *${ctx.events.fmtDate(u.premiumUntil)}* (sisa ${ctx.events.fmtRemaining(u.premiumUntil - Date.now())})` : '*permanen*'}.`
        : `🌱 @${target.split('@')[0]} belum premium. Ketik ${prefix}buyprem untuk info.`,
        { mentions: [target] });
    } else if (command === 'buyprem') {
      const info = await ctx.db.settings.get('premInfo', '');
      const owner = ctx.config.owner;
      await send([
        '⭐ *Premium roccky-lite*',
        info || 'Harga & paket tanya langsung ke owner ya.',
        owner ? `Chat owner: https://wa.me/${owner}` : 'Owner belum diset di config bot.',
        'Pembayaran manual: chat owner → bayar → premium diaktifkan owner.',
      ].join('\n'));
    } else if (command === 'album') {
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
