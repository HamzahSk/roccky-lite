// commands: menu, help, buttons
// description: menu/help/buttons interaktif dari registry
// Plugin tanpa import apa pun — helper dari ctx host.
// --- Menu interaktif -----------------------------------------------------
// Kategori -> commands dari registry loader (flat header lama maupun
// subfolder kategori), bukan hardcode: Map<cat, {commands, entries}>.
const grouped = (ctx) => ctx.registry.categories();
const totalCmd = (g) => [...g.values()].reduce((n, x) => n + x.commands.length, 0);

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
  const statusLine = `⭐ Status: ${ctx.isOwner ? 'Owner' : premium ? `Premium${sisa}` : 'Free'} • 🎟️ Limit: ${u.limit ?? '-'} • ✨ Level ${u.level ?? 1} (${u.xp ?? 0} XP)`;
  const botLine = `🤖 roccky-lite v${ctx.host?.version || '-'} • ${totalCmd(g)} command • uptime ${ctx.fmt.uptime()}`;
  const body = [
    `👋 Halo, *${name}*!`,
    statusLine,
    botLine,
    `🗄️ Database: ${ctx.db?.mode?.() || 'lokal'}`,
    '',
    'Tap tombol/list di bawah ini. Manual:',
    ...[...g.entries()].map(([cat, x]) => `• ${cat} (${x.commands.length}) — ${prefix}menu ${cat}`),
    `Semua teks: ${prefix}allmenu`,
  ].join('\n');
  const card = {
    title: '🤖 roccky-lite', body, footer: 'Bun + zapo-js • sangat ringan',
    buttons: [
      { text: '👤 Profile', id: `${prefix}profile` },
      { text: '⭐ Premium', id: `${prefix}buyprem` },
    ],
    list: {
      buttonTitle: '📂 Lihat menu',
      sections: [
        { title: 'Cepat', rows: [
          { title: '📚 All Menu', description: 'Semua command (teks lengkap)', id: `${prefix}allmenu` },
          { title: '👑 Owner', description: 'Kontak owner bot', id: `${prefix}owner` },
          { title: '🏓 Ping', description: 'Tes kecepatan + RSS', id: `${prefix}ping` },
        ] },
        { title: 'Kategori', rows: [...g.entries()].map(([cat, x]) => ({
          title: `📁 ${cat}`, description: `${x.commands.length} command`, id: `${prefix}menu ${cat}`,
        })) },
      ],
    },
    net: ctx.net, home: ctx.host?.home,
  };
  const img = ctx.config.menuImage || '';
  try {
    if (/^https?:\/\//.test(img)) {
      // Gaya preview link seperti .play (terbukti render): pesan preview
      // native zapo DULUAN (thumbnail kecil + judul + deskripsi, teks
      // memuat URL menuImage = matchedText), lalu kartu tombol+list
      // tanpa header gambar. Preview+button satu pesan tidak bisa:
      // linkPreview hanya ada di typed text zapo (tanpa tombol), dan
      // externalAdReply di nativeFlow diabaikan klien WA (v0.7.2).
      await ui.sendLinkPreview(client, jid, {
        title: '🤖 roccky-lite',
        body: `${statusLine} • ${totalCmd(g)} command`,
        text: [`👋 Halo, *${name}*!`, statusLine, botLine].join('\n'),
        thumbnailUrl: img, sourceUrl: img, net: ctx.net,
        thumbnailMaxBytes: 4 * 1024 * 1024,
      });
      await ui.sendCard(client, jid, card);
    } else {
      // Path lokal: header gambar kartu (terbukti muncul) satu pesan;
      // kosong eksplisit = header teks saja (tanpa fallback).
      await ui.sendCard(client, jid, {
        ...card,
        thumbnailPath: img || undefined,
        thumbnailFallbackPath: img ? ctx.config.menuImageFallback : undefined,
        thumbnailMimetype: 'image/jpeg',
      });
    }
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
  const names = group.commands;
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
  const entry = ctx.registry.entry(name);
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
  commands: ['menu', 'help', 'buttons'],
  category: 'main',
  async run(ctx) {
    const { client, jid, command, text, state, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (command === 'help') {
      if (text.trim()) { await sendHelpCommand(ctx, text); return; }
      await sendMenu(ctx);
    } else if (command === 'menu' || command === 'buttons') {
      if (text.trim()) await sendMenuCategory(ctx, text);
      else await sendMenu(ctx);
    }
  },
};
