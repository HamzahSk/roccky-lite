// commands: ping, menu, buttons, list, progress, help, album, poll, profile, cekprem, buyprem
// category: basic
// description: ping/menu/help/button/list/progress/album/poll/profile
// Plugin eksternal tanpa import apa pun — helper dari ctx host, jadi file
// ini jalan apa adanya di samping binary maupun dari source Wispbyte.
const uptime = () => {
  const s = Math.floor(process.uptime());
  return s < 60 ? `${s} dtk` : s < 3600 ? `${Math.floor(s / 60)} mnt` : `${Math.floor(s / 3600)} jam ${Math.floor(s % 3600 / 60)} mnt`;
};

// --- Menu interaktif -----------------------------------------------------
const grouped = (ctx) => {
  const by = new Map();
  for (const e of ctx.registry.entries) {
    const cat = e.category || 'lainnya';
    if (!by.has(cat)) by.set(cat, { names: new Set(), entries: [] });
    by.get(cat).entries.push(e);
    for (const c of e.commands) by.get(cat).names.add(c);
  }
  return new Map([...by.entries()].sort(([a], [b]) => a.localeCompare(b)));
};
const totalCmd = (g) => new Set([...g.values()].flatMap((x) => [...x.names])).size;

async function sendMenu(ctx) {
  const { client, jid, prefix, ui } = ctx;
  const g = grouped(ctx);
  const me = ctx.senderAlt || ctx.sender || jid;
  let u = {};
  try { u = await ctx.db.users.get(me); } catch { /* menu tetap jalan */ }
  const premium = ctx.isOwner || u.premium || u.premiumUntil > Date.now();
  const sisa = u.premiumUntil > Date.now()
    ? ` (sisa ${Math.ceil((u.premiumUntil - Date.now()) / 86400000)} hari)` : '';
  const name = u.name || ctx.event?.pushName || `@${String(me).split('@')[0]}`;
  const body = [
    `👋 Halo, *${name}*!`,
    `⭐ Status: ${ctx.isOwner ? 'Owner' : premium ? `Premium${sisa}` : 'Free'} • 🎟️ Limit: ${u.limit ?? '-'} • ✨ Level ${u.level ?? 1} (${u.xp ?? 0} XP)`,
    `🤖 roccky-lite v${ctx.host?.version || '-'} • ${totalCmd(g)} command • uptime ${uptime()}`,
    `🗄️ Database: ${ctx.db?.mode?.() || 'lokal'}`,
    '',
    'Tap tombol di bawah, atau pilih kategori dari list. Manual:',
    ...[...g.entries()].map(([cat, x]) => `• ${cat} (${x.names.size}) — ${prefix}menu ${cat}`),
    `Semua teks: ${prefix}allmenu`,
  ].join('\n');
  const buttons = [
    { text: '📚 All Menu', id: `${prefix}allmenu` },
    { text: '👤 Profile', id: `${prefix}profile` },
    { text: '⭐ Premium', id: `${prefix}buyprem` },
  ];
  try {
    await ui.sendCard(client, jid, {
      title: '🤖 roccky-lite', body, footer: 'Bun + zapo-js • sangat ringan',
      buttons, thumbnailUrl: ctx.config.menuImage || undefined, net: ctx.net,
    });
    await ui.sendList(client, jid, {
      text: '📂 Pilih kategori command:', footer: 'roccky-lite', buttonTitle: 'Lihat kategori',
      sections: [
        { title: 'Cepat', rows: [
          { title: '👑 Owner', description: 'Kontak owner bot', id: `${prefix}owner` },
          { title: '🏓 Ping', description: 'Tes kecepatan + RSS', id: `${prefix}ping` },
        ] },
        { title: 'Kategori', rows: [...g.entries()].map(([cat, x]) => ({
          title: `📁 ${cat}`, description: `${x.names.size} command`, id: `${prefix}menu ${cat}`,
        })) },
      ],
    });
  } catch {
    await client.message.send(jid, body);
  }
}

async function sendMenuCategory(ctx, catArg) {
  const { client, jid, prefix, ui } = ctx;
  const g = grouped(ctx);
  const cat = String(catArg || '').trim().toLowerCase();
  const group = g.get(cat);
  if (!group) {
    await client.message.send(jid,
      `❌ Kategori *${cat}* tidak ada. Kategori: ${[...g.keys()].join(', ')}\nMenu: ${prefix}menu`);
    return;
  }
  const names = [...group.names].sort();
  const descOf = (name) => group.entries.find((e) => e.commands.includes(name))?.description || '';
  const body = [
    `📁 *${cat.toUpperCase()}* (${names.length} command)`,
    'Tap command untuk detail, atau ketik manual:',
    names.map((c) => prefix + c).join('  '),
    `Teks lengkap: ${prefix}allmenu ${cat} • Kembali: ${prefix}menu`,
  ].join('\n');
  try {
    await ui.sendList(client, jid, {
      text: body, footer: 'roccky-lite', buttonTitle: 'Pilih command',
      sections: [{ title: cat, rows: names.slice(0, 50).map((c) => ({
        title: `${prefix}${c}`, description: descOf(c).slice(0, 72), id: `${prefix}help ${c}`,
      })) }],
    });
  } catch { await client.message.send(jid, body); }
}

async function sendHelpCommand(ctx, cmdArg) {
  const { client, jid, prefix, ui } = ctx;
  const name = String(cmdArg || '').trim().toLowerCase().replace(/^\./, '');
  const entry = ctx.registry.entries.find((e) => e.commands.includes(name));
  if (!entry) {
    await client.message.send(jid, `❌ Command *${prefix}${name}* tidak ditemukan. Lihat menu: ${prefix}menu`);
    return;
  }
  const body = [
    `🧩 *${prefix}${name}* — kategori ${entry.category}`,
    entry.description ? `📝 ${entry.description}` : null,
    `Alias: ${entry.commands.map((c) => prefix + c).join(' / ')}`,
    `Pakai: ketik ${prefix}${name} diikuti argumennya (bila perlu).`,
    `Kategori lain: ${prefix}menu ${entry.category} • Semua: ${prefix}allmenu`,
  ].filter(Boolean).join('\n');
  try {
    await ui.sendButtons(client, jid, {
      text: body, footer: 'roccky-lite',
      buttons: [
        { text: `📁 ${entry.category}`, id: `${prefix}menu ${entry.category}` },
        { text: '🤖 Menu', id: `${prefix}menu` },
      ],
    });
  } catch { await client.message.send(jid, body); }
}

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
      if (text.trim()) { await sendHelpCommand(ctx, text); return; }
      await sendMenu(ctx);
    } else if (command === 'menu' || command === 'buttons') {
      if (text.trim()) await sendMenuCategory(ctx, text);
      else await sendMenu(ctx);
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
